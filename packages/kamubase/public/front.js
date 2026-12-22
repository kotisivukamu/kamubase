// The front door's forms (sign-out is ui.js's). Served from the instance itself, so the page's CSP
// can stay at script-src 'self' with no inline script. Messages come from the
// data-* attributes the server wrote in the site's language.
(() => {
  // The control plane's form token, where the page has one (a signed-in session's).
  const csrfHeader = () => {
    const token = document.querySelector('meta[name="kb-csrf"]')?.getAttribute("content");
    return token ? { "KB-CSRF": token } : {};
  };
  // "Liian monta yritystä." and, when the answer says, when to try again.
  const tooMany = (form, err) => (err.wait ? `${form.dataset.tooMany.split(". ")[0]}. ${err.wait}` : form.dataset.tooMany);
  const post = async (path, body) => {
    const res = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", ...csrfHeader() },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      // A 429 says when to try again ("Yritä uudelleen 12 minuutin kuluttua."), in the page's language.
      const wait = res.status === 429 ? ((await res.json().catch(() => null))?.message ?? null) : null;
      throw Object.assign(new Error("failed"), { status: res.status, wait });
    }
    return res;
  };

  // Where to go once signed in: a path on this origin only. The server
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

  // A form names its pool: data-auth is its Better Auth base path (/auth for
  // the audience, /admin/auth for the staff), data-home where it lives,
  // data-next where to go once signed in.
  const actions = {
    link: (data, form) =>
      post(`${form.dataset.auth || "/auth"}/sign-in/magic-link`, {
        email: data.get("email"),
        callbackURL: form.dataset.next || form.dataset.home || "/",
        errorCallbackURL: form.dataset.home || "/",
      }),
    code: (data, form) =>
      post(`${form.dataset.auth || "/auth"}/sign-in/email-otp`, { email: data.get("email"), otp: String(data.get("otp") || "").replace(/\D/g, "") }),
    password: (data, form) =>
      post(`${form.dataset.auth || "/auth"}/sign-in/email`, { email: data.get("email"), password: data.get("password") }),
    terms: () => post("/auth-terms/accept", { accept: true }),
    name: (data) => post("/auth/update-user", { name: String(data.get("name") || "").trim() }),
    "set-password": (data) => post("/auth-password/set", { password: data.get("password") }),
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
  // Each door keeps its own (the control panel's names another key on its card).
  const PENDING = card?.dataset.pending || "kb-code-pending";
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
      const text = event.clipboardData?.getData("text") ?? "";
      const digits = text.replace(/\D/g, "");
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
        show(codeForm, err.status === 429 ? tooMany(codeForm, err) : codeForm.dataset.failed, "error");
      }
      setTimeout(() => (resend.disabled = false), 15000);
    });
  }

  // The control panel's tabs ask the address in each: one typed carries over to the other.
  const addresses = emailStep ? [...emailStep.querySelectorAll('form input[type="email"]')] : [];
  if (addresses.length > 1) {
    for (const input of addresses) input.addEventListener("input", () => addresses.forEach((other) => other !== input && (other.value = input.value)));
  }

  // Back on the page (a reload) with a code still valid: straight to the code.
  const waiting = codeForm && location.hash === "#code" ? pending() : null;
  if (waiting) toCode(emailStep.querySelector('form[data-kb="link"]'), waiting);
  else if (location.hash === "#code") history.replaceState(null, "", location.pathname + location.search);

  for (const form of document.querySelectorAll("form[data-kb]")) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      // One request at a time per form (a paste and a click, a double click).
      if (form.dataset.kbSending) return;
      form.dataset.kbSending = "1";
      const kind = form.dataset.kb;
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      show(form, "", "info");
      let res;
      try {
        res = await actions[kind](new FormData(form), form);
      } catch (err) {
        // A refused code, or a refused password where the form says how (the control panel's door).
        const wrong = (kind === "code" && (err.status === 400 || err.status === 401 || err.status === 403)) || (kind === "password" && err.status === 401 && Boolean(form.dataset.wrong));
        show(form, err.status === 429 ? tooMany(form, err) : wrong ? form.dataset.wrong : form.dataset.failed, "error");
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
      // Signed in: the server renders the page again. With two-step sign-in
      // on, the password was right but the session waits for the code
      // (data-two-factor is that step's page, on the control plane's door).
      if (kind === "code") remember(null);
      if (kind === "code" || kind === "password" || kind === "terms") window.kb?.loading(true);
      if (kind === "terms") return location.assign(sameOrigin(form.dataset.next, "/"));
      if (kind === "code") return location.assign(sameOrigin(form.dataset.next, sameOrigin(form.dataset.home, "/")));
      if (kind === "link" && form.dataset.then === "code") {
        delete form.dataset.kbSending;
        return toCode(form);
      }
      if (kind === "password") {
        const next = sameOrigin(form.dataset.next, sameOrigin(form.dataset.home, "/"));
        const answer = await res.json().catch(() => null);
        if (answer && answer.twoFactorRedirect && form.dataset.twoFactor) return location.assign(`${form.dataset.twoFactor}?next=${encodeURIComponent(next)}`);
        return location.assign(next);
      }
      delete form.dataset.kbSending;
      show(form, form.dataset.ok, "ok");
      if (kind === "link") {
        form.reset();
        button.disabled = false;
      } else if (kind === "name") {
        button.disabled = false;
        // The page's heading and the header's account menu show the new name.
        const name = String(new FormData(form).get("name") || "").trim();
        for (const el of document.querySelectorAll(".kb-profile-name, .kb-account-name")) el.textContent = name;
      } else {
        // A password is set once; changing it is another matter.
        for (const input of form.querySelectorAll("input")) input.disabled = true;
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
