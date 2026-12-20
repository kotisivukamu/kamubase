// DOM and API helpers. Every node is built with createElement and
// textContent: API data is never parsed as HTML.
import { t } from "./i18n.js";

export const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

const VARIANTS = { primary: undefined, secondary: "outline", ghost: "ghost" };

/**
 * Basecoat's button look on a node. style: "primary", "secondary" or
 * "ghost", optionally followed by " sm" ("ghost sm").
 */
export const asButton = (node, style = "primary") => {
  const [kind, size] = style.split(" ");
  node.classList.add("btn");
  const variant = VARIANTS[kind];
  if (variant) node.dataset.variant = variant;
  if (size) node.dataset.size = size;
  return node;
};

export const button = (label, onClick, style = "primary") => {
  const b = asButton(el("button", null, label), style);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
};

/**
 * An in-app link; the router in app.js handles the click. style: a button
 * look as asButton takes ("primary", "ghost sm"), else class names.
 */
export const link = (href, text, style) => {
  const a = el("a", null, text);
  a.href = href;
  if (style && style.split(" ")[0] in VARIANTS) asButton(a, style);
  else if (style) a.className = style;
  return a;
};

// Lucide icons (ISC), the same drawings as the library's icon() on the
// server pages, built as SVG nodes.
const SVG = "http://www.w3.org/2000/svg";
const ICONS = {
  check: [["path", { d: "M20 6 9 17l-5-5" }]],
  lock: [["rect", { width: "18", height: "11", x: "3", y: "11", rx: "2", ry: "2" }], ["path", { d: "M7 11V7a5 5 0 0 1 10 0v4" }]],
  video: [["path", { d: "m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5" }], ["rect", { x: "2", y: "6", width: "14", height: "12", rx: "2" }]],
  eye: [["path", { d: "M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" }], ["circle", { cx: "12", cy: "12", r: "3" }]],
  edit: [["path", { d: "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" }], ["path", { d: "m15 5 4 4" }]],
  download: [["path", { d: "M12 15V3" }], ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }], ["path", { d: "m7 10 5 5 5-5" }]],
  "chevron-left": [["path", { d: "m15 18-6-6 6-6" }]],
  "chevron-right": [["path", { d: "m9 18 6-6-6-6" }]],
};

/** An inline SVG icon, hidden from screen readers unless it has a label. */
export const icon = (name, label) => {
  const svg = document.createElementNS(SVG, "svg");
  const attrs = { class: "kb-icon", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", focusable: "false" };
  if (label) Object.assign(attrs, { role: "img", "aria-label": label });
  else attrs["aria-hidden"] = "true";
  for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, v);
  for (const [tag, a] of ICONS[name]) {
    const part = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(a)) part.setAttribute(k, v);
    svg.append(part);
  }
  return svg;
};

/** Text for screen readers only. */
export const srOnly = (text) => el("span", "sr-only", text);

/** Basecoat's badge. tone: "neutral" | "success". */
export const badge = (text, tone = "neutral") => {
  const b = el("span", "badge", text);
  b.dataset.variant = tone === "neutral" ? "secondary" : tone;
  return b;
};

let fieldId = 0;
/** A labelled input, textarea or select. Returns { wrap, input }. */
export const field = (label, tag = "input", options = {}) => {
  const wrap = el("div", "field");
  const input = el(tag, tag === "select" ? "select" : tag === "textarea" ? "textarea" : "input");
  input.id = `f${++fieldId}`;
  const lab = el("label", null, label);
  lab.htmlFor = input.id;
  wrap.append(lab, input);
  if (options.hint) {
    const hint = el("p", "hint", options.hint);
    hint.id = `${input.id}-hint`;
    input.setAttribute("aria-describedby", hint.id);
    wrap.append(hint);
  }
  return { wrap, input };
};

/** A labelled checkbox. Returns { wrap, input }. */
export const checkbox = (label, checked) => {
  const wrap = el("div", "field check");
  wrap.dataset.orientation = "horizontal";
  const input = el("input", "input");
  input.type = "checkbox";
  input.id = `f${++fieldId}`;
  input.checked = checked;
  const lab = el("label", null, label);
  lab.htmlFor = input.id;
  wrap.append(input, lab);
  return { wrap, input };
};

/** A message box (the design system's alert). kind: "info" | "ok" | "error". */
export const notice = (text, kind = "info") => {
  const box = el("div", `notice notice-${kind} alert`);
  box.dataset.variant = { ok: "success", error: "destructive", info: "accent" }[kind] ?? "accent";
  box.append(el("section", null, text));
  box.setAttribute("role", kind === "error" ? "alert" : "status");
  return box;
};

/** An info box with actions in it (the design system's alert). */
export const infoBox = (extra) => {
  const box = el("div", `notice notice-info alert${extra ? ` ${extra}` : ""}`);
  box.dataset.variant = "accent";
  return box;
};

export class ApiError extends Error {
  constructor(status, data) {
    super(data?.error || `HTTP ${status}`);
    this.status = status;
    this.reason = data?.reason ?? null;
  }
}

/** Same-origin JSON call; the session cookie goes along by default. */
export async function api(path, method = "GET", body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body !== undefined ? { "content-type": "application/json" } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, null);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

/** A message for the person; server error texts are English, so they are not shown as such. */
export const errorText = (err) => {
  if (err?.userMessage) return err.userMessage;
  const status = err instanceof ApiError ? err.status : -1;
  if (status === 0) return t.network;
  if (status === 400) return t.badInput;
  if (status === 401) return t.needSignIn;
  if (status === 403) return t.forbidden;
  if (status === 404) return t.notFound;
  if (status === 409) return t.slugTaken;
  if (status === 429) return t.tooMany;
  return t.failed;
};

/** Runs an async action from a form or button: disables it meanwhile and shows errors in `status`. */
export const busy = async (control, status, action) => {
  control.disabled = true;
  status.replaceChildren();
  try {
    await action();
  } catch (err) {
    status.replaceChildren(notice(errorText(err), "error"));
  } finally {
    control.disabled = false;
  }
};
