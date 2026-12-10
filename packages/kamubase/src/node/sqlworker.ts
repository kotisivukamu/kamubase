import { DatabaseSync } from "node:sqlite";
import { runSqlJob, SQL_MAX_VALUE_LENGTH, type SqlJob } from "../sqlbox.ts";

// Runs one query of the control plane's SQL box in its own process, on its
// own read-only connection (node/host.ts starts it and kills it at the time
// limit). The checks are sqlbox.ts's, shared with the browser host.
process.once("message", (job: SqlJob) => {
  let result;
  try {
    result = runSqlJob(new DatabaseSync(job.file, { readOnly: true, limits: { length: SQL_MAX_VALUE_LENGTH } }), job);
  } catch (err) {
    result = { ok: false, error: (err as Error).message };
  }
  process.send!(result, () => process.exit(0));
});
