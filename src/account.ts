// pi stores a `/login` credential itself; publish it into the provider's own
// environment variable before provider registration, the way qwen-token-plan
// does, so request auth and model refresh resolve the same key.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { agentDir } from "./config.ts";
import { PROVIDERS } from "./providers.ts";

function authPath(): string {
    return resolve(agentDir(), "auth.json");
}

/** Fill each provider's env key from its stored credential when the env is unset. */
export function adoptCredentialEnv(): void {
    let store: Record<string, unknown>;
    try {
        store = JSON.parse(readFileSync(authPath(), "utf8")) as Record<
            string,
            unknown
        >;
    } catch {
        return;
    }
    for (const spec of PROVIDERS) {
        if (process.env[spec.envKey]?.trim()) continue;
        const entry = store[spec.id];
        if (!entry || typeof entry !== "object") continue;
        const value = entry as { key?: unknown; access?: unknown };
        const key =
            typeof value.key === "string"
                ? value.key
                : typeof value.access === "string"
                  ? value.access
                  : undefined;
        if (key) process.env[spec.envKey] = key;
    }
}
