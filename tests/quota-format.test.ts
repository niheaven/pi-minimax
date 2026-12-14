import assert from "node:assert/strict";
import test from "node:test";
import type { QuotaReport, QuotaWindow } from "../src/quota.ts";
import {
    countdown,
    plainBar,
    quotaTitle,
    reportLines,
    reportRows,
    statusText,
} from "../src/quota-format.ts";

/** SGR escapes, matched without a literal control character in the source. */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

/** Footer text without the colour escapes and the bar cells. */
const plain = (value: string | undefined): string =>
    (value ?? "").replace(ANSI, "").replace(/[█░]+ /g, "");

const window = (
    key: QuotaWindow["key"],
    label: string,
    percentRemaining: number,
    extra: Partial<QuotaWindow> = {},
): QuotaWindow => ({
    key,
    label,
    percentRemaining,
    resetsAt: undefined,
    used: undefined,
    limit: undefined,
    ...extra,
});

const report = (over: Partial<QuotaReport> = {}): QuotaReport => ({
    at: 0,
    windows: [],
    errors: [],
    models: [],
    ...over,
});

test("the plain bar fills with the remaining share", () => {
    assert.equal(plainBar(100), "██████████");
    assert.equal(plainBar(0), "░░░░░░░░░░");
    assert.equal(plainBar(50), "█████░░░░░");
    assert.equal(plainBar(undefined), "░░░░░░░░░░");
});

test("the panel rows carry the gauge, the coloured bar, the percent and the counts", () => {
    const rows = reportRows(
        report({
            windows: [
                window("5h", "5h", 82, { used: 54, limit: 300 }),
                window("1w", "1w", 40),
            ],
        }),
    );
    assert.equal(rows.length, 2);
    // Green at 82% remaining, yellow at 40%; the cells keep their 10 columns.
    assert.ok((rows[0] ?? "").includes("\u001b[32m"), rows[0]);
    assert.ok((rows[1] ?? "").includes("\u001b[33m"), rows[1]);
    assert.match(
        rows[0] ?? "",
        /^● 5h .{0,10}████████.{0,6}░░ 82% · 54\/300 used$/,
    );
    assert.match(rows[1] ?? "", /^◑ 1w .{0,10}████.{0,6}░░░░░░ 40%$/);
});

test("the title names the plan once there is a window", () => {
    assert.equal(quotaTitle(report()), "MiniMax Coding Plan");
    assert.equal(
        quotaTitle(report({ windows: [window("5h", "5h", 50)] })),
        "MiniMax Coding Plan quota",
    );
});

test("the plain fallback keeps the error lines", () => {
    const lines = reportLines(report({ errors: ["boom"] }));
    assert.deepEqual(lines, ["boom"]);
    const withWindows = reportLines(
        report({
            windows: [window("5h", "5h", 50)],
            errors: ["boom"],
        }),
    );
    assert.equal(withWindows.at(-1), "  ! boom");
});

test("the footer shows the shortest window with its reset", () => {
    const now = 1_700_000_000_000;
    const text = statusText(
        report({
            windows: [
                window("5h", "5h", 82, { resetsAt: now + 60 * 60_000 }),
                window("1w", "1w", 40, {
                    resetsAt: now + 5 * 24 * 60 * 60_000,
                }),
            ],
        }),
        { now, windows: 1 },
    );
    // Each figure carries the coloured bar; compare the plain text.
    assert.equal(plain(text), "● 5h 82% · 1h");
});

test("the footer shows both windows for 2 and for all", () => {
    const now = 1_700_000_000_000;
    const windows = [
        window("5h", "5h", 82, { resetsAt: now + 60 * 60_000 }),
        window("1w", "1w", 40, { resetsAt: now + 5 * 24 * 60 * 60_000 }),
    ];
    for (const count of [2, "all"] as const) {
        const text = statusText(report({ windows }), { now, windows: count });
        assert.equal(plain(text), "◑ 5h 82% 1w 40% · 1h");
    }
});

test("a reset inside the minute reads as less than a minute", () => {
    assert.equal(countdown(Date.now() + 30_000), "<1m");
    assert.equal(countdown(Date.now() - 1), "now");
});
