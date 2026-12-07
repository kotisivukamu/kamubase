// The app test/backup.test.ts runs under the image's entrypoint
// (build/kamubase-start): rows written and read over HTTP.
import { createApp } from "../../packages/kamubase/dist/index.js";

const app = await createApp({ migrations: new URL("./migrations", import.meta.url), users: false });
app.routes.post("/rows", async (c) => {
  const { label } = (await c.req.json()) as { label: string };
  app.db.prepare("INSERT INTO rows (label) VALUES (?)").run(label);
  return c.json({ ok: true });
});
app.routes.get("/rows", (c) => c.json((app.db.prepare("SELECT label FROM rows ORDER BY id").all() as { label: string }[]).map((r) => r.label)));
app.listen();
