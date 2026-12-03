// MiniMax Coding Plan quota. The two platforms report the same windows with
// opposite count semantics: China reports the used count, international the
// remaining one. Both are normalized to used/limit/remaining here.

import { asObject, asString } from "./json.ts";
import type { ProviderSpec, Region } from "./providers.ts";

export type QuotaWindow = {
    key: "5h" | "1w";
    label: string;
    percentRemaining: number;
    resetsAt?: number;
    used?: number;
    limit?: number;
};

export type QuotaReport = {
    at: number;
    windows: QuotaWindow[];
    errors: string[];
    /** Every `model_remains` name, so callers can see video/H3 buckets too. */
    models?: string[];
};

type Remain = {
    model_name: string;
    current_interval_total_count?: number;
    current_interval_usage_count?: number;
    remains_time: number;
    current_weekly_total_count?: number;
    current_weekly_usage_count?: number;
    weekly_remains_time?: number;
    current_interval_remaining_percent?: number;
    current_weekly_remaining_percent?: number;
};

type WindowSpec = {
    key: "5h" | "1w";
    label: string;
    total(model: Remain): number | undefined;
    count(model: Remain): number | undefined;
    reset(model: Remain): number | undefined;
    percent(model: Remain): number | undefined;
};

const WINDOW_SPECS: readonly WindowSpec[] = [
    {
        key: "5h",
        label: "5h",
        total: (model) => model.current_interval_total_count,
        count: (model) => model.current_interval_usage_count,
        reset: (model) => model.remains_time,
        percent: (model) => model.current_interval_remaining_percent,
    },
    {
        key: "1w",
        label: "1w",
        total: (model) => model.current_weekly_total_count,
        count: (model) => model.current_weekly_usage_count,
        reset: (model) => model.weekly_remains_time,
        percent: (model) => model.current_weekly_remaining_percent,
    },
];

const REQUEST_TIMEOUT_MS = 20_000;

const asRecord = asObject;

function isFiniteNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

function roundPercent(value: number): number {
    return Math.min(100, Math.max(0, Math.round(value)));
}

const text = asString;

function usable(value: unknown): value is Remain {
    const model = asRecord(value);
    if (!model || typeof model.model_name !== "string") return false;
    if (!isFiniteNumber(model.remains_time)) return false;
    const counts =
        isFiniteNumber(model.current_interval_total_count) &&
        isFiniteNumber(model.current_interval_usage_count);
    return counts || isFiniteNumber(model.current_interval_remaining_percent);
}

function isCodingModel(name: string): boolean {
    const normalized = name.trim().toLowerCase();
    return normalized.startsWith("minimax-m") || normalized === "general";
}

/** China reports used, international reports remaining. */
function amounts(
    total: number,
    raw: number,
    region: Region,
): { used: number; remaining: number } {
    if (region === "cn") {
        const used = Math.max(0, raw);
        return { used, remaining: Math.max(0, total - used) };
    }
    const remaining = Math.min(total, Math.max(0, raw));
    return { used: total - remaining, remaining };
}

function windowRow(
    model: Remain,
    spec: WindowSpec,
    region: Region,
    now: number,
): QuotaWindow | undefined {
    const reset = spec.reset(model);
    if (!isFiniteNumber(reset)) return undefined;
    const resetsAt = now + Math.max(0, reset);

    const total = spec.total(model);
    const raw = spec.count(model);
    if (isFiniteNumber(total) && total > 0 && isFiniteNumber(raw)) {
        const { used, remaining } = amounts(total, raw, region);
        return {
            key: spec.key,
            label: spec.label,
            percentRemaining: roundPercent((remaining / total) * 100),
            resetsAt,
            used,
            limit: total,
        };
    }

    // New plan rows only report a percent. China's counts never fall back to it
    // except on the `general` bucket row.
    const percent =
        region === "international" ||
        model.model_name.trim().toLowerCase() === "general"
            ? spec.percent(model)
            : undefined;
    if (!isFiniteNumber(percent)) return undefined;
    return {
        key: spec.key,
        label: spec.label,
        percentRemaining: roundPercent(percent),
        resetsAt,
    };
}

export function rowsFor(
    model: Remain,
    region: Region,
    now: number,
): QuotaWindow[] {
    return WINDOW_SPECS.flatMap((spec) => {
        const row = windowRow(model, spec, region, now);
        return row ? [row] : [];
    });
}

function worstPercent(model: Remain, region: Region, now: number): number {
    const rows = rowsFor(model, region, now);
    return rows.length > 0
        ? Math.min(...rows.map((row) => row.percentRemaining))
        : Number.POSITIVE_INFINITY;
}

/** The `MiniMax-M*` wildcard row when it reports quota, else the model with the least left. */
export function selectCanonicalModel(
    models: Remain[],
    region: Region,
    now: number,
): Remain | undefined {
    const wildcard = models.find(
        (model) => model.model_name.trim().toLowerCase() === "minimax-m*",
    );
    if (wildcard && Number.isFinite(worstPercent(wildcard, region, now))) {
        return wildcard;
    }
    return [...models].sort((left, right) => {
        const diff =
            worstPercent(left, region, now) - worstPercent(right, region, now);
        if (diff === 0) return left.model_name.localeCompare(right.model_name);
        return diff;
    })[0];
}

function message(value: unknown): string {
    return (text(value) ?? "unknown").replace(/\s+/g, " ").trim().slice(0, 120);
}

export function parseQuota(
    payload: unknown,
    region: Region,
    now = Date.now(),
): QuotaReport {
    const body = asRecord(payload);
    const base = asRecord(body?.base_resp);
    const status = base?.status_code;
    if (status !== 0) {
        return {
            at: now,
            windows: [],
            errors: [`MiniMax quota error: ${message(base?.status_msg)}`],
        };
    }

    const all = Array.isArray(body?.model_remains) ? body.model_remains : [];
    const names = all
        .map(asRecord)
        .map((model) => model?.model_name)
        .filter((name): name is string => typeof name === "string");
    const models = all
        .filter(usable)
        .filter((model) => isCodingModel(model.model_name));
    const canonical = selectCanonicalModel(models, region, now);
    if (!canonical) {
        return {
            at: now,
            windows: [],
            errors: ["No MiniMax coding model reported quota."],
            models: names,
        };
    }
    return {
        at: now,
        windows: rowsFor(canonical, region, now),
        errors: [],
        models: names,
    };
}

export async function fetchQuota(
    spec: ProviderSpec,
    apiKey: string,
    {
        fetchImpl = fetch,
        timeoutMs = REQUEST_TIMEOUT_MS,
        now = Date.now(),
    }: {
        fetchImpl?: typeof fetch;
        timeoutMs?: number;
        now?: number;
    } = {},
): Promise<QuotaReport> {
    try {
        const response = await fetchImpl(spec.quotaUrl, {
            headers: {
                authorization: `Bearer ${apiKey}`,
                accept: "application/json",
                "user-agent": "pi-minimax/0.1",
            },
            signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response.ok) {
            return {
                at: now,
                windows: [],
                errors: [`MiniMax quota failed with HTTP ${response.status}`],
            };
        }
        return parseQuota(await response.json(), spec.region, now);
    } catch (error) {
        return {
            at: now,
            windows: [],
            errors: [message(error instanceof Error ? error.message : error)],
        };
    }
}
