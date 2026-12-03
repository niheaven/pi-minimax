// MiniMax keys do not expire, so login is a key check plus a stored credential.
// pi stores it under the provider id the user picked in `/login`.

import type {
    OAuthCredentials,
    OAuthLoginCallbacks,
} from "@earendil-works/pi-ai";
import type { ProviderSpec } from "./providers.ts";

export type MiniMaxOAuth = {
    name: string;
    isSubscription: boolean;
    login(callbacks: OAuthLoginCallbacks): Promise<OAuthCredentials>;
    refreshToken(credentials: OAuthCredentials): Promise<OAuthCredentials>;
    getApiKey(credentials: OAuthCredentials): string;
};

const YEAR_MS = 365 * 86_400_000;
const CHECK_TIMEOUT_MS = 10_000;

function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
    const timeout = AbortSignal.timeout(ms);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export function createMiniMaxOAuth(
    spec: ProviderSpec,
    {
        fetchImpl = fetch,
        timeoutMs = CHECK_TIMEOUT_MS,
    }: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): MiniMaxOAuth {
    return {
        name: spec.name,
        isSubscription: true,

        async login(callbacks) {
            const answer = await callbacks.onPrompt({
                message: `Enter the ${spec.name} API key`,
                placeholder: "sk-…",
            });
            const key = answer.trim();
            if (!key) throw new Error("API key is empty");

            const response = await fetchImpl(`${spec.rootUrl}/v1/models`, {
                headers: {
                    authorization: `Bearer ${key}`,
                    accept: "application/json",
                },
                signal: withTimeout(callbacks.signal, timeoutMs),
            });
            if (response.status === 401 || response.status === 403) {
                throw new Error(
                    `This key was rejected by ${spec.rootUrl}. Pick the other MiniMax login when the key belongs to the ${
                        spec.region === "cn" ? "international" : "China"
                    } platform.`,
                );
            }
            if (!response.ok) {
                throw new Error(
                    `MiniMax key check failed with HTTP ${response.status}`,
                );
            }

            return {
                access: key,
                refresh: key,
                expires: Date.now() + YEAR_MS,
            };
        },

        async refreshToken(credentials) {
            return credentials;
        },

        getApiKey(credentials) {
            return credentials.access;
        },
    };
}
