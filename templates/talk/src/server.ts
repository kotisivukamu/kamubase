import { createTalk } from "@kamubase/comments";
import { addRoutes } from "./routes.ts";

const talk = await createTalk({ migrations: new URL("../migrations", import.meta.url) });
await addRoutes(talk);
talk.listen();
