// The script of the editor's document (/admin/campaigns/:id/editor, framed
// by the campaign page; bundled into dist/editor/editor.js by
// scripts/bundle.ts). Mounts @kontakto/email-template-editor on
// #news-editor. The document is sandboxed (an opaque origin, no cookies of
// the instance): the campaign's own HTML is shown here, so nothing in it may
// act as the signed-in person. The campaign page does the three calls for
// it (public/editor-host.js): load, save, test. Messages carry the bridge
// key from this document's address (#bridge=...). The document's markup
// carries what the script needs as data attributes, so it has no inline script:
//   data-campaign the campaign's id
//   data-parent   the campaign page's origin (where the messages go)
//   data-locale   the editor's UI language: the page's (app.lang), fi or en
//   data-nonce    the CSP nonce emotion (MUI's CSS-in-JS) puts on its <style> tags
//   data-saved / data-failed / data-test-sent   status texts in the page's language
// The server never trusts the HTML the editor renders: it stores the document
// and renders it again itself (src/render.ts).
import createCache from "@emotion/cache";
import { CacheProvider } from "@emotion/react";
import { EmailEditor, type EmailEditorRef, type SavePayload } from "@kontakto/email-template-editor";
import { useMemo, useRef } from "react";
import { createRoot } from "react-dom/client";

type Doc = Parameters<EmailEditorRef["loadTemplate"]>[0];

const mount = document.getElementById("news-editor");
const status = document.getElementById("news-editor-status");

let hideTimer: ReturnType<typeof setTimeout> | undefined;
function say(text: string, error = false) {
  if (!status) return;
  status.textContent = text;
  status.hidden = false;
  status.classList.toggle("news-error", error);
  clearTimeout(hideTimer);
  if (!error) hideTimer = setTimeout(() => (status.hidden = true), 4000);
}

type Answer = { ok: boolean; status: number; body: { error?: string } & Record<string, unknown> };
const bridge = new URLSearchParams(location.hash.slice(1)).get("bridge") ?? "";
const waiting = new Map<number, (a: Answer) => void>();
let next = 0;
window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return;
  const m = event.data as ({ bridge?: string; id?: number } & Answer) | null;
  if (!m || m.bridge !== bridge || typeof m.id !== "number") return;
  waiting.get(m.id)?.(m);
  waiting.delete(m.id);
});
/** One call the campaign page makes for this frame: load, save or test. */
function ask(parentOrigin: string, op: "load" | "save" | "test", extra: Record<string, unknown> = {}): Promise<Answer> {
  const id = ++next;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    window.parent.postMessage({ bridge, id, op, ...extra }, parentOrigin);
  });
}

async function main(el: HTMLElement) {
  const d = el.dataset;
  const parentOrigin = d.parent!;
  const res = await ask(parentOrigin, "load");
  if (!res.ok) throw new Error(`Loading the campaign failed (${res.status})`);
  const campaign = res.body as unknown as { document: Doc; subject: string };

  const save = async (document: Doc, subject: string | undefined) => {
    const put = await ask(parentOrigin, "save", { document, subject: subject ?? "" });
    if (!put.ok) throw new Error(put.body?.error ?? `HTTP ${put.status}`);
  };

  let timer: ReturnType<typeof setTimeout> | undefined;

  function Editor() {
    const ref = useRef<EmailEditorRef>(null);
    const cache = useMemo(() => createCache({ key: "news", nonce: d.nonce }), []);
    const subjectOf = (doc: Doc) => ((doc as { root?: { data?: { subject?: string } } }).root?.data?.subject ?? "");
    return (
      <CacheProvider value={cache}>
        <EmailEditor
          ref={ref}
          initialTemplate={campaign.document}
          // With an id the editor offers Save (onSave), not "save as new template".
          initialTemplateId={d.campaign}
          initialTemplateName={campaign.subject}
          locale={d.locale}
          minHeight="100vh"
          samplesDrawerEnabled={false}
          persistenceEnabled
          onSave={async (payload: SavePayload) => {
            try {
              await save(payload.editorConfig as Doc, payload.subject);
              say(d.saved!);
            } catch (err) {
              say(`${d.failed} ${(err as Error).message}`, true);
            }
          }}
          // Saved quietly a moment after each change, so leaving the page loses nothing.
          onChange={(doc) => {
            clearTimeout(timer);
            timer = setTimeout(() => {
              save(doc as Doc, subjectOf(doc as Doc)).then(
                () => say(d.saved!),
                (err) => say(`${d.failed} ${(err as Error).message}`, true),
              );
            }, 1500);
          }}
          // The test is the server's own rendering of the saved document, footer included.
          onTestSend={async () => {
            try {
              const doc = ref.current!.getTemplate() as Doc;
              clearTimeout(timer);
              await save(doc, subjectOf(doc));
              const sent = await ask(parentOrigin, "test");
              if (!sent.ok) throw new Error(sent.body?.error ?? `HTTP ${sent.status}`);
              say(d.testSent!);
            } catch (err) {
              say(`${d.failed} ${(err as Error).message}`, true);
            }
          }}
        />
      </CacheProvider>
    );
  }

  createRoot(el).render(<Editor />);
}

if (mount) {
  main(mount).catch((err) => say(String((err as Error).message ?? err), true));
}
