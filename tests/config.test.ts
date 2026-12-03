import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeSettings } from "../src/config.ts";

test("defaults use 512K, the recommended context window", () => {
    const settings = normalizeSettings(undefined);
    assert.equal(settings.context, "512k");
    assert.equal(settings.webSearch, true);
    assert.equal(settings.media, true);
    assert.equal(settings.generation, true);
    assert.equal(settings.modelSyncHours, 6);
    assert.equal(settings.quota.show, true);
    assert.equal(settings.imageModel, "MiniMax-H3-Image");
    assert.equal(settings.imageSize, "auto");
    assert.equal(settings.videoModel, "auto");
    assert.equal(settings.videoResolution, "auto");
    assert.equal(settings.speechModel, "speech-2.8-hd");
});

test("media model choices accept known values and reject unknown ones", () => {
    const picked = normalizeSettings({
        imageModel: "MiniMax-H3-Image-Highspeed",
        imageSize: "2K",
        videoModel: "MiniMax-H3",
        videoResolution: "2K",
        speechModel: "speech-2.6-turbo",
    });
    assert.equal(picked.imageModel, "MiniMax-H3-Image-Highspeed");
    assert.equal(picked.imageSize, "2K");
    assert.equal(picked.videoModel, "MiniMax-H3");
    assert.equal(picked.videoResolution, "2K");
    assert.equal(picked.speechModel, "speech-2.6-turbo");

    const rejected = normalizeSettings({
        imageModel: "image-01",
        videoModel: "T2V-01",
        speechModel: "speech-9",
    });
    assert.equal(rejected.imageModel, "MiniMax-H3-Image");
    assert.equal(rejected.videoModel, "auto");
    assert.equal(rejected.speechModel, "speech-2.8-hd");
});

test("an explicit 1M selection survives normalization", () => {
    assert.equal(normalizeSettings({ context: "1m" }).context, "1m");
});

test("unknown context values fall back to 512K and bad flags stay default", () => {
    const settings = normalizeSettings({
        context: "2m",
        media: "no",
        webSearch: 1,
    });
    assert.equal(settings.context, "512k");
    assert.equal(settings.media, true);
    assert.equal(settings.webSearch, true);
});

test("model sync hours accept 0 and clamp the upper bound", () => {
    assert.equal(normalizeSettings({ modelSyncHours: 0 }).modelSyncHours, 0);
    assert.equal(
        normalizeSettings({ modelSyncHours: 9999 }).modelSyncHours,
        720,
    );
});

test("footer windows accept 1, 2 and all; anything else falls back to 1", () => {
    assert.equal(normalizeSettings({ quota: { windows: 1 } }).quota.windows, 1);
    assert.equal(normalizeSettings({ quota: { windows: 2 } }).quota.windows, 2);
    assert.equal(
        normalizeSettings({ quota: { windows: "all" } }).quota.windows,
        "all",
    );
    assert.equal(normalizeSettings({ quota: { windows: 0 } }).quota.windows, 1);
    assert.equal(normalizeSettings({ quota: { windows: 9 } }).quota.windows, 1);
    assert.equal(
        normalizeSettings({ quota: { windows: "bogus" } }).quota.windows,
        1,
    );
});
