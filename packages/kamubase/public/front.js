// The front door's forms (sign-out is ui.js's). Served from the instance itself, so the page's CSP
// can stay at script-src 'self' with no inline script. Messages come from the
// data-* attributes the server wrote in the site's language.
(() => {
  // The control plane's form token, where the page has one (a signed-in session's).
  const csrfHeader = () => {
    const token = document.querySelector('meta[name="kb-csrf"]')?.getAttribute("content");
    return token ? { "KB-CSRF": token } : {};
  };
  const post = async (path, body) => {
    const res = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", ...csrfHeader() },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw Object.assign(new Error("failed"), { status: res.status });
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
    status.className = `kb-status kb-tone-${TONES[kind]}`;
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
    password: (data, form) =>
      post(`${form.dataset.auth || "/auth"}/sign-in/email`, { email: data.get("email"), password: data.get("password") }),
    "set-password": (data) => post("/auth-password/set", { password: data.get("password") }),
  };
  for (const form of document.querySelectorAll("form[data-kb]")) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const kind = form.dataset.kb;
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      show(form, "", "info");
      let res;
      try {
        res = await actions[kind](new FormData(form), form);
      } catch (err) {
        show(form, err.status === 429 ? form.dataset.tooMany : form.dataset.failed, "error");
        button.disabled = false;
        button.removeAttribute("aria-busy");
        return;
      }
      button.removeAttribute("aria-busy");
      // Signed in: the server renders the page again. With two-step sign-in
      // on, the password was right but the session waits for the code
      // (data-two-factor is that step's page, on the control plane's door).
      if (kind === "password") {
        const next = sameOrigin(form.dataset.next, sameOrigin(form.dataset.home, "/"));
        const answer = await res.json().catch(() => null);
        if (answer && answer.twoFactorRedirect && form.dataset.twoFactor) return location.assign(`${form.dataset.twoFactor}?next=${encodeURIComponent(next)}`);
        return location.assign(next);
      }
      show(form, form.dataset.ok, "ok");
      if (kind === "link") {
        form.reset();
        button.disabled = false;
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
