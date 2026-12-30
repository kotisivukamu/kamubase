import { type Attrs, attrs, type Content, cx, Html, html, icon, type IconName, raw, render } from "./html.ts";
import { endMarker, isRegionName } from "./partial.ts";
import { type Dictionary, LANG_NAMES, LANG_PATH } from "./lang.ts";
import type { SiteLang } from "./site.ts";

// The design system's server-side helpers: plain functions returning escaped
// HTML (`Html`) in Basecoat's markup (shadcn/ui's names: .btn, .card,
// .field, .dropdown-menu, ...) and kamubase's own kb-* parts, all styled by
// /_kamubase/ui.css. They are the escaping layer: Basecoat's own macros
// write their arguments unescaped. `app.ui` follows the language of the
// request being served (for the few words the helpers write themselves);
// `createUi(lang)` is a set bound to one language.
// Text arguments are escaped; pass `Html` (from `html` or another helper) for
// markup. See the style guide (`/_kamubase/styleguide`) for each in use.

export type Tone = "neutral" | "accent" | "success" | "warning" | "danger";
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "danger-outline";

export interface UiTexts {
  skip: string;
  mainNav: string;
  home: string;
  menu: string;
  account: string;
  signedInAs: string;
  signOut: string;
  copy: string;
  copied: string;
  close: string;
  cancel: string;
  confirm: string;
  previous: string;
  next: string;
  pageOf(page: number, pages: number): string;
  showing(from: number, to: number, total: number): string;
  pagination: string;
  breadcrumbs: string;
  optional: string;
  search: string;
  loading: string;
  unsaved: string;
  saved: string;
  sortBy(label: string): string;
  actions: string;
  /** Announced after a partial update that brought no message of its own. */
  updated: string;
  /** A partial update that failed (5xx, no network): the page stays as it was. */
  failed: string;
  /** A request refused by a rate limit (429). */
  tooManyTitle: string;
  tooManyText(seconds: number): string;
  /** The language switch's name. */
  language: string;
}

const TEXTS = {
  fi: {
    skip: "Siirry sisältöön",
    mainNav: "Päävalikko",
    home: "Etusivu",
    menu: "Valikko",
    account: "Tili",
    signedInAs: "Kirjautuneena",
    signOut: "Kirjaudu ulos",
    copy: "Kopioi",
    copied: "Kopioitu",
    close: "Sulje",
    cancel: "Peruuta",
    confirm: "Vahvista",
    previous: "Edellinen",
    next: "Seuraava",
    pageOf: (p, n) => `Sivu ${p} / ${n}`,
    showing: (a, b, n) => `${a}–${b} / ${n}`,
    pagination: "Sivutus",
    breadcrumbs: "Murupolku",
    optional: "valinnainen",
    search: "Hae",
    loading: "Ladataan",
    unsaved: "Tallentamattomia muutoksia",
    saved: "Tallennettu",
    sortBy: (l) => `Järjestä: ${l}`,
    actions: "Toiminnot",
    updated: "Päivitetty",
    failed: "Ei onnistunut. Yritä uudelleen.",
    tooManyTitle: "Liian monta yritystä",
    tooManyText: (s) => (s < 60 ? "Odota hetki ja yritä uudelleen." : `Yritä uudelleen ${Math.ceil(s / 60)} minuutin kuluttua.`),
    language: "Kieli",
  },
  en: {
    skip: "Skip to content",
    mainNav: "Main",
    home: "Home",
    menu: "Menu",
    account: "Account",
    signedInAs: "Signed in as",
    signOut: "Sign out",
    copy: "Copy",
    copied: "Copied",
    close: "Close",
    cancel: "Cancel",
    confirm: "Confirm",
    previous: "Previous",
    next: "Next",
    pageOf: (p, n) => `Page ${p} of ${n}`,
    showing: (a, b, n) => `${a}–${b} of ${n}`,
    pagination: "Pagination",
    breadcrumbs: "Breadcrumbs",
    optional: "optional",
    search: "Search",
    loading: "Loading",
    unsaved: "Unsaved changes",
    saved: "Saved",
    sortBy: (l) => `Sort by ${l}`,
    actions: "Actions",
    updated: "Updated",
    failed: "That did not work. Try again.",
    tooManyTitle: "Too many attempts",
    tooManyText: (s) => (s < 60 ? "Wait a moment and try again." : `Try again in ${Math.ceil(s / 60)} ${Math.ceil(s / 60) === 1 ? "minute" : "minutes"}.`),
    language: "Language",
  },
  sv: {
    skip: "Hoppa till innehållet",
    mainNav: "Huvudmeny",
    home: "Start",
    menu: "Meny",
    account: "Konto",
    signedInAs: "Inloggad som",
    signOut: "Logga ut",
    copy: "Kopiera",
    copied: "Kopierat",
    close: "Stäng",
    cancel: "Avbryt",
    confirm: "Bekräfta",
    previous: "Föregående",
    next: "Nästa",
    pageOf: (p, n) => `Sida ${p} av ${n}`,
    showing: (a, b, n) => `${a}–${b} av ${n}`,
    pagination: "Sidnumrering",
    breadcrumbs: "Brödsmulor",
    optional: "valfritt",
    search: "Sök",
    loading: "Laddar",
    unsaved: "Osparade ändringar",
    saved: "Sparat",
    sortBy: (l) => `Sortera efter ${l}`,
    actions: "Åtgärder",
    updated: "Uppdaterat",
    failed: "Det gick inte. Försök igen.",
    tooManyTitle: "För många försök",
    tooManyText: (s) => (s < 60 ? "Vänta en stund och försök igen." : `Försök igen om ${Math.ceil(s / 60)} ${Math.ceil(s / 60) === 1 ? "minut" : "minuter"}.`),
    language: "Språk",
  },
} satisfies Dictionary<UiTexts>;

