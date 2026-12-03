// Model metadata for the MiniMax Responses catalog. Only the current lineup is
// registered; the live `GET /v1/models` list still carries retired ids such as
// MiniMax-M2, which answers 404, so the overlay keeps only ids in this table.
// Output caps were probed against the live API: M4 rejects max_output_tokens
// above 262144, M3 and M3.1-Flash accept 524288.

import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import type { ContextChoice } from "./config.ts";
import type { ProviderSpec, Region } from "./providers.ts";

type ChatModel = Extract<ProviderModelConfig, { type?: "chat" }>;
type Cost = ChatModel["cost"];

/** M4 and M3.1-Flash always think; `minimal` is not a MiniMax effort level. */
export const EFFORT_LEVELS = {
    off: null,
    minimal: null,
    low: "low",
    medium: "medium",
    high: "high",
    xhigh: "xhigh",
    max: "max",
} as const;

/** M3 can switch thinking off; its depth is fixed, so every level is accepted. */
export const SWITCHABLE_LEVELS = {
    off: "none",
    minimal: "low",
    low: "low",
    medium: "medium",
    high: "high",
    xhigh: "xhigh",
    max: "max",
} as const;

export const RESPONSES_COMPAT = {
    supportsStrictMode: false,
    supportsMaxOutputTokens: true,
    supportsOpenAIGrammarTools: false,
    supportsLongCacheRetention: false,
} as const;

type Known = {
    contextWindow: number;
    maxTokens: number;
    input: ("text" | "image")[];
    thinkingLevelMap: ChatModel["thinkingLevelMap"];
};

const KNOWN: Record<string, Known> = {
    "MiniMax-M4": {
        contextWindow: 1_000_000,
        maxTokens: 262_144,
        input: ["text", "image"],
        thinkingLevelMap: EFFORT_LEVELS,
    },
    "MiniMax-M3.1-Flash": {
        contextWindow: 1_000_000,
        maxTokens: 524_288,
        input: ["text", "image"],
        thinkingLevelMap: EFFORT_LEVELS,
    },
    "MiniMax-M3": {
        contextWindow: 1_000_000,
        maxTokens: 524_288,
        input: ["text", "image"],
        thinkingLevelMap: SWITCHABLE_LEVELS,
    },
};

/** USD per 1M tokens; M4 pricing is not published yet, so it stays at zero. */
const PRICES: Record<Region, Record<string, Cost>> = {
    international: {
        "MiniMax-M3.1-Flash": {
            input: 0.15,
            output: 0.6,
            cacheRead: 0.015,
            cacheWrite: 0,
        },
        "MiniMax-M3": {
            input: 0.3,
            output: 1.2,
            cacheRead: 0.06,
            cacheWrite: 0,
            tiers: [
                {
                    inputTokensAbove: 512_000,
                    input: 0.6,
                    output: 2.4,
                    cacheRead: 0.12,
                    cacheWrite: 0,
                },
            ],
        },
    },
    cn: {
        "MiniMax-M3.1-Flash": {
            input: 0.1494,
            output: 0.5976,
            cacheRead: 0.0149,
            cacheWrite: 0,
        },
        "MiniMax-M3": {
            input: 0.3137,
            output: 1.2549,
            cacheRead: 0.0627,
            cacheWrite: 0,
            tiers: [
                {
                    inputTokensAbove: 512_000,
                    input: 0.6275,
                    output: 2.5098,
                    cacheRead: 0.1255,
                    cacheWrite: 0,
                },
            ],
        },
    },
};

const ZERO: Cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** The ids this extension registers; anything else in the live list is ignored. */
const MODEL_IDS = Object.keys(KNOWN);

/** 512K is MiniMax's recommendation; 1M is opt-in. */
export function contextWindowFor(
    native: number,
    context: ContextChoice,
): number {
    return context === "1m" ? native : 512_000;
}

export function buildModel(
    id: string,
    spec: ProviderSpec,
    context: ContextChoice = "512k",
): ChatModel | undefined {
    const known = KNOWN[id];
    if (!known) return undefined;
    return {
        type: "chat",
        id,
        name: id,
        api: "openai-responses",
        baseUrl: spec.baseUrl,
        input: known.input,
        cost: PRICES[spec.region][id] ?? ZERO,
        reasoning: true,
        contextWindow: contextWindowFor(known.contextWindow, context),
        maxTokens: known.maxTokens,
        thinkingLevelMap: known.thinkingLevelMap,
        compat: RESPONSES_COMPAT,
    };
}

export function buildModels(
    spec: ProviderSpec,
    context: ContextChoice = "512k",
): ChatModel[] {
    return MODEL_IDS.map((id) => buildModel(id, spec, context)).filter(
        (model): model is ChatModel => model !== undefined,
    );
}

/** Live catalog overlay; keeps the table when the endpoint returns nothing usable. */
export function mergeCatalog(
    ids: readonly string[],
    spec: ProviderSpec,
    context: ContextChoice = "512k",
): ChatModel[] {
    const models = ids
        .map((id) => buildModel(id, spec, context))
        .filter((model): model is ChatModel => model !== undefined);
    return models.length > 0 ? models : buildModels(spec, context);
}
