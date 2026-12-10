import type { BackupConfig } from "./config.ts";
import { host } from "./host.ts";
import { joinPath } from "./paths.ts";

/**
 * What /healthz says about the backup add-on (AGENTS.md, "Continuous
 * backup"): whether replication is on and when it last reached the replica,
 * and how the last restore the platform asked for went. Public, so times and
 * the platform's own restore id only: never a path, a bucket or a reason.
 */
export interface BackupHealth {
  replication?: { running: boolean; lastSyncAt: string | null };
  restore?: { id: string; state: "done" | "failed" | "not-run" };
}

/** Written by the image's entrypoint (build/kamubase-prestart.mjs). */
export const RESTORE_STATE_FILE = ".kamubase-restore.json";

/** How long one answer from Litestream is reused: /healthz is polled every 15 s, sometimes more. */
const CACHE_MS = 5_000;

export function backupHealth(config: BackupConfig | undefined, dataDir: string): () => Promise<BackupHealth> {
  if (!config) return async () => ({});
  const restore = restoreOutcome(config.restoreId, dataDir);
  if (!config.replicated) return async () => ({ restore });
  let cached: { at: number; value: string | null } | undefined;
  return async () => {
    if (!config.socket) return { replication: { running: false, lastSyncAt: null }, restore };
    if (!cached || Date.now() - cached.at > CACHE_MS) cached = { at: Date.now(), value: await host().litestreamLastSync(config.socket) };
    return { replication: { running: true, lastSyncAt: cached.value }, restore };
  };
}

/** Read once: the entrypoint writes the file before the app starts. */
function restoreOutcome(restoreId: string | undefined, dataDir: string): BackupHealth["restore"] {
  let state: { id?: unknown; state?: unknown } | null = null;
  try {
    const bytes = host().files.read(joinPath(dataDir, RESTORE_STATE_FILE));
    if (bytes) state = JSON.parse(new TextDecoder().decode(bytes));
  } catch {}
  const recorded: BackupHealth["restore"] = state && typeof state.id === "string" && (state.state === "done" || state.state === "failed")
    ? { id: state.id, state: state.state }
    : undefined;
  // Asked for but never tried (no replica set): say so rather than nothing.
  if (restoreId && recorded?.id !== restoreId) return { id: restoreId, state: "not-run" };
  return recorded;
}
