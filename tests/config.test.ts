import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeSettings } from "../src/config.ts";

test("defaults use 512K, the recommended context window", () => {
    const settings = normalizeSettings(undefined);
    assert.equal(settings.context, "512k");
    assert.equal(settings.webSearch, true);
    assert.equal(settings.media, true);
    assert.equal(settings.quota.show, true);
});

test("an explicit 1M selection survives normalization", () => {
    assert.equal(normalizeSettings({ context: "1m" }).context, "1m");
});

test("unknown context values fall back to 512K and bad flags stay default", () => {
    const settings = normalizeSettings({ context: "2m", media: "no", webSearch: 1 });
    assert.equal(settings.context, "512k");
    assert.equal(settings.media, true);
    assert.equal(settings.webSearch, true);
});

test("quota window count is clamped to the two reported windows", () => {
    assert.equal(normalizeSettings({ quota: { windows: 9 } }).quota.windows, 2);
    assert.equal(normalizeSettings({ quota: { windows: 0 } }).quota.windows, 1);
});
