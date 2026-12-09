import { createApp } from "@kamubase/core";
import { addRoutes } from "./routes.ts";

// The empty app: user accounts, the control panel at /_/, the superadmins'
// agents at /mcp (the library's tools), and a front page. Everything else is yours to add, by the
// rules in AGENTS.md (the library's own docs: @kamubase/core's AGENTS.md).
const app = await createApp({
  appType: "base",
  migrations: new URL("../migrations", import.meta.url),
});
await addRoutes(app);
app.listen();
