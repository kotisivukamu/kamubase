import { createHmac, timingSafeEqual } from "node:crypto";

// The control plane's form token. The Origin check alone let any HTML that
// lands on the instance's own origin (an app page showing author HTML, a
// bug in one) post to /_/ with the superadmin's cookie and the right
// Origin. So every state-changing request under /_/ made with a superadmin
// session also carries a token bound to that session: a hidden field in
// every POST form of a control plane page (added to the HTML on its way
// out, so no page can forget it) or the KB-CSRF header (ui.js and front.js
// read it from <meta name="kb-csrf">). Missing or wrong: 403.

/** The form field every POST form of a control plane page carries. */
export const CSRF_FIELD = "kb_csrf";
/** The header fetches send (ui.js, front.js). */
export const CSRF_HEADER = "kb-csrf";

/** Tokens of one instance: an HMAC of the superadmin session id, keyed from the instance secret. */
export function csrfTokens(instanceSecret: string): { token(sessionId: string): string; matches(sent: string | null | undefined, sessionId: string): boolean } {
  const key = createHmac("sha256", instanceSecret).update("kamubase control plane form token v1").digest();
  const token = (sessionId: string) => createHmac("sha256", key).update(sessionId).digest("base64url");
  return {
    token,
    matches(sent, sessionId) {
      if (typeof sent !== "string" || sent === "") return false;
      const a = Buffer.from(sent);
      const b = Buffer.from(token(sessionId));
      return a.length === b.length && timingSafeEqual(a, b);
    },
  };
}

const FORM_TAG = /<form\b[^>]*>/gi;
const POST = /\bmethod\s*=\s*["']?post\b/i;

/**
 * The page with the token in: a hidden field right after the start tag of
 * every POST form, and a meta tag in the head for scripts. Values in the
 * library's pages are escaped, so a `<form` here is markup the page wrote.
 */
export function withCsrf(page: string, token: string): string {
  const field = `<input type="hidden" name="${CSRF_FIELD}" value="${token}">`;
  const out = page.replace(FORM_TAG, (tag) => (POST.test(tag) ? `${tag}${field}` : tag));
  return out.replace(/<\/head>/i, `<meta name="kb-csrf" content="${token}">\n</head>`);
}
