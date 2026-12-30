// kamubase UI behaviours, loaded on every library page from the instance
// itself (script-src 'self', no inline script). Everything is wired by data
// attributes the server writes, and builds nodes with textContent only.
//   data-kb="sign-out"           signs out (data-kb-auth: the pool's base path, default /auth),
//                                then to data-kb-home (default /)
//   data-kb-lang="en"            switches the language (POST /_kamubase/lang) and reloads
//   data-kb-copy[="text"]        copies the text, or the nearest code block
//   data-kb-open="dialog-id"     opens a <dialog class="dialog"> or "sheet" (Basecoat's); data-kb-close or a
//                                <form method="dialog"> closes it, so does a click on the backdrop
//   data-kb-confirm="question"   asks first (on a button, link or form)
//   form[data-kb-autosubmit]     submits when a select in it changes
//   [data-kb-savebar="form-id"]  shows "unsaved changes" once that form is edited, and asks before
//                                the page is left with them
//   .dropdown-menu               Basecoat's (basecoat.js, loaded first, opens, closes and moves through
//                                them, and initialises one a partial update swaps in); here only:
//                                inside a table or card, which clip, the open list is pinned to the viewport
//   form|a[data-kb-target="name"] a partial update: sent in the background, the
//                                named [data-kb-region]s of the answer replace this page's
//                                (data-kb-done: what to say after a successful post)
//   .kb-sidebar                  as a strip of tabs (phones): the current page scrolled into view at load
//   links                        prefetched on hover (65 ms), touch and focus (body[data-kb-prefetch])
//   loading                      a bar at the top while a page, a partial update or a form post is on
//                                its way (shown after 120 ms); the clicked sidebar item and submit button
//                                answer at once. kb.loading(true|false) for page scripts.
// In-page tabs are Basecoat's (.tabs with role=tablist). After a partial update Basecoat's own
// MutationObserver initialises the new region's components; ui.js wires its savebars.
// For page scripts: window.kb.toast(text, tone), kb.toastAfterReload(text, tone), kb.confirm(options),
// kb.flushPrefetch() after a change made by a script of its own.
// Under /_/ every fetch carries the KB-CSRF header from <meta name="kb-csrf">.
// Page-to-page view transitions (ui.css): the browser rejects a transition's
// promises when it gives one up (the window was resized mid-navigation, the
// tab was hidden). Nothing is wrong then, so the rejection is taken here
// and does not surface as an uncaught error.
for (const type of ["pageswap", "pagereveal"]) {
  window.addEventListener(type, (e) => {
    const t = e.viewTransition;
    if (!t) return;
    for (const p of [t.ready, t.finished, t.updateCallbackDone]) if (p) p.catch(() => {});
  });
}

