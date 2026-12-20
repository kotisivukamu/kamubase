// The browser side of the public pages in src/site/: the sign-in on the
// front page (/ and /sign-in) and the name form on the account page
// (/profile). This app's own code: change it with the pages.
//
// It talks to the library only through its HTTP API (JSON; the session is
// a cookie the library sets):
//   POST /auth/sign-in/magic-link  { email, callbackURL, errorCallbackURL }
//   POST /auth/sign-in/email-otp   { email, otp }
//   POST /auth-terms/accept        { accept: true }
//   POST /auth/update-user         { name }
// Sign-out buttons (data-kb="sign-out") are the library's ui.js, on every page.
//
// The pages run under a strict CSP: this file is served from the site
// itself (src/site/index.ts), and the messages it shows come from the
// data-* attributes the server wrote in the page's language.
(() => {
  const post = async (path, body) => {
    const res = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw Object.assign(new Error("failed"), { status: res.status });
    return res;
  };

  // Where to go once signed in: a path on this site only. The server
  // checked data-next already; this is the second lock, since a browser
  // strips tabs and newlines and reads a backslash as a slash.
  const sameOrigin = (next, fallback) => {
    try {
      if (!next || /[\u0000-\u001f\u007f\\]/.test(next)) return fallback;
      const url = new URL(next, location.origin);
      return url.origin === location.origin ? url.pathname + url.search + url.hash : fallback;
    } catch {
      return fallback;
    }
  };

  // A form's message line (.kb-status), coloured by the design system.
  const TONES = { ok: "success", error: "danger", info: "accent" };
  const show = (form, text, kind) => {
    const status = form.querySelector(".kb-status");
    if (!status) return;
    status.textContent = text;
    status.className = "kb-status";
    status.dataset.tone = TONES[kind];
    status.setAttribute("role", kind === "error" ? "alert" : "status");
    status.hidden = !text;
  };

  // This page without ?error=: signed in, the visitor comes back here and
  // the server sends them on (to ?next=, once the terms are accepted).
  const here = () => {
    const query = new URLSearchParams(location.search);
    query.delete("error");
    return location.pathname + (query.size ? `?${query}` : "");
  };

  // What each form does, by its data-kb.
  const actions = {
    link: (data) =>
      post("/auth/sign-in/magic-link", {
        email: data.get("email"),
        callbackURL: here(),
        errorCallbackURL: "/",
      }),
    code: (data) => post("/auth/sign-in/email-otp", { email: data.get("email"), otp: String(data.get("otp") || "").replace(/\D/g, "") }),
    terms: () => post("/auth-terms/accept", { accept: true }),
    name: (data) => post("/auth/update-user", { name: String(data.get("name") || "").trim() }),
  };

  // The code step: the email went out with a code and a link; ask for the
  // code here (the link works as well, in any browser).
  const card = document.querySelector(".kb-signin");
  const emailStep = card?.querySelector(".kb-email-step");
  const codeStep = card?.querySelector(".kb-code-step");
  const codeForm = codeStep?.querySelector('form[data-kb="code"]');
  let sentTo = "";
  // A reload keeps the code step while the code is valid: the address and
  // when it was sent, in this tab's sessionStorage (never in the URL).
  const PENDING = "kb-code-pending";
  const CODE_MS = 5 * 60 * 1000;
  const remember = (email) => {
    try {
      if (email) sessionStorage.setItem(PENDING, JSON.stringify({ email, at: Date.now() }));
      else sessionStorage.removeItem(PENDING);
    } catch {}
  };
  const pending = () => {
    try {
      const p = JSON.parse(sessionStorage.getItem(PENDING) || "null");
      return p && typeof p.email === "string" && Date.now() - p.at < CODE_MS ? p.email : null;
    } catch {
      return null;
    }
  };
  const toCode = (linkForm, email) => {
    sentTo = email ?? String(new FormData(linkForm).get("email") || "");
    const button = linkForm.querySelector("button[type=submit]");
    button.disabled = false;
    if (!codeStep || !codeForm) return show(linkForm, linkForm.dataset.ok, "ok");
    if (!email) {
      remember(sentTo);
      // The step lives in the URL's hash (never sent to the server): back returns to the address.
      if (location.hash !== "#code") history.pushState(null, "", "#code");
    }
    const emailInput = linkForm.querySelector('input[name="email"]');
    if (emailInput) emailInput.value = sentTo;
    codeForm.querySelector('input[name="email"]').value = sentTo;
    codeStep.querySelector("[data-kb-email]").textContent = sentTo;
    show(codeForm, "", "info");
    emailStep.hidden = true;
    codeStep.hidden = false;
    const otp = codeForm.querySelector('input[name="otp"]');
    otp.value = "";
    otp.removeAttribute("aria-invalid");
    otp.focus();
    paint();
  };
  // The digit boxes show the one input's value; the next empty box is active.
  const slots = codeForm ? [...codeForm.querySelectorAll(".kb-otp-slot")] : [];
  const paint = () => {
    const otp = codeForm?.querySelector('input[name="otp"]');
    if (!otp) return;
    const value = otp.value;
    const focused = document.activeElement === otp;
    const active = Math.min(value.length, slots.length - 1);
    slots.forEach((slot, i) => {
      slot.textContent = value[i] ?? "";
      slot.toggleAttribute("data-active", focused && i === active);
      slot.toggleAttribute("data-caret", focused && i === active && !value[i]);
    });
  };
  if (codeForm) {
    const otp = codeForm.querySelector('input[name="otp"]');
    // Typing always goes to the end, like the boxes show.
    const toEnd = () => otp.setSelectionRange(otp.value.length, otp.value.length);
    for (const type of ["focus", "blur", "click", "keyup"]) otp.addEventListener(type, () => (type === "blur" || toEnd(), paint()));
    // A paste replaces the code with the first six digits in it, whatever
    // else came along ("Kirjautumiskoodi 608 125", a trailing newline).
    otp.addEventListener("paste", (event) => {
      const digits = (event.clipboardData?.getData("text") ?? "").replace(/\D/g, "");
      if (!digits) return;
      event.preventDefault();
      otp.value = digits.slice(0, 6);
      otp.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // Six digits typed or pasted: sign in without a click.
    otp.addEventListener("input", () => {
      const digits = otp.value.replace(/\D/g, "").slice(0, 6);
      if (otp.value !== digits) otp.value = digits;
      otp.removeAttribute("aria-invalid");
      paint();
      if (digits.length === 6 && !codeForm.querySelector("button[type=submit]").disabled) codeForm.requestSubmit();
    });
    const toEmail = () => {
      codeStep.hidden = true;
      emailStep.hidden = false;
      emailStep.querySelector('input[name="email"]')?.focus();
    };
    codeStep.querySelector('[data-kb-code="back"]').addEventListener("click", () => {
      remember(null);
      if (location.hash === "#code") history.back();
      else toEmail();
    });
    // The browser's back and forward move between the two steps.
    window.addEventListener("popstate", () => {
      if (location.hash === "#code" && pending()) toCode(emailStep.querySelector('form[data-kb="link"]'), pending());
      else toEmail();
    });
    const resend = codeStep.querySelector('[data-kb-code="resend"]');
    resend.addEventListener("click", async () => {
      const linkForm = emailStep.querySelector('form[data-kb="link"]');
      resend.disabled = true;
      try {
        await actions.link(new FormData(linkForm), linkForm);
        remember(sentTo);
        show(codeForm, codeForm.dataset.resent, "ok");
      } catch (err) {
        show(codeForm, err.status === 429 ? codeForm.dataset.tooMany : codeForm.dataset.failed, "error");
      }
      setTimeout(() => (resend.disabled = false), 15000);
    });
  }

  // Back on the page (a reload) with a code still valid: straight to the code.
  const waiting = codeForm && location.hash === "#code" ? pending() : null;
  if (waiting) toCode(emailStep.querySelector('form[data-kb="link"]'), waiting);
  else if (location.hash === "#code") history.replaceState(null, "", location.pathname + location.search);

  for (const form of document.querySelectorAll("form[data-kb]")) {
    const kind = form.dataset.kb;
    if (!actions[kind]) continue;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      // One request at a time per form (a paste and a click, a double click).
      if (form.dataset.kbSending) return;
      form.dataset.kbSending = "1";
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      show(form, "", "info");
      try {
        await actions[kind](new FormData(form), form);
      } catch (err) {
        const wrong = kind === "code" && (err.status === 400 || err.status === 401 || err.status === 403);
        show(form, err.status === 429 ? form.dataset.tooMany : wrong ? form.dataset.wrong : form.dataset.failed, "error");
        const otpInput = wrong ? form.querySelector('input[name="otp"]') : null;
        if (otpInput) {
          otpInput.setAttribute("aria-invalid", "true");
          otpInput.value = "";
          otpInput.focus();
          paint();
        }
        button.disabled = false;
        button.removeAttribute("aria-busy");
        delete form.dataset.kbSending;
        return;
      }
      button.removeAttribute("aria-busy");
      // Signed in: back to this page, which asks for the terms on a first
      // sign-in and otherwise sends the visitor on. Terms accepted: on to next.
      if (kind === "code" || kind === "terms") {
        remember(null);
        window.kb?.loading(true);
        return location.assign(kind === "code" ? here() : sameOrigin(form.dataset.next, "/"));
      }
      delete form.dataset.kbSending;
      if (kind === "link" && form.dataset.then === "code") return toCode(form);
      show(form, form.dataset.ok, "ok");
      button.disabled = false;
      if (kind === "link") form.reset();
      if (kind === "name") {
        // The page's heading and the header's account menu show the new name.
        const name = String(new FormData(form).get("name") || "").trim();
        for (const el of document.querySelectorAll(".kb-profile-name, .kb-account-name")) el.textContent = name;
      }
    });
  }

  // A failed link lands on /?error=...; drop it so a reload is clean (a next= stays).
  const query = new URLSearchParams(location.search);
  if (query.has("error")) {
    query.delete("error");
    history.replaceState(null, "", location.pathname + (query.size ? `?${query}` : ""));
  }
})();
