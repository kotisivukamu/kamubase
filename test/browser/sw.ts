// The preview origin's service worker (a minimal stand-in for Studio's):
// every request on the origin except the harness's own files (/__kamu/*)
// goes to the app, through the shell page (which owns the worker that runs
// it) over a MessageChannel. The platform's key set (/__kamu/platform-jwks.json)
// is the shell's too: the app's worker fetches it, and its fetch comes here
// as the worker is a client of this service worker (as in Studio's preview).
declare const self: ServiceWorkerGlobalScope;
const OWN = "/__kamu/";

self.addEventListener("install", () => void self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

async function shell(): Promise<Client | undefined> {
  const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  return all.find((c) => new URL(c.url).pathname === `${OWN}shell.html`);
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === `${OWN}platform-jwks.json`) return event.respondWith(jwks());
  if (url.pathname.startsWith(OWN)) return;
  event.respondWith(toApp(event));
});

async function jwks(): Promise<Response> {
  const page = await shell();
  if (!page) return new Response("The preview is not running (no shell page).", { status: 503 });
  const { port1, port2 } = new MessageChannel();
  const keys = new Promise<unknown>((resolve) => (port1.onmessage = (e) => resolve(e.data)));
  page.postMessage({ type: "jwks" }, [port2]);
  return new Response(JSON.stringify(await keys), { headers: { "content-type": "application/jwk-set+json" } });
}

async function toApp(event: FetchEvent): Promise<Response> {
  const req = event.request;
  const page = await shell();
  if (!page) return new Response("The preview is not running (no shell page).", { status: 503 });
  // The browser adds Origin on the network only; a write from one of this origin's own pages is same-origin.
  const fromHere = event.clientId !== "" || req.mode === "navigate";
  const body = req.method === "GET" || req.method === "HEAD" ? null : await req.arrayBuffer();
  const { port1, port2 } = new MessageChannel();
  const reply = new Promise<{ status: number; headers: [string, string][]; body: ArrayBuffer }>((resolve) => (port1.onmessage = (e) => resolve(e.data)));
  page.postMessage(
    { type: "request", url: req.url, method: req.method, headers: [...req.headers], body, origin: body && fromHere ? self.location.origin : null },
    [port2, ...(body ? [body] : [])],
  );
  const r = await reply;
  const nullBody = r.status === 204 || r.status === 304 || (r.status >= 300 && r.status < 400) || req.method === "HEAD";
  return new Response(nullBody ? null : r.body, { status: r.status, headers: r.headers });
}
