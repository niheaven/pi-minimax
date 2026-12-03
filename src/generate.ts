// Image, video and speech generation. Image generation is synchronous; video is
// an async task polled here; speech is the sync T2A endpoint and the ASR endpoint.

import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { agentDir } from "./config.ts";
import { asObject, asString } from "./json.ts";

const REQUEST_TIMEOUT_MS = 600_000;
const POLL_INTERVAL_MS = 10_000;
const POLL_TIMEOUT_MS = 600_000;

const IMAGE_MIMES: Record<string, string> = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    webp: "image/webp",
    heic: "image/heic",
    heif: "image/heif",
};
const AUDIO_EXTS: Record<string, string> = {
    mp3: "mp3",
    pcm: "pcm",
    flac: "flac",
    wav: "wav",
    pcmu_raw: "pcmu",
    pcmu_wav: "wav",
    opus: "opus",
};

export type JsonRecord = Record<string, unknown>;

export function mediaDir(): string {
    return join(agentDir(), "minimax-media");
}

const asRecord = asObject;

export function httpError(status: number, body: string): Error {
    try {
        const payload = asRecord(JSON.parse(body));
        const error = asRecord(payload?.error);
        const base = asRecord(payload?.base_resp);
        const detail =
            asString(error?.message) ?? asString(base?.status_msg) ?? body;
        return new Error(
            `MiniMax HTTP ${status}: ${String(detail).slice(0, 400)}`,
        );
    } catch {
        return new Error(`MiniMax HTTP ${status}: ${body.slice(0, 400)}`);
    }
}

function checkBase(payload: JsonRecord): void {
    const base = asRecord(payload.base_resp);
    if (!base) return;
    if (base.status_code !== 0) {
        throw new Error(
            `MiniMax ${String(base.status_code)}: ${asString(base.status_msg) ?? "unknown"}`,
        );
    }
}

function timeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
    const deadline = AbortSignal.timeout(ms);
    return signal ? AbortSignal.any([signal, deadline]) : deadline;
}

async function postJson(
    url: string,
    apiKey: string,
    body: unknown,
    signal: AbortSignal | undefined,
): Promise<JsonRecord> {
    const response = await fetch(url, {
        method: "POST",
        headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
        },
        body: JSON.stringify(body),
        signal: timeout(signal, REQUEST_TIMEOUT_MS),
    });
    const raw = await response.text();
    if (!response.ok) throw httpError(response.status, raw);
    const payload = asRecord(raw ? JSON.parse(raw) : {});
    if (!payload) throw new Error("MiniMax returned no JSON");
    checkBase(payload);
    return payload;
}

async function getJson(
    url: string,
    apiKey: string,
    signal: AbortSignal | undefined,
    timeoutMs = 30_000,
): Promise<JsonRecord> {
    const response = await fetch(url, {
        headers: { authorization: `Bearer ${apiKey}` },
        signal: timeout(signal, timeoutMs),
    });
    const raw = await response.text();
    if (!response.ok) throw httpError(response.status, raw);
    const payload = asRecord(raw ? JSON.parse(raw) : {});
    if (!payload) throw new Error("MiniMax returned no JSON");
    checkBase(payload);
    return payload;
}

