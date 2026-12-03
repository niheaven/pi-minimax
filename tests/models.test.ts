import assert from "node:assert/strict";
import { test } from "node:test";
import { buildModels, contextWindowFor, mergeCatalog } from "../src/models.ts";
import { PROVIDERS } from "../src/providers.ts";

const international = PROVIDERS[0];
const china = PROVIDERS[1];

test("only the current lineup is registered", () => {
    const ids = buildModels(international).map((model) => model.id);
    assert.deepEqual(ids, ["MiniMax-M4", "MiniMax-M3.1-Flash", "MiniMax-M3"]);
});

test("M4 uses the Responses wire and cannot switch thinking off", () => {
    const m4 = buildModels(international).find(
        (model) => model.id === "MiniMax-M4",
    );
    assert.ok(m4);
    assert.equal(m4.api, "openai-responses");
    assert.equal(m4.reasoning, true);
    assert.equal(m4.thinkingLevelMap?.off, null);
    assert.equal(m4.thinkingLevelMap?.max, "max");
    assert.equal(m4.contextWindow, 512_000);
    assert.equal(m4.maxTokens, 262_144);
});

test("M3 can switch thinking off with effort none", () => {
    const m3 = buildModels(international).find(
        (model) => model.id === "MiniMax-M3",
    );
    assert.ok(m3);
    assert.equal(m3.thinkingLevelMap?.off, "none");
});

test("the context setting switches between 512K and 1M", () => {
    const at512 = buildModels(international, "512k");
    const at1m = buildModels(international, "1m");
    assert.equal(at512[0]?.contextWindow, 512_000);
    assert.equal(at1m[0]?.contextWindow, 1_000_000);
    assert.equal(contextWindowFor(1_000_000, "1m"), 1_000_000);
});

test("each region points at its own /v1 Responses endpoint", () => {
    const [intl] = buildModels(international);
    const [cn] = buildModels(china);
    assert.equal(intl.baseUrl, "https://api.minimax.io/v1");
    assert.equal(cn.baseUrl, "https://api.minimax.cn/v1");
});

test("retired and non-chat ids in the live list are ignored", () => {
    const models = mergeCatalog(
        [
            "MiniMax-M4",
            "MiniMax-M2",
            "MiniMax-M2.5",
            "speech-2.6",
            "MiniMax-M3",
        ],
        international,
    );
    assert.deepEqual(
        models.map((model) => model.id),
        ["MiniMax-M4", "MiniMax-M3"],
    );
});

test("an unusable live list falls back to the static table", () => {
    assert.equal(mergeCatalog([], international).length, 3);
    assert.equal(mergeCatalog(["unknown-model"], international).length, 3);
});
