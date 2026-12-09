// Kamutalk comment widget.
//   <div id="kamutalk"></div>
//   <script src="https://talk.example.fi/embed.js" defer></script>
// Language: data-lang="en" on either element, else the page's <html lang>.
// It goes to the instance as the KB-Lang header; the comments' answer says
// which language the instance chose (the default when it does not speak
// the page's), and the widget's own words follow that.
// Uses no inline styles and builds every node with textContent, so it works
// under a strict site CSP and never renders a comment as HTML.
(() => {
  const script = document.currentScript;
  const base = new URL(script.src).origin;
  const root = document.getElementById("kamutalk");
  if (!root) return;
  const page = location.pathname;
  // Commenters and moderators: both are accounts of the instance's user
  // pool. A moderator (a user with the moderator role, which is allowed on
  // the customer's own trusted sites) sees waiting and hidden comments here
  // and approves, hides or deletes them in place; the full queue is the
  // instance's /admin/comments.
  const wanted = (root.dataset.lang || script.dataset.lang || document.documentElement.lang || "").trim().toLowerCase().split("-")[0];
  const texts = {
    fi: {
        title: "Kommentit", empty: "Ei vielä kommentteja.", write: "Kirjoita kommentti", send: "Lähetä",
        reply: "Vastaa", remove: "Poista", approve: "Hyväksy", hide: "Piilota", moderating: "Moderoit: odottavat ja piilotetut näkyvät vain sinulle.", queue: "Kaikki odottavat", pending: "Odottaa hyväksyntää",
        hidden: "Piilotettu", signIn: "Kirjaudu", signUp: "Luo tunnus", signOut: "Kirjaudu ulos",
        name: "Nimi", email: "Sähköposti", password: "Salasana (vähintään 8 merkkiä)",
        toComment: "Kommentointi vaatii kirjautumisen.", haveAccount: "Minulla on jo tunnus",
        noAccount: "Minulla ei ole tunnusta", waits: "Kommentti näkyy, kun ylläpitäjä on hyväksynyt sen.",
        failed: "Ei onnistunut. Yritä uudelleen.", as: "Kirjautuneena:", cancel: "Peruuta",
        notCreated: "Tunnusta ei voitu luoda. Jos sinulla on jo tunnus, kirjaudu sisään.",
        waitsLink: "Linkin sisältävä kommentti näkyy, kun ylläpitäjä on hyväksynyt sen.", account: "Oma tili",
        deleted: "Kommentti on poistettu.", more: "Näytä lisää kommentteja",
      },
    en: {
        title: "Comments", empty: "No comments yet.", write: "Write a comment", send: "Send",
        reply: "Reply", remove: "Delete", approve: "Approve", hide: "Hide", moderating: "You are moderating: waiting and hidden comments show to you only.", queue: "All waiting", pending: "Waiting for approval",
        hidden: "Hidden", signIn: "Sign in", signUp: "Create account", signOut: "Sign out",
        name: "Name", email: "Email", password: "Password (at least 8 characters)",
        toComment: "Sign in to comment.", haveAccount: "I already have an account",
        noAccount: "I do not have an account", waits: "Your comment shows once a moderator has approved it.",
        failed: "That did not work. Try again.", as: "Signed in as", cancel: "Cancel",
        notCreated: "The account could not be created. If you already have one, sign in.",
        waitsLink: "A comment with a link shows once a moderator has approved it.", account: "Your account",
        deleted: "This comment was deleted.", more: "Show more comments",
      },
    sv: {
        title: "Kommentarer", empty: "Inga kommentarer än.", write: "Skriv en kommentar", send: "Skicka",
        reply: "Svara", remove: "Ta bort", approve: "Godkänn", hide: "Dölj", moderating: "Du modererar: väntande och dolda kommentarer syns bara för dig.", queue: "Alla väntande", pending: "Väntar på godkännande",
        hidden: "Dold", signIn: "Logga in", signUp: "Skapa konto", signOut: "Logga ut",
        name: "Namn", email: "E-post", password: "Lösenord (minst 8 tecken)",
        toComment: "Logga in för att kommentera.", haveAccount: "Jag har redan ett konto",
        noAccount: "Jag har inget konto", waits: "Kommentaren syns när en moderator har godkänt den.",
        failed: "Det gick inte. Försök igen.", as: "Inloggad som", cancel: "Avbryt",
        notCreated: "Kontot kunde inte skapas. Om du redan har ett konto, logga in.",
        waitsLink: "En kommentar med en länk syns när en moderator har godkänt den.", account: "Ditt konto",
        deleted: "Kommentaren har tagits bort.", more: "Visa fler kommentarer",
      },
  };
  const locales = { fi: "fi-FI", en: "en-GB", sv: "sv-FI" };
  // Until the instance answers: the page's language if the widget has it.
  let t = texts[wanted] || texts.en;
  let locale = locales[wanted] || "en-GB";
  const useLang = (lang) => {
    if (!texts[lang]) return;
    t = texts[lang];
    locale = locales[lang];
  };

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const button = (label, onClick, className = "kt-link") => {
    const b = el("button", className, label);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  };
  const api = async (path, method = "GET", body) => {
    const res = await fetch(base + path, {
      method,
      credentials: "include",
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...(wanted ? { "kb-lang": wanted } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || data.message || t.failed);
    return data;
  };

  const css = el("link");
  css.rel = "stylesheet";
  css.href = base + "/embed.css";
  document.head.append(css);

  let me = { user: null, moderator: false };
  let comments = [];
  // The comments come a page at a time (thread by thread); `next` is the
  // cursor for the following page, null when all are here. A reload after
  // an action fetches as many pages as were open.
  let next = null;
  let pages = 1;
  let replyTo = null;
  let notice = "";
  let signUpMode = false;

  const fetchPage = async (after) => {
    const data = await api("/api/comments?page=" + encodeURIComponent(page) + (after ? "&after=" + encodeURIComponent(after) : ""));
    useLang(data.lang);
    return data;
  };
  const load = async () => {
    me = await api("/api/comments/me");
    const all = [];
    let cursor = null;
    for (let i = 0; i < pages; i++) {
      const data = await fetchPage(cursor);
      all.push(...data.comments);
      cursor = data.next;
      if (!cursor) break;
    }
    comments = all;
    next = cursor;
    render();
  };
  const loadMore = async () => {
    const data = await fetchPage(next);
    comments = comments.concat(data.comments);
    next = data.next;
    pages++;
    render();
  };
  const act = (fn) => async () => {
    notice = "";
    try {
      await fn();
      await load();
    } catch (err) {
      notice = err.message;
      render();
    }
  };

  const commentForm = (parentId) => {
    const form = el("form", "kt-form");
    const area = el("textarea", "kt-input");
    area.required = true;
    area.maxLength = 4000;
    area.rows = 3;
    area.placeholder = t.write;
    area.setAttribute("aria-label", t.write);
    const row = el("div", "kt-row");
    const send = el("button", "kt-button", t.send);
    send.type = "submit";
    row.append(send);
    if (parentId) row.append(button(t.cancel, () => { replyTo = null; render(); }));
    // A field people never see (off-screen, out of the tab order, hidden
    // from screen readers); a bot that fills every field fills this too.
    const trap = el("input", "kt-trap");
    trap.type = "text";
    trap.name = "website";
    trap.tabIndex = -1;
    trap.autocomplete = "off";
    trap.setAttribute("aria-hidden", "true");
    form.append(area, trap, row);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      let waits = "";
      act(async () => {
        const { status, held } = await api("/api/comments", "POST", { page, body: area.value, parent_id: parentId, website: trap.value });
        replyTo = null;
        if (status === "pending") waits = held === "link" ? t.waitsLink : t.waits;
      })().then(() => {
        if (waits) {
          notice = waits;
          render();
        }
      });
    });
    return form;
  };

  // A sign-up answers alike whether the address is new or taken (the
  // library turns Better Auth's autoSignIn off), so it signs no one in:
  // the widget signs in with the same password next. A taken address fails
  // there, with a message that does not say which it was.
  const signUp = async (name, email, password) => {
    await api("/auth/sign-up/email", "POST", { name, email, password });
    try {
      await api("/auth/sign-in/email", "POST", { email, password });
    } catch {
      throw new Error(t.notCreated);
    }
  };

  const authForm = () => {
    const form = el("form", "kt-form");
    form.append(el("p", "kt-muted", t.toComment));
    // Visible labels, not placeholders: they stay readable while typing.
    const field = (type, label, autocomplete) => {
      const wrap = el("label", "kt-field");
      const input = el("input", "kt-input");
      input.type = type;
      input.required = true;
      input.autocomplete = autocomplete;
      wrap.append(el("span", null, label), input);
      return { wrap, input };
    };
    const name = field("text", t.name, "name");
    const email = field("email", t.email, "email");
    const password = field("password", t.password, signUpMode ? "new-password" : "current-password");
    password.input.minLength = 8;
    if (signUpMode) form.append(name.wrap);
    form.append(email.wrap, password.wrap);
    const row = el("div", "kt-row");
    const submit = el("button", "kt-button", signUpMode ? t.signUp : t.signIn);
    submit.type = "submit";
    row.append(submit, button(signUpMode ? t.haveAccount : t.noAccount, () => { signUpMode = !signUpMode; render(); }));
    form.append(row);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      act(() =>
        signUpMode
          ? signUp(name.input.value, email.input.value, password.input.value)
          : api("/auth/sign-in/email", "POST", { email: email.input.value, password: password.input.value }),
      )();
    });
    return form;
  };

  const commentNode = (comment, isReply) => {
    if (comment.deleted) return el("li", "kt-comment kt-deleted" + (isReply ? " kt-reply" : ""), t.deleted);
    const item = el("li", "kt-comment" + (isReply ? " kt-reply" : "") + (comment.status !== "visible" ? " kt-dim" : ""));
    const head = el("div", "kt-head");
    head.append(el("strong", "kt-author", comment.author));
    const time = el("time", "kt-muted", new Date(comment.created_at).toLocaleDateString(locale));
    time.dateTime = comment.created_at;
    head.append(time);
    if (comment.status === "pending") head.append(el("span", "kt-badge", t.pending));
    if (comment.status === "hidden") head.append(el("span", "kt-badge", t.hidden));
    item.append(head, el("p", "kt-body", comment.body));
    const actions = el("div", "kt-row");
    if (me.user && comment.status === "visible") actions.append(button(t.reply, () => { replyTo = comment.id; render(); }));
    if (me.moderator && comment.status !== "visible") actions.append(button(t.approve, act(() => api(`/api/comments/${comment.id}/approve`, "POST", {}))));
    if (me.moderator && comment.status !== "hidden") actions.append(button(t.hide, act(() => api(`/api/comments/${comment.id}/hide`, "POST", {}))));
    if (comment.mine || me.moderator) actions.append(button(t.remove, act(() => api(`/api/comments/${comment.id}`, "DELETE"))));
    if (actions.childNodes.length) item.append(actions);
    if (replyTo === comment.id) item.append(commentForm(comment.id));
    return item;
  };

  function render() {
    root.replaceChildren();
    root.classList.add("kamutalk");
    root.append(el("h2", "kt-title", t.title));
    if (comments.length === 0) root.append(el("p", "kt-muted", t.empty));
    const list = el("ul", "kt-list");
    for (const top of comments.filter((c) => c.parent_id === null)) {
      list.append(commentNode(top, false));
      for (const reply of comments.filter((c) => c.parent_id === top.id)) list.append(commentNode(reply, true));
    }
    root.append(list);
    if (next) {
      root.append(
        button(t.more, () => loadMore().catch((err) => { notice = err.message; render(); }), "kt-button kt-more"),
      );
    }
    if (notice) {
      const note = el("p", "kt-notice", notice);
      note.setAttribute("role", "status");
      root.append(note);
    }
    if (me.moderator) {
      const note = el("p", "kt-muted kt-moderating", t.moderating + " ");
      const queue = el("a", "kt-link", t.queue);
      queue.href = base + "/admin/comments";
      queue.target = "_blank";
      queue.rel = "noopener";
      note.append(queue);
      root.append(note);
    }
    if (me.user) {
      const who = el("p", "kt-muted kt-who", `${t.as} ${me.user.name} `);
      const account = el("a", "kt-link", t.account);
      account.href = base + "/profile";
      account.target = "_blank";
      account.rel = "noopener";
      who.append(account, button(t.signOut, act(() => api("/auth/sign-out", "POST", {}))));
      root.append(who);
      if (replyTo === null) root.append(commentForm(null));
    } else {
      root.append(authForm());
    }
  }

  load().catch(() => {
    root.replaceChildren(el("p", "kt-muted", t.failed));
  });
})();
