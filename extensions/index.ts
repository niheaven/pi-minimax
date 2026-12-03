import type {
    ExtensionAPI,
    ExtensionCommandContext,
    ExtensionContext,
    ExtensionToolContext,
} from "@earendil-works/pi-coding-agent";
import { createMiniMaxOAuth } from "../src/auth.ts";
import { loadSettings, type MiniMaxSettings, saveSettings } from "../src/config.ts";
import { buildModels, mergeCatalog } from "../src/models.ts";
import { isOurProvider, PROVIDERS, providerEntry } from "../src/providers.ts";
import { fetchQuota, type QuotaReport } from "../src/quota.ts";
import { reportLines, statusText } from "../src/quota-format.ts";
import { createResponsesApi } from "../src/responses.ts";
import { registerTools } from "../src/tools.ts";

const STATUS_KEY = "minimax-quota";
/** A failed probe is retried soon; a successful one is cached for the refresh TTL. */
const QUOTA_RETRY_TTL_MS = 10_000;
const MODEL_FETCH_TIMEOUT_MS = 8_000;

function credentialKey(credential: unknown): string | undefined {
    if (!credential || typeof credential !== "object") return undefined;
    const value = credential as { access?: unknown; key?: unknown };
    if (typeof value.access === "string") return value.access;
    return typeof value.key === "string" ? value.key : undefined;
}

async function fetchModelIds(
    rootUrl: string,
    apiKey: string,
    signal: AbortSignal,
): Promise<string[]> {
    const response = await fetch(`${rootUrl}/v1/models`, {
        headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" },
        signal: AbortSignal.any([
            signal,
            AbortSignal.timeout(MODEL_FETCH_TIMEOUT_MS),
        ]),
    });
    if (!response.ok) {
        throw new Error(`MiniMax GET /v1/models failed with HTTP ${response.status}`);
    }
    const body = (await response.json()) as { data?: { id?: unknown }[] };
    return Array.isArray(body?.data)
        ? body.data
              .map((entry) => entry?.id)
              .filter((id): id is string => typeof id === "string")
        : [];
}

