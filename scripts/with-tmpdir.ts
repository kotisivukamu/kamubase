// Runs a command with TMPDIR set to a fresh directory and removes that
// directory when the command ends, whatever its outcome. The tests make a
// data directory per app they start (mkdtempSync(join(tmpdir(), ...))), well
// over a thousand per run; os.tmpdir() reads TMPDIR, so they all land here
// and none outlives the run.
//
//   node scripts/with-tmpdir.ts node --test test/*.test.ts
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [cmd, ...args] = process.argv.slice(2);
if (!cmd) throw new Error("usage: node scripts/with-tmpdir.ts <command> [args...]");

const dir = mkdtempSync(join(tmpdir(), "kamubase-test-run-"));
const child = spawn(cmd, args, {
  stdio: "inherit",
  env: { ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir },
});

const cleanup = () => rmSync(dir, { recursive: true, force: true });
// Pass a stop on to the command and clean up once it has exited.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => child.kill(signal));
}

child.on("exit", (code, signal) => {
  cleanup();
  process.exit(code ?? (signal ? 1 : 0));
});
