// Extension settings live beside pi's other provider configs so a restart is
// not needed: the file is read once at startup and rewritten by `/minimax-settings`.

import {
    existsSync,
    mkdirSync,
    readFileSync,
    renameSync,
    writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";

export type ContextChoice = "512k" | "1m";

export type MiniMaxSettings = {
    quota: {
        /** Footer visibility; `/minimax-quota` always works. */
        show: boolean;
        /** How many quota windows the footer shows (1-2). */
        windows: number;
        refreshMinutes: number;
        bar: boolean;
    };
    /** Inject MiniMax's server-side `web_search` tool into chat requests. */
    webSearch: boolean;
    /** Local `minimax_media` tool for images and video. */
    media: boolean;
    /** Image, video and speech generation tools. */
    generation: boolean;
    /** Requested context window for the 1M models; 512K is MiniMax's recommendation. */
    context: ContextChoice;
};

export const DEFAULT_SETTINGS: MiniMaxSettings = {
    quota: { show: true, windows: 2, refreshMinutes: 5, bar: false },
    webSearch: true,
    media: true,
    generation: true,
    context: "512k",
};

export function agentDir(): string {
    const override = process.env.PI_CODING_AGENT_DIR;
    if (override) return resolve(override.replace(/^~(?=$|[\\/])/, homedir()));
    return resolve(homedir(), ".pi", "agent");
}

export function settingsPath(): string {
    return resolve(agentDir(), "minimax-config.json");
}

function record(value: unknown): Record<string, unknown> {
    return value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
}

function booleanOr(value: unknown, fallback: boolean): boolean {
    return typeof value === "boolean" ? value : fallback;
}

function numberIn(
    value: unknown,
    fallback: number,
    min: number,
    max: number,
): number {
    const parsed = typeof value === "number" ? value : Number(value);
    return Number.isFinite(parsed)
        ? Math.min(max, Math.max(min, Math.round(parsed)))
        : fallback;
}

export function normalizeSettings(raw: unknown): MiniMaxSettings {
    const value = record(raw);
    const quota = record(value.quota);
    return {
        quota: {
            show: booleanOr(quota.show, DEFAULT_SETTINGS.quota.show),
            windows: numberIn(quota.windows, DEFAULT_SETTINGS.quota.windows, 1, 2),
            refreshMinutes: numberIn(
                quota.refreshMinutes,
                DEFAULT_SETTINGS.quota.refreshMinutes,
                1,
                1440,
            ),
            bar: booleanOr(quota.bar, DEFAULT_SETTINGS.quota.bar),
        },
        webSearch: booleanOr(value.webSearch, DEFAULT_SETTINGS.webSearch),
        media: booleanOr(value.media, DEFAULT_SETTINGS.media),
        generation: booleanOr(value.generation, DEFAULT_SETTINGS.generation),
        context: value.context === "1m" ? "1m" : "512k",
    };
}

export function loadSettings(): MiniMaxSettings {
    try {
        return normalizeSettings(JSON.parse(readFileSync(settingsPath(), "utf8")));
    } catch {
        return normalizeSettings(undefined);
    }
}

export function saveSettings(settings: MiniMaxSettings): void {
    const path = settingsPath();
    mkdirSync(agentDir(), { recursive: true });
    if (existsSync(path)) {
        try {
            JSON.parse(readFileSync(path, "utf8"));
        } catch {
            // Keep an unreadable file rather than overwriting it blindly.
            try {
                renameSync(path, `${path}.corrupt-${Date.now()}`);
            } catch {
                return;
            }
        }
    }
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(
        temporary,
        `${JSON.stringify(normalizeSettings(settings), null, 2)}\n`,
    );
    renameSync(temporary, path);
}