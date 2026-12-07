// DOM and API helpers. Every node is built with createElement and
// textContent: API data is never parsed as HTML.
import { t } from "./i18n.js";

export const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

export const button = (label, onClick, className = "kb-btn kb-btn-primary") => {
  const b = el("button", className, label);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
};

/** An in-app link; the router in app.js handles the click. */
export const link = (href, text, className) => {
  const a = el("a", className, text);
  a.href = href;
  return a;
};

let fieldId = 0;
/** A labelled input, textarea or select. Returns { wrap, input }. */
export const field = (label, tag = "input", options = {}) => {
  const wrap = el("div", "field kb-field");
  const input = el(tag, "input kb-input");
  input.id = `f${++fieldId}`;
  const lab = el("label", "kb-label", label);
  lab.htmlFor = input.id;
  wrap.append(lab, input);
  if (options.hint) {
    const hint = el("p", "hint kb-hint", options.hint);
    hint.id = `${input.id}-hint`;
    input.setAttribute("aria-describedby", hint.id);
    wrap.append(hint);
  }
  return { wrap, input };
};

/** A labelled checkbox. Returns { wrap, input }. */
export const checkbox = (label, checked) => {
  const wrap = el("div", "check kb-check");
  const input = el("input", "kb-checkbox");
  input.type = "checkbox";
  input.id = `f${++fieldId}`;
  input.checked = checked;
  const lab = el("label", "kb-label", label);
  lab.htmlFor = input.id;
  wrap.append(input, lab);
  return { wrap, input };
};

/** A message box (the design system's alert). kind: "info" | "ok" | "error". */
export const notice = (text, kind = "info") => {
  const tone = { ok: "success", error: "danger", info: "accent" }[kind] ?? "accent";
  const box = el("p", `notice notice-${kind} kb-alert kb-tone-${tone}`, text);
  box.setAttribute("role", kind === "error" ? "alert" : "status");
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