export const uiTexts = (lang: SiteLang): UiTexts => TEXTS[lang];

let idCounter = 0;
/** A page-unique id for label/hint wiring when the caller gives none. */
const nextId = (prefix: string) => `${prefix}-${(++idCounter).toString(36)}`;

const TONE_ICON: Record<Tone, IconName> = {
  neutral: "info",
  accent: "info",
  success: "check-circle",
  warning: "alert",
  danger: "x-circle",
};

/** Basecoat's badge variant for each tone. */
const TONE_VARIANT: Record<Tone, string> = {
  neutral: "secondary",
  accent: "accent",
  success: "success",
  warning: "warning",
  danger: "destructive",
};

/** Basecoat's button variant for each of ours (`danger-outline` is kamubase's own, in Basecoat's style). */
const BUTTON_VARIANT: Record<ButtonVariant, string | undefined> = {
  primary: undefined,
  secondary: "outline",
  ghost: "ghost",
  danger: "destructive",
  "danger-outline": "destructive-outline",
};

// ---------- Option types ----------

/**
 * Where a partial update lands: the name of a `ui.region` on the same page,
 * or several. See `ui.partial`.
 */
export type Target = string | readonly string[];

export interface ButtonOptions {
  label: Content;
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  /** A link styled as a button. */
  href?: string;
  type?: "button" | "submit" | "reset";
  icon?: IconName;
  iconEnd?: IconName;
  /** Icon-only button: `label` becomes its accessible name. Needs `icon`. */
  iconOnly?: boolean;
  block?: boolean;
  disabled?: boolean;
  /** Shows a spinner and blocks clicks (`aria-busy`). ui.js sets it on submit. */
  busy?: boolean;
  /** Asks first, in a dialog: the button's action runs only on confirm. */
  confirm?: string | { text: string; title?: string; confirmLabel?: string; danger?: boolean };
  /** With `href`: load the link's page into these regions instead of navigating (see `ui.partial`). */
  target?: Target;
  class?: string;
  attrs?: Attrs;
}

interface FieldBase {
  label: Content;
  name: string;
  id?: string;
  hint?: Content;
  /** An error message: the field is marked invalid and the message read with it. */
  error?: Content;
  required?: boolean;
  /** Writes "optional" after the label. */
  optional?: boolean;
  disabled?: boolean;
  /** Spans both columns of a `kb-form-grid`. */
  full?: boolean;
  attrs?: Attrs;
}

export interface InputOptions extends FieldBase {
  type?: "text" | "email" | "password" | "url" | "tel" | "number" | "search" | "date" | "time" | "datetime-local";
  value?: string | number;
  placeholder?: string;
  autocomplete?: string;
  /** Monospace, for codes, slugs and keys. */
  mono?: boolean;
}

export interface TextareaOptions extends FieldBase {
  value?: string;
  rows?: number;
  placeholder?: string;
}

export interface SelectOptions extends FieldBase {
  options: readonly (string | { value: string; label: string; disabled?: boolean })[];
  value?: string;
}

export interface CheckOptions {
  label: Content;
  name: string;
  id?: string;
  value?: string;
  checked?: boolean;
  hint?: Content;
  disabled?: boolean;
  /** An on/off switch (`role="switch"`) instead of a checkbox. */
  switch?: boolean;
  attrs?: Attrs;
}

export interface RadioOptions {
  legend: Content;
  name: string;
  options: readonly { value: string; label: Content; hint?: Content }[];
  value?: string;
  hint?: Content;
  /** The choices side by side (wrapping on a narrow screen): short labels such as levels. */
  inline?: boolean;
}

export interface CardOptions {
  title?: Content;
  description?: Content;
  /** Buttons on the right of the title. */
  actions?: Content;
  body?: Content;
  /** A muted strip at the bottom: a hint on the left, actions on the right. */
  footer?: { text?: Content; actions?: Content };
  tone?: "danger";
  /** Content (e.g. a table) runs to the card's edges. */
  flush?: boolean;
  /** Wrap in a `<form>` with these attributes (settings cards that save on their own). */
  form?: Attrs;
  class?: string;
  attrs?: Attrs;
}

export interface Column {
  label: string;
  /** Right-aligned, tabular figures. */
  numeric?: boolean;
  /** The row's action buttons; right-aligned, label hidden. */
  actions?: boolean;
  /** The row's title: shown without a label on phones. */
  primary?: boolean;
  /** Sort state; with `sortHref` the header is a link. */
  sort?: "asc" | "desc" | "none";
  sortHref?: string;
}

export interface TableOptions {
  columns: readonly Column[];
  /** One list of cells per row, in column order. */
  rows: readonly (readonly Content[])[];
  caption?: string;
  /** Shown instead of the table when there are no rows (e.g. `ui.empty(...)`). */
  empty?: Content;
  /** On phones the rows become stacked cards (default true). */
  stack?: boolean;
  /** Attributes per row, e.g. a data-id. */
  rowAttrs?: (index: number) => Attrs;
  /** The sort links update these regions in place (see `ui.partial`). */
  target?: Target;
  /** More classes on the table's frame (`kb-table-data`: columns of raw values, the first one not wider than the others). */
  class?: string;
}

