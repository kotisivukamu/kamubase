// The package's entry (index.ts) imports this first: on Node the library
// runs on the Node host. The browser runtime's build leaves this module out
// and installs its own host at boot (browser/runtime.ts).
import { installHost } from "../host.ts";
import { nodeHost } from "./host.ts";

installHost(nodeHost);
