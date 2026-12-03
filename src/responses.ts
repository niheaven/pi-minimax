// The stock OpenAI Responses implementation, with MiniMax's web_search tool
// added to every request and provider citations copied into the final text.
// Both switches are read per request, so settings apply without a restart.

import type { StreamOptions } from "@earendil-works/pi-ai";
import { openAIResponsesApi } from "@earendil-works/pi-ai/compat";
import {
    addWebSearch,
    createStreamAugmenter,
    type ResponsesPayload,
} from "./hosted.ts";

type PayloadHook = NonNullable<StreamOptions["onPayload"]>;
type StreamEventHook = NonNullable<StreamOptions["onProviderStreamEvent"]>;

function withMiniMaxOptions<T extends StreamOptions | undefined>(
    options: T,
    webSearchEnabled: () => boolean,
): T {
    const originalPayload = options?.onPayload;
    const onPayload: PayloadHook = async (payload, model) => {
        const injected =
            addWebSearch(
                payload as ResponsesPayload,
                webSearchEnabled(),
            ) ?? payload;
        const replaced = await originalPayload?.(injected, model);
        return replaced ?? injected;
    };

    const originalEvent = options?.onProviderStreamEvent;
    const augment = createStreamAugmenter();
    const onProviderStreamEvent: StreamEventHook = async (event, model) => {
        augment(event);
        await originalEvent?.(event, model);
    };

    return { ...options, onPayload, onProviderStreamEvent } as T;
}

export function createResponsesApi(webSearchEnabled: () => boolean) {
    const responses = openAIResponsesApi();
    return {
        streamSimple: (
            model: Parameters<typeof responses.streamSimple>[0],
            context: Parameters<typeof responses.streamSimple>[1],
            options?: StreamOptions,
        ) =>
            responses.streamSimple(
                model,
                context,
                withMiniMaxOptions(options, webSearchEnabled),
            ),
    };
}