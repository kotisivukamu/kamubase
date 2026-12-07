// Server side of the email editor: the editor's own renderer, bundled by
// scripts/bundle.ts into dist/render/render.js for platform "browser", so it runs
// on Node without touching a Node built-in (react-dom/server.browser).
import { renderToStaticMarkup, renderToText, type TReaderDocument } from "@kontakto/email-template-editor";

export function renderEmailDocument(document: unknown): { html: string; text: string } {
  const doc = document as TReaderDocument;
  return {
    html: renderToStaticMarkup(doc, { rootBlockId: "root" }),
    text: renderToText(doc, { rootBlockId: "root" }),
  };
}
