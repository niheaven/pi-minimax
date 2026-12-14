// Footer and command rendering for the Coding Plan quota report.

import type { FooterWindows } from "./config.ts";
import type { QuotaReport, QuotaWindow } from "./quota.ts";

const BAR_WIDTH = 10;
/** A terminal that takes no colours still gets the cells, just uncoloured. */
const COLOR = !(process.env.NO_COLOR || process.env.TERM === "dumb");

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

/** Filled circle follows the lowest remaining percentage in the footer. */
function gauge(percent: number | undefined): string {
    if (percent === undefined) return "◔";
    if (percent >= 75) return "●";
    if (percent >= 50) return "◕";
    if (percent >= 25) return "◑";
    if (percent > 0) return "◔";
    return "○";
}

/**
 * Ten cells: green at 50%+ remaining, yellow at 20%+, red below. Colours are
 * SGR escapes, which `visibleWidth` measures as zero width; a terminal that
 * takes none (`NO_COLOR`, `TERM=dumb`) gets the same cells uncoloured.
 */
function bar(percent: number | undefined): string {
    const filled =
        percent === undefined
            ? 0
            : Math.round(
                  (Math.min(100, Math.max(0, percent)) / 100) * BAR_WIDTH,
              );
    const empty = "░".repeat(BAR_WIDTH - filled);
    if (!COLOR) return `${"█".repeat(filled)}${empty}`;
    let sgr = 31;
    if (percent !== undefined && percent >= 50) sgr = 32;
    else if (percent !== undefined && percent >= 20) sgr = 33;
    return `\x1b[${sgr}m${"█".repeat(filled)}\x1b[39m${empty}`;
}

/** A colored (or monochrome) bar followed by the percentage, everywhere. */
export function usage(percent: number): string {
    const rounded = `${Math.round(percent)}%`;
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
    options: { now?: number; windows?: FooterWindows } = {},
): string | undefined {
    const { now = Date.now(), windows = 1 } = options;
    const shown =
        windows === "all"
            ? report.windows
            : report.windows.slice(0, Math.max(1, windows));
    if (shown.length === 0) return undefined;
    const parts = shown.map(
        (window) => `${window.label} ${usage(window.percentRemaining)}`,
    );
    const reset = countdown(shown[0]?.resetsAt, now);
    return [
        gauge(lowest(shown.map((window) => window.percentRemaining))),
        ...parts,
        ...(reset ? [`· ${reset}`] : []),
    ].join(" ");
}

/** Monochrome bar: the token report's context row, which has no colour coding. */
export function plainBar(percent: number | undefined): string {
    const share =
        percent === undefined
            ? 0
            : Math.round(
                  (Math.min(100, Math.max(0, percent)) / 100) * BAR_WIDTH,
              );
    return `${"█".repeat(share)}${"░".repeat(BAR_WIDTH - share)}`;
}

function row(
    icon: string,
    label: string,
    percent: number | undefined,
    detail: string,
    reset: string | undefined,
): string {
    const pct =
        percent === undefined ? " --" : `${Math.round(percent)}%`.padStart(3);
    const tail = reset ? ` · ${reset}` : "";
    return `${icon} ${label.padEnd(2)} ${bar(percent)} ${pct}${detail}${tail}`.trimEnd();
}

/** The report as rows of `gauge label bar percent detail`, shared by the panel. */
export function reportRows(report: QuotaReport, now = Date.now()): string[] {
    return report.windows.map((window) =>
        row(
            gauge(window.percentRemaining),
            window.label,
            window.percentRemaining,
            windowDetail(window),
            countdown(window.resetsAt, now),
        ),
    );
}

function windowDetail(window: QuotaWindow): string {
    if (window.used === undefined || window.limit === undefined) return "";
    return ` · ${window.used}/${window.limit} used`;
}

export function quotaTitle(report: QuotaReport): string {
    return report.windows.length > 0
        ? "MiniMax Coding Plan quota"
        : "MiniMax Coding Plan";
}

/** Detailed report for `/minimax-quota`; the fallback text keeps the errors. */
export function reportLines(report: QuotaReport, now = Date.now()): string[] {
    if (report.windows.length === 0) return report.errors;
    const lines = reportRows(report, now);
    if (report.errors.length > 0) {
        lines.push("", ...report.errors.map((error) => `  ! ${error}`));
    }
    return lines;
}
