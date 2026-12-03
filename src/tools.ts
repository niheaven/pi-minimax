// Local tools. MiniMax's only documented media entry is understanding: the model
// reads an image or video on the Responses wire. The Files API stays internal;
// large videos are uploaded by `minimax_media` itself.

import type {
    ExtensionAPI,
    ExtensionToolContext,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { MiniMaxSettings } from "./config.ts";
import { describeMedia } from "./media.ts";

export type ToolHost = {
    getSettings(): MiniMaxSettings;
    /** Provider id that owns the current model, or the last MiniMax one used. */
    currentProvider(ctx: ExtensionToolContext): string;
    apiKey(ctx: ExtensionToolContext, provider: string): Promise<string | undefined>;
    rootUrl(provider: string): string;
};

const MEDIA_INPUT = Type.Object({
    path: Type.String({ description: "Local image or video file path" }),
    prompt: Type.String({
        description: "What to ask about the image or video",
    }),
    detail: Type.Optional(
        Type.Union([Type.Literal("low"), Type.Literal("default"), Type.Literal("high")], {
            description:
                "Understanding detail. low is cheapest: a few hundred tokens per image",
        }),
    ),
    fps: Type.Optional(
        Type.Number({
            description: "Video frame sampling rate, 0.2 to 5, default 2",
            minimum: 0.2,
            maximum: 5,
        }),
    ),
    maxLongSidePixel: Type.Optional(
        Type.Integer({
            description: "Longest side of a video frame in pixels",
            minimum: 1,
        }),
    ),
    model: Type.Optional(
        Type.String({ description: "Model (default MiniMax-M4)" }),
    ),
});

const MEDIA_DESCRIPTION =
    "Ask MiniMax about a local image or video: it reads JPEG, PNG, GIF, WEBP, MP4, AVI, MOV and MKV and answers the prompt. Use it when the file is on disk and the question is about what it shows. Videos over 45 MB are uploaded through the Files API first. Image cost depends on detail: low is a few hundred tokens, default 1k-3k, high up to about 15k.";

function toolError(message: string) {
    return {
        content: [{ type: "text" as const, text: message }],
        details: {},
        isError: true,
    };
}

export function registerTools(pi: ExtensionAPI, host: ToolHost): void {
    pi.registerTool({
        name: "minimax_media",
        label: "MiniMax Media",
        description: MEDIA_DESCRIPTION,
        promptSnippet: "Describe a local image or video with MiniMax",
        parameters: MEDIA_INPUT,
        async execute(_toolCallId, params, signal, _onUpdate, ctx) {
            if (!host.getSettings().media) {
                return toolError("minimax_media is disabled in /minimax-settings.");
            }
            const provider = host.currentProvider(ctx);
            const apiKey = await host.apiKey(ctx, provider);
            if (!apiKey) {
                return toolError(
                    "No MiniMax credential. Run /login minimax or /login minimax-cn.",
                );
            }
            try {
                const result = await describeMedia({
                    rootUrl: host.rootUrl(provider),
                    apiKey,
                    path: params.path,
                    prompt: params.prompt,
                    detail: params.detail,
                    fps: params.fps,
                    maxLongSidePixel: params.maxLongSidePixel,
                    model: params.model,
                    signal,
                });
                return {
                    content: [{ type: "text" as const, text: result.text }],
                    details: {
                        model: result.model,
                        bytes: result.bytes,
                        uploaded: result.uploaded,
                    },
                };
            } catch (error) {
                return toolError(
                    `minimax_media failed: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                );
            }
        },
    });
}