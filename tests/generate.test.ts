import assert from "node:assert/strict";
import { test } from "node:test";
import {
    h3Body,
    hailuoBody,
    imageBody,
    isH3,
    isH3QuotaModel,
} from "../src/generate.ts";

test("image body uses either exact size or aspect/area, never both", () => {
    const exact = imageBody({
        rootUrl: "",
        apiKey: "",
        prompt: "x",
        size: "1024x1024",
    });
    assert.equal(exact.size, "1024x1024");
    assert.equal(exact.aspect_ratio, undefined);

    const composed = imageBody({
        rootUrl: "",
        apiKey: "",
        prompt: "x",
        size: "auto",
        aspectRatio: "16:9",
        area: "2K",
    });
    assert.equal(composed.size, undefined);
    assert.equal(composed.aspect_ratio, "16:9");
    assert.equal(composed.area, "2K");
});

test("H3 omits ratio for image-to-video and keeps it for text-to-video", () => {
    const text = h3Body({ rootUrl: "", apiKey: "", prompt: "x", duration: 4 });
    assert.equal(text.ratio, "16:9");
    const image = h3Body({
        rootUrl: "",
        apiKey: "",
        prompt: "x",
        firstFrame: "frame.png",
    });
    assert.equal(image.ratio, undefined);
});

test("H3 rejects durations outside 4-15 seconds", () => {
    assert.throws(() =>
        h3Body({ rootUrl: "", apiKey: "", prompt: "x", duration: 3 }),
    );
    assert.throws(() =>
        h3Body({ rootUrl: "", apiKey: "", prompt: "x", duration: 16 }),
    );
});

test("Hailuo allows 1080P only at 6 seconds", () => {
    const ok = hailuoBody({
        rootUrl: "",
        apiKey: "",
        prompt: "x",
        duration: 6,
        resolution: "1080P",
    });
    assert.equal(ok.resolution, "1080P");
    assert.throws(() =>
        hailuoBody({
            rootUrl: "",
            apiKey: "",
            prompt: "x",
            duration: 10,
            resolution: "1080P",
        }),
    );
});

test("quota bucket names identify H3 video", () => {
    assert.equal(isH3QuotaModel("h3"), true);
    assert.equal(isH3QuotaModel("MiniMax-H3"), true);
    assert.equal(isH3QuotaModel("video_h3"), true);
    assert.equal(isH3QuotaModel("video"), false);
    assert.equal(isH3QuotaModel("general"), false);
});

test("only MiniMax-H3 uses the v2 wire", () => {
    assert.equal(isH3("MiniMax-H3"), true);
    assert.equal(isH3("MiniMax-Hailuo-2.3"), false);
    assert.equal(isH3("MiniMax-Hailuo-02"), false);
});
