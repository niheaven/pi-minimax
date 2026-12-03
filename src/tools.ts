// Local tools. Media understanding reads an existing image or video; the
// generation tools create images, video and speech. The Files API stays
// internal; oversized inputs are uploaded by the tools that need them.

import type {
    ExtensionAPI,
    ExtensionToolContext,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { MiniMaxSettings } from "./config.ts";
import {
    generateImages,
    generateVideo,
    textToSpeech,
    transcribe,
} from "./generate.ts";
import { describeMedia } from "./media.ts";

export type ToolHost = {
    getSettings(): MiniMaxSettings;
    /** Provider id that owns the current model, or the last MiniMax one used. */
    currentProvider(ctx: ExtensionToolContext): string;
    apiKey(
        ctx: ExtensionToolContext,
        provider: string,
    ): Promise<string | undefined>;
    rootUrl(provider: string): string;
    /** True when the Coding Plan quota reports an H3 video bucket. */
    h3Available(ctx: ExtensionToolContext): Promise<boolean>;
};

const MEDIA_INPUT = Type.Object({
    path: Type.String({ description: "Local image or video file path" }),
    prompt: Type.String({
        description: "What to ask about the image or video",
    }),
    detail: Type.Optional(
        Type.Union(
            [
                Type.Literal("low"),
                Type.Literal("default"),
                Type.Literal("high"),
            ],
            {
                description:
                    "Understanding detail. low is cheapest: a few hundred tokens per image",
            },
        ),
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

const IMAGE_INPUT = Type.Object({
    prompt: Type.String({ description: "What to generate or how to edit" }),
    model: Type.Optional(
        Type.String({
            description:
                "MiniMax-H3-Image (default) or MiniMax-H3-Image-Highspeed",
        }),
    ),
    size: Type.Optional(
        Type.String({
            description:
                'Exact "WxH" between 655360 and 20,000,000 pixels, or "auto"',
        }),
    ),
    aspectRatio: Type.Optional(
        Type.String({
            description: 'Aspect ratio such as "16:9", "1:1", "21:9"',
        }),
    ),
    area: Type.Optional(
        Type.Union(
            [Type.Literal("1K"), Type.Literal("2K"), Type.Literal("4K")],
            {
                description: "Target area when size is not exact (default 4K)",
            },
        ),
    ),
    n: Type.Optional(
        Type.Integer({
            description: "Images to generate (1-10, default 1)",
            minimum: 1,
            maximum: 10,
        }),
    ),
    images: Type.Optional(
        Type.Array(Type.String(), {
            description:
                "Reference images (local paths or http URLs) for an edit; 1-16",
        }),
    ),
    disablePromptEnhanced: Type.Optional(
        Type.Boolean({
            description:
                "Disable prompt enhancement; requires an exact size or aspect ratio",
        }),
    ),
});

const VIDEO_INPUT = Type.Object({
    prompt: Type.String({ description: "What the video should show" }),
    model: Type.Optional(
        Type.String({
            description:
                "MiniMax-Hailuo-2.3 (default, 6/10s) or MiniMax-H3 (4-15s, needs the video add-on)",
        }),
    ),
    duration: Type.Optional(
        Type.Integer({ description: "Seconds (H3 4-15; Hailuo 6 or 10)" }),
    ),
    resolution: Type.Optional(
        Type.String({
            description:
                "H3: 768P or 2K. Hailuo: 768P or 1080P (1080P only at 6s)",
        }),
    ),
    ratio: Type.Optional(
        Type.String({
            description:
                'H3 text-to-video aspect ratio such as "16:9"; ignored when a first frame is given',
        }),
    ),
    firstFrame: Type.Optional(
        Type.String({ description: "Local path or URL for the first frame" }),
    ),
    lastFrame: Type.Optional(
        Type.String({
            description: "Local path or URL for the last frame (H3 only)",
        }),
    ),
    generateAudio: Type.Optional(
        Type.Boolean({ description: "H3: include audio (default true)" }),
    ),
});

const SPEECH_INPUT = Type.Object({
    text: Type.String({
        description: "Text to speak (under 10000 characters)",
    }),
    voice: Type.Optional(
        Type.String({
            description: 'System voice id (default "male-qn-qingse")',
        }),
    ),
    model: Type.Optional(Type.String({ description: "Default speech-2.8-hd" })),
    format: Type.Optional(
        Type.Union(
            [
                Type.Literal("mp3"),
                Type.Literal("pcm"),
                Type.Literal("flac"),
                Type.Literal("wav"),
                Type.Literal("opus"),
            ],
            { description: "Audio format (default mp3)" },
        ),
    ),
    sampleRate: Type.Optional(Type.Integer({ description: "Default 32000" })),
    speed: Type.Optional(
        Type.Number({ description: "Speed 0.5-2, default 1" }),
    ),
});

const TRANSCRIBE_INPUT = Type.Object({
    path: Type.String({ description: "Local audio file path" }),
    language: Type.Optional(
        Type.String({
            description:
                'BCP-47 hint such as "zh", "en", "ja"; omit for mixed language',
        }),
    ),
    responseFormat: Type.Optional(
        Type.Union(
            [
                Type.Literal("json"),
                Type.Literal("verbose_json"),
                Type.Literal("srt"),
                Type.Literal("vtt"),
            ],
            { description: "Default json" },
        ),
    ),
});

function toolError(message: string) {
    return {
        content: [{ type: "text" as const, text: message }],
        details: {},
        isError: true,
    };
}

// pi-lens-ignore: high-complexity -- five tools are a flat registration table
export function registerTools(pi: ExtensionAPI, host: ToolHost): void {
    async function target(
        ctx: ExtensionToolContext,
    ): Promise<{ apiKey: string; rootUrl: string } | undefined> {
        const provider = host.currentProvider(ctx);
        const apiKey = await host.apiKey(ctx, provider);
        if (!apiKey) return undefined;
        return { apiKey, rootUrl: host.rootUrl(provider) };
    }

    function errorMessage(error: unknown): string {
        return error instanceof Error ? error.message : String(error);
    }

    pi.registerTool({
        name: "minimax_media",
        label: "MiniMax Media",
        description: MEDIA_DESCRIPTION,
        promptSnippet: "Describe a local image or video with MiniMax",
        parameters: MEDIA_INPUT,
        async execute(_toolCallId, params, signal, _onUpdate, ctx) {
            if (!host.getSettings().media) {
                return toolError(
                    "minimax_media is disabled in /minimax-settings.",
                );
            }
            const creds = await target(ctx);
            if (!creds) {
                return toolError(
                    "No MiniMax credential. Run /login minimax or /login minimax-cn.",
                );
            }
            try {
                const result = await describeMedia({
                    rootUrl: creds.rootUrl,
                    apiKey: creds.apiKey,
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
                    `minimax_media failed: ${errorMessage(error)}`,
                );
            }
        },
    });

    pi.registerTool({
        name: "minimax_image_generate",
        label: "MiniMax Image",
        description:
            "Generate or edit images with MiniMax-H3-Image. Returns the saved local file paths. Generation is synchronous and usually takes 10-60 seconds. Editing takes 1-16 reference images (local paths or URLs).",
        promptSnippet: "Generate or edit an image with MiniMax",
        parameters: IMAGE_INPUT,
        async execute(_toolCallId, params, signal, _onUpdate, ctx) {
            const settings = host.getSettings();
            if (!settings.generation) {
                return toolError(
                    "Generation tools are disabled in /minimax-settings.",
                );
            }
            const creds = await target(ctx);
            if (!creds) {
                return toolError(
                    "No MiniMax credential. Run /login minimax or /login minimax-cn.",
                );
            }
            try {
                const result = await generateImages({
                    rootUrl: creds.rootUrl,
                    apiKey: creds.apiKey,
                    prompt: params.prompt,
                    model: params.model ?? settings.imageModel,
                    size: params.size,
                    aspectRatio: params.aspectRatio,
                    area:
                        params.area ??
                        (settings.imageSize === "auto"
                            ? undefined
                            : settings.imageSize),
                    n: params.n,
                    images: params.images,
                    disablePromptEnhanced: params.disablePromptEnhanced,
                    signal,
                });
                const lines = [
                    `Generated ${result.paths.length} image(s) with ${result.model}:`,
                    ...result.paths.map((path) => `- ${path}`),
                    ...result.failed.map(
                        (item) =>
                            `- image ${item.index} failed: ${item.message}`,
                    ),
                ];
                return {
                    content: [
                        { type: "text" as const, text: lines.join("\n") },
                    ],
                    details: { paths: result.paths, failed: result.failed },
                };
            } catch (error) {
                return toolError(
                    `minimax_image_generate failed: ${errorMessage(error)}`,
                );
            }
        },
    });

    pi.registerTool({
        name: "minimax_video_generate",
        label: "MiniMax Video",
        description:
            "Generate a video with MiniMax-Hailuo-2.3 (6/10s, 768P/1080P) or MiniMax-H3 (4-15s, 768P/2K; needs the video add-on, otherwise HTTP 402). Optional first and last frames. The task is polled until it finishes and the saved local path is returned; a long generation can take several minutes.",
        promptSnippet: "Generate a video with MiniMax",
        parameters: VIDEO_INPUT,
        async execute(_toolCallId, params, signal, _onUpdate, ctx) {
            const settings = host.getSettings();
            if (!settings.generation) {
                return toolError(
                    "Generation tools are disabled in /minimax-settings.",
                );
            }
            const creds = await target(ctx);
            if (!creds) {
                return toolError(
                    "No MiniMax credential. Run /login minimax or /login minimax-cn.",
                );
            }
            try {
                const model =
                    params.model ??
                    (settings.videoModel === "auto"
                        ? (await host.h3Available(ctx))
                            ? "MiniMax-H3"
                            : "MiniMax-Hailuo-2.3"
                        : settings.videoModel);
                const result = await generateVideo({
                    rootUrl: creds.rootUrl,
                    apiKey: creds.apiKey,
                    prompt: params.prompt,
                    model,
                    duration: params.duration,
                    resolution:
                        params.resolution ??
                        (settings.videoResolution === "auto"
                            ? undefined
                            : settings.videoResolution),
                    ratio: params.ratio,
                    firstFrame: params.firstFrame,
                    lastFrame: params.lastFrame,
                    generateAudio: params.generateAudio,
                    signal,
                });
                return {
                    content: [
                        {
                            type: "text" as const,
                            text: `Generated video with ${result.model} (task ${result.taskId}):\n- ${result.path}`,
                        },
                    ],
                    details: { path: result.path, taskId: result.taskId },
                };
            } catch (error) {
                return toolError(
                    `minimax_video_generate failed: ${errorMessage(error)}`,
                );
            }
        },
    });

    pi.registerTool({
        name: "minimax_text_to_speech",
        label: "MiniMax TTS",
        description:
            "Synthesize speech with MiniMax T2A v2 and save the audio file. Returns the local path. Text must be under 10000 characters.",
        promptSnippet: "Synthesize speech with MiniMax",
        parameters: SPEECH_INPUT,
        async execute(_toolCallId, params, signal, _onUpdate, ctx) {
            const settings = host.getSettings();
            if (!settings.generation) {
                return toolError(
                    "Generation tools are disabled in /minimax-settings.",
                );
            }
            const creds = await target(ctx);
            if (!creds) {
                return toolError(
                    "No MiniMax credential. Run /login minimax or /login minimax-cn.",
                );
            }
            try {
                const result = await textToSpeech({
                    rootUrl: creds.rootUrl,
                    apiKey: creds.apiKey,
                    text: params.text,
                    voice: params.voice,
                    model: params.model ?? settings.speechModel,
                    format: params.format,
                    sampleRate: params.sampleRate,
                    speed: params.speed,
                    signal,
                });
                return {
                    content: [
                        {
                            type: "text" as const,
                            text: `Saved ${result.format} audio (${result.model}):\n- ${result.path}`,
                        },
                    ],
                    details: { path: result.path, model: result.model },
                };
            } catch (error) {
                return toolError(
                    `minimax_text_to_speech failed: ${errorMessage(error)}`,
                );
            }
        },
    });

    pi.registerTool({
        name: "minimax_speech_to_text",
        label: "MiniMax ASR",
        description:
            "Transcribe a local audio file with MiniMax asr-1.0. Supports json, verbose_json with speaker segments, srt and vtt.",
        promptSnippet: "Transcribe audio with MiniMax",
        parameters: TRANSCRIBE_INPUT,
        async execute(_toolCallId, params, signal, _onUpdate, ctx) {
            if (!host.getSettings().generation) {
                return toolError(
                    "Generation tools are disabled in /minimax-settings.",
                );
            }
            const creds = await target(ctx);
            if (!creds) {
                return toolError(
                    "No MiniMax credential. Run /login minimax or /login minimax-cn.",
                );
            }
            try {
                const result = await transcribe({
                    rootUrl: creds.rootUrl,
                    apiKey: creds.apiKey,
                    path: params.path,
                    language: params.language,
                    responseFormat: params.responseFormat,
                    signal,
                });
                return {
                    content: [{ type: "text" as const, text: result.text }],
                    details: {
                        format: result.format,
                        duration: result.duration,
                    },
                };
            } catch (error) {
                return toolError(
                    `minimax_speech_to_text failed: ${errorMessage(error)}`,
                );
            }
        },
    });
}