// pi-lens-ignore: high-complexity -- provider wiring is a flat registration table
export default async function register(pi: ExtensionAPI): Promise<void> {
    const settings: MiniMaxSettings = loadSettings();
    if (/^(0|off|false)$/i.test(process.env.MINIMAX_WEB_SEARCH ?? "")) {
        settings.webSearch = false;
    }
    const responses = createResponsesApi(() => settings.webSearch);

    function registerProviderFor(spec: (typeof PROVIDERS)[number]): void {
        pi.registerProvider(spec.id, {
            name: spec.name,
            baseUrl: spec.baseUrl,
            api: "openai-responses",
            // Only reference the env key when it exists; an unset reference makes
            // pi fail model refresh for that provider.
            apiKey: process.env[spec.envKey]?.trim()
                ? `$${spec.envKey}`
                : undefined,
            oauth: createMiniMaxOAuth(spec),
            models: buildModels(spec, settings.context),
            streamSimple: (model, context, options) =>
                responses.streamSimple(model, context, options),
            refreshModels: async (context) => {
                const key = credentialKey(context.credential);
                if (!context.allowNetwork || !key) {
                    return buildModels(spec, settings.context);
                }
                try {
                    const ids = await fetchModelIds(
                        spec.rootUrl,
                        key,
                        context.signal,
                    );
                    return mergeCatalog(ids, spec, settings.context);
                } catch {
                    // Keep the static table instead of blanking the catalog.
                    return buildModels(spec, settings.context);
                }
            },
        });
    }

    for (const spec of PROVIDERS) registerProviderFor(spec);

    // ── Quota ──────────────────────────────────────────────────────────
    let activeProvider = PROVIDERS[0].id;
    const quotaCache = new Map<
        string,
        { at: number; ttl: number; report: QuotaReport }
    >();
    const quotaInFlight = new Map<string, Promise<QuotaReport>>();
    const quotaLastGood = new Map<string, QuotaReport>();

    async function getQuota(
        ctx: ExtensionContext,
        force = false,
        provider = activeProvider,
    ): Promise<QuotaReport> {
        const cached = quotaCache.get(provider);
        if (!force && cached && Date.now() - cached.at < cached.ttl) {
            return cached.report;
        }
        const pending = quotaInFlight.get(provider);
        if (pending) return pending;

        const request = (async () => {
            try {
                const spec = providerEntry(provider);
                const apiKey = spec
                    ? await ctx.modelRegistry.getApiKeyForProvider(provider)
                    : undefined;
                if (!spec || !apiKey) {
                    return {
                        at: Date.now(),
                        windows: [],
                        errors: ["No MiniMax key stored for this provider."],
                    };
                }
                return await fetchQuota(spec, apiKey);
            } catch (error) {
                return {
                    at: Date.now(),
                    windows: [],
                    errors: [
                        error instanceof Error ? error.message : String(error),
                    ],
                };
            }
        })();
        quotaInFlight.set(provider, request);
        try {
            const report = await request;
            const hasData = report.windows.length > 0;
            if (hasData) quotaLastGood.set(provider, report);
            quotaCache.set(provider, {
                at: Date.now(),
                ttl: hasData
                    ? settings.quota.refreshMinutes * 60_000
                    : QUOTA_RETRY_TTL_MS,
                report,
            });
            return report;
        } finally {
            quotaInFlight.delete(provider);
        }
    }

    function safeStatus(
        ctx: ExtensionContext,
        value: string | undefined,
    ): void {
        try {
            ctx.ui.setStatus(STATUS_KEY, value);
        } catch {
            // The session may be replaced while a quota probe is in flight.
        }
    }

    function applyStatus(
        ctx: ExtensionContext,
        report: QuotaReport | undefined,
    ): void {
        if (!settings.quota.show || !report) {
            safeStatus(ctx, undefined);
            return;
        }
        safeStatus(
            ctx,
            statusText(report, {
                now: Date.now(),
                windows: settings.quota.windows,
                bar: settings.quota.bar,
            }),
        );
    }

    async function updateStatus(
        ctx: ExtensionContext,
        force = false,
    ): Promise<void> {
        const provider = ctx.model?.provider;
        if (!isOurProvider(provider) || !settings.quota.show) {
            safeStatus(ctx, undefined);
            return;
        }
        const id = providerEntry(provider)?.id ?? activeProvider;
        try {
            const report = await getQuota(ctx, force, id);
            if (report.windows.length > 0) {
                applyStatus(ctx, report);
                return;
            }
            const lastGood = quotaLastGood.get(id);
            if (lastGood) applyStatus(ctx, lastGood);
            else safeStatus(ctx, "minimax ?");
        } catch {
            const lastGood = quotaLastGood.get(id);
            if (lastGood) applyStatus(ctx, lastGood);
            else safeStatus(ctx, "minimax ?");
        }
    }

    pi.registerCommand("minimax-quota", {
        description: "Show MiniMax Coding Plan quota",
        handler: async (args, ctx) => {
            const force = args.trim().toLowerCase() === "refresh";
            const provider = isOurProvider(ctx.model?.provider)
                ? (providerEntry(ctx.model?.provider)?.id ?? activeProvider)
                : activeProvider;
            if (force) quotaCache.delete(provider);
            const report = await getQuota(ctx, force, provider);
            const lines = reportLines(report);
            ctx.ui.notify(
                ["MiniMax Coding Plan", ...lines].join("\n"),
                report.windows.length > 0 ? "info" : "warning",
            );
            applyStatus(ctx, report);
        },
    });

    // ── Settings ───────────────────────────────────────────────────────
    function persist(): void {
        saveSettings(settings);
    }

    const refreshChoices = [1, 5, 15, 60];

    pi.registerCommand("minimax-settings", {
        description:
                "Configure MiniMax quota footer, tools and context window",
        handler: async (_args, ctx: ExtensionCommandContext) => {
            for (;;) {
                const choice = await ctx.ui.select("MiniMax settings", [
                    `Quota footer: ${settings.quota.show ? "shown" : "hidden"}`,
                    `Quota refresh: ${settings.quota.refreshMinutes} min`,
                    `Web search tool: ${settings.webSearch ? "on" : "off"}`,
                    `Media tool: ${settings.media ? "on" : "off"}`,
                    `Generation tools: ${settings.generation ? "on" : "off"}`,
                    `Context window: ${settings.context === "1m" ? "1M" : "512K"}`,
                    "Done",
                ]);
                if (!choice || choice === "Done") return;

                if (choice.startsWith("Quota footer")) {
                    settings.quota.show = !settings.quota.show;
                } else if (choice.startsWith("Quota refresh")) {
                    const picked = await ctx.ui.select(
                        "Quota refresh interval",
                        refreshChoices.map((minutes) => `${minutes} min`),
                    );
                    const minutes = Number.parseInt(picked ?? "", 10);
                    if (!Number.isFinite(minutes)) continue;
                    settings.quota.refreshMinutes = minutes;
                } else if (choice.startsWith("Web search")) {
                    settings.webSearch = !settings.webSearch;
                } else if (choice.startsWith("Media tool")) {
                    settings.media = !settings.media;
                } else if (choice.startsWith("Generation tools")) {
                    settings.generation = !settings.generation;
                } else if (choice.startsWith("Context window")) {
                    // Re-register so the new window applies without a restart.
                    settings.context =
                        settings.context === "1m" ? "512k" : "1m";
                    persist();
                    for (const spec of PROVIDERS) registerProviderFor(spec);
                    continue;
                } else {
                    continue;
                }
                persist();
                await updateStatus(ctx, true);
            }
        },
    });

    function trackProvider(ctx: ExtensionContext): void {
        const provider = ctx.model?.provider;
        if (isOurProvider(provider)) {
            activeProvider = providerEntry(provider)?.id ?? activeProvider;
        }
    }

    function currentProvider(ctx: ExtensionToolContext): string {
        const provider = ctx.model?.provider;
        return isOurProvider(provider)
            ? (providerEntry(provider)?.id ?? activeProvider)
            : activeProvider;
    }

    registerTools(pi, {
        getSettings: () => settings,
        currentProvider,
        apiKey: (ctx, provider) =>
            ctx.modelRegistry.getApiKeyForProvider(provider),
        rootUrl: (provider) =>
            providerEntry(provider)?.rootUrl ?? PROVIDERS[0].rootUrl,
    });

    pi.on("session_start", (_event, ctx) => {
        trackProvider(ctx);
        void updateStatus(ctx);
    });
    pi.on("model_select", (_event, ctx) => {
        trackProvider(ctx);
        void updateStatus(ctx, true);
    });
    pi.on("agent_end", (_event, ctx) => {
        void updateStatus(ctx);
    });
}