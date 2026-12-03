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
/** How many quota windows the footer shows: 1 = 5h, 2 = 5h + 1w, all = every reported window. */
export type FooterWindows = 1 | 2 | "all";
export type ImageModel = "MiniMax-H3-Image" | "MiniMax-H3-Image-Highspeed";
export type ImageSize = "auto" | "1K" | "2K" | "4K";
export type VideoModel =
    | "auto"
    | "MiniMax-Hailuo-2.3"
    | "MiniMax-Hailuo-2.3-Fast"
    | "MiniMax-Hailuo-02"
    | "MiniMax-H3";
export type VideoResolution =
    | "auto"
    | "512P"
    | "720P"
    | "768P"
    | "1080P"
    | "2K";
export type SpeechModel =
    | "speech-2.8-hd"
    | "speech-2.8-turbo"
    | "speech-2.6-hd"
    | "speech-2.6-turbo"
    | "speech-02-hd"
    | "speech-02-turbo"
    | "speech-01-hd"
    | "speech-01-turbo";

export const IMAGE_MODELS: readonly ImageModel[] = [
    "MiniMax-H3-Image",
    "MiniMax-H3-Image-Highspeed",
];
export const IMAGE_SIZES: readonly ImageSize[] = ["auto", "1K", "2K", "4K"];
export const VIDEO_MODELS: readonly VideoModel[] = [
    "auto",
    "MiniMax-Hailuo-2.3",
    "MiniMax-Hailuo-2.3-Fast",
    "MiniMax-Hailuo-02",
    "MiniMax-H3",
];
export const VIDEO_RESOLUTIONS: readonly VideoResolution[] = [
    "auto",
    "512P",
    "720P",
    "768P",
    "1080P",
    "2K",
];
export const SPEECH_MODELS: readonly SpeechModel[] = [
    "speech-2.8-hd",
    "speech-2.8-turbo",
    "speech-2.6-hd",
    "speech-2.6-turbo",
    "speech-02-hd",
    "speech-02-turbo",
    "speech-01-hd",
    "speech-01-turbo",
];

export type MiniMaxSettings = {
    quota: {
        /** Footer visibility; `/minimax-quota` always works. */
        show: boolean;
        /** How many quota windows the footer shows. */
        windows: FooterWindows;
        refreshMinutes: number;
        bar: boolean;
    };
    /** Inject MiniMax's server-side `web_search` tool into chat requests. */
    webSearch: boolean;
    /** Local `minimax_media` tool for images and video. */
    media: boolean;
    /** 0 refreshes the catalog on every start; otherwise reuse it for this many hours. */
    modelSyncHours: number;
    /** Image, video and speech generation tools. */
    generation: boolean;
    /** Requested context window for the 1M models; 512K is MiniMax's recommendation. */
    context: ContextChoice;
    /** Defaults for the generation tools. */
    imageModel: ImageModel;
    imageSize: ImageSize;
    /** `auto` picks H3 when the Coding Plan quota reports an H3 bucket. */
    videoModel: VideoModel;
    videoResolution: VideoResolution;
    speechModel: SpeechModel;
};

export const DEFAULT_SETTINGS: MiniMaxSettings = {
    quota: { show: true, windows: 1, refreshMinutes: 5, bar: false },
    webSearch: true,
    media: true,
    modelSyncHours: 6,
    generation: true,
    context: "512k",
    imageModel: "MiniMax-H3-Image",
    imageSize: "auto",
    videoModel: "auto",
    videoResolution: "auto",
    speechModel: "speech-2.8-hd",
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

/** `1`, `2` or `"all"`; anything else falls back to the shortest window. */
export function footerWindows(value: unknown): FooterWindows {
    if (value === "all") return "all";
    if (value === 1 || value === "1") return 1;
    if (value === 2 || value === "2") return 2;
    return DEFAULT_SETTINGS.quota.windows;
}

export function normalizeSettings(raw: unknown): MiniMaxSettings {
    const value = record(raw);
    const quota = record(value.quota);
    return {
        quota: {
            show: booleanOr(quota.show, DEFAULT_SETTINGS.quota.show),
            windows: footerWindows(quota.windows),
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
        modelSyncHours: numberIn(
            value.modelSyncHours,
            DEFAULT_SETTINGS.modelSyncHours,
            0,
            720,
        ),
        generation: booleanOr(value.generation, DEFAULT_SETTINGS.generation),
        context: value.context === "1m" ? "1m" : "512k",
        imageModel: oneOf(
            value.imageModel,
            IMAGE_MODELS,
            DEFAULT_SETTINGS.imageModel,
        ),
        imageSize: oneOf(
            value.imageSize,
            IMAGE_SIZES,
            DEFAULT_SETTINGS.imageSize,
        ),
        videoModel: oneOf(
            value.videoModel,
            VIDEO_MODELS,
            DEFAULT_SETTINGS.videoModel,
        ),
        videoResolution: oneOf(
            value.videoResolution,
            VIDEO_RESOLUTIONS,
            DEFAULT_SETTINGS.videoResolution,
        ),
        speechModel: oneOf(
            value.speechModel,
            SPEECH_MODELS,
            DEFAULT_SETTINGS.speechModel,
        ),
    };
}

function oneOf<T extends string>(
    value: unknown,
    allowed: readonly T[],
    fallback: T,
): T {
    return typeof value === "string" &&
        (allowed as readonly string[]).includes(value)
        ? (value as T)
        : fallback;
}

export function loadSettings(): MiniMaxSettings {
    try {
        return normalizeSettings(
            JSON.parse(readFileSync(settingsPath(), "utf8")),
        );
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