async function download(
    url: string,
    signal?: AbortSignal,
): Promise<Uint8Array> {
    const response = await fetch(url, {
        signal: timeout(signal, REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
        throw new Error(`Download failed with HTTP ${response.status}`);
    }
    return new Uint8Array(await response.arrayBuffer());
}

async function save(
    data: Uint8Array,
    extension: string,
    stem: string,
): Promise<string> {
    await mkdir(mediaDir(), { recursive: true });
    const path = join(
        mediaDir(),
        `${stem}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`,
    );
    await writeFile(path, data);
    return path;
}

async function dataUri(path: string): Promise<string> {
    if (/^https?:\/\//i.test(path)) return path;
    const extension = extname(path).slice(1).toLowerCase();
    const mime = IMAGE_MIMES[extension];
    if (!mime)
        throw new Error(`Unsupported image type: .${extension || "(none)"}`);
    const bytes = await readFile(path);
    if (bytes.byteLength > 64 * 1024 * 1024) {
        throw new Error(
            `Reference image is ${bytes.byteLength} bytes; the limit is 64 MiB.`,
        );
    }
    return `data:${mime};base64,${bytes.toString("base64")}`;
}

// ── Image generation ────────────────────────────────────────────────

export type ImageRequest = {
    rootUrl: string;
    apiKey: string;
    prompt: string;
    model?: string;
    size?: string;
    aspectRatio?: string;
    area?: "1K" | "2K" | "4K";
    n?: number;
    /** Local paths or http(s) URLs; supplying one switches to /v1/images/edits. */
    images?: string[];
    disablePromptEnhanced?: boolean;
    signal?: AbortSignal;
};

export type ImageResult = {
    paths: string[];
    failed: { index: number; message: string }[];
    model: string;
};

export function imageBody(req: ImageRequest): JsonRecord {
    const body: JsonRecord = {
        model: req.model ?? "MiniMax-H3-Image",
        prompt: req.prompt,
        n: req.n ?? 1,
        response_format: "url",
    };
    if (req.size && req.size !== "auto") body.size = req.size;
    else {
        if (req.aspectRatio) body.aspect_ratio = req.aspectRatio;
        if (req.area) body.area = req.area;
    }
    if (req.disablePromptEnhanced) body.disable_prompt_enhanced = true;
    return body;
}

export async function generateImages(req: ImageRequest): Promise<ImageResult> {
    const body = imageBody(req);
    const editing = (req.images?.length ?? 0) > 0;
    if (editing) {
        body.images = await Promise.all(
            (req.images ?? []).map(async (path) => ({
                image_url: await dataUri(path),
            })),
        );
    }
    const payload = await postJson(
        `${req.rootUrl}${editing ? "/v1/images/edits" : "/v1/images/generations"}`,
        req.apiKey,
        body,
        req.signal,
    );

    const format = asString(payload.output_format);
    const extension = format === "jpeg" || !format ? "jpg" : format;
    const paths: string[] = [];
    const failed: { index: number; message: string }[] = [];
    const data = Array.isArray(payload.data) ? payload.data : [];
    for (const [index, item] of data.entries()) {
        const entry = asRecord(item);
        const url = asString(entry?.url);
        if (!url) {
            const error = asRecord(entry?.error);
            failed.push({
                index,
                message: asString(error?.message) ?? "generation failed",
            });
            continue;
        }
        paths.push(
            await save(await download(url, req.signal), extension, "image"),
        );
    }
    if (paths.length === 0) {
        throw new Error(
            failed.length > 0
                ? `MiniMax generated no images: ${failed.map((item) => item.message).join("; ")}`
                : "MiniMax returned no images",
        );
    }
    return {
        paths,
        failed,
        model: asString(payload.model) ?? String(body.model),
    };
}

// ── Video generation ────────────────────────────────────────────────

export type VideoRequest = {
    rootUrl: string;
    apiKey: string;
    prompt: string;
    model?: string;
    duration?: number;
    resolution?: string;
    ratio?: string;
    firstFrame?: string;
    lastFrame?: string;
    generateAudio?: boolean;
    signal?: AbortSignal;
};

export type VideoResult = {
    path: string;
    model: string;
    taskId: string;
};

/** H3 uses the v2 multimodal content wire; Hailuo/T2V use the v1 prompt wire. */
export function isH3(model: string): boolean {
    return model === "MiniMax-H3";
}

/** A quota bucket named `h3`/`video_h3` means the plan includes H3 video. */
export function isH3QuotaModel(name: string): boolean {
    return /^(?:video[-_ ]?)?(?:minimax[-_ ]?)?h3(?:[-_ ]?video)?$/i.test(
        name.trim(),
    );
}

export function h3Body(req: VideoRequest): JsonRecord {
    const model = req.model ?? "MiniMax-H3";
    const duration = req.duration ?? 6;
    if (duration < 4 || duration > 15) {
        throw new Error(
            "MiniMax-H3 duration must be between 4 and 15 seconds.",
        );
    }
    const resolution = req.resolution ?? "768P";
    if (resolution !== "768P" && resolution !== "2K") {
        throw new Error("MiniMax-H3 resolution must be 768P or 2K.");
    }
    const content: JsonRecord[] = [{ type: "text", text: req.prompt }];
    if (req.firstFrame) {
        content.push({
            type: "image_url",
            image_url: { url: req.firstFrame },
            role: "first_frame",
        });
    }
    if (req.lastFrame) {
        content.push({
            type: "image_url",
            image_url: { url: req.lastFrame },
            role: "last_frame",
        });
    }
    const body: JsonRecord = {
        model,
        content,
        duration,
        resolution,
        generate_audio: req.generateAudio ?? true,
    };
    // Text-to-video requires an explicit ratio; image-to-video takes it from the frame.
    if (!req.firstFrame && !req.lastFrame) body.ratio = req.ratio ?? "16:9";
    return body;
}

export function hailuoBody(req: VideoRequest): JsonRecord {
    const model = req.model ?? "MiniMax-Hailuo-2.3";
    const duration = req.duration ?? 6;
    const resolution = req.resolution ?? "768P";
    if (duration !== 6 && duration !== 10) {
        throw new Error(`${model} duration must be 6 or 10 seconds.`);
    }
    if (duration === 10 && resolution === "1080P") {
        throw new Error(`${model} supports 1080P only at 6 seconds.`);
    }
    const body: JsonRecord = {
        model,
        prompt: req.prompt,
        duration,
        resolution,
    };
    if (req.firstFrame) body.first_frame_image = req.firstFrame;
    if (req.lastFrame) body.last_frame_image = req.lastFrame;
    return body;
}

async function waitForVideo(
    query: () => Promise<{ done: true; url: string } | { done: false }>,
    signal?: AbortSignal,
): Promise<string> {
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    while (Date.now() < deadline) {
        signal?.throwIfAborted();
        const state = await query();
        if (state.done) return state.url;
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
    throw new Error(
        `Video task did not finish within ${POLL_TIMEOUT_MS / 60_000} minutes.`,
    );
}

async function generateH3(req: VideoRequest): Promise<VideoResult> {
    const model = req.model ?? "MiniMax-H3";
    const body = h3Body(req);
    for (const path of [req.firstFrame, req.lastFrame]) {
        if (path && body.content) {
            const part = (body.content as JsonRecord[]).find(
                (item) => asRecord(item.image_url)?.url === path,
            );
            if (part) {
                (part.image_url as JsonRecord).url = await dataUri(path);
            }
        }
    }
    const payload = await postJson(
        `${req.rootUrl}/v2/video_generation`,
        req.apiKey,
        body,
        req.signal,
    );
    const taskId = asString(payload.task_id);
    if (!taskId) throw new Error("MiniMax returned no task_id");

    const url = await waitForVideo(async () => {
        const status = await getJson(
            `${req.rootUrl}/v2/query/video_generation/${taskId}`,
            req.apiKey,
            req.signal,
        );
        const task = asRecord(status.task);
        const state = asString(task?.status);
        if (state === "succeeded") {
            const content = asRecord(task?.content);
            const downloadUrl = asString(content?.url);
            if (!downloadUrl)
                throw new Error("Video task succeeded without a URL");
            return { done: true, url: downloadUrl };
        }
        if (state === "failed" || state === "cancelled") {
            const error = asRecord(task?.error);
            throw new Error(
                `Video task ${state}: ${asString(error?.message) ?? "unknown"}`,
            );
        }
        return { done: false };
    }, req.signal);

    return {
        path: await save(await download(url, req.signal), "mp4", "video"),
        model,
        taskId,
    };
}

async function generateHailuo(req: VideoRequest): Promise<VideoResult> {
    const model = req.model ?? "MiniMax-Hailuo-2.3";
    const body = hailuoBody(req);
    if (req.firstFrame) body.first_frame_image = await dataUri(req.firstFrame);
    if (req.lastFrame) body.last_frame_image = await dataUri(req.lastFrame);
    const payload = await postJson(
        `${req.rootUrl}/v1/video_generation`,
        req.apiKey,
        body,
        req.signal,
    );
    const taskId = asString(payload.task_id);
    if (!taskId) throw new Error("MiniMax returned no task_id");

    const url = await waitForVideo(async () => {
        const status = await getJson(
            `${req.rootUrl}/v1/query/video_generation?task_id=${encodeURIComponent(taskId)}`,
            req.apiKey,
            req.signal,
        );
        const state = asString(status.status);
        if (state === "Success") {
            const fileId = asString(status.file_id);
            if (!fileId)
                throw new Error("Video task succeeded without a file_id");
            const info = await getJson(
                `${req.rootUrl}/v1/files/retrieve?file_id=${encodeURIComponent(fileId)}`,
                req.apiKey,
                req.signal,
            );
            const downloadUrl = asString(asRecord(info.file)?.download_url);
            if (!downloadUrl)
                throw new Error("MiniMax returned no download_url");
            return { done: true, url: downloadUrl };
        }
        if (state === "Fail") {
            throw new Error("Video task failed");
        }
        return { done: false };
    }, req.signal);

    return {
        path: await save(await download(url, req.signal), "mp4", "video"),
        model,
        taskId,
    };
}

export async function generateVideo(req: VideoRequest): Promise<VideoResult> {
    // The Token Plan ships Hailuo 2.3; H3 needs the video add-on.
    const model = req.model ?? "MiniMax-Hailuo-2.3";
    return isH3(model)
        ? generateH3({ ...req, model })
        : generateHailuo({ ...req, model });
}

// ── Speech ─────────────────────────────────────────────────────────

export type SpeechRequest = {
    rootUrl: string;
    apiKey: string;
    text: string;
    voice?: string;
    model?: string;
    format?: "mp3" | "pcm" | "flac" | "wav" | "opus";
    sampleRate?: number;
    speed?: number;
    signal?: AbortSignal;
};

export type SpeechResult = {
    path: string;
    model: string;
    format: string;
};

export async function textToSpeech(req: SpeechRequest): Promise<SpeechResult> {
    const model = req.model ?? "speech-2.8-hd";
    const format = req.format ?? "mp3";
    const payload = await postJson(
        `${req.rootUrl}/v1/t2a_v2`,
        req.apiKey,
        {
            model,
            text: req.text,
            stream: false,
            voice_setting: {
                voice_id: req.voice ?? "male-qn-qingse",
                ...(req.speed === undefined ? {} : { speed: req.speed }),
            },
            audio_setting: {
                format,
                sample_rate: req.sampleRate ?? 32000,
            },
        },
        req.signal,
    );
    const hex = asString(asRecord(payload.data)?.audio);
    if (!hex) throw new Error("MiniMax returned no audio");
    const extension = AUDIO_EXTS[format] ?? "mp3";
    return {
        path: await save(Buffer.from(hex, "hex"), extension, "speech"),
        model,
        format,
    };
}

export type TranscribeRequest = {
    rootUrl: string;
    apiKey: string;
    path: string;
    language?: string;
    responseFormat?: "json" | "verbose_json" | "srt" | "vtt";
    signal?: AbortSignal;
};

export type TranscribeResult = {
    text: string;
    duration?: number;
    format: string;
};

export async function transcribe(
    req: TranscribeRequest,
): Promise<TranscribeResult> {
    const format = req.responseFormat ?? "json";
    const bytes = await readFile(req.path);
    const size = (await stat(req.path)).size;
    if (size > 50 * 1024 * 1024) {
        throw new Error(`Audio is ${size} bytes; the limit is 50 MB.`);
    }
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    const form = new FormData();
    form.append("model", "asr-1.0");
    form.append("file", new File([buffer], basename(req.path)));
    form.append("response_format", format);
    const headers: Record<string, string> = {
        authorization: `Bearer ${req.apiKey}`,
    };
    if (req.language) headers.language = req.language;
    const response = await fetch(`${req.rootUrl}/v1/speech_to_text`, {
        method: "POST",
        headers,
        body: form,
        signal: timeout(req.signal, REQUEST_TIMEOUT_MS),
    });
    const raw = await response.text();
    if (!response.ok) throw httpError(response.status, raw);
    if (format === "srt" || format === "vtt") {
        return { text: raw, format };
    }
    const payload = asRecord(raw ? JSON.parse(raw) : {});
    checkBase(payload ?? {});
    return {
        text: asString(payload?.text) ?? raw,
        duration:
            typeof payload?.duration === "number"
                ? payload.duration
                : undefined,
        format,
    };
}