export interface MenuItem {
  label: Content;
  href?: string;
  icon?: IconName;
  danger?: boolean;
  attrs?: Attrs;
}

export interface MenuOptions {
  /** The trigger's content; with `iconOnly` its accessible name. */
  label: Content;
  items: readonly (MenuItem | "separator" | { heading: Content })[];
  icon?: IconName;
  iconOnly?: boolean;
  variant?: ButtonVariant;
  size?: "sm" | "md";
  align?: "start" | "end";
  /** Replaces the trigger's whole inner HTML (e.g. an avatar). */
  trigger?: Html;
  class?: string;
  /** A fixed id for the menu (`<id>-trigger`, `<id>-menu`), for a menu that is on a page once; default a counter's. */
  id?: string;
}

export interface PaginationOptions {
  page: number;
  pages: number;
  href(page: number): string;
  /** With these, a "1–20 of 134" line. */
  total?: number;
  perPage?: number;
  /** The page links update these regions in place (see `ui.partial`). */
  target?: Target;
}

export interface FormOptions {
  action: string;
  /** Default `post`. A `get` form puts its fields in the address (search, filters). */
  method?: "post" | "get";
  /**
   * Submit in the background and replace these regions with the server's
   * answer (see `ui.partial`). Without JavaScript the form posts as usual.
   */
  target?: Target;
  /** Said (toast and screen reader) after a successful partial submit, when the answer has no message of its own. */
  done?: string;
  /** Asks first, in a dialog, as a button's `confirm`. */
  confirm?: ButtonOptions["confirm"];
  /** Hidden fields. */
  hidden?: Readonly<Record<string, string>>;
  /** `multipart/form-data`, for file fields. */
  multipart?: boolean;
  body: Content;
  id?: string;
  class?: string;
  attrs?: Attrs;
}

export interface Crumb {
  label: Content;
  href?: string;
}

export interface Tab {
  label: Content;
  href: string;
  current?: boolean;
  count?: number;
}

export interface Ui {
  /** The language of the helpers' own words (in `app.ui`: the request's). */
  lang: SiteLang;
  texts: UiTexts;
  /**
   * The language switch: a small form posting to /_kamubase/lang, one
   * button per other language (each named in its own language), the
   * current one marked. Works without script. Empty for one language.
   */
  langSwitch(o: { langs: readonly SiteLang[]; next?: string; class?: string }): Html;
  button(o: ButtonOptions): Html;
  input(o: InputOptions): Html;
  textarea(o: TextareaOptions): Html;
  select(o: SelectOptions): Html;
  checkbox(o: CheckOptions): Html;
  radios(o: RadioOptions): Html;
  card(o: CardOptions): Html;
  table(o: TableOptions): Html;
  badge(label: Content, tone?: Tone, options?: { dot?: boolean }): Html;
  alert(o: { tone?: Tone; title?: Content; text?: Content; icon?: IconName | false; actions?: Content; banner?: boolean; role?: "status" | "alert" }): Html;
  empty(o: { title: Content; text?: Content; icon?: IconName; actions?: Content; bare?: boolean }): Html;
  pagination(o: PaginationOptions): Html;
  tabs(items: readonly Tab[], label: string, options?: { target?: Target }): Html;
  breadcrumbs(items: readonly Crumb[]): Html;
  avatar(o: { name: string; src?: string; size?: "sm" | "md" | "lg" }): Html;
  menu(o: MenuOptions): Html;
  dialog(o: { id: string; title: Content; body: Content; footer?: Content; size?: "sm" | "md" | "lg" }): Html;
  /** A code block; `wrap: true` wraps long lines instead of scrolling (a command to copy: the copy is still the whole text). */
  code(text: string, o?: { label?: string; copy?: boolean; wrap?: boolean }): Html;
  skeleton(kind?: "text" | "title" | "avatar" | "block" | "row", count?: number): Html;
  spinner(label?: string): Html;
  toolbar(o: {
    search?: { name: string; value?: string; placeholder?: string; label?: string };
    filters?: Content;
    actions?: Content;
    action?: string;
    hidden?: Readonly<Record<string, string>>;
    /** Searching and filtering update these regions in place (see `ui.partial`). */
    target?: Target;
  }): Html;
  formSection(o: { title: Content; description?: Content; body: Content }): Html;
  saveBar(o: { actions: Content; text?: Content; form?: string }): Html;
  stats(items: readonly { label: Content; value: Content; delta?: Content; tone?: "success" | "danger" | "neutral" }[]): Html;
  /** Terms and values; `stacked: true` puts each label above its value (a narrow card, long values). */
  dl(items: readonly (readonly [Content, Content])[], o?: { stacked?: boolean }): Html;
  result(o: { tone?: Tone; title: Content; text?: Content; actions?: Content; icon?: IconName }): Html;
  /** A labelled bar: `label` on the left, `value` of `max` (or `text`) on the right. `success` once full. */
  progress(o: { value: number; max: number; label?: Content; text?: Content }): Html;
  /**
   * A named part of the page that a partial update replaces: the list and
   * its pagination, a form and its errors. Names are lowercase slugs,
   * unique on the page. The shells answer a partial request with just the
   * regions it names.
   */
  region(name: string, content: Content, options?: { class?: string; label?: string }): Html;
  /**
   * The attributes that make a form or link update regions in place:
   * spread into a card's `form`, a menu item's `attrs`, any `attrs`.
   * ui.js sends it in the background with `KB-Partial`, and swaps in the
   * named regions of the answer. A GET link or form also updates the
   * address (back and forward work). Prefer the `target` options of
   * `form`, `button`, `tabs`, `toolbar`, `table` and `pagination`.
   */
  partial(target: Target, options?: { done?: string }): Attrs;
  /** A `<form>`: `method="post"` by default, hidden fields, optionally a partial update (`target`) and a confirm. */
  form(o: FormOptions): Html;
  icon: typeof icon;
}

