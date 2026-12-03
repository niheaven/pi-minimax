import assert from "node:assert/strict";
import test from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { Panel } from "../src/panel.ts";

/** Colourless stand-in: the frame's geometry must not depend on the theme. */
const theme = {
    fg: (_color: string, text: string) => text,
    bold: (text: string) => text,
} as unknown as ConstructorParameters<typeof Panel>[2];

test("the panel frames every line to the width it is given", () => {
    const panel = new Panel(
        "MiniMax Coding Plan quota",
        [
            "◕ 5h              ████████░░  82% · 54/300 used · 4h12m",
            "a line far longer than the frame is allowed to be, so it gets clipped",
        ],
        theme,
        () => {},
    );
    const lines = panel.render(40);
    assert.equal(lines.length, 7);
    for (const line of lines) assert.equal(visibleWidth(line), 40);
    assert.match(lines[0] ?? "", /^╭─ MiniMax Coding Plan quota /);
    assert.match(lines.at(-1) ?? "", /^╰─+╯$/);
    assert.ok(
        (lines[3] ?? "").includes("…"),
        "the overlong line is clipped, not wrapped",
    );
});

test("escape, enter and q all close the panel", () => {
    for (const key of ["\u001b", "\r", "q"]) {
        let closed = false;
        const panel = new Panel("t", [], theme, () => {
            closed = true;
        });
        panel.handleInput(key);
        assert.equal(closed, true, `${JSON.stringify(key)} closes`);
    }
});
