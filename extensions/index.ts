import type {
    ExtensionAPI,
    ExtensionCommandContext,
    ExtensionContext,
    ExtensionToolContext,
} from "@earendil-works/pi-coding-agent";
import { adoptCredentialEnv } from "../src/account.ts";
import { createMiniMaxOAuth } from "../src/auth.ts";
import {
    loadSettings,
    type MiniMaxSettings,
    saveSettings,
} from "../src/config.ts";
import { isH3QuotaModel } from "../src/generate.ts";
import { toolUsage } from "../src/hosted.ts";
import { buildModels, mergeCatalog } from "../src/models.ts";
import { showPanel } from "../src/panel.ts";
import {
    configuredProviderId,
    isOurProvider,
    PROVIDERS,
    providerEntry,
} from "../src/providers.ts";
import { fetchQuota, type QuotaReport } from "../src/quota.ts";
import { quotaTitle, reportLines, statusText } from "../src/quota-format.ts";
import { createResponsesApi } from "../src/responses.ts";
import { settingsMenu } from "../src/settings.ts";
import { lastResponse, tokenRows } from "../src/tokens.ts";
import { registerTools } from "../src/tools.ts";

const STATUS_KEY = "minimax-quota";
/** A failed probe is retried soon; a successful one is cached for the refresh TTL. */
const QUOTA_RETRY_TTL_MS = 10_000;
/** Re-applies the footer while a session is open; the fetch itself respects the TTL. */
const QUOTA_TICK_MS = 60_000;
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
        headers: {
            authorization: `Bearer ${apiKey}`,
            accept: "application/json",
        },
        signal: AbortSignal.any([
            signal,
            AbortSignal.timeout(MODEL_FETCH_TIMEOUT_MS),
        ]),
    });
    if (!response.ok) {
        throw new Error(
            `MiniMax GET /v1/models failed with HTTP ${response.status}`,
        );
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
    adoptCredentialEnv();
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
                type Catalog = ReturnType<typeof buildModels>;
                // The static table is authoritative: it keeps retired or built-in
                // MiniMax ids out of the catalog even when the store has them.
                let models: Catalog = buildModels(spec, settings.context);
                if (!context.allowNetwork) return models;

                const key =
                    credentialKey(context.credential) ??
                    process.env[spec.envKey]?.trim();
                if (!key) return models;
                const checkedAt = context.stored?.checkedAt ?? 0;
                const ttl = settings.modelSyncHours * 3_600_000;
                if (
                    !context.force &&
                    ttl > 0 &&
                    checkedAt > 0 &&
                    Date.now() - checkedAt < ttl
                ) {
                    return models;
                }

                try {
                    const ids = await fetchModelIds(
                        spec.rootUrl,
                        key,
                        context.signal,
                    );
                    models = mergeCatalog(ids, spec, settings.context);
                    // SAFETY: ModelsPublication is not exported by pi; the shape is documented.
                    const publish = context.publish as unknown as (
                        publication: unknown,
                    ) => Promise<boolean>;
                    await publish({
                        persist: {
                            models: models.map((model) => ({
                                ...model,
                                provider: spec.id,
                            })),
                            checkedAt: Date.now(),
                        },
                    });
                } catch {
                    // Keep the stored catalog instead of blanking it on a network blip.
                }
                return models;
            },
        });
    }

    for (const spec of PROVIDERS) registerProviderFor(spec);

    // ── Quota ──────────────────────────────────────────────────────────
    let activeProvider = configuredProviderId();
    const quotaCache = new Map<
        string,
        { at: number; ttl: number; report: QuotaReport }
    >();
    const quotaInFlight = new Map<string, Promise<QuotaReport>>();
    const quotaLastGood = new Map<string, QuotaReport>();
    let quotaTicker: ReturnType<typeof setInterval> | undefined;
    /** Model buckets from the last quota report, used to pick the video default. */
    const quotaModels = new Map<string, string[]>();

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
                    ? (process.env[spec.envKey]?.trim() ??
                      (await ctx.modelRegistry.getApiKeyForProvider(provider)))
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
            if (report.models) quotaModels.set(provider, report.models);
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

    async function h3Available(ctx: ExtensionContext): Promise<boolean> {
        const provider = isOurProvider(ctx.model?.provider)
            ? (providerEntry(ctx.model?.provider)?.id ?? activeProvider)
            : activeProvider;
        try {
            const report = await getQuota(ctx, false, provider);
            return (report.models ?? quotaModels.get(provider) ?? []).some(
                isH3QuotaModel,
            );
        } catch {
            return false;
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

    /** Without this the footer only moves when a turn ends or the model changes. */
    function startQuotaTicker(ctx: ExtensionContext): void {
        stopQuotaTicker();
        quotaTicker = setInterval(() => void updateStatus(ctx), QUOTA_TICK_MS);
        quotaTicker.unref?.();
    }

    function stopQuotaTicker(): void {
        if (quotaTicker === undefined) return;
        clearInterval(quotaTicker);
        quotaTicker = undefined;
    }

    pi.registerCommand("minimax-quota", {
        description: "Show MiniMax Coding Plan quota",
        handler: async (args, ctx) => {
            const force = args.trim().toLowerCase() === "refresh";
            const provider = isOurProvider(ctx.model?.provider)
                ? (providerEntry(ctx.model?.provider)?.id ?? activeProvider)
                : configuredProviderId();
            if (force) quotaCache.delete(provider);
            const report = await getQuota(ctx, force, provider);
            if (report.windows.length === 0) {
                ctx.ui.notify(
                    ["MiniMax Coding Plan", ...reportLines(report)].join("\n"),
                    "warning",
                );
            } else {
                await showPanel(ctx, {
                    title: quotaTitle(report),
                    lines: reportLines(report),
                });
            }
            applyStatus(ctx, report);
        },
    });

    pi.registerCommand("minimax-tokens", {
        description:
            "Show estimated context tokens and the last response token usage",
        handler: async (_args, ctx: ExtensionCommandContext) => {
            const current = ctx.model?.id ?? "no model";
            const lines = tokenRows({
                context: ctx.getContextUsage(),
                last: lastResponse(ctx.sessionManager.getEntries()),
                current,
                tools: toolUsage(),
            });
            await showPanel(ctx, {
                title: `MiniMax tokens · ${current}`,
                lines,
            });
        },
    });

    // ── Settings ───────────────────────────────────────────────────────
    function persist(): void {
        saveSettings(settings);
    }

    pi.registerCommand("minimax-settings", {
        description: "Configure MiniMax quota, models and tools",
        handler: async (_args, ctx: ExtensionCommandContext) =>
            settingsMenu(ctx, {
                providerId: activeProvider,
                getSettings: () => settings,
                persistSettings: persist,
                updateStatus,
                modelCount: () =>
                    ctx.modelRegistry
                        .getAll()
                        .filter((model) => model.provider === activeProvider)
                        .length,
                reregisterProviders: () => {
                    for (const spec of PROVIDERS) registerProviderFor(spec);
                },
                h3Available,
            }),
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
        h3Available,
    });

    pi.on("session_start", (_event, ctx) => {
        trackProvider(ctx);
        void updateStatus(ctx);
        startQuotaTicker(ctx);
    });
    pi.on("session_shutdown", () => {
        stopQuotaTicker();
    });
    pi.on("model_select", (_event, ctx) => {
        trackProvider(ctx);
        void updateStatus(ctx, true);
    });
    pi.on("agent_end", (_event, ctx) => {
        void updateStatus(ctx);
    });
}
