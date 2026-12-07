import { escapeHtml } from "./site.ts";

// Server-rendered HTML without a framework: `html` escapes everything it is
// given except other `Html` values, so a page is built from small functions
// that cannot forget to escape. `raw()` marks a string as trusted HTML.

/** A piece of trusted HTML. Interpolated into `html` as is; everything else is escaped. */
export class Html {
  readonly value: string;
  constructor(value: string) {
    this.value = value;
  }
  toString(): string {
    return this.value;
  }
}

/** What `html` and the ui helpers accept: text (escaped), `Html` (as is), nothing, or a list of these. */
export type Content = Html | string | number | null | undefined | false | readonly Content[];

/** Marks a string as trusted HTML. Never pass it anything a visitor wrote. */
export const raw = (value: string): Html => new Html(value);

/** Renders content to an HTML string: text escaped, `Html` as is, lists joined, nothing as "". */
export function render(content: Content): string {
  if (content === null || content === undefined || content === false) return "";
  if (content instanceof Html) return content.value;
  if (Array.isArray(content)) return content.map(render).join("");
  return escapeHtml(String(content));
}

/**
 * A template tag that escapes every interpolated value unless it is `Html`:
 * html`<p>${user.name}</p>` is safe whatever the name holds.
 */
export function html(strings: TemplateStringsArray, ...values: Content[]): Html {
  let out = strings[0]!;
  for (let i = 0; i < values.length; i++) out += render(values[i]) + strings[i + 1]!;
  return new Html(out);
}

export type AttrValue = string | number | boolean | null | undefined;
export type Attrs = Readonly<Record<string, AttrValue>>;
const ATTR_NAME = /^[a-zA-Z_:][-a-zA-Z0-9_:.]*$/;

/** ` name="value"` pairs, escaped; `true` writes a bare attribute, false/null/undefined skips it. */
export function attrs(values: Attrs | undefined): string {
  if (!values) return "";
  let out = "";
  for (const [name, value] of Object.entries(values)) {
    if (!ATTR_NAME.test(name)) throw new Error(`Not an attribute name: ${name}`);
    // An inline style or an event handler would break the pages' CSP.
    if (name === "style" || /^on/i.test(name)) throw new Error(`Attribute ${name} is not allowed under the pages' CSP`);
    if (value === false || value === null || value === undefined) continue;
    out += value === true ? ` ${name}` : ` ${name}="${escapeHtml(String(value))}"`;
  }
  return out;
}

/** Class names joined, falsy ones dropped. */
export const cx = (...names: (string | false | null | undefined)[]): string => names.filter(Boolean).join(" ");

// ---------- Icons ----------
// A small set drawn on a 24px grid with 1.75px strokes (ui.css sets the
// stroke). Inline SVG needs nothing from another host and no style attribute.

