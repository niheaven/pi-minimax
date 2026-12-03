import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
    DEFAULT_SETTINGS,
    IMAGE_MODELS,
    IMAGE_SIZES,
    type MiniMaxSettings,
    SPEECH_MODELS,
    VIDEO_MODELS,
    VIDEO_RESOLUTIONS,
} from "./config.ts";

export type SettingsHost = {
    providerId: string;
    getSettings(): MiniMaxSettings;
    persistSettings(): void;
    updateStatus(ctx: ExtensionCommandContext, force?: boolean): Promise<void>;
    modelCount(): number;
    /** Re-register the providers so a catalog change takes effect at once. */
    reregisterProviders(): void;
    /** Whether the plan's quota includes the H3 video bucket. */
    h3Available(ctx: ExtensionCommandContext): Promise<boolean>;
};

type MenuEntry = { label: string; edit(): Promise<boolean> };

async function editChoice(
    ctx: ExtensionCommandContext,
    title: string,
    options: string[],
    apply: (value: string) => void,
): Promise<boolean> {
    const next = await ctx.ui.select(title, options);
    if (!next) return false;
    apply(next);
    return true;
}

function menuEntries(
    ctx: ExtensionCommandContext,
    host: SettingsHost,
    settings: MiniMaxSettings,
): MenuEntry[] {
    const syncLabels = [
        "every startup",
        "every 6h",
        "every 12h",
        "every 24h",
        "every 7 days",
    ];
    const syncHours = [0, 6, 12, 24, 168];
    return [
        {
            label: `Quota footer: ${settings.quota.show ? "shown" : "hidden"}`,
            edit: () =>
                editChoice(
                    ctx,
                    "Quota footer",
                    ["shown", "hidden"],
                    (value) => {
                        settings.quota.show = value === "shown";
                    },
                ),
        },
        {
            label: `Quota footer windows: ${settings.quota.windows}`,
            edit: () =>
                editChoice(
                    ctx,
                    "Quota footer windows",
                    ["1", "2", "all"],
                    (value) => {
                        settings.quota.windows =
                            value === "all" ? "all" : (Number(value) as 1 | 2);
                    },
                ),
        },
        {
            label: `Quota cache TTL: ${settings.quota.refreshMinutes} min`,
            edit: () =>
                editChoice(
                    ctx,
                    "Quota cache TTL",
                    ["1", "5", "15", "30", "60"],
                    (value) => {
                        settings.quota.refreshMinutes = Number(value);
                    },
                ),
        },
        {
            label: `Quota bar: ${settings.quota.bar ? "on" : "off"}`,
            edit: () =>
                editChoice(ctx, "Quota bar", ["on", "off"], (value) => {
                    settings.quota.bar = value === "on";
                }),
        },
        {
            label: `Web search tool: ${settings.webSearch ? "on" : "off"}`,
            edit: () =>
                editChoice(ctx, "Web search tool", ["on", "off"], (value) => {
                    settings.webSearch = value === "on";
                }),
        },
        {
            label: `Media tool: ${settings.media ? "on" : "off"}`,
            edit: () =>
                editChoice(ctx, "Media tool", ["on", "off"], (value) => {
                    settings.media = value === "on";
                }),
        },
        {
            label: `Generation tools: ${settings.generation ? "on" : "off"}`,
            edit: () =>
                editChoice(ctx, "Generation tools", ["on", "off"], (value) => {
                    settings.generation = value === "on";
                }),
        },
        {
            label: `Image model: ${settings.imageModel}`,
            edit: () =>
                editChoice(ctx, "Image model", [...IMAGE_MODELS], (value) => {
                    settings.imageModel =
                        value as MiniMaxSettings["imageModel"];
                }),
        },
        {
            label: `Image size: ${settings.imageSize}`,
            edit: () =>
                editChoice(ctx, "Image size", [...IMAGE_SIZES], (value) => {
                    settings.imageSize = value as MiniMaxSettings["imageSize"];
                }),
        },
        {
            label: `Video model: ${settings.videoModel}`,
            edit: async () => {
                const picked = await ctx.ui.select("Video model", [
                    ...VIDEO_MODELS,
                ]);
                if (!picked) return false;
                settings.videoModel = picked as MiniMaxSettings["videoModel"];
                if (
                    settings.videoModel === "MiniMax-H3" &&
                    !(await host.h3Available(ctx))
                ) {
                    ctx.ui.notify(
                        "This plan's quota has no H3 video bucket; H3 calls may return HTTP 402.",
                        "warning",
                    );
                }
                return true;
            },
        },
        {
            label: `Video resolution: ${settings.videoResolution}`,
            edit: () =>
                editChoice(
                    ctx,
                    "Video resolution",
                    [...VIDEO_RESOLUTIONS],
                    (value) => {
                        settings.videoResolution =
                            value as MiniMaxSettings["videoResolution"];
                    },
                ),
        },
        {
            label: `Speech model: ${settings.speechModel}`,
            edit: () =>
                editChoice(ctx, "Speech model", [...SPEECH_MODELS], (value) => {
                    settings.speechModel =
                        value as MiniMaxSettings["speechModel"];
                }),
        },
        {
            label: `Model sync: ${settings.modelSyncHours === 0 ? "every startup" : `every ${settings.modelSyncHours}h`}`,
            edit: () =>
                editChoice(ctx, "Model sync", syncLabels, (value) => {
                    const index = syncLabels.indexOf(value);
                    if (index >= 0) settings.modelSyncHours = syncHours[index];
                }),
        },
        {
            label: `Context window: ${settings.context === "1m" ? "1M" : "512K"}`,
            edit: async () => {
                settings.context = settings.context === "1m" ? "512k" : "1m";
                host.reregisterProviders();
                return true;
            },
        },
    ];
}

async function syncModels(
    ctx: ExtensionCommandContext,
    host: SettingsHost,
): Promise<void> {
    try {
        await ctx.modelRegistry.refresh({
            force: true,
            providers: [host.providerId],
        });
        ctx.ui.notify(
            `MiniMax models refreshed (${host.modelCount()})`,
            "info",
        );
    } catch (error) {
        ctx.ui.notify(
            `Model refresh failed: ${error instanceof Error ? error.message : String(error)}`,
            "error",
        );
    }
    void host.updateStatus(ctx, true);
}

function resetDefaults(settings: MiniMaxSettings): void {
    Object.assign(settings, DEFAULT_SETTINGS, {
        quota: { ...DEFAULT_SETTINGS.quota },
    });
}

export async function settingsMenu(
    ctx: ExtensionCommandContext,
    host: SettingsHost,
): Promise<void> {
    const settings = host.getSettings();
    for (;;) {
        const entries = menuEntries(ctx, host, settings);
        const choice = await ctx.ui.select("MiniMax settings", [
            ...entries.map((entry) => entry.label),
            "Sync models now",
            "Reset defaults",
            "Close",
        ]);
        if (!choice || choice === "Close") return;
        if (choice === "Sync models now") {
            await syncModels(ctx, host);
            continue;
        }
        if (choice === "Reset defaults") {
            resetDefaults(settings);
            host.persistSettings();
            host.reregisterProviders();
            ctx.ui.notify("MiniMax settings reset", "info");
            void host.updateStatus(ctx, true);
            continue;
        }

        const entry = entries.find((item) => item.label === choice);
        if (!entry || !(await entry.edit())) continue;

        host.persistSettings();
        if (choice.startsWith("Quota")) {
            void host.updateStatus(ctx, true);
        }
        ctx.ui.notify("MiniMax settings saved", "info");
    }
}
