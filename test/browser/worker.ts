// The app's worker (a minimal stand-in for Studio's): loads the browser
// runtime, boots it with the file tree, imports the repo's bundle (whose
// app.listen() hands the handler to the runtime) and answers requests.
type Runtime = typeof import("../../packages/kamubase/browser/runtime.ts");
let rt: Runtime | undefined;

// Firefox: a Request made from bytes has no body stream (body is undefined), though text() and json() read it.
if (new URL(self.location.href).searchParams.has("no-request-body")) Object.defineProperty(Request.prototype, "body", { configurable: true, get: () => undefined });

self.onmessage = async (e: MessageEvent) => {
  const d = e.data;
  if (d.type === "boot") {
    try {
      const t0 = performance.now();
      rt = (await import(d.runtimeUrl)) as Runtime;
      const booted = await rt.browserRuntime.boot({ env: d.env, files: d.files, persist: d.persist, frameAncestors: "" });
      await import(d.bundleUrl);
      postMessage({ type: "booted", ...booted, totalMs: Math.round(performance.now() - t0) });
    } catch (err) {
      postMessage({ type: "boot-failed", error: String((err as Error)?.stack ?? err) });
    }
    return;
  }
  const port: MessagePort = e.ports[0]!;
  if (d.type === "mail") return port.postMessage(rt?.browserRuntime.mail() ?? []);
  if (d.type === "cookies") return port.postMessage({ user: rt?.browserRuntime.cookies() ?? [], agent: rt?.browserRuntime.cookies("agent") ?? [] });
  if (d.type === "request") {
    try {
      const r = await rt!.browserRuntime.handle(d);
      port.postMessage(r, [r.body]);
    } catch (err) {
      port.postMessage({ status: 500, headers: [["content-type", "text/plain"]], body: new TextEncoder().encode(String((err as Error)?.stack ?? err)).buffer });
    }
  }
};