(() => {
  const body = document.body;

  // The loading bar: one element at the top, shown only when something
  // takes longer than 120 ms so a quick answer does not flash. Counted, so
  // overlapping partial updates keep it until the last one is done.
  const bar = document.createElement("div");
  bar.className = "kb-loadbar";
  bar.setAttribute("aria-hidden", "true");
  body.append(bar);
  let loads = 0;
  let barTimer = 0;
  const loading = (on) => {
    loads = Math.max(0, loads + (on ? 1 : -1));
    clearTimeout(barTimer);
    if (loads > 0) {
      if (!bar.classList.contains("kb-loadbar-on")) barTimer = setTimeout(() => bar.classList.add("kb-loadbar-on"), 120);
    } else if (bar.classList.contains("kb-loadbar-on")) {
      bar.classList.add("kb-loadbar-done");
      barTimer = setTimeout(() => bar.classList.remove("kb-loadbar-on", "kb-loadbar-done"), 250);
    }
  };
  // A full page load: the bar stays until the browser leaves this page. Back
  // from the back-forward cache, the page is as it was left: clear it.
  let leaveTimer = 0;
  const leaving = (url) => {
    // Downloads and other GETs that act (the server's list) never leave the page.
    if (url && Array.isArray(noPrefetch) && noPrefetch.some((p) => url.pathname.startsWith(p))) return false;
    if (leaveTimer) return true;
    loading(true);
    // A safety net: a page that never came (a download the list missed).
    leaveTimer = setTimeout(() => {
      leaveTimer = 0;
      loading(false);
      for (const b of document.querySelectorAll('.btn[aria-busy="true"][data-kb-nav-busy]')) {
        b.removeAttribute("aria-busy");
        b.removeAttribute("data-kb-nav-busy");
      }
    }, 20000);
    return true;
  };
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    clearTimeout(leaveTimer);
    leaveTimer = 0;
    loads = 1;
    loading(false);
    for (const b of document.querySelectorAll('.btn[aria-busy="true"][data-kb-nav-busy]')) {
      b.removeAttribute("aria-busy");
      b.removeAttribute("data-kb-nav-busy");
    }
  });
  // The control plane's form token (<meta name="kb-csrf">), sent with every fetch a page makes; other pages have none.
  const csrfHeader = () => {
    const token = document.querySelector('meta[name="kb-csrf"]')?.getAttribute("content");
    return token ? { "KB-CSRF": token } : {};
  };
  const texts = {
    copied: body.dataset.kbCopied || "Copied",
    cancel: body.dataset.kbCancel || "Cancel",
    confirm: body.dataset.kbConfirmLabel || "Confirm",
    close: body.dataset.kbClose || "Close",
    updated: body.dataset.kbUpdated || "Updated",
    failed: body.dataset.kbFailed || "That did not work. Try again.",
  };
  const SVG = "http://www.w3.org/2000/svg";
  // Lucide's circle-check, circle-x and info (ISC licence; see html.ts).
  const ICON_PATHS = {
    success: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "m16 9-5.5 5.5L8 12"],
    danger: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "m15 9-6 6", "m9 9 6 6"],
    accent: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "M12 16v-4", "M12 8h.01"],
  };
  const svgIcon = (tone) => {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", "kb-icon");
    svg.setAttribute("aria-hidden", "true");
    for (const [k, v] of [["fill", "none"], ["stroke", "currentColor"], ["stroke-width", "2"], ["stroke-linecap", "round"], ["stroke-linejoin", "round"]]) svg.setAttribute(k, v);
    for (const d of ICON_PATHS[tone] || ICON_PATHS.accent) {
      const path = document.createElementNS(SVG, "path");
      path.setAttribute("d", d);
      svg.append(path);
    }
    return svg;
  };
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  // ---------- Toasts ----------
  const toaster = () => {
    let region = document.querySelector(".kb-toaster");
    if (!region) {
      region = el("div", "kb-toaster");
      region.setAttribute("role", "status");
      region.setAttribute("aria-live", "polite");
      body.append(region);
    }
    return region;
  };
  /** A short message in the corner. tone: "success" | "danger" | "accent". */
  const toast = (text, tone = "success", timeout = 4000) => {
    const node = el("div", "kb-toast");
    node.dataset.tone = tone;
    node.append(svgIcon(tone), el("p", "kb-toast-text", text));
    toaster().append(node);
    setTimeout(() => {
      node.dataset.leaving = "";
      setTimeout(() => node.remove(), 250);
    }, timeout);
    return node;
  };
  const PENDING = "kb-toast";
  const toastAfterReload = (text, tone = "success") => {
    try {
      sessionStorage.setItem(PENDING, JSON.stringify({ text, tone }));
    } catch {}
  };
  try {
    const pending = sessionStorage.getItem(PENDING);
    if (pending) {
      sessionStorage.removeItem(PENDING);
      const { text, tone } = JSON.parse(pending);
      if (typeof text === "string") toast(text, tone);
    }
  } catch {}

  // ---------- Dialogs and confirm ----------
  const openDialog = (dialog) => {
    if (dialog && !dialog.open) dialog.showModal();
  };
  let confirmDialog = null;
  /** Asks a question in a modal. Resolves true on confirm. */
  const confirm = ({ text, title, confirmLabel, danger } = {}) =>
    new Promise((resolve) => {
      // Basecoat's alert dialog: no close button, the backdrop does not close it; an answer is needed.
      if (!confirmDialog) {
        confirmDialog = el("dialog", "alert-dialog");
        confirmDialog.setAttribute("role", "alertdialog");
        confirmDialog.setAttribute("aria-labelledby", "kb-confirm-title");
        confirmDialog.setAttribute("aria-describedby", "kb-confirm-text");
        body.append(confirmDialog);
      }
      const d = confirmDialog;
      const content = el("div");
      const header = el("header");
      const heading = el("h2", "", title || text);
      heading.id = "kb-confirm-title";
      header.append(heading);
      const p = el("p", "", title ? text : "");
      p.id = "kb-confirm-text";
      if (title) header.append(p);
      const footer = el("footer");
      const cancel = el("button", "btn", texts.cancel);
      cancel.type = "button";
      cancel.dataset.variant = "outline";
      const ok = el("button", "btn", confirmLabel || texts.confirm);
      ok.type = "button";
      if (danger) ok.dataset.variant = "destructive";
      footer.append(cancel, ok);
      content.append(header, footer);
      d.replaceChildren(content);
      let answer = false;
      cancel.addEventListener("click", () => d.close());
      ok.addEventListener("click", () => {
        answer = true;
        d.close();
      });
      d.addEventListener("close", () => resolve(answer), { once: true });
      d.showModal();
      (danger ? cancel : ok).focus();
    });

  document.addEventListener(
    "click",
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const asking = target.closest("[data-kb-confirm]:not(form)");
      if (asking) {
        if (asking.dataset.kbConfirmed) {
          delete asking.dataset.kbConfirmed;
        } else {
          event.preventDefault();
          event.stopImmediatePropagation();
          confirm({
            text: asking.dataset.kbConfirm,
            title: asking.dataset.kbConfirmTitle,
            confirmLabel: asking.dataset.kbConfirmLabel,
            danger: asking.hasAttribute("data-kb-confirm-danger"),
          }).then((yes) => {
            if (!yes) return asking.focus();
            asking.dataset.kbConfirmed = "1";
            asking.click();
          });
          return;
        }
      }
      const opener = target.closest("[data-kb-open]");
      if (opener) {
        event.preventDefault();
        openDialog(document.getElementById(opener.dataset.kbOpen));
      }
      const closer = target.closest("[data-kb-close]");
      if (closer) closer.closest("dialog")?.close();
      // A click beside the box closes it: the open dialog covers the viewport (ui.css), Basecoat's
      // box is its child, so a click on the dialog element itself is outside the box.
      if (target instanceof HTMLDialogElement && (target.classList.contains("dialog") || target.classList.contains("sheet"))) target.close();
    },
    true,
  );
  document.addEventListener(
    "submit",
    (event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || !form.hasAttribute("data-kb-confirm")) return;
      if (form.dataset.kbConfirmed) return void delete form.dataset.kbConfirmed;
      event.preventDefault();
      event.stopImmediatePropagation();
      const submitter = event.submitter;
      confirm({
        text: form.dataset.kbConfirm,
        title: form.dataset.kbConfirmTitle,
        confirmLabel: form.dataset.kbConfirmLabel,
        danger: form.hasAttribute("data-kb-confirm-danger"),
      }).then((yes) => {
        if (!yes) return;
        form.dataset.kbConfirmed = "1";
        form.requestSubmit(submitter || undefined);
      });
    },
    true,
  );

  // ---------- Sign out ----------
  document.addEventListener("click", async (event) => {
    const button = event.target instanceof Element && event.target.closest('[data-kb="sign-out"]');
    if (!button) return;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    try {
      await fetch(`${button.dataset.kbAuth || "/auth"}/sign-out`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", ...csrfHeader() },
        body: "{}",
      });
    } finally {
      location.assign(button.dataset.kbHome || "/");
    }
  });

  // ---------- Language (a menu's items; the switch elsewhere is a plain form) ----------
  document.addEventListener("click", async (event) => {
    const item = event.target instanceof Element && event.target.closest("[data-kb-lang]");
    if (!item) return;
    item.setAttribute("aria-busy", "true");
    try {
      await fetch("/_kamubase/lang", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lang: item.dataset.kbLang }),
      });
    } finally {
      location.reload();
    }
  });

  // ---------- Copy ----------
  document.addEventListener("click", async (event) => {
    const button = event.target instanceof Element && event.target.closest("[data-kb-copy]");
    if (!button) return;
    const text = button.dataset.kbCopy || button.closest(".kb-codeblock")?.querySelector("pre")?.textContent || "";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // No clipboard (an http page, an old browser): select the text instead.
      const pre = button.closest(".kb-codeblock")?.querySelector("pre");
      if (pre) getSelection()?.selectAllChildren(pre);
      return;
    }
    const label = button.querySelector("span:not(.sr-only)") || button;
    const before = label.textContent;
    label.textContent = texts.copied;
    setTimeout(() => (label.textContent = before), 1600);
  });

  // ---------- Menus ----------
  // Basecoat's dropdown menus (basecoat.js) are absolutely positioned, so a
  // table's scrolling frame or a card would clip an open list: there it is
  // pinned to the viewport instead (CSSOM, which the CSP allows; no style
  // attribute), and closed on scroll, where it would drift from its button.
  const pinned = new Set();
  const pin = (root) => {
    const button = root.querySelector(":scope > button");
    const list = root.querySelector(":scope > [data-popover]");
    if (!button || !list || button.getAttribute("aria-expanded") !== "true" || !root.closest(".kb-table-wrap, .card")) return;
    const r = button.getBoundingClientRect();
    list.style.position = "fixed";
    list.style.margin = "0";
    list.style.right = "auto";
    list.style.bottom = "auto";
    const width = list.offsetWidth;
    const left = list.dataset.align === "start" ? r.left : r.right - width;
    list.style.left = `${Math.max(8, Math.min(left, innerWidth - width - 8))}px`;
    const below = r.bottom + 4;
    list.style.top = `${below + list.offsetHeight > innerHeight - 8 ? Math.max(8, r.top - list.offsetHeight - 4) : below}px`;
    pinned.add(root);
  };
  // basecoat.js announces an opening menu before it shows it.
  document.addEventListener("basecoat:popover", (event) => {
    const root = event.detail?.source;
    if (root instanceof Element && root.classList.contains("dropdown-menu")) queueMicrotask(() => pin(root));
  });
  addEventListener(
    "scroll",
    (event) => {
      for (const root of pinned) {
        if (event.target instanceof Node && root.contains(event.target)) continue;
        pinned.delete(root);
        if (typeof root.close === "function" && root.querySelector(":scope > button")?.getAttribute("aria-expanded") === "true") root.close(false);
      }
    },
    true,
  );

  // ---------- Forms ----------
  document.addEventListener("change", (event) => {
    const form = event.target instanceof HTMLSelectElement && event.target.closest("form[data-kb-autosubmit]");
    if (form) form.requestSubmit();
  });
  const savebars = (root) => {
  for (const bar of root.querySelectorAll("[data-kb-savebar]")) {
    const form = document.getElementById(bar.dataset.kbSavebar);
    const status = bar.querySelector(".kb-savebar-status");
    if (!form || !status) continue;
    // Dirty only while the form differs from what the page loaded with:
    // typing a change and taking it back leaves the bar quiet again.
    const initial = status.textContent;
    const state = () => new URLSearchParams(new FormData(form)).toString();
    let loaded = state();
    const update = () => {
      if (state() === loaded) {
        delete bar.dataset.dirty;
        status.textContent = initial;
      } else {
        bar.dataset.dirty = "";
        status.textContent = status.dataset.unsaved || "";
      }
    };
    form.addEventListener("input", update);
    form.addEventListener("change", update);
    // Saving is leaving on purpose: no question then.
    form.addEventListener("submit", () => delete bar.dataset.dirty);
    form.addEventListener("reset", () => setTimeout(update));
    // Browsers may restore typed values on back/forward; take them as the baseline only on a fresh load.
    window.addEventListener("pageshow", (e) => (e.persisted ? update() : (loaded = state())));
  }
  };

  // Leave protection: closing the tab or following a link with unsaved
  // changes asks first (the browser's own question).
  addEventListener("beforeunload", (event) => {
    if (document.querySelector("[data-kb-savebar][data-dirty]")) event.preventDefault();
  });

  /** What needs wiring in a piece of page: the whole page at load, a region after an update. (Basecoat's components wire themselves.) */
  const wire = (root) => {
    savebars(root);
  };
  wire(document);

  // ---------- Prefetch ----------
  // Same-origin links are fetched ahead when the pointer rests on them
  // (65 ms), on touchstart and on keyboard focus, by a speculation rule
  // (Chromium): the browser keeps the answer in memory for this page only
  // and uses it once. No HTTP cache is involved, so the pages stay no-store.
  // A rule is dropped after 30 s and every rule is dropped after a change
  // made here (a partial post), so a prefetched page is never older than
  // the last change. Never: other origins, targets, downloads, sign-out and
  // confirm links, data-no-prefetch, the server's list of paths that do
  // something on GET (body[data-kb-prefetch]), Save-Data.
  let noPrefetch = null;
  try {
    noPrefetch = JSON.parse(body.dataset.kbPrefetch || "null");
  } catch {}
  const prefetchOn = Array.isArray(noPrefetch) && !navigator.connection?.saveData;
  const speculation = prefetchOn && typeof HTMLScriptElement.supports === "function" && HTMLScriptElement.supports("speculationrules");
  const RULE_TTL = 30_000;
  const PARTIAL_TTL = 10_000;
  const MAX_RULES = 20;
  const rules = new Map(); // url -> rule script
  const partialCache = new Map(); // targets + url -> { promise, at }
  const dropRule = (href) => {
    rules.get(href)?.remove();
    rules.delete(href);
  };
  const flushPrefetch = () => {
    for (const href of [...rules.keys()]) dropRule(href);
    partialCache.clear();
  };
  const prefetchUrl = (a) => {
    if (!(a instanceof HTMLAnchorElement) || !a.href) return null;
    if (a.hasAttribute("download") || (a.target && a.target !== "_self") || a.closest("[data-no-prefetch]")) return null;
    if (a.hasAttribute("data-kb") || a.hasAttribute("data-kb-confirm") || a.hasAttribute("data-kb-open") || a.getAttribute("aria-disabled") === "true") return null;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
    // This page itself, or a #part of it.
    if (url.pathname === location.pathname && url.search === location.search) return null;
    if (noPrefetch.some((prefix) => url.pathname.startsWith(prefix))) return null;
    url.hash = "";
    return url;
  };
  const prefetch = (a) => {
    if (!prefetchOn) return;
    const url = prefetchUrl(a);
    if (!url) return;
    if (a.dataset.kbTarget) return void partialGet(url.href, a.dataset.kbTarget.split(/\s+/), { prefetch: true });
    if (!speculation || rules.has(url.href)) return;
    if (rules.size >= MAX_RULES) dropRule(rules.keys().next().value);
    const rule = document.createElement("script");
    rule.type = "speculationrules";
    rule.textContent = JSON.stringify({ prefetch: [{ source: "list", urls: [url.href], referrer_policy: "same-origin" }] });
    document.head.append(rule);
    rules.set(url.href, rule);
    setTimeout(() => rules.get(url.href) === rule && dropRule(url.href), RULE_TTL);
  };
  const linkOf = (target) => (target instanceof Element ? target.closest("a[href]") : null);
  let hovered = null;
  let dwell = 0;
  document.addEventListener("pointerover", (event) => {
    const a = linkOf(event.target);
    if (!a || a === hovered) return;
    hovered = a;
    clearTimeout(dwell);
    dwell = setTimeout(() => prefetch(a), 65);
  }, { passive: true });
  document.addEventListener("pointerout", (event) => {
    if (!hovered || (event.relatedTarget instanceof Node && hovered.contains(event.relatedTarget))) return;
    clearTimeout(dwell);
    hovered = null;
  }, { passive: true });
  document.addEventListener("touchstart", (event) => {
    const a = linkOf(event.target);
    if (a) prefetch(a);
  }, { passive: true, capture: true });
  document.addEventListener("focusin", (event) => {
    const a = linkOf(event.target);
    if (a) prefetch(a);
  });
  // Back to this page from the back/forward cache: what was fetched ahead may be old.
  window.addEventListener("pageshow", (event) => event.persisted && flushPrefetch());

  // ---------- Partial updates ----------
  // A form or link with data-kb-target="name ..." is sent with fetch and the
  // header KB-Partial; the answer's [data-kb-region] elements of those names
  // replace this page's. The server (partial.ts) follows a redirect back to
  // this page itself and answers KB-Redirect for any other, which is
  // followed as a navigation. 4xx with the regions (a form with its errors)
  // is swapped in like a success; 5xx, no network or an answer without them
  // leave the page as it was, with a toast. Without JS the same form posts.
  const announcer = el("div", "sr-only");
  announcer.setAttribute("aria-live", "polite");
  body.append(announcer);
  const announce = (text) => {
    announcer.textContent = "";
    setTimeout(() => (announcer.textContent = text), 50);
  };
  const regionSelector = (name) => `[data-kb-region="${CSS.escape(name)}"]`;
  const regionsOf = (names) => names.map((name) => document.querySelector(regionSelector(name))).filter(Boolean);
  const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';
  const signature = (node) =>
    [node.tagName, node.getAttribute("name") || "", node.getAttribute("type") || "", (node.textContent || "").trim().slice(0, 80)].join("|");
  const ownerKey = (node) => node.closest("form")?.getAttribute("action") ?? node.getAttribute("href") ?? "";
  /** The control in use, described so its counterpart can be found in the new content. */
  const rememberFocus = (regions, trigger) => {
    const active = document.activeElement;
    const inside = (node) => node instanceof Element && regions.some((r) => r.contains(node));
    const node = inside(active) ? active : (!active || active === body || active === trigger) && inside(trigger) ? trigger : null;
    if (!node) return null;
    const region = regions.find((r) => r.contains(node));
    const sig = signature(node);
    const same = [...region.querySelectorAll(FOCUSABLE)].filter((x) => signature(x) === sig);
    return {
      region: region.dataset.kbRegion,
      sig,
      key: ownerKey(node),
      index: Math.max(0, same.indexOf(node)),
      selection: typeof node.selectionStart === "number" ? [node.selectionStart, node.selectionEnd] : null,
    };
  };
  /** The same control again (same form or link), else the same kind at the same place (the next row's), else the region. */
  const restoreFocus = (memo) => {
    if (!memo || (document.activeElement && document.activeElement !== body && document.activeElement.isConnected)) return;
    const region = document.querySelector(regionSelector(memo.region));
    if (!region) return;
    const same = [...region.querySelectorAll(FOCUSABLE)].filter((x) => signature(x) === memo.sig && !x.disabled);
    const next = same.find((x) => ownerKey(x) === memo.key) || same[Math.min(memo.index, same.length - 1)] || region;
    next.focus({ preventScroll: true });
    if (memo.selection && typeof next.setSelectionRange === "function") {
      try {
        next.setSelectionRange(...memo.selection);
      } catch {}
    }
  };
  const failed = (message) => toast(message || texts.failed, "danger", 6000);
  const latest = new Map(); // region name -> number of the newest request for it
  let requests = 0;

  /** Sends the request; resolves to { res, text }, rejects on no network. */
  const send = (url, init, names) =>
    fetch(url, {
      credentials: "same-origin",
      ...init,
      headers: { "KB-Partial": names.join(" "), "KB-From": location.pathname, Accept: "text/html", ...csrfHeader() },
    }).then(async (res) => ({ res, text: await res.text() }));

  /** Puts the answer in place. Resolves true when the page was updated or a navigation started. */
  const apply = async (pending, names, ctx) => {
    const n = ++requests;
    for (const name of names) latest.set(name, n);
    const current = () => names.every((name) => latest.get(name) === n);
    const regions = regionsOf(names);
    const memo = rememberFocus(regions, ctx.trigger);
    // What each text field held when the request left, to tell what was typed while waiting.
    const TEXTUAL = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="url"], input[type="tel"], input[type="number"]';
    const before = new Map(regions.flatMap((r) => [...r.querySelectorAll(TEXTUAL)]).map((f) => [f, f.value]));
    for (const r of regions) r.setAttribute("aria-busy", "true");
    // A dim only when it takes a while: a quick answer should not flash.
    const slow = setTimeout(() => regions.forEach((r) => r.setAttribute("data-kb-loading", "")), 150);
    loading(true);
    let settled = false;
    const settle = () => {
      if (!settled) loading(false);
      settled = true;
      clearTimeout(slow);
      for (const r of regions) {
        r.removeAttribute("aria-busy");
        r.removeAttribute("data-kb-loading");
      }
    };
    let res;
    let text;
    try {
      ({ res, text } = await pending);
    } catch {
      settle();
      if (current()) failed();
      return false;
    } finally {
      settle();
    }
    if (!current()) return false; // a newer request for the same regions won
    if (ctx.method !== "GET") flushPrefetch();
    const redirect = res.headers.get("kb-redirect");
    if (redirect) return location.assign(redirect), true;
    if (res.status === 401) return location.reload(), true;
    if (res.status >= 500) return failed(), false;
    const finalUrl = res.headers.get("kb-location") || (ctx.method === "GET" ? ctx.url : null);
    const html = (res.headers.get("content-type") || "").includes("text/html");
    const doc = html ? new DOMParser().parseFromString(text, "text/html") : null;
    const fresh = doc ? names.map((name) => doc.querySelector(regionSelector(name))) : [];
    if (!doc || fresh.some((f) => !f)) {
      if (res.ok && ctx.method === "GET") return location.assign(finalUrl || ctx.url), true;
      let message = "";
      try {
        message = JSON.parse(text).error || "";
      } catch {}
      failed(res.ok ? "" : message);
      return false;
    }
    // Someone typing in a field while its region was on the way keeps what
    // they typed, the caret and the focus: the swap must not eat keystrokes.
    const typing = document.activeElement;
    const typed =
      before.has(typing) && before.get(typing) !== typing.value
        ? {
            region: typing.closest("[data-kb-region]")?.dataset.kbRegion,
            sig: signature(typing),
            key: ownerKey(typing),
            value: typing.value,
            selection: [typing.selectionStart, typing.selectionEnd],
          }
        : null;
    names.forEach((name, i) => {
      const old = document.querySelector(regionSelector(name));
      if (!old) return;
      const node = document.importNode(fresh[i], true);
      old.replaceWith(node);
      wire(node);
    });
    if (typed) {
      const region = document.querySelector(regionSelector(typed.region));
      const same = region ? [...region.querySelectorAll(TEXTUAL)].filter((x) => signature(x) === typed.sig) : [];
      const field = same.find((x) => ownerKey(x) === typed.key) || same[0];
      if (field) {
        field.value = typed.value;
        field.focus({ preventScroll: true });
        try {
          field.setSelectionRange(...typed.selection);
        } catch {}
      }
    }
    const samePage = !finalUrl || new URL(finalUrl, location.href).pathname === location.pathname;
    if (doc.title && samePage) document.title = doc.title;
    if (ctx.method === "GET" && ctx.push) pushHistory(finalUrl, names);
    else if (finalUrl && finalUrl !== location.pathname + location.search) history.replaceState(history.state, "", finalUrl);
    const updated = regionsOf(names);
    if (!res.ok) {
      // A form came back with its errors: to the first field that has one, else the message.
      const invalid = updated.map((r) => r.querySelector('[aria-invalid="true"]')).find(Boolean);
      const alert = updated.map((r) => r.querySelector('[role="alert"]')).find(Boolean);
      if (invalid) invalid.focus();
      else if (alert) {
        alert.tabIndex = -1;
        alert.focus();
      } else restoreFocus(memo);
      announce((alert?.textContent || "").trim() || texts.failed);
    } else {
      restoreFocus(memo);
      const flash = updated.map((r) => r.querySelector(".alert")).find(Boolean);
      if (ctx.done && !flash) toast(ctx.done);
      else announce((flash?.textContent || "").trim() || texts.updated);
    }
    if (ctx.method === "GET" && ctx.push) {
      const top = updated[0]?.getBoundingClientRect().top;
      if (top !== undefined && top < 0) updated[0].scrollIntoView({ block: "start" });
    }
    document.dispatchEvent(new CustomEvent("kb:updated", { detail: { regions: names, status: res.status } }));
    return true;
  };

  /** A GET into regions: from a link, a GET form, back/forward, or ahead of a click (prefetch). */
  const partialGet = (url, names, o = {}) => {
    const key = `${names.join(" ")} ${url}`;
    const cached = partialCache.get(key);
    let pending = cached && Date.now() - cached.at < PARTIAL_TTL ? cached.promise : null;
    if (!pending) {
      pending = send(url, { method: "GET" }, names);
      partialCache.set(key, { promise: pending, at: Date.now() });
      pending.catch(() => partialCache.delete(key));
    }
    if (o.prefetch) return Promise.resolve(false);
    partialCache.delete(key);
    return apply(pending, names, { method: "GET", url, trigger: o.trigger, push: o.push !== false });
  };

  const pushHistory = (url, names) => {
    if (new URL(url, location.href).href === location.href) return;
    const state = history.state && typeof history.state === "object" ? history.state : {};
    // This entry learns which regions to load when it is come back to, and where it was scrolled.
    history.replaceState({ ...state, kbTargets: [...new Set([...(state.kbTargets || []), ...names])], kbScroll: scrollY }, "");
    history.pushState({ kbTargets: names, kbScroll: 0 }, "", url);
    history.scrollRestoration = "manual";
  };
  window.addEventListener("popstate", (event) => {
    const names = event.state?.kbTargets;
    if (!Array.isArray(names)) return;
    const y = event.state.kbScroll || 0;
    partialGet(location.href, names, { push: false }).then((ok) => ok && scrollTo(0, y));
  });

  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const a = event.target instanceof Element ? event.target.closest("a[data-kb-target]") : null;
    if (!a || !a.href || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin) return;
    event.preventDefault();
    url.hash = "";
    partialGet(url.href, a.dataset.kbTarget.split(/\s+/), { trigger: a });
  });

  // A plain link to another page of this site: the bar, and a sidebar item
  // that turns current at the click rather than when the page arrives.
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const a = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!a || a.dataset.kbTarget || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin || (url.pathname === location.pathname && url.search === location.search)) return;
    if (a.classList.contains("kb-nav-link")) {
      for (const other of document.querySelectorAll('.kb-nav-link[aria-current="page"]')) other.removeAttribute("aria-current");
      a.setAttribute("aria-current", "page");
    }
    leaving(url);
  });

  // A plain form post or GET that loads a page: the bar and the button's
  // spinner. Runs after the other submit handlers (bubbling, registered on
  // window), so a form a script or a partial update took is left alone.
  window.addEventListener("submit", (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || event.defaultPrevented) return;
    if ((form.target && form.target !== "_self") || form.getAttribute("method") === "dialog") return;
    const submitter = event.submitter instanceof HTMLElement ? event.submitter : form.querySelector('[type="submit"], button:not([type])');
    const action = new URL(submitter?.getAttribute("formaction") || form.getAttribute("action") || location.href, location.href);
    if (!leaving(action)) return;
    if (submitter?.classList.contains("btn")) {
      submitter.setAttribute("aria-busy", "true");
      submitter.setAttribute("data-kb-nav-busy", "");
    }
  });

  const inflight = new WeakSet();
  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || event.defaultPrevented) return;
    const submitter = event.submitter instanceof HTMLElement ? event.submitter : null;
    const target = submitter?.dataset.kbTarget || form.dataset.kbTarget;
    if (!target || (form.target && form.target !== "_self") || submitter?.hasAttribute("formtarget")) return;
    const method = (submitter?.getAttribute("formmethod") || form.getAttribute("method") || "get").toLowerCase();
    if (method === "dialog") return;
    event.preventDefault();
    // A second click while the first is on its way does nothing.
    if (inflight.has(form)) return;
    const names = target.split(/\s+/);
    const action = new URL(submitter?.getAttribute("formaction") || form.getAttribute("action") || location.href, location.href);
    const data = new FormData(form, submitter || undefined);
    if (method === "get") {
      action.search = new URLSearchParams(data).toString();
      action.hash = "";
      return void partialGet(action.href, names, { trigger: submitter || document.activeElement });
    }
    const multipart = (submitter?.getAttribute("formenctype") || form.enctype) === "multipart/form-data";
    const button = submitter || form.querySelector('[type="submit"], button:not([type])');
    inflight.add(form);
    form.setAttribute("aria-busy", "true");
    button?.setAttribute("aria-busy", "true");
    button?.setAttribute("aria-disabled", "true");
    const pending = send(action.href, { method: "POST", body: multipart ? data : new URLSearchParams(data) }, names);
    apply(pending, names, { method: "POST", trigger: button || form, done: (submitter?.dataset.kbDone || form.dataset.kbDone) }).finally(() => {
      inflight.delete(form);
      form.removeAttribute("aria-busy");
      button?.removeAttribute("aria-busy");
      button?.removeAttribute("aria-disabled");
    });
  });

  // The sidebar as a strip of tabs (phones): the current page scrolled into view, so later pages
  // show where one is. The strip's own scroll only (scrollIntoView would move the page too), and
  // only when it scrolls at all.
  const strip = document.querySelector(".kb-sidebar");
  const here = strip?.querySelector('.kb-nav-link[aria-current="page"]');
  if (strip && here && strip.scrollWidth > strip.clientWidth) {
    const s = strip.getBoundingClientRect();
    const h = here.getBoundingClientRect();
    strip.scrollLeft += h.left - s.left - (s.width - h.width) / 2;
  }

  window.kb = { toast, toastAfterReload, confirm, openDialog, flushPrefetch, loading };
})();
