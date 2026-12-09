// A small Markdown subset for lesson bodies: paragraphs, # to ### headings,
// lists, **bold**, *italic*, `code`, fenced code blocks and links. parse()
// gives a plain tree (tested in Node), render() turns it into DOM nodes with
// textContent only. Nothing is ever parsed as HTML, and only http(s) and
// mailto links become links.

const FENCE = /^\s*```/;
const HEADING = /^(#{1,3})\s+(.*?)(?:\s+#+)?\s*$/;
const UL = /^\s*[-*+]\s+(.*)$/;
const OL = /^\s*(\d{1,9})[.)]\s+(.*)$/;

/** The href for a link target, or null when it may not become a link. */
export function safeHref(raw) {
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
}

/** Inline content: text, strong, em, code and (when allowed) link nodes. */
export function parseInline(s, links = true) {
  const out = [];
  let text = "";
  const flush = () => {
    if (text) out.push({ type: "text", text });
    text = "";
  };
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < s.length && "\\`*_[]()#+-.!".includes(s[i + 1])) {
      text += s[i + 1];
      i += 2;
      continue;
    }
    if (ch === "`") {
      const end = s.indexOf("`", i + 1);
      if (end > i + 1) {
        flush();
        out.push({ type: "code", text: s.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (s.startsWith("**", i)) {
      const end = s.indexOf("**", i + 2);
      if (end > i + 2) {
        flush();
        out.push({ type: "strong", children: parseInline(s.slice(i + 2, end), links) });
        i = end + 2;
        continue;
      }
    }
    if (ch === "*" && s[i + 1] && !/[\s*]/.test(s[i + 1])) {
      // The closing star must follow a non-space and not be part of "**".
      let end = i + 1;
      while ((end = s.indexOf("*", end + 1)) !== -1) {
        if (s[end + 1] !== "*" && !/\s/.test(s[end - 1])) break;
        if (s[end + 1] === "*") end++;
      }
      if (end !== -1) {
        flush();
        out.push({ type: "em", children: parseInline(s.slice(i + 1, end), links) });
        i = end + 1;
        continue;
      }
    }
    if (ch === "[" && links) {
      const mid = s.indexOf("](", i + 1);
      const end = mid === -1 ? -1 : s.indexOf(")", mid + 2);
      const href = end === -1 ? null : safeHref(s.slice(mid + 2, end));
      if (href && mid > i + 1) {
        flush();
        out.push({ type: "link", href, children: parseInline(s.slice(i + 1, mid), false) });
        i = end + 1;
        continue;
      }
    }
    text += ch;
    i++;
  }
  flush();
  return out;
}

const startsBlock = (line) => FENCE.test(line) || HEADING.test(line) || UL.test(line) || OL.test(line);

/** Block tree: heading, paragraph, list and code nodes. */
export function parse(src) {
  const lines = String(src ?? "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      i++;
      continue;
    }
    if (FENCE.test(line)) {
      const code = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i])) code.push(lines[i++]);
      i++; // the closing fence, or past the end
      blocks.push({ type: "code", text: code.join("\n") });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length, children: parseInline(heading[2]) });
      i++;
      continue;
    }
    const ordered = OL.test(line);
    if (ordered || UL.test(line)) {
      const marker = ordered ? OL : UL;
      const items = [];
      const start = ordered ? Number(OL.exec(line)[1]) : 1;
      while (i < lines.length) {
        const m = marker.exec(lines[i]);
        if (m) {
          items.push(ordered ? m[2] : m[1]);
        } else if (items.length && /^\s+\S/.test(lines[i]) && !startsBlock(lines[i])) {
          // An indented line continues the item above it.
          items[items.length - 1] += " " + lines[i].trim();
        } else {
          break;
        }
        i++;
      }
      blocks.push({ type: "list", ordered, start, items: items.map((item) => parseInline(item)) });
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() !== "" && (para.length === 0 || !startsBlock(lines[i]))) {
      para.push(lines[i].trim());
      i++;
    }
    // Lesson bodies are often plain text, so a single newline stays a line break.
    const children = [];
    para.forEach((l, n) => {
      if (n > 0) children.push({ type: "br" });
      children.push(...parseInline(l));
    });
    blocks.push({ type: "paragraph", children });
  }
  return blocks;
}

function inlineNodes(nodes) {
  return nodes.map((node) => {
    if (node.type === "text") return document.createTextNode(node.text);
    if (node.type === "br") return document.createElement("br");
    if (node.type === "code") {
      const code = document.createElement("code");
      code.textContent = node.text;
      return code;
    }
    const tag = node.type === "link" ? "a" : node.type;
    const elem = document.createElement(tag);
    if (node.type === "link") {
      elem.href = node.href;
      elem.rel = "noopener noreferrer";
    }
    elem.append(...inlineNodes(node.children));
    return elem;
  });
}

/** The body as DOM nodes. Page headings start at h2, since the lesson title is the h1. */
export function render(src) {
  const frag = document.createDocumentFragment();
  for (const block of parse(src)) {
    let node;
    if (block.type === "heading") {
      node = document.createElement(`h${block.level + 1}`);
      node.append(...inlineNodes(block.children));
    } else if (block.type === "paragraph") {
      node = document.createElement("p");
      node.append(...inlineNodes(block.children));
    } else if (block.type === "list") {
      node = document.createElement(block.ordered ? "ol" : "ul");
      if (block.ordered && block.start !== 1) node.start = block.start;
      for (const item of block.items) {
        const li = document.createElement("li");
        li.append(...inlineNodes(item));
        node.append(li);
      }
    } else {
      node = document.createElement("pre");
      const code = document.createElement("code");
      code.textContent = block.text;
      node.append(code);
    }
    frag.append(node);
  }
  return frag;
}