/** Eight avatar hues; the name picks one, so a person keeps their colour. */
function hue(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return h % 8;
}

export function initials(name: string): string {
  const words = name
    .replace(/@.*/, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const letters = words.length > 1 ? [words[0]![0], words.at(-1)![0]] : [...(words[0] ?? "?")].slice(0, 2);
  return letters.join("").toUpperCase();
}

/** `data-kb-target` for a target, its names checked. */
export function targetValue(target: Target): string {
  const names = typeof target === "string" ? target.split(/\s+/).filter(Boolean) : [...target];
  if (names.length === 0) throw new Error("partial target: no region name");
  for (const n of names) if (!isRegionName(n)) throw new Error(`partial target: ${n} is not a region name (lowercase letters, digits and dashes)`);
  return names.join(" ");
}
const targetAttrs = (target: Target | undefined): Attrs => (target === undefined ? {} : { "data-kb-target": targetValue(target) });

export function createUi(lang: SiteLang): Ui {
  const t = TEXTS[lang];

  const confirmAttrs = (confirm: ButtonOptions["confirm"]): Attrs => {
    if (!confirm) return {};
    const c = typeof confirm === "string" ? { text: confirm } : confirm;
    return {
      "data-kb-confirm": c.text,
      "data-kb-confirm-title": c.title,
      "data-kb-confirm-label": c.confirmLabel,
      "data-kb-confirm-danger": c.danger ? "" : undefined,
    };
  };

  /** Basecoat's button attributes for a variant and size. */
  const btnAttrs = (variant: ButtonVariant = "secondary", size: ButtonOptions["size"] = "md", iconOnly = false): Attrs => ({
    "data-variant": BUTTON_VARIANT[variant],
    "data-size": iconOnly ? (size === "sm" ? "icon-sm" : size === "lg" ? "icon-lg" : "icon") : size === "md" ? undefined : size,
  });

  const button = (o: ButtonOptions): Html => {
    const inner = o.iconOnly
      ? html`${o.icon ? icon(o.icon) : ""}<span class="sr-only">${o.label}</span>`
      : html`${o.icon ? icon(o.icon) : ""}<span>${o.label}</span>${o.iconEnd ? icon(o.iconEnd) : ""}`;
    const common: Attrs = {
      class: cx("btn", o.block && "w-full", o.class),
      ...btnAttrs(o.variant, o.size, o.iconOnly),
      "aria-busy": o.busy ? "true" : undefined,
      title: o.iconOnly && typeof o.label === "string" ? o.label : undefined,
      ...confirmAttrs(o.confirm),
      ...(o.href !== undefined ? targetAttrs(o.target) : {}),
      ...o.attrs,
    };
    if (o.href !== undefined) {
      return raw(
        `<a${attrs({ href: o.disabled ? undefined : o.href, "aria-disabled": o.disabled ? "true" : undefined, ...common })}>${inner}</a>`,
      );
    }
    return raw(`<button${attrs({ type: o.type ?? "button", disabled: o.disabled, ...common })}>${inner}</button>`);
  };

  /** Basecoat's field: label, control, error and hint, with the aria wiring between them. */
  const fieldWrap = (o: FieldBase, id: string, control: (described: string | undefined, invalid: boolean) => string): Html => {
    const hintId = o.hint ? `${id}-hint` : undefined;
    const errorId = o.error ? `${id}-error` : undefined;
    const described = [errorId, hintId].filter(Boolean).join(" ") || undefined;
    const optional = o.optional ? html` <span class="kb-optional">(${t.optional})</span>` : "";
    return html`<div class="${cx("field", o.full && "kb-field-full")}"${raw(o.error ? " data-invalid" : "")}>
<label for="${id}">${o.label}${optional}</label>
${raw(control(described, Boolean(o.error)))}
${o.error ? html`<p role="alert" id="${errorId}">${icon("x-circle")}<span>${o.error}</span></p>` : ""}${o.hint ? html`<p id="${hintId}">${o.hint}</p>` : ""}
</div>`;
  };

  const controlAttrs = (o: FieldBase, id: string, described: string | undefined, invalid: boolean): Attrs => ({
    id,
    name: o.name,
    required: o.required,
    disabled: o.disabled,
    "aria-describedby": described,
    "aria-invalid": invalid ? "true" : undefined,
    ...o.attrs,
  });

  const input = (o: InputOptions): Html => {
    const id = o.id ?? nextId(`f-${o.name}`);
    return fieldWrap(o, id, (described, invalid) =>
      `<input${attrs({
        class: cx("input", o.mono && "font-mono"),
        type: o.type ?? "text",
        value: o.value === undefined ? undefined : String(o.value),
        placeholder: o.placeholder,
        autocomplete: o.autocomplete,
        ...controlAttrs(o, id, described, invalid),
      })}>`,
    );
  };

  const textarea = (o: TextareaOptions): Html => {
    const id = o.id ?? nextId(`f-${o.name}`);
    return fieldWrap(o, id, (described, invalid) =>
      `<textarea${attrs({ class: "textarea", rows: o.rows ?? 4, placeholder: o.placeholder, ...controlAttrs(o, id, described, invalid) })}>${render(o.value ?? "")}</textarea>`,
    );
  };

  const select = (o: SelectOptions): Html => {
    const id = o.id ?? nextId(`f-${o.name}`);
    const options = o.options
      .map((opt) => (typeof opt === "string" ? { value: opt, label: opt, disabled: false } : opt))
      .map((opt) => `<option${attrs({ value: opt.value, selected: opt.value === o.value, disabled: opt.disabled })}>${render(opt.label)}</option>`)
      .join("");
    return fieldWrap(o, id, (described, invalid) =>
      `<select${attrs({ class: "select", ...controlAttrs(o, id, described, invalid) })}>${options}</select>`,
    );
  };

  /** A checkbox, radio or switch with its label and hint beside it (Basecoat's horizontal field). */
  const choice = (box: string, id: string, label: Content, hint: Content | undefined, hintId: string | undefined, end: boolean): Html => {
    const text = html`<section><label for="${id}">${label}</label>${hint ? html`<p id="${hintId}">${hint}</p>` : ""}</section>`;
    return html`<div class="field" data-orientation="horizontal">${end ? html`${text}${raw(box)}` : html`${raw(box)}${text}`}</div>`;
  };

  const checkbox = (o: CheckOptions): Html => {
    const id = o.id ?? nextId(`f-${o.name}`);
    const hintId = o.hint ? `${id}-hint` : undefined;
    const box = `<input${attrs({
      type: "checkbox",
      class: "input",
      role: o.switch ? "switch" : undefined,
      id,
      name: o.name,
      value: o.value,
      checked: o.checked,
      disabled: o.disabled,
      "aria-describedby": hintId,
      ...o.attrs,
    })}>`;
    return choice(box, id, o.label, o.hint, hintId, Boolean(o.switch));
  };

  const radios = (o: RadioOptions): Html => {
    const base = nextId(`r-${o.name}`);
    const items = o.options.map((opt, i) => {
      const id = `${base}-${i}`;
      const hintId = opt.hint ? `${id}-hint` : undefined;
      const radio = `<input${attrs({ type: "radio", class: "input", id, name: o.name, value: opt.value, checked: opt.value === o.value, "aria-describedby": hintId })}>`;
      return choice(radio, id, opt.label, opt.hint, hintId, false);
    });
    return html`<fieldset class="fieldset"><legend>${o.legend}</legend>${o.hint ? html`<p class="text-sm text-muted-foreground">${o.hint}</p>` : ""}<div role="radiogroup" class="${cx(o.inline && "kb-choices-inline")}">${items}</div></fieldset>`;
  };

  const card = (o: CardOptions): Html => {
    const head =
      o.title || o.actions || o.description
        ? html`<header>${o.title ? html`<h2>${o.title}</h2>` : ""}${o.description ? html`<p>${o.description}</p>` : ""}${o.actions ? html`<div class="card-action">${o.actions}</div>` : ""}</header>`
        : "";
    const footer = o.footer ? html`<footer class="kb-card-footer"><div>${o.footer.text ?? ""}</div><div>${o.footer.actions ?? ""}</div></footer>` : "";
    const body = o.body !== undefined ? html`<section>${o.body}</section>` : "";
    const tag = o.form ? "form" : "section";
    return raw(
      `<${tag}${attrs({ class: cx("card", o.tone === "danger" && "kb-card-danger", o.flush && "kb-card-flush", o.class), ...o.form, ...o.attrs })}>${render([head, body, footer])}</${tag}>`,
    );
  };

  const table = (o: TableOptions): Html => {
    if (o.rows.length === 0 && o.empty !== undefined) return html`<div class="kb-table-wrap kb-table-empty">${o.empty}</div>`;
    const head = o.columns.map((col) => {
      const cls = cx(col.numeric && "kb-num", col.actions && "kb-actions");
      const sort = col.sort === "asc" ? "ascending" : col.sort === "desc" ? "descending" : col.sort === "none" ? "none" : undefined;
      let label: Content = col.actions ? html`<span class="sr-only">${col.label || t.actions}</span>` : col.label;
      if (col.sortHref) {
        const arrow: IconName = col.sort === "asc" ? "arrow-up" : col.sort === "desc" ? "arrow-down" : "chevron-up-down";
        label = html`<a class="kb-sort" href="${col.sortHref}"${raw(attrs(targetAttrs(o.target)))}><span>${col.label}</span>${icon(arrow)}<span class="sr-only"> (${t.sortBy(col.label)})</span></a>`;
      }
      return raw(`<th${attrs({ scope: "col", class: cls || undefined, "aria-sort": sort })}>${render(label)}</th>`);
    });
    const body = o.rows.map((cells, r) => {
      const tds = o.columns.map((col, i) =>
        raw(
          `<td${attrs({
            class: cx(col.numeric && "kb-num", col.actions && "kb-actions", col.primary && "kb-primary") || undefined,
            "data-label": col.actions || col.primary ? undefined : col.label,
          })}>${render(cells[i])}</td>`,
        ),
      );
      return raw(`<tr${attrs(o.rowAttrs?.(r))}>${render(tds)}</tr>`);
    });
    const caption = o.caption ? html`<caption class="sr-only">${o.caption}</caption>` : "";
    return html`<div class="${cx("kb-table-wrap", o.class)}"><table class="${cx("table kb-table", o.stack !== false && "kb-table-stack")}">${caption}<thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  };

  const badge = (label: Content, tone: Tone = "neutral", options: { dot?: boolean } = {}) =>
    html`<span class="${cx("badge", options.dot && "kb-badge-dot")}" data-variant="${TONE_VARIANT[tone]}">${label}</span>`;

  const alert: Ui["alert"] = (o) => {
    const tone = o.tone ?? "accent";
    const ic = o.icon === false ? "" : icon(o.icon ?? TONE_ICON[tone]);
    const role = o.role ?? (tone === "danger" ? "alert" : "status");
    const variant = tone === "danger" ? "destructive" : tone === "neutral" ? undefined : tone;
    return raw(
      `<div${attrs({ class: cx("alert", o.banner && "kb-banner"), "data-variant": variant, role })}>${render([
        ic,
        o.title ? html`<strong data-title>${o.title}</strong>` : "",
        o.text ? html`<section>${o.text}</section>` : "",
        o.actions ? html`<div class="kb-alert-actions">${o.actions}</div>` : "",
      ])}</div>`,
    );
  };

  const empty: Ui["empty"] = (o) =>
    html`<div class="${cx("empty", o.bare && "kb-empty-bare")}"><header><figure>${icon(o.icon ?? "inbox")}</figure><h3>${o.title}</h3>${o.text ? html`<p>${o.text}</p>` : ""}</header>${o.actions ? html`<footer class="flex-row! flex-wrap justify-center">${o.actions}</footer>` : ""}</div>`;

  const pagination = (o: PaginationOptions): Html => {
    const pages = Math.max(1, o.pages);
    const page = Math.min(Math.max(1, o.page), pages);
    const tgt = raw(attrs(targetAttrs(o.target)));
    // 1 … 4 5 6 … 12: the ends, the current page and its neighbours.
    const shown = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
    const items: Html[] = [];
    shown.forEach((n, i) => {
      if (i > 0 && n - shown[i - 1]! > 1) items.push(html`<li class="kb-page-gap" aria-hidden="true">…</li>`);
      items.push(
        n === page
          ? html`<li><a class="btn" data-variant="outline" data-size="icon-sm" href="${o.href(n)}" aria-current="page"${tgt}>${n}</a></li>`
          : html`<li><a class="btn" data-variant="ghost" data-size="icon-sm" href="${o.href(n)}"${tgt}>${n}</a></li>`,
      );
    });
    const step = (n: number, label: string, ic: IconName, end: boolean) => {
      const inner = html`${end ? "" : icon(ic)}<span>${label}</span>${end ? icon(ic) : ""}`;
      return n < 1 || n > pages
        ? html`<span class="btn kb-page-step" data-variant="ghost" data-size="sm" aria-disabled="true">${inner}</span>`
        : html`<a class="btn kb-page-step" data-variant="ghost" data-size="sm" href="${o.href(n)}" rel="${end ? "next" : "prev"}"${tgt}>${inner}</a>`;
    };
    const summary =
      o.total !== undefined && o.perPage
        ? t.showing(o.total === 0 ? 0 : (page - 1) * o.perPage + 1, Math.min(page * o.perPage, o.total), o.total)
        : t.pageOf(page, pages);
    return html`<nav class="kb-pagination" aria-label="${t.pagination}"><p class="kb-pagination-summary">${summary}</p><div class="kb-pagination-controls">${step(page - 1, t.previous, "chevron-left", false)}<ol class="kb-pages">${items}</ol>${step(page + 1, t.next, "chevron-right", true)}</div></nav>`;
  };

  const tabs: Ui["tabs"] = (items, label, options = {}) =>
    html`<nav class="kb-tabs" aria-label="${label}">${items.map(
      (tab) =>
        html`<a class="kb-tab" href="${tab.href}"${raw(tab.current ? ' aria-current="page"' : "")}${raw(attrs(targetAttrs(options.target)))}><span>${tab.label}</span>${tab.count !== undefined ? html`<span class="kb-count">${tab.count}</span>` : ""}</a>`,
    )}</nav>`;

  const breadcrumbs = (items: readonly Crumb[]) =>
    html`<nav class="breadcrumb kb-breadcrumbs" aria-label="${t.breadcrumbs}"><ol>${items.map((c, i) => [
      i > 0 ? html`<li aria-hidden="true">${icon("chevron-right")}</li>` : "",
      i === items.length - 1
        ? html`<li><span aria-current="page">${c.label}</span></li>`
        : html`<li>${c.href ? html`<a href="${c.href}">${c.label}</a>` : c.label}</li>`,
    ])}</ol></nav>`;

  const avatar: Ui["avatar"] = (o) => {
    const a = attrs({ class: `avatar kb-hue-${hue(o.name)}`, "data-size": o.size && o.size !== "md" ? o.size : undefined });
    return o.src
      ? html`<span${raw(a)}><img src="${o.src}" alt="" width="40" height="40"></span>`
      : html`<span${raw(a)} aria-hidden="true"><span>${initials(o.name)}</span></span>`;
  };

  // A dropdown like the platform dashboard's: the languages icon and the
  // current language (the name hidden on a phone), opening a menu of the
  // languages, each in itself. The menu is Basecoat's; its items are submit
  // buttons of a plain form posting to /_kamubase/lang, so a choice works
  // even before a script has run (the server answers with a redirect back).
  const langSwitch: Ui["langSwitch"] = (o) => {
    if (o.langs.length < 2) return html``;
    // One switch per page, so a fixed id: two answers that must be identical (the
    // same answer for every address) do not differ by a counter.
    const id = "kb-lang";
    const items = o.langs.map(
      (l) =>
        html`<button type="submit" role="menuitemradio" aria-checked="${l === lang ? "true" : "false"}" tabindex="-1" name="lang" value="${l}" lang="${l}">${LANG_NAMES[l]}</button>`,
    );
    return html`<form class="${cx("kb-lang dropdown-menu", o.class)}" method="post" action="${LANG_PATH}">${o.next ? html`<input type="hidden" name="next" value="${o.next}">` : ""}<button type="button" class="kb-lang-trigger" id="${id}-trigger" aria-haspopup="menu" aria-controls="${id}-menu" aria-expanded="false" aria-label="${t.language}: ${LANG_NAMES[lang]}">${icon("languages")}<span class="kb-lang-name" aria-hidden="true">${LANG_NAMES[lang]}</span></button><div data-popover aria-hidden="true" data-align="end"><div role="menu" id="${id}-menu" aria-labelledby="${id}-trigger">${items}</div></div></form>`;
  };

  const menu = (o: MenuOptions): Html => {
    const id = o.id ?? nextId("menu");
    const trigger =
      o.trigger ??
      (o.iconOnly
        ? html`${o.icon ? icon(o.icon) : ""}<span class="sr-only">${o.label}</span>`
        : html`${o.icon ? icon(o.icon) : ""}<span>${o.label}</span>${icon("chevron-down", { class: "kb-icon-sm" })}`);
    const triggerAttrs: Attrs = o.trigger ? { class: "kb-menu-trigger" } : { class: "btn", ...btnAttrs(o.variant, o.size, o.iconOnly) };
    const items = o.items.map((item) => {
      if (item === "separator") return html`<hr role="separator">`;
      if ("heading" in item) return html`<div role="heading" aria-level="2">${item.heading}</div>`;
      const inner = html`${item.icon ? icon(item.icon) : ""}<span>${item.label}</span>`;
      const variant = item.danger ? "destructive" : undefined;
      return item.href !== undefined
        ? raw(`<a${attrs({ href: item.href, role: "menuitem", tabindex: "-1", "data-variant": variant, ...item.attrs })}>${render(inner)}</a>`)
        : raw(`<button${attrs({ type: "button", role: "menuitem", tabindex: "-1", "data-variant": variant, ...item.attrs })}>${render(inner)}</button>`);
    });
    return html`<div class="${cx("dropdown-menu", o.class)}"><button${raw(attrs({ type: "button", id: `${id}-trigger`, "aria-haspopup": "menu", "aria-controls": `${id}-menu`, "aria-expanded": "false", ...triggerAttrs }))}>${trigger}</button><div data-popover aria-hidden="true" data-align="${o.align ?? "end"}"><div role="menu" id="${id}-menu" aria-labelledby="${id}-trigger">${items}</div></div></div>`;
  };

  const dialog: Ui["dialog"] = (o) =>
    html`<dialog class="${cx("dialog", o.size && o.size !== "md" && `kb-dialog-${o.size}`)}" id="${o.id}" aria-labelledby="${o.id}-title" closedby="any"><div><header><h2 id="${o.id}-title">${o.title}</h2></header><section>${o.body}</section>${o.footer ? html`<footer>${o.footer}</footer>` : ""}<form method="dialog"><button type="submit" class="btn" data-variant="ghost" data-size="icon-sm" aria-label="${t.close}" title="${t.close}">${icon("x")}</button></form></div></dialog>`;

  const code: Ui["code"] = (text, o = {}) => {
    const copy =
      o.copy === false
        ? ""
        : html`<button type="button" class="btn" data-variant="ghost" data-size="sm" data-kb-copy>${icon("copy")}<span>${t.copy}</span></button>`;
    const head = o.label || copy ? html`<div class="kb-codeblock-head"><span>${o.label ?? ""}</span>${copy}</div>` : "";
    return html`<div class="kb-codeblock">${head}<pre class="kb-code${o.wrap ? " kb-code-wrap" : ""}"><code>${text}</code></pre></div>`;
  };

  const skeleton: Ui["skeleton"] = (kind = "text", count = 1) => {
    if (kind === "row") {
      const row = html`<div class="kb-skeleton-row"><span class="skeleton kb-skeleton-avatar"></span><span class="kb-skeleton-lines"><span class="skeleton kb-skeleton-title"></span><span class="skeleton kb-skeleton-short"></span></span></div>`;
      return html`<div class="kb-skeleton-group" aria-busy="true" aria-label="${t.loading}">${Array.from({ length: count }, () => row)}</div>`;
    }
    const one = html`<span class="skeleton kb-skeleton-${kind}"></span>`;
    return html`<div class="kb-skeleton-group" aria-busy="true" aria-label="${t.loading}">${Array.from({ length: count }, () => one)}</div>`;
  };

  const spinner = (label = t.loading) => html`<span class="kb-spinner" role="status">${icon("loader")}<span class="sr-only">${label}</span></span>`;

  const toolbar: Ui["toolbar"] = (o) => {
    const search = o.search
      ? html`<div class="kb-search">${icon("search")}<label class="sr-only" for="kb-search-${o.search.name}">${o.search.label ?? t.search}</label><input class="input" type="search" id="kb-search-${o.search.name}" name="${o.search.name}" value="${o.search.value ?? ""}" placeholder="${o.search.placeholder ?? t.search}" autocomplete="off"></div>`
      : "";
    const hidden = Object.entries(o.hidden ?? {}).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`);
    const form =
      search || o.filters
        ? raw(`<form${attrs({ class: "kb-toolbar-form", method: "get", action: o.action ?? "", role: "search", "data-kb-autosubmit": true, ...targetAttrs(o.target) })}>${render([hidden, search, o.filters ?? ""])}</form>`)
        : "";
    return html`<div class="kb-toolbar">${form}${o.actions ? html`<div class="kb-toolbar-end">${o.actions}</div>` : ""}</div>`;
  };

  const formSection: Ui["formSection"] = (o) =>
    html`<section class="kb-form-section"><div class="kb-form-section-intro"><h2 class="kb-form-section-title">${o.title}</h2>${o.description ? html`<p class="kb-form-section-description">${o.description}</p>` : ""}</div><div class="card kb-form-section-body"><div class="kb-form-grid">${o.body}</div></div></section>`;

  const saveBar: Ui["saveBar"] = (o) =>
    html`<div class="kb-savebar"${raw(o.form ? attrs({ "data-kb-savebar": o.form }) : "")}><p class="kb-savebar-status" role="status" data-unsaved="${t.unsaved}">${o.text ?? ""}</p><div class="kb-savebar-actions">${o.actions}</div></div>`;

  const stats: Ui["stats"] = (items) =>
    html`<div class="kb-stats">${items.map(
      (s) =>
        html`<div class="kb-stat"><p class="kb-stat-label">${s.label}</p><p class="kb-stat-value">${s.value}</p>${s.delta ? raw(`<p${attrs({ class: "kb-stat-delta", "data-tone": s.tone })}>${render(s.delta)}</p>`) : ""}</div>`,
    )}</div>`;

  const dl: Ui["dl"] = (items, o = {}) => html`<dl class="kb-dl${o.stacked ? " kb-dl-stacked" : ""}">${items.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;

  const result: Ui["result"] = (o) => {
    const tone = o.tone ?? "success";
    return html`<div class="kb-result" data-tone="${tone}"><div class="kb-result-icon">${icon(o.icon ?? TONE_ICON[tone])}</div><h1 class="kb-result-title">${o.title}</h1>${o.text ? html`<p class="kb-result-text">${o.text}</p>` : ""}${o.actions ? html`<div class="kb-result-actions">${o.actions}</div>` : ""}</div>`;
  };

  const progress: Ui["progress"] = (o) => {
    const max = Math.max(1, o.max);
    const value = Math.min(Math.max(0, o.value), max);
    const pct = Math.round((value / max) * 100);
    const head = o.label !== undefined || o.text !== undefined ? html`<div class="kb-progress-head"><span>${o.label ?? ""}</span><strong>${o.text ?? `${pct} %`}</strong></div>` : "";
    return html`<div class="${cx("kb-progress", o.max > 0 && value >= max && "kb-progress-success")}">${head}<div class="kb-progress-bar"><progress value="${value}" max="${max}"${raw(typeof o.label === "string" ? attrs({ "aria-label": o.label }) : "")}>${pct} %</progress></div></div>`;
  };

  const region: Ui["region"] = (name, content, o = {}) => {
    if (!isRegionName(name)) throw new Error(`ui.region: ${name} is not a region name (lowercase letters, digits and dashes)`);
    // tabindex -1: where focus goes when the control that was used is gone after an update.
    return raw(
      `<div${attrs({ class: cx("kb-region", o.class), "data-kb-region": name, id: `kb-region-${name}`, tabindex: "-1", "aria-label": o.label, role: o.label ? "region" : undefined })}>${render(content)}</div>${endMarker(name)}`,
    );
  };

  const partial: Ui["partial"] = (target, o = {}) => ({ "data-kb-target": targetValue(target), "data-kb-done": o.done });

  const form: Ui["form"] = (o) => {
    const hidden = Object.entries(o.hidden ?? {}).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`);
    return raw(
      `<form${attrs({
        id: o.id,
        class: o.class,
        method: o.method ?? "post",
        action: o.action,
        enctype: o.multipart ? "multipart/form-data" : undefined,
        ...(o.target !== undefined ? partial(o.target, { done: o.done }) : {}),
        ...confirmAttrs(o.confirm),
        ...o.attrs,
      })}>${render([hidden, o.body])}</form>`,
    );
  };

  return {
    lang,
    texts: t,
    langSwitch,
    region,
    partial,
    form,
    progress,
    button,
    input,
    textarea,
    select,
    checkbox,
    radios,
    card,
    table,
    badge,
    alert,
    empty,
    pagination,
    tabs,
    breadcrumbs,
    avatar,
    menu,
    dialog,
    code,
    skeleton,
    spinner,
    toolbar,
    formSection,
    saveBar,
    stats,
    dl,
    result,
    icon,
  };
}

export { Html };
