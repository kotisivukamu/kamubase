// The campaign page's side of the editor. The editor runs in a sandboxed
// frame with an opaque origin (no allow-same-origin): the campaign's own
// HTML (its Html and Markdown blocks) is shown there, so a planted form or
// link acts as nobody: no cookie, no Origin of this instance. The frame
// reaches the campaign only through this page, which does three things for
// it and nothing else: load the campaign, save it, send the test to the
// signed-in editor. The URLs are this page's own (data attributes the
// server wrote), never the frame's; a message must come from the frame and
// carry the bridge key that is only in the frame's address.
(() => {
  const frame = document.querySelector("iframe.news-editor-frame[data-bridge]");
  if (!frame) return;
  const { api, test, bridge } = frame.dataset;
  const ops = {
    load: () => fetch(api, { headers: { accept: "application/json" } }),
    save: (m) =>
      fetch(api, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ document: m.document, subject: typeof m.subject === "string" ? m.subject : "" }),
      }),
    test: () => fetch(test, { method: "POST" }),
  };
  window.addEventListener("message", async (event) => {
    if (event.source !== frame.contentWindow || event.origin !== "null") return;
    const m = event.data;
    if (!m || typeof m !== "object" || m.bridge !== bridge || typeof m.id !== "number" || !Object.hasOwn(ops, m.op)) return;
    let answer;
    try {
      const res = await ops[m.op](m);
      answer = { ok: res.ok, status: res.status, body: await res.json().catch(() => ({})) };
    } catch {
      answer = { ok: false, status: 0, body: {} };
    }
    // An opaque origin cannot be named; the answer goes to the frame's window, which just asked.
    event.source.postMessage({ bridge, id: m.id, ...answer }, "*");
  });
})();
