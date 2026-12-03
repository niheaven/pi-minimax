// Image and video understanding on the Responses API. Inline base64 covers
// images up to 10 MB and videos up to 50 MB; a larger video goes through the
// Files API first and is referenced as `mm_file://{file_id}` (512 MB, 7 days).

import { readFile, stat } from "node:fs/promises";
import { basename, extname } from "node:path";

const VIDEO_MIMES: Record<string, string> = {
    mp4: "video/mp4",
    avi: "video/x-msvideo",
    mov: "video/quicktime",
    mkv: "video/x-matroska",
};
const IMAGE_MIMES: Record<string, string> = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    webp: "image/webp",
};

const INLINE_VIDEO_LIMIT = 45 * 1024 * 1024;
const INLINE_IMAGE_LIMIT = 10 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 300_000;

export type MediaRequest = {
    rootUrl: string;
    apiKey: string;
    path: string;
    prompt: string;
    detail?: "low" | "default" | "high";
    fps?: number;
    maxLongSidePixel?: number;
    model?: string;
    signal?: AbortSignal;
};

export type MediaResult = {
    text: string;
    model?: string;
    bytes: number;
    uploaded: boolean;
};

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
    return value && typeof value === "object" && !Array.isArray(value)
        ? (value as JsonRecord)
        : undefined;
}

function asString(value: unknown): string | undefined {
    return typeof value === "string" ? value : undefined;
}

function apiError(status: number, body: string): Error {
    try {
        const payload = asRecord(JSON.parse(body));
        const error = asRecord(payload?.error);
        const base = asRecord(payload?.base_resp);
        const detail =
            asString(error?.message) ??
            asString(base?.status_msg) ??
            body;
        return new Error(`MiniMax HTTP ${status}: ${String(detail).slice(0, 300)}`);
    } catch {
        return new Error(`MiniMax HTTP ${status}: ${body.slice(0, 300)}`);
    }
}

function checkBase(payload: JsonRecord): void {
    const base = asRecord(payload.base_resp);
    if (!base) return;
    const code = base.status_code;
    if (code !== 0) {
        throw new Error(
            `MiniMax ${String(code)}: ${asString(base.status_msg) ?? "unknown"}`,
        );
    }
}

async function uploadVideo(
    rootUrl: string,
    apiKey: string,
    bytes: Uint8Array,
    filename: string,
    signal: AbortSignal | undefined,
): Promise<string> {
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    const form = new FormData();
    form.append("purpose", "video_understanding");
    form.append("file", new File([buffer], filename));
    // A large upload needs more than a fixed timeout; the link moves ~400 KB/s.
    const uploadTimeout = AbortSignal.timeout(
        Math.max(180_000, Math.ceil(bytes.byteLength / 200_000) * 1000),
    );
    const response = await fetch(`${rootUrl}/v1/files/upload`, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}` },
        body: form,
        signal: signal
            ? AbortSignal.any([signal, uploadTimeout])
            : uploadTimeout,
    });
    const raw = await response.text();
    if (!response.ok) throw apiError(response.status, raw);
    const payload = asRecord(raw ? JSON.parse(raw) : {});
    if (!payload) throw new Error("MiniMax Files API returned no JSON");
    checkBase(payload);
    const fileId = asRecord(payload.file)?.file_id;
    if (typeof fileId !== "string" && typeof fileId !== "number") {
        throw new Error("MiniMax Files API returned no file_id");
    }
    return `mm_file://${fileId}`;
}

function outputText(payload: JsonRecord): string {
    const output = Array.isArray(payload.output) ? payload.output : [];
    const text = output
        .map(asRecord)
        .filter((item) => item?.type === "message")
        .flatMap((item) =>
            Array.isArray(item?.content) ? item.content : [],
        )
        .map((part) => asString(asRecord(part)?.text) ?? "")
        .join("");
    if (text) return text;
    return asString(payload.output_text) ?? "";
}

export async function describeMedia(req: MediaRequest): Promise<MediaResult> {
    const extension = extname(req.path).slice(1).toLowerCase();
    const mime = VIDEO_MIMES[extension] ?? IMAGE_MIMES[extension];
    if (!mime) {
        throw new Error(
            `Unsupported file type: .${extension || "(none)"} (images: jpg/png/gif/webp, videos: mp4/avi/mov/mkv)`,
        );
    }

    const video = mime.startsWith("video/");
    const bytes = await stat(req.path);
    if (!video && bytes.size > INLINE_IMAGE_LIMIT) {
        throw new Error(
            `Image is ${bytes.size} bytes; the inline limit is ${INLINE_IMAGE_LIMIT}.`,
        );
    }

    // Read once: a large video is uploaded, not base64-encoded and discarded.
    let url: string;
    let uploaded = false;
    if (video && bytes.size > INLINE_VIDEO_LIMIT) {
        url = await uploadVideo(
            req.rootUrl,
            req.apiKey,
            await readFile(req.path),
            basename(req.path),
            req.signal,
        );
        uploaded = true;
    } else {
        url = `data:${mime};base64,${(await readFile(req.path)).toString("base64")}`;
    }

    const part = video
        ? {
              type: "input_video",
              video_url: {
                  url,
                  ...(req.fps === undefined ? {} : { fps: req.fps }),
                  ...(req.detail === undefined ? {} : { detail: req.detail }),
                  ...(req.maxLongSidePixel === undefined
                      ? {}
                      : { max_long_side_pixel: req.maxLongSidePixel }),
              },
          }
        : {
              type: "input_image",
              image_url: {
                  url,
                  ...(req.detail === undefined ? {} : { detail: req.detail }),
              },
          };

    const response = await fetch(`${req.rootUrl}/v1/responses`, {
        method: "POST",
        headers: {
            authorization: `Bearer ${req.apiKey}`,
            "content-type": "application/json",
        },
        body: JSON.stringify({
            model: req.model ?? "MiniMax-M4",
            input: [
                {
                    type: "message",
                    role: "user",
                    content: [
                        { type: "input_text", text: req.prompt },
                        part,
                    ],
                },
            ],
            stream: false,
            max_output_tokens: 8192,
            reasoning: { effort: "low" },
        }),
        signal: req.signal
            ? AbortSignal.any([
                  req.signal,
                  AbortSignal.timeout(REQUEST_TIMEOUT_MS),
              ])
            : AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const raw = await response.text();
    if (!response.ok) throw apiError(response.status, raw);
    const payload = asRecord(raw ? JSON.parse(raw) : {});
    if (!payload) throw new Error("MiniMax Responses API returned no JSON");
    checkBase(payload);
    const status = asString(payload.status);
    if (status === "failed") {
        const error = asRecord(payload.error);
        throw new Error(
            `MiniMax response failed: ${asString(error?.message) ?? "unknown"}`,
        );
    }

    return {
        text: outputText(payload) || JSON.stringify(payload.output ?? []).slice(0, 2000),
        model: asString(payload.model),
        bytes: bytes.size,
        uploaded,
    };
}