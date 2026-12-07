import { createNews } from "@kamubase/newsletter";
import { addRoutes } from "./routes.ts";

const news = await createNews({ migrations: new URL("../migrations", import.meta.url) });
await addRoutes(news);
news.listen();
