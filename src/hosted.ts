// Responses-side helpers: the only server tool MiniMax actually runs is
// `web_search` (its `code_interpreter` is never executed), and citations arrive
// as `content[].annotations`, which pi's parser does not read.

import { asObject, asString } from "./json.ts";

export type ResponsesPayload = Record<string, unknown> & {
    tools?: unknown[];
};

type StreamItem = {
    type?: unknown;
    content?: unknown;
    action?: unknown;
};

export type ProviderStreamEvent = {
    type?: unknown;
    item?: StreamItem;
};

export type ToolUsageRecord = {
    /** The model the counts belong to; a switch must not inherit them. */
    model: string;
    counts: Record<string, number>;
};

let lastToolUsage: ToolUsageRecord | undefined;

/** Hosted tool counts from the most recent response, for `/minimax-tokens`. */
export function toolUsage(): ToolUsageRecord | undefined {
    return lastToolUsage;
}

type Citation = { title: string; url: string };

const MAX_LINKS = 6;
const MAX_PER_HOST = 2;

const asRecord = asObject;

/** Function tools with the same name would be rejected as a duplicate. */
export function dedupeTools(payload: ResponsesPayload): ResponsesPayload {
    const tools = payload.tools;
    if (!Array.isArray(tools)) return payload;
    const seen = new Set<string>();
    const unique = tools.filter((tool) => {
        const name = (tool as { name?: unknown } | null)?.name;
        if (typeof name !== "string") return true;
        if (seen.has(name)) return false;
        seen.add(name);
        return true;
    });
    return unique.length === tools.length
        ? payload
        : { ...payload, tools: unique };
}

/**
 * Append MiniMax's server-side web_search unless the request already declares
 * it. web_search brings the server's own web_fetch, so a client tool of that
 * name becomes a duplicate the API rejects.
 */
export function addWebSearch(
    payload: ResponsesPayload | undefined,
    enabled: boolean,
): ResponsesPayload | undefined {
    if (!enabled || !payload) return payload;
    const tools = (Array.isArray(payload.tools) ? payload.tools : []).filter(
        (tool) => asString(asRecord(tool)?.name) !== "web_fetch",
    );
    const declared = tools.some(
        (tool) => asString(asRecord(tool)?.type) === "web_search",
    );
    if (declared) return { ...payload, tools };
    return { ...payload, tools: [...tools, { type: "web_search" }] };
}

function citationTitle(record: unknown, url: string): string {
    return (
        (asString(asRecord(record)?.title) ?? "")
            .replace(/\s+/g, " ")
            .replace(/[[\]]/g, "")
            .trim()
            .slice(0, 80) || url
    );
}

/** Sources live on `web_search_call.action.sources` and on message annotations. */
function collectCitations(item: StreamItem | undefined): Citation[] {
    const links: Citation[] = [];
    if (item?.type !== "web_search_call") return links;
    const sources = asRecord(item.action)?.sources;
    if (!Array.isArray(sources)) return links;
    for (const source of sources) {
        const url = asString(source) ?? asString(asRecord(source)?.url);
        if (url) links.push({ title: citationTitle(source, url), url });
    }
    return links;
}

function annotationCitations(item: StreamItem | undefined): Citation[] {
    const links: Citation[] = [];
    if (item?.type !== "message" || !Array.isArray(item.content)) return links;
    for (const part of item.content) {
        const annotations = asRecord(part)?.annotations;
        if (!Array.isArray(annotations)) continue;
        for (const annotation of annotations) {
            const url = asString(asRecord(annotation)?.url);
            if (url) links.push({ title: citationTitle(annotation, url), url });
        }
    }
    return links;
}

function appendSources(item: StreamItem | undefined, extra: Citation[]): void {
    if (item?.type !== "message" || !Array.isArray(item.content)) return;
    const seen = new Set<string>();
    const perHost = new Map<string, number>();
    const links: Citation[] = [];
    for (const link of [...extra, ...annotationCitations(item)]) {
        if (seen.has(link.url)) continue;
        let host: string;
        try {
            host = new URL(link.url).host;
        } catch {
            continue;
        }
        const used = perHost.get(host) ?? 0;
        if (used >= MAX_PER_HOST) continue;
        seen.add(link.url);
        perHost.set(host, used + 1);
        links.push(link);
        if (links.length >= MAX_LINKS) break;
    }
    if (links.length === 0) return;

    const target = item.content
        .toReversed()
        .map(asRecord)
        .find((part) => asString(part?.text) !== undefined);
    const text = asString(target?.text);
    if (!target || text === undefined || text.includes("\n---\nSources:")) {
        return;
    }
    target.text =
        `${text}\n\n---\nSources:\n` +
        links.map((link) => `- [${link.title}](<${link.url}>)`).join("\n");
}

/**
 * One augmenter per request: collect `web_search_call` sources while the stream
 * runs, then append them to the message item pi replaces the text with.
 */
export function createStreamAugmenter(
    modelId: string,
): (event: unknown) => void {
    const collected: Citation[] = [];
    let searches = 0;
    return (event: unknown): void => {
        const streamEvent = asRecord(event) as ProviderStreamEvent | undefined;
        const type = streamEvent?.type;
        if (type === "response.output_item.done") {
            const item = streamEvent?.item;
            if (item?.type === "web_search_call") {
                searches += 1;
                collected.push(...collectCitations(item));
                return;
            }
            appendSources(item, collected);
            return;
        }
        if (type === "response.completed" && searches > 0) {
            lastToolUsage = {
                model: modelId,
                counts: { web_search: searches },
            };
        }
    };
}
