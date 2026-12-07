// Stands in for DOMPurify in the server bundle (dist/render/render.js) only.
// DOMPurify needs a DOM, which a server has not, and the editor's renderer
// calls it on the HTML that `marked` makes of a Markdown text block. This
// keeps the same contract the editor asks for (`ALLOWED_TAGS`,
// `ALLOWED_ATTR`): other tags are dropped with their content for
// script/style-like ones and kept as text otherwise; other attributes, event
// handlers and javascript:/data: URLs are dropped. The input is the owner's
// own Markdown, so this is tidying, not the security boundary: the Html block
// lets the owner send any HTML anyway.

interface Options {
  ALLOWED_TAGS?: string[];
  ALLOWED_ATTR?: string[];
}

const DROP_WITH_CONTENT = /<(script|style|iframe|object|embed|template|noscript|textarea|title|svg|math)\b[^]*?<\/\1\s*>/gi;
const TAG = /<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g;
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const BAD_URL = /^\s*(javascript|vbscript|data):/i;

function sanitize(dirty: string, options: Options = {}): string {
  const tags = new Set((options.ALLOWED_TAGS ?? []).map((t) => t.toLowerCase()));
  const attrs = new Set((options.ALLOWED_ATTR ?? []).map((a) => a.toLowerCase()));
  return String(dirty)
    .replace(/<!--[^]*?-->/g, "")
    .replace(DROP_WITH_CONTENT, "")
    .replace(TAG, (whole, name: string, rest: string) => {
      const tag = name.toLowerCase();
      if (!tags.has(tag)) return "";
      if (whole.startsWith("</")) return `</${tag}>`;
      const kept: string[] = [];
      for (const m of rest.matchAll(ATTR)) {
        const attr = m[1]!.toLowerCase();
        const value = m[2] ?? m[3] ?? m[4] ?? "";
        if (!attrs.has(attr) || attr.startsWith("on")) continue;
        if ((attr === "href" || attr === "src" || attr === "srcset") && BAD_URL.test(value)) continue;
        kept.push(`${attr}="${value.replace(/"/g, "&quot;")}"`);
      }
      return `<${tag}${kept.length ? " " + kept.join(" ") : ""}${whole.endsWith("/>") ? " /" : ""}>`;
    })
    // A stray "<" left by a broken tag must not open one in the output.
    .replace(/<(?![a-z/])/gi, "&lt;");
}

const DOMPurify = { sanitize, isSupported: true, addHook() {}, removeHook() {}, setConfig() {} };
export default DOMPurify;
