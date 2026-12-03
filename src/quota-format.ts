// Footer and command rendering for the Coding Plan quota report.

import type { QuotaReport, QuotaWindow } from "./quota.ts";

const BAR_WIDTH = 10;
const NO_COLOR = Boolean(process.env.NO_COLOR || process.env.TERM === "dumb");

export function countdown(
    resetsAt: number | undefined,
    now = Date.now(),
): string | undefined {
    if (resetsAt === undefined) return undefined;
    const ms = resetsAt - now;
    if (ms <= 0) return "now";
    const minutes = Math.floor(ms / 60_000);
    if (minutes < 1) return "<1m";
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h${minutes % 60 ? `${minutes % 60}m` : ""}`;
    const days = Math.floor(hours / 24);
    return `${days}d${hours % 24 ? `${hours % 24}h` : ""}`;
}

function gauge(percent: number | undefined): string {
    if (percent === undefined) return "◔";
    if (percent >= 75) return "●";
    if (percent >= 50) return "◕";
    if (percent >= 25) return "◑";
    if (percent > 0) return "◔";
    return "○";
}

function bar(percent: number): string {
    const filled = Math.round(
        (Math.min(100, Math.max(0, percent)) / 100) * BAR_WIDTH,
    );
    let color = 31;
    if (percent >= 50) color = 32;
    else if (percent >= 20) color = 33;
    const empty = "░".repeat(BAR_WIDTH - filled);
    return `\x1b[${color}m${"█".repeat(filled)}\x1b[39m${empty}`;
}

function usage(percent: number, barEnabled: boolean): string {
    const rounded = `${Math.round(percent)}%`;
    if (!barEnabled || NO_COLOR) return rounded;
    return `${bar(percent)} ${rounded}`;
}

function lowest(values: (number | undefined)[]): number | undefined {
    const numbers = values.filter(
        (value): value is number => value !== undefined,
    );
    return numbers.length > 0 ? Math.min(...numbers) : undefined;
}

export function statusText(
    report: QuotaReport,
    options: { now?: number; windows?: number; bar?: boolean } = {},
): string | undefined {
    if (report.windows.length === 0) return undefined;
    const { now = Date.now(), windows = 2, bar: barEnabled = false } = options;
    const shown = report.windows.slice(0, Math.max(1, Math.min(3, windows)));
    const parts = shown.map(
        (window) => `${window.label} ${usage(window.percentRemaining, barEnabled)}`,
    );
    const reset = countdown(report.windows[0]?.resetsAt, now);
    return [
        gauge(lowest(shown.map((window) => window.percentRemaining))),
        ...parts,
        ...(reset ? [`· ${reset}`] : []),
    ].join(" ");
}

function rowLine(window: QuotaWindow, now: number): string {
    const amount =
        window.used !== undefined && window.limit !== undefined
            ? ` · ${window.used}/${window.limit} used`
            : "";
    const reset = countdown(window.resetsAt, now);
    return `${window.label.padEnd(3)} ${String(window.percentRemaining).padStart(3)}% left${amount}${
        reset ? ` · resets in ${reset}` : ""
    }`;
}

export function reportLines(
    report: QuotaReport,
    now = Date.now(),
): string[] {
    if (report.windows.length === 0) return report.errors;
    return report.windows.map((window) => rowLine(window, now));
}