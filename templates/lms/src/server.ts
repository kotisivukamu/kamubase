import { createLms } from "@kamubase/courses";
import { addRoutes } from "./routes.ts";

const lms = await createLms({ migrations: new URL("../migrations", import.meta.url) });
await addRoutes(lms);
lms.listen();
