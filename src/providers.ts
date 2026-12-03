// The two MiniMax platforms are separate accounts with separate keys and hosts.
// pi already ships both provider ids, so this extension reuses them.

export type Region = "international" | "cn";

export type ProviderSpec = {
    id: "minimax" | "minimax-cn";
    region: Region;
    name: string;
    /** OpenAI Responses base URL (`POST {baseUrl}/responses`). */
    baseUrl: string;
    /** Origin used for `GET /v1/models`, the Files API and the quota API. */
    rootUrl: string;
    quotaUrl: string;
    /** pi's built-in environment key for this id. */
    envKey: string;
};

export const PROVIDERS: readonly ProviderSpec[] = [
    {
        id: "minimax",
        region: "international",
        name: "MiniMax",
        baseUrl: "https://api.minimax.io/v1",
        rootUrl: "https://api.minimax.io",
        quotaUrl:
            "https://api.minimax.io/v1/api/openplatform/coding_plan/remains",
        envKey: "MINIMAX_API_KEY",
    },
    {
        id: "minimax-cn",
        region: "cn",
        name: "MiniMax CN",
        baseUrl: "https://api.minimax.cn/v1",
        rootUrl: "https://api.minimax.cn",
        quotaUrl: "https://api.minimax.cn/v1/token_plan/remains",
        envKey: "MINIMAX_CN_API_KEY",
    },
];

export function providerEntry(
    id: string | undefined,
): ProviderSpec | undefined {
    return PROVIDERS.find((entry) => entry.id === id);
}

export function isOurProvider(id: string | undefined): boolean {
    return providerEntry(id) !== undefined;
}

/** The platform whose key is configured, used when no MiniMax model is active. */
export function configuredProviderId(
    env: NodeJS.ProcessEnv = process.env,
): string {
    const configured = PROVIDERS.find((spec) => env[spec.envKey]?.trim());
    return configured?.id ?? PROVIDERS[0].id;
}
