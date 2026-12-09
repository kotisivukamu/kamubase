import { escapeHtml, type Site } from "@kamubase/core";
import { renderEmailDocument } from "../../vendor/newsletter/render/render.js";
import type { PublicTexts } from "./text.ts";

// Email bodies are rendered here, on the server, from the editor's document
// (@kontakto/email-template-editor's own renderer, bundled without Node
// built-ins into vendor/newsletter/render/render.js). The HTML the
// editor renders in the browser is never stored or sent.

export type EditorDocument = Record<string, { type: string; data: Record<string, unknown> }>;

export const MAX_DOCUMENT_BYTES = 500_000;

const PAD = { top: 16, left: 24, right: 24, bottom: 16 };

/** Throws a message for the owner when the document is not one the editor made. */
export function checkDocument(input: unknown): EditorDocument {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new Error("document must be an object");
  const doc = input as EditorDocument;
  if (doc.root?.type !== "EmailLayout") throw new Error("document must have an EmailLayout root");
  if (JSON.stringify(doc).length > MAX_DOCUMENT_BYTES) throw new Error("document is too large");
  return doc;
}

export function renderDocument(doc: EditorDocument): { html: string; text: string } {
  return renderEmailDocument(doc);
}

export function subjectOf(doc: EditorDocument): string {
  const subject = doc.root?.data?.subject;
  return typeof subject === "string" ? subject.trim() : "";
}

/** A new campaign: Heading, Text, Button and Signature, the house pattern for mail. */
export function starterDocument(site: Site, t: PublicTexts, link: string): EditorDocument {
  return {
    root: {
      type: "EmailLayout",
      data: {
        backdropColor: "#F5F5F5",
        canvasColor: "#FFFFFF",
        textColor: "#262626",
        fontFamily: "MODERN_SANS",
        subject: t.starter.subject,
        childrenIds: ["heading", "text", "button", "signature"],
      },
    },
    heading: { type: "Heading", data: { props: { text: t.starter.heading, level: "h2" }, style: { padding: PAD } } },
    text: { type: "Text", data: { props: { text: t.starter.text, markdown: true }, style: { padding: PAD, fontWeight: "normal" } } },
    button: {
      type: "Button",
      data: {
        props: { text: t.starter.button, url: link, buttonBackgroundColor: site.accent, buttonTextColor: "#FFFFFF" },
        style: { padding: PAD },
      },
    },
    signature: {
      type: "Signature",
      data: { props: { greeting: t.greeting, company: site.name, website: link, layout: "horizontal" }, style: { padding: PAD } },
    },
  };
}

/** The double opt-in mail: Heading, Text, Button, Text, Signature. */
export function confirmationMail(
  site: Site,
  t: PublicTexts,
  link: string,
  own: { subject: string; text: string },
): { subject: string; html: string; text: string } {
  const intro = own.text.trim() || t.confirmMailText(site.name);
  const doc: EditorDocument = {
    root: {
      type: "EmailLayout",
      data: {
        backdropColor: "#F5F5F5",
        canvasColor: "#FFFFFF",
        textColor: "#262626",
        fontFamily: "MODERN_SANS",
        childrenIds: ["heading", "text", "button", "ignore", "signature"],
      },
    },
    heading: { type: "Heading", data: { props: { text: site.name, level: "h2" }, style: { padding: PAD } } },
    text: { type: "Text", data: { props: { text: intro }, style: { padding: PAD, fontWeight: "normal" } } },
    button: {
      type: "Button",
      data: {
        props: { text: t.confirmMailButton, url: link, buttonBackgroundColor: site.accent, buttonTextColor: "#FFFFFF" },
        style: { padding: PAD },
      },
    },
    ignore: { type: "Text", data: { props: { text: t.confirmMailIgnore }, style: { padding: PAD, fontWeight: "normal" } } },
    signature: { type: "Signature", data: { props: { greeting: t.greeting, company: site.name }, style: { padding: PAD } } },
  };
  const { html } = renderDocument(doc);
  return {
    subject: own.subject.trim() || t.confirmMailSubject(site.name),
    html,
    // Written out rather than rendered, so the link stands on its own line.
    text: `${intro}\n\n${t.confirmMailButton}: ${link}\n\n${t.confirmMailIgnore}\n`,
  };
}

/**
 * The lines every campaign ends with: who sends it (name and postal address,
 * from the settings) and why the reader gets it, with the unsubscribe link.
 * Put inside the layout's backdrop, after the canvas, so it reads as part of
 * the mail.
 */
export function withFooter(
  body: { html: string; text: string },
  footer: { identity: string; reason: string; unsubscribe: string; url: string },
): { html: string; text: string } {
  const identity = footer.identity
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const cell =
    "padding:16px 24px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#666666;text-align:center";
  const block =
    `<table role="presentation" align="center" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 auto;max-width:600px">` +
    `<tbody><tr><td style="${cell}">` +
    (identity.length ? `<p style="margin:0 0 8px 0">${identity.map(escapeHtml).join("<br>")}</p>` : "") +
    `<p style="margin:0">${escapeHtml(footer.reason)} <a href="${escapeHtml(footer.url)}" style="color:#666666;text-decoration:underline">${escapeHtml(footer.unsubscribe)}</a></p>` +
    `</td></tr></tbody></table>`;
  const end = "</div></body></html>";
  const html = body.html.endsWith(end)
    ? body.html.slice(0, -end.length) + block + end
    : body.html.replace(/<\/body>/i, `${block}</body>`);
  const text =
    `${body.text.trimEnd()}\n\n--\n` +
    (identity.length ? `${identity.join("\n")}\n` : "") +
    `${footer.reason}\n${footer.unsubscribe}: ${footer.url}\n`;
  return { html, text };
}
