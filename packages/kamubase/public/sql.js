// The control plane's SQL editor (/_/sql), on top of a plain textarea that
// works without this script: highlighting drawn in a <pre> under the
// transparent text, line numbers, completion of keywords, tables and
// columns, Ctrl/Cmd+Enter to run, recent queries kept in this browser,
// the tables sidebar (its search, columns, a sheet on phones) and copying
// the result as TSV. Nodes are
// built with textContent only (no innerHTML).
(() => {
  const box = document.querySelector(".kb-sql-box");
  const input = document.getElementById("kb-sql-input");
  const form = document.getElementById("kb-sql-form");
  if (!box || !input || !form) return;
  const root = document.querySelector(".kb-sql");
  const hl = box.querySelector(".kb-sql-hl code");
  const pre = box.querySelector(".kb-sql-hl");
  const gutter = box.querySelector(".kb-sql-gutter");
  const list = box.querySelector(".kb-sql-complete");
  const run = form.querySelector("[data-kb-sql-submit]");
  let schema = {};
  try {
    schema = JSON.parse(box.dataset.kbSqlSchema || "{}");
  } catch {}
  const tableNames = Object.keys(schema);
  const lowerTables = new Map(tableNames.map((n) => [n.toLowerCase(), n]));

  const KEYWORDS = `SELECT FROM WHERE AND OR NOT NULL IS IN LIKE GLOB BETWEEN EXISTS AS ON JOIN LEFT RIGHT FULL INNER OUTER CROSS NATURAL USING
    GROUP BY ORDER HAVING LIMIT OFFSET ASC DESC DISTINCT ALL UNION INTERSECT EXCEPT CASE WHEN THEN ELSE END WITH RECURSIVE
    CAST COLLATE NOCASE ESCAPE VALUES TRUE FALSE OVER PARTITION WINDOW ROWS RANGE FILTER NULLS FIRST LAST EXPLAIN QUERY PLAN`
    .split(/\s+/)
    .filter(Boolean);
  // Only functions the SQL box allows (src/sqlworker.ts, FUNCTIONS).
  const FUNCTIONS = `count sum avg min max total coalesce ifnull nullif iif length lower upper trim ltrim rtrim substr instr
    abs round date time datetime julianday strftime unixepoch typeof quote hex concat concat_ws
    row_number rank dense_rank lag lead first_value last_value ceil floor
    json json_extract json_array_length json_type json_valid`
    .split(/\s+/)
    .filter(Boolean);
  const KEYWORD_SET = new Set(KEYWORDS);
  const FUNCTION_SET = new Set(FUNCTIONS);

  // ---------- Highlighting ----------

  const TOKEN = /(--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|('(?:[^']|'')*'?)|("(?:[^"]|"")*"?|`[^`]*`?|\[[^\]]*\]?)|(\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b|\b0x[0-9a-f]+\b)|([A-Za-z_][A-Za-z0-9_$]*)|([^\sA-Za-z0-9_'"`[-]+|-)/gi;
  const classOf = (m, text, rest) => {
    if (m[1]) return "c";
    if (m[2]) return "s";
    if (m[3]) return lowerTables.has(text.slice(1, -1).toLowerCase()) ? "t" : "i";
    if (m[4]) return "n";
    if (m[5]) {
      const upper = text.toUpperCase();
      if (KEYWORD_SET.has(upper)) return "k";
      if (/^\s*\(/.test(rest) && FUNCTION_SET.has(text.toLowerCase())) return "f";
      if (lowerTables.has(text.toLowerCase())) return "t";
      return "";
    }
    return "p";
  };
  const paint = () => {
    const src = input.value;
    const out = document.createDocumentFragment();
    let last = 0;
    TOKEN.lastIndex = 0;
    for (let m; (m = TOKEN.exec(src)); ) {
      if (m.index > last) out.append(src.slice(last, m.index));
      const cls = classOf(m, m[0], src.slice(m.index + m[0].length, m.index + m[0].length + 4));
      if (cls) {
        const span = document.createElement("span");
        span.className = `kb-sql-${cls}`;
        span.textContent = m[0];
        out.append(span);
      } else out.append(m[0]);
      last = m.index + m[0].length;
    }
    out.append(`${src.slice(last)}\n`);
    hl.replaceChildren(out);
    const lines = src.split("\n").length;
    if (gutter.childElementCount !== lines) {
      const nums = document.createDocumentFragment();
      for (let i = 1; i <= lines; i++) {
        const n = document.createElement("span");
        n.textContent = String(i);
        nums.append(n);
      }
      gutter.replaceChildren(nums);
    }
    // Grows with the query (8 to 24 lines), then scrolls.
    input.style.height = "0";
    input.style.height = `${Math.min(Math.max(input.scrollHeight, metrics().line * 8 + metrics().pad), metrics().line * 24 + metrics().pad)}px`;
    sync();
  };
  const sync = () => {
    pre.scrollTop = input.scrollTop;
    pre.scrollLeft = input.scrollLeft;
    gutter.scrollTop = input.scrollTop;
  };
  let measured = null;
  const metrics = () => {
    if (measured) return measured;
    const cs = getComputedStyle(input);
    const probe = document.createElement("span");
    probe.textContent = "0".repeat(20);
    probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:${cs.font}`;
    document.body.append(probe);
    const ch = probe.getBoundingClientRect().width / 20;
    probe.remove();
    measured = { ch, line: parseFloat(cs.lineHeight) || 20, pad: parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom), left: parseFloat(cs.paddingLeft), top: parseFloat(cs.paddingTop) };
    return measured;
  };
  box.classList.add("kb-sql-on");
  input.addEventListener("scroll", sync);
  addEventListener("resize", () => {
    measured = null;
    paint();
  });

  // ---------- Completion ----------

  let items = [];
  let active = 0;
  let span = null; // [start, end] of the word being completed
  // Tab takes the suggestion; Enter only once the arrows chose one (a short
  // alias like "o" at a line's end must not turn into "orders").
  let navigated = false;
  const close = () => {
    list.hidden = true;
    items = [];
    span = null;
    input.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-expanded", "false");
  };
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "false");
  list.id = "kb-sql-complete";
  input.setAttribute("aria-controls", list.id);

  /** The aliases and tables the query names: FROM/JOIN table [AS] alias. */
  const namedTables = (src) => {
    const found = new Map();
    const re = /\b(?:from|join)\s+("(?:[^"]|"")+"|`[^`]+`|\[[^\]]+\]|[A-Za-z_][\w$]*)(?:\s+(?:as\s+)?([A-Za-z_][\w$]*))?/gi;
    for (let m; (m = re.exec(src)); ) {
      const name = lowerTables.get(m[1].replace(/^["`[]|["`\]]$/g, "").replace(/""/g, '"').toLowerCase());
      if (!name) continue;
      found.set(name.toLowerCase(), name);
      if (m[2] && !KEYWORD_SET.has(m[2].toUpperCase())) found.set(m[2].toLowerCase(), name);
    }
    return found;
  };
  const quoteName = (n) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(n) && !KEYWORD_SET.has(n.toUpperCase()) ? n : `"${n.replace(/"/g, '""')}"`);

  const suggest = (forced = false) => {
    const pos = input.selectionStart;
    if (pos !== input.selectionEnd) return close();
    const before = input.value.slice(0, pos);
    // Not inside a string or a comment.
    const lastLine = before.slice(before.lastIndexOf("\n") + 1);
    if ((before.match(/'/g) || []).length % 2 === 1 || /--/.test(lastLine)) return close();
    const dotted = /([A-Za-z_][\w$]*|"(?:[^"]|"")+")\.([A-Za-z_][\w$]*)?$/.exec(before);
    const word = /[A-Za-z_][\w$]*$/.exec(before);
    const named = namedTables(input.value);
    let pool = [];
    let prefix = "";
    if (dotted) {
      const owner = dotted[1].replace(/^"|"$/g, "").replace(/""/g, '"').toLowerCase();
      const table = named.get(owner) || lowerTables.get(owner);
      if (!table) return close();
      prefix = dotted[2] || "";
      pool = schema[table].map((c) => ({ label: c, insert: quoteName(c), kind: "column", detail: table }));
    } else {
      if (!word && !forced) return close();
      prefix = word ? word[0] : "";
      const afterTableWord = /\b(?:from|join|into|update)\s+[A-Za-z_]*$/i.test(before);
      const tablesHere = [...new Set(named.values())];
      const cols = (tablesHere.length ? tablesHere : afterTableWord ? [] : tableNames).flatMap((t) => schema[t].map((c) => ({ label: c, insert: quoteName(c), kind: "column", detail: t })));
      const tables = tableNames.map((t) => ({ label: t, insert: quoteName(t), kind: "table" }));
      const lower = prefix === prefix.toLowerCase();
      const kws = KEYWORDS.map((k) => ({ label: lower ? k.toLowerCase() : k, insert: lower ? k.toLowerCase() : k, kind: "keyword" }));
      const fns = FUNCTIONS.map((f) => ({ label: `${f}()`, insert: `${f}(`, kind: "function" }));
      pool = afterTableWord ? tables : [...cols, ...tables, ...kws, ...fns];
    }
    const p = prefix.toLowerCase();
    if (!dotted && p.length < (forced ? 0 : 2)) return close();
    const seen = new Set();
    const starts = [];
    const contains = [];
    for (const it of pool) {
      const l = it.label.toLowerCase();
      const key = `${it.kind}:${l}:${it.detail || ""}`;
      if (seen.has(key) || l === p) continue;
      seen.add(key);
      if (l.startsWith(p)) starts.push(it);
      else if (p.length > 1 && l.includes(p)) contains.push(it);
    }
    items = [...starts, ...contains].slice(0, 8);
    if (!items.length) return close();
    span = [pos - prefix.length, pos];
    active = 0;
    navigated = false;
    render();
    place(pos);
  };
  const render = () => {
    const frag = document.createDocumentFragment();
    items.forEach((it, i) => {
      const li = document.createElement("li");
      li.id = `kb-sql-opt-${i}`;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(i === active));
      li.className = `kb-sql-opt kb-sql-opt-${it.kind}`;
      const label = document.createElement("span");
      label.className = "kb-sql-opt-label";
      label.textContent = it.label;
      const kind = document.createElement("span");
      kind.className = "kb-sql-opt-kind";
      kind.textContent = it.detail || it.kind;
      li.append(label, kind);
      li.addEventListener("mousedown", (e) => {
        e.preventDefault();
        active = i;
        accept();
      });
      frag.append(li);
    });
    list.replaceChildren(frag);
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    input.setAttribute("aria-activedescendant", `kb-sql-opt-${active}`);
  };
  const place = (pos) => {
    const m = metrics();
    const before = input.value.slice(0, pos);
    const row = before.split("\n").length - 1;
    const col = pos - (before.lastIndexOf("\n") + 1);
    const code = input.getBoundingClientRect();
    const boxRect = box.getBoundingClientRect();
    const x = code.left - boxRect.left + m.left + col * m.ch - input.scrollLeft;
    const y = code.top - boxRect.top + m.top + (row + 1) * m.line - input.scrollTop + 4;
    list.style.left = `${Math.max(0, Math.min(x, boxRect.width - 260))}px`;
    list.style.top = `${y}px`;
  };
  const accept = () => {
    const it = items[active];
    if (!it || !span) return close();
    const [a, b] = span;
    input.setRangeText(it.insert, a, b, "end");
    close();
    paint();
    save();
  };
  const move = (d) => {
    navigated = true;
    active = (active + d + items.length) % items.length;
    render();
  };

  // ---------- Keys and input ----------

  const indent = "  ";
  input.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      close();
      form.requestSubmit(run);
      return;
    }
    if (!list.hidden) {
      if (e.key === "ArrowDown") return e.preventDefault(), move(1);
      if (e.key === "ArrowUp") return e.preventDefault(), move(-1);
      if (e.key === "Tab" || (e.key === "Enter" && navigated)) return e.preventDefault(), accept();
      if (e.key === "Enter") close();
      if (e.key === "Escape") return e.preventDefault(), close();
    }
    if (e.key === "Escape") {
      // Escape, then Tab, leaves the editor (Tab indents otherwise).
      input.dataset.kbEscaped = "1";
      return;
    }
    if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey && !input.dataset.kbEscaped) {
      e.preventDefault();
      const { selectionStart: s, selectionEnd: t, value } = input;
      if (s === t && !e.shiftKey) input.setRangeText(indent, s, t, "end");
      else {
        // Indents (or with Shift, outdents) the selected lines.
        const lineStart = value.lastIndexOf("\n", s - 1) + 1;
        const block = value.slice(lineStart, t);
        const changed = e.shiftKey ? block.replace(/^ {1,2}/gm, "") : block.replace(/^/gm, indent);
        input.setRangeText(changed, lineStart, t, "preserve");
        input.setSelectionRange(s === t ? Math.max(lineStart, s + changed.length - block.length) : lineStart, lineStart + changed.length);
      }
      paint();
      save();
      return;
    }
    delete input.dataset.kbEscaped;
    if (e.key === "Enter" && !e.shiftKey) {
      // A new line keeps the indentation of the one before.
      e.preventDefault();
      const s = input.selectionStart;
      const line = input.value.slice(input.value.lastIndexOf("\n", s - 1) + 1, s);
      input.setRangeText(`\n${/^\s*/.exec(line)[0]}`, s, input.selectionEnd, "end");
      paint();
      save();
      return;
    }
    if (e.key === " " && e.ctrlKey) {
      e.preventDefault();
      suggest(true);
    }
  });
  input.addEventListener("input", (e) => {
    paint();
    save();
    if (e.inputType === "insertText" || e.inputType === "deleteContentBackward") suggest();
    else close();
  });
  input.addEventListener("blur", () => setTimeout(close, 120));
  input.addEventListener("click", close);

  // ---------- The draft and recent queries (this browser only) ----------

  const KEY = `kb-sql:${location.host}`;
  const read = () => {
    try {
      return JSON.parse(localStorage.getItem(KEY) || "{}");
    } catch {
      return {};
    }
  };
  const write = (v) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(v));
    } catch {}
  };
  let saveTimer = 0;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => write({ ...read(), draft: input.value }), 300);
  };
  const remember = (sql) => {
    const text = sql.trim();
    if (!text) return;
    const state = read();
    const history = (state.history || []).filter((h) => h.sql !== text);
    history.unshift({ sql: text, at: Date.now() });
    write({ ...state, draft: input.value, history: history.slice(0, 25) });
    renderHistory();
  };
  if (!input.value.trim() && read().draft) input.value = read().draft;

  const historyMenu = form.querySelector(".kb-sql-history");
  const panel = historyMenu?.querySelector('[role="menu"]');
  const ago = new Intl.RelativeTimeFormat(document.documentElement.lang || "en", { numeric: "auto" });
  const when = (at) => {
    const s = (at - Date.now()) / 1000;
    if (s > -60) return ago.format(Math.round(s), "second");
    if (s > -3600) return ago.format(Math.round(s / 60), "minute");
    if (s > -86400) return ago.format(Math.round(s / 3600), "hour");
    return ago.format(Math.round(s / 86400), "day");
  };
  const renderHistory = () => {
    if (!panel) return;
    const history = read().history || [];
    if (!history.length) {
      const p = document.createElement("p");
      p.className = "kb-sql-history-empty";
      p.textContent = panel.dataset.empty;
      return panel.replaceChildren(p);
    }
    panel.replaceChildren(
      ...history.map((h) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "kb-sql-history-item";
        b.tabIndex = -1;
        b.setAttribute("role", "menuitem");
        const q = document.createElement("span");
        q.className = "kb-sql-history-sql";
        q.textContent = h.sql.replace(/\s+/g, " ");
        const t = document.createElement("span");
        t.className = "kb-sql-history-at";
        t.textContent = when(h.at);
        b.append(q, t);
        // Basecoat's menu closes itself when an item is chosen.
        b.addEventListener("click", () => setQuery(h.sql));
        return b;
      }),
    );
  };
  // Basecoat's dropdown menu (basecoat.js) announces an opening menu before it reads its items.
  document.addEventListener("basecoat:popover", (event) => event.detail?.source === historyMenu && renderHistory());
  renderHistory();

  const setQuery = (sql) => {
    input.value = sql;
    paint();
    save();
    input.focus();
    input.setSelectionRange(sql.length, sql.length);
  };
  form.addEventListener("submit", () => remember(input.value));

  // ---------- The tables sidebar (a sheet on phones) ----------

  const nav = document.querySelector(".kb-sql-nav-body");
  const aside = nav?.parentElement;
  const sheet = document.getElementById("kb-sql-sheet");
  const sheetBody = sheet?.querySelector(".kb-sql-sheet-body");
  const filter = nav?.querySelector(".kb-sql-filter");
  const tableItems = nav ? [...nav.querySelectorAll("[data-kb-sql-table]")] : [];
  const noMatch = nav?.querySelector(".kb-sql-nomatch");
  // The search and the expand buttons need this script: hidden in the page, shown here.
  if (filter) filter.hidden = false;
  for (const b of nav?.querySelectorAll(".kb-sql-expand") ?? []) b.hidden = false;
  const expand = (li, open) => {
    const b = li.querySelector(".kb-sql-expand");
    b.setAttribute("aria-expanded", String(open));
    li.querySelector(".kb-sql-cols").hidden = !open;
  };
  /** Tables whose name matches; or whose columns do, opened to just those columns. Empty: as the person left them. */
  const applyFilter = () => {
    const q = filter.value.trim().toLowerCase();
    let shown = 0;
    for (const li of tableItems) {
      const cols = [...li.querySelectorAll("[data-kb-sql-col]")];
      const byName = !q || li.dataset.kbSqlTable.toLowerCase().includes(q);
      const byCols = q && !byName ? cols.filter((c) => c.dataset.kbSqlCol.toLowerCase().includes(q)) : [];
      li.hidden = !byName && !byCols.length;
      for (const c of cols) c.hidden = byCols.length > 0 && !byCols.includes(c);
      const list = li.querySelector(".kb-sql-cols");
      const opened = li.querySelector(".kb-sql-expand").getAttribute("aria-expanded") === "true";
      list.hidden = byCols.length ? false : !opened;
      if (!li.hidden) shown++;
    }
    if (noMatch) noMatch.hidden = shown > 0;
  };
  filter?.addEventListener("input", applyFilter);
  filter?.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && filter.value) {
      e.preventDefault();
      e.stopPropagation();
      filter.value = "";
      applyFilter();
    }
  });

  const closeSheet = () => sheet?.open && sheet.close();
  // The list itself moves into the sheet while it is open (one list, one set of ids), and back on close.
  document.addEventListener("click", (e) => {
    if (!nav || !sheetBody || !e.target.closest?.('[data-kb-open="kb-sql-sheet"]')) return;
    sheetBody.append(nav);
    filter?.focus();
  });
  sheet?.addEventListener("close", () => aside?.append(nav));
  matchMedia("(min-width: 52.0625rem)").addEventListener("change", (e) => e.matches && closeSheet());

  nav?.addEventListener("click", (e) => {
    const toggle = e.target.closest(".kb-sql-expand");
    if (toggle) {
      const li = toggle.closest("[data-kb-sql-table]");
      expand(li, toggle.getAttribute("aria-expanded") !== "true");
      return;
    }
    const insert = e.target.closest("[data-kb-sql-insert]");
    if (insert) {
      closeSheet();
      const text = insert.dataset.kbSqlInsert;
      const s = input.selectionStart;
      const prev = input.value.slice(0, s);
      const sep = prev && !/[\s(,.]$/.test(prev) ? ", " : "";
      input.focus();
      input.setRangeText(sep + text, s, input.selectionEnd, "end");
      paint();
      save();
      return;
    }
    const runIt = e.target.closest("[data-kb-sql-run]");
    if (runIt) {
      closeSheet();
      setQuery(runIt.dataset.kbSqlRun);
      form.requestSubmit(run);
    }
  });

  // ---------- Copying the result ----------

  root?.addEventListener("click", (e) => {
    const copy = e.target.closest("[data-kb-sql-copy]");
    if (!copy) return;
    const table = document.querySelector('[data-kb-region="sql-result"] table');
    if (!table) return;
    const cell = (td) => (td.querySelector(".kb-sql-null") ? "" : td.querySelector("[title]")?.title || td.textContent).replace(/[\t\n\r]+/g, " ");
    const rows = [...table.rows].map((tr) => [...tr.cells].slice(1).map(cell).join("\t"));
    navigator.clipboard.writeText(rows.join("\n")).then(() => window.kb?.toast(root.dataset.kbSqlCopied, "success"));
  });

  // ---------- After a run ----------

  document.addEventListener("kb:updated", (e) => {
    if (!e.detail?.regions?.includes("sql-result")) return;
    // SQLite names the token it stumbled on: select it in the editor.
    const alert = document.querySelector('[data-kb-region="sql-result"] [role="alert"]');
    const near = alert && /near "([^"]+)"/.exec(alert.textContent || "");
    if (near) {
      const at = input.value.indexOf(near[1]);
      if (at >= 0) {
        input.focus();
        input.setSelectionRange(at, at + near[1].length);
      }
    }
  });

  paint();
})();