const ICONS = {
  home: '<path d="M4 10.5 12 4l8 6.5"/><path d="M6 9v10h12V9"/><path d="M10 19v-5h4v5"/>',
  inbox: '<path d="M4 13h4.5l1.5 2.5h4l1.5-2.5H20"/><path d="M6.5 5h11L20 13v6H4v-6z"/>',
  message: '<path d="M5 5h14v10H10l-4 4v-4H5z"/>',
  book: '<path d="M5 4.5h9.5A3.5 3.5 0 0 1 18 8v11.5H8.5A3.5 3.5 0 0 1 5 16z"/><path d="M5 16a3.5 3.5 0 0 1 3.5-3.5H18"/>',
  users: '<circle cx="9" cy="8.5" r="3.5"/><path d="M3 19.5c.6-3 3-5 6-5s5.4 2 6 5"/><path d="M15.5 5.2a3.5 3.5 0 0 1 0 6.6"/><path d="M17.5 14.8c1.8.7 3 2.3 3.5 4.7"/>',
  user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5c.7-3.2 3.6-5 7-5s6.3 1.8 7 5"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
  chart: '<path d="M4 4v16h16"/><path d="M8 15v-4M12 15V8M16 15v-6"/>',
  file: '<path d="M6 3.5h8l4 4V20.5H6z"/><path d="M14 3.5V8h4"/><path d="M9 12.5h6M9 16h6"/>',
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="1.5"/><path d="m4 7 8 6 8-6"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  "chevron-down": '<path d="m6 9 6 6 6-6"/>',
  "chevron-left": '<path d="m15 6-6 6 6 6"/>',
  "chevron-right": '<path d="m9 6 6 6-6 6"/>',
  "chevron-up-down": '<path d="m8 9 4-4 4 4M8 15l4 4 4-4"/>',
  "arrow-up": '<path d="M12 19V5M6 11l6-6 6 6"/>',
  "arrow-down": '<path d="M12 5v14M6 13l6 6 6-6"/>',
  more: '<circle cx="5.5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18.5" cy="12" r="1"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="1.5"/><path d="M15.5 8.5v-3a1 1 0 0 0-1-1h-9a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h3"/>',
  external: '<path d="M14 4.5h5.5V10"/><path d="M19.5 4.5 11 13"/><path d="M18 14v5.5H4.5V6H10"/>',
  logout: '<path d="M14 4.5H5.5v15H14"/><path d="M10 12h10M16.5 8.5 20 12l-3.5 3.5"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.5v.5"/>',
  alert: '<path d="M12 3.8 21 19.5H3z"/><path d="M12 10v4.5M12 17v.3"/>',
  "check-circle": '<circle cx="12" cy="12" r="8.5"/><path d="m8.3 12.3 2.6 2.6 4.9-5.4"/>',
  "x-circle": '<circle cx="12" cy="12" r="8.5"/><path d="m9 9 6 6M15 9l-6 6"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  trash: '<path d="M4.5 7h15M10 4h4M6.5 7l1 13h9l1-13"/><path d="M10 11v5.5M14 11v5.5"/>',
  edit: '<path d="M4.5 19.5h4l10-10a2.1 2.1 0 0 0-4-4l-10 10z"/><path d="m13 7 4 4"/>',
  eye: '<path d="M2.8 12S6 5.5 12 5.5 21.2 12 21.2 12 18 18.5 12 18.5 2.8 12 2.8 12z"/><circle cx="12" cy="12" r="2.8"/>',
  "eye-off": '<path d="M4 4l16 16"/><path d="M10 6c.6-.2 1.3-.3 2-.3 6 0 9.2 6.3 9.2 6.3a16 16 0 0 1-2.6 3.4M6.3 7.8A16 16 0 0 0 2.8 12S6 18.5 12 18.5c1.5 0 2.9-.4 4-1"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  code: '<path d="m8.5 7.5-5 4.5 5 4.5M15.5 7.5l5 4.5-5 4.5"/>',
  calendar: '<rect x="4" y="5.5" width="16" height="14" rx="1.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
  layers: '<path d="m12 4 8.5 4.5L12 13 3.5 8.5z"/><path d="m3.5 12.5 8.5 4.5 8.5-4.5"/><path d="m3.5 16.5 8.5 4.5 8.5-4.5"/>',
  filter: '<path d="M4 5.5h16l-6 7v6l-4 1.5v-7.5z"/>',
  download: '<path d="M12 4v11M7 10.5l5 5 5-5"/><path d="M5 19.5h14"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.3 2.4 3.5 5.2 3.5 8.5s-1.2 6.1-3.5 8.5c-2.3-2.4-3.5-5.2-3.5-8.5s1.2-6.1 3.5-8.5z"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="1.5"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8.5-8.5M16 7l2.5 2.5"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
} as const;

export type IconName = keyof typeof ICONS;
export const ICON_NAMES = Object.keys(ICONS) as IconName[];

/** An inline SVG icon, hidden from screen readers unless it has a `label`. */
export function icon(name: IconName, options: { label?: string; class?: string } = {}): Html {
  const a11y = options.label ? `role="img" aria-label="${escapeHtml(options.label)}"` : 'aria-hidden="true"';
  return raw(
    `<svg class="${escapeHtml(cx("kb-icon", options.class))}" viewBox="0 0 24 24" ${a11y} focusable="false">${ICONS[name]}</svg>`,
  );
}
