import assert from "node:assert/strict";
import { test } from "node:test";
import { parseQuota } from "../src/quota.ts";

const now = 1_700_000_000_000;

function payload(model: Record<string, unknown>) {
    return {
        model_remains: [model],
        base_resp: { status_code: 0, status_msg: "success" },
    };
}

test("international counts are remaining requests", () => {
    const report = parseQuota(
        payload({
            model_name: "MiniMax-M4",
            current_interval_total_count: 300,
            current_interval_usage_count: 246,
            remains_time: 7_200_000,
            current_weekly_total_count: 1000,
            current_weekly_usage_count: 1000,
            weekly_remains_time: 86_400_000,
        }),
        "international",
        now,
    );
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.models, ["MiniMax-M4"]);
    assert.equal(report.windows.length, 2);
    const [fiveHour, weekly] = report.windows;
    assert.equal(fiveHour.key, "5h");
    assert.equal(fiveHour.percentRemaining, 82);
    assert.equal(fiveHour.used, 54);
    assert.equal(fiveHour.limit, 300);
    assert.equal(fiveHour.resetsAt, now + 7_200_000);
    assert.equal(weekly.percentRemaining, 100);
});

test("china counts are used requests", () => {
    const report = parseQuota(
        payload({
            model_name: "MiniMax-M4",
            current_interval_total_count: 300,
            current_interval_usage_count: 246,
            remains_time: 60_000,
        }),
        "cn",
        now,
    );
    const [fiveHour] = report.windows;
    assert.equal(fiveHour.percentRemaining, 18);
    assert.equal(fiveHour.used, 246);
});

test("a percent-only international row still reports a window", () => {
    const report = parseQuota(
        payload({
            model_name: "MiniMax-M4",
            current_interval_total_count: 0,
            current_interval_usage_count: 0,
            current_interval_remaining_percent: 73,
            remains_time: 60_000,
        }),
        "international",
        now,
    );
    assert.equal(report.windows.length, 1);
    assert.equal(report.windows[0].percentRemaining, 73);
    assert.equal(report.windows[0].used, undefined);
});

test("china percent-only is read for the general bucket only", () => {
    const general = parseQuota(
        payload({
            model_name: "general",
            current_interval_remaining_percent: 64,
            remains_time: 60_000,
        }),
        "cn",
        now,
    );
    assert.equal(general.windows[0].percentRemaining, 64);

    const model = parseQuota(
        payload({
            model_name: "MiniMax-M4",
            current_interval_remaining_percent: 64,
            remains_time: 60_000,
        }),
        "cn",
        now,
    );
    assert.deepEqual(model.windows, []);
});

test("the wildcard row wins over a specific model", () => {
    const report = parseQuota(
        {
            model_remains: [
                {
                    model_name: "MiniMax-M4",
                    current_interval_total_count: 100,
                    current_interval_usage_count: 90,
                    remains_time: 60_000,
                },
                {
                    model_name: "MiniMax-M*",
                    current_interval_total_count: 100,
                    current_interval_usage_count: 40,
                    remains_time: 60_000,
                },
            ],
            base_resp: { status_code: 0, status_msg: "success" },
        },
        "international",
        now,
    );
    assert.equal(report.windows[0].percentRemaining, 40);
});

test("an API error becomes a report error", () => {
    const report = parseQuota(
        { base_resp: { status_code: 1004, status_msg: "login fail" } },
        "international",
        now,
    );
    assert.deepEqual(report.windows, []);
    assert.match(report.errors[0], /1004|login fail/);
});

test("non-chat models are ignored", () => {
    const report = parseQuota(
        {
            model_remains: [
                {
                    model_name: "MiniMax-M4",
                    current_interval_total_count: 10,
                    current_interval_usage_count: 5,
                    remains_time: 60_000,
                },
                {
                    model_name: "speech-2.6",
                    current_interval_total_count: 10,
                    current_interval_usage_count: 10,
                    remains_time: 60_000,
                },
            ],
            base_resp: { status_code: 0, status_msg: "success" },
        },
        "international",
        now,
    );
    assert.equal(report.windows[0].percentRemaining, 50);
});
