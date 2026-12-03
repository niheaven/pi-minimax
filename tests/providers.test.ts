import assert from "node:assert/strict";
import { test } from "node:test";
import { configuredProviderId } from "../src/providers.ts";

test("the configured platform is picked from its environment key", () => {
    assert.equal(
        configuredProviderId({ MINIMAX_CN_API_KEY: "cn" }),
        "minimax-cn",
    );
    assert.equal(configuredProviderId({ MINIMAX_API_KEY: "intl" }), "minimax");
    assert.equal(configuredProviderId({}), "minimax");
});
