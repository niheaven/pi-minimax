import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { adoptCredentialEnv } from "../src/account.ts";

function withAgentDir(run: (dir: string) => void): void {
    const dir = mkdtempSync(join(tmpdir(), "minimax-account-"));
    const previous = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = dir;
    try {
        run(dir);
    } finally {
        if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
        else process.env.PI_CODING_AGENT_DIR = previous;
        rmSync(dir, { recursive: true, force: true });
    }
}

function writeCredential(dir: string): void {
    writeFileSync(
        join(dir, "auth.json"),
        JSON.stringify({
            "minimax-cn": {
                type: "oauth",
                access: "stored-key",
                refresh: "stored-key",
                expires: Date.now() + 86_400_000,
            },
        }),
    );
}

test("a local environment key wins over the stored credential", () => {
    withAgentDir((dir) => {
        const previous = process.env.MINIMAX_CN_API_KEY;
        writeCredential(dir);
        process.env.MINIMAX_CN_API_KEY = "local-key";
        adoptCredentialEnv();
        assert.equal(process.env.MINIMAX_CN_API_KEY, "local-key");
        if (previous === undefined) delete process.env.MINIMAX_CN_API_KEY;
        else process.env.MINIMAX_CN_API_KEY = previous;
    });
});

test("the stored credential fills an unset environment key", () => {
    withAgentDir((dir) => {
        const previous = process.env.MINIMAX_CN_API_KEY;
        delete process.env.MINIMAX_CN_API_KEY;
        writeCredential(dir);
        adoptCredentialEnv();
        assert.equal(process.env.MINIMAX_CN_API_KEY, "stored-key");
        if (previous === undefined) delete process.env.MINIMAX_CN_API_KEY;
        else process.env.MINIMAX_CN_API_KEY = previous;
    });
});

test("without a login the environment is left alone", () => {
    withAgentDir((dir) => {
        const previous = process.env.MINIMAX_CN_API_KEY;
        delete process.env.MINIMAX_CN_API_KEY;
        writeFileSync(join(dir, "auth.json"), "{}");
        adoptCredentialEnv();
        assert.equal(process.env.MINIMAX_CN_API_KEY, undefined);
        if (previous !== undefined) process.env.MINIMAX_CN_API_KEY = previous;
    });
});
