import assert from "node:assert/strict";
import { test } from "node:test";
import {
    addWebSearch,
    createStreamAugmenter,
} from "../src/hosted.ts";

test("web_search is appended once and kept when already declared", () => {
    const first = addWebSearch({ tools: [{ type: "function", name: "bash" }] }, true);
    assert.deepEqual(
        (first?.tools as { type: string }[]).map((tool) => tool.type),
        ["function", "web_search"],
    );

    const already = addWebSearch({ tools: [{ type: "web_search" }] }, true);
    assert.equal((already?.tools as unknown[]).length, 1);

    const off = addWebSearch({ tools: [] }, false);
    assert.deepEqual(off?.tools, []);
});

test("annotations are appended to the finished message text once", () => {
    const augment = createStreamAugmenter();
    const message = {
        type: "message",
        content: [
            {
                type: "output_text",
                text: "answer",
                annotations: [
                    { type: "url_citation", title: "Source A", url: "https://a.example/x" },
                    { type: "url_citation", title: "Source A again", url: "https://a.example/x" },
                ],
            },
        ],
    };
    augment({ type: "response.output_item.done", item: message });
    const text = (message.content[0] as { text: string }).text;
    assert.match(text, /Sources:/);
    assert.equal(text.match(/a\.example/g)?.length, 1);
});

test("web_search_call sources are collected before the message closes", () => {
    const augment = createStreamAugmenter();
    augment({
        type: "response.output_item.done",
        item: {
            type: "web_search_call",
            action: { sources: [{ title: "B", url: "https://b.example" }] },
        },
    });
    const message = {
        type: "message",
        content: [{ type: "output_text", text: "answer" }],
    };
    augment({ type: "response.output_item.done", item: message });
    assert.match((message.content[0] as { text: string }).text, /b\.example/);
});