import type { Context } from "hono";
import type { Env } from "./env.ts";
import { type Content, type Html, html, ICON_NAMES } from "./html.ts";
import type { AppPageOptions, NavItem, PageOptions } from "./layout.ts";
import { contrast, type Site } from "./site.ts";
import { createUi, type Ui } from "./ui.ts";

// The living style guide at /_kamubase/styleguide: every token, component
// and blueprint of the design system, rendered by the same helpers apps use,
// with realistic content and the call that made each one. On for a local
// base URL (localhost, 127.0.0.1) or with KAMUBASE_STYLEGUIDE=1; off on a
// customer instance unless someone turns it on (KAMUBASE_STYLEGUIDE=0 forces
// it off anywhere).

export function styleGuideEnabled(env: Env, baseUrl: string): boolean {
  if (env.KAMUBASE_STYLEGUIDE === "1") return true;
  if (env.KAMUBASE_STYLEGUIDE === "0") return false;
  const host = new URL(baseUrl).hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
}

interface Deps {
  site: Site;
  ui: Ui;
  renderPage(c: Context, page: PageOptions): Response;
  renderAppPage(c: Context, page: AppPageOptions): Promise<Response>;
}

const BASE = "/_kamubase/styleguide";
const NAV: NavItem[] = [
  { label: "Components", href: BASE, icon: "layers" },
  { label: "List page", href: `${BASE}/list`, icon: "users" },
  { label: "Form page", href: `${BASE}/form`, icon: "edit" },
  { label: "Settings page", href: `${BASE}/settings`, icon: "settings" },
  { label: "Partial updates", href: `${BASE}/partial`, icon: "layers" },
  { label: "Public page", href: `${BASE}/public`, icon: "globe" },
  { label: "Focus page", href: `${BASE}/focus`, icon: "lock" },
];
const STYLES = ["/_kamubase/styleguide.css"];
const SCRIPTS = ["/_kamubase/styleguide.js"];

// ---------- Sample data ----------

interface Person {
  name: string;
  email: string;
  status: "active" | "pending" | "unsubscribed" | "bounced";
  joined: string;
  opens: number;
}
const FIRST = ["Aino", "Eero", "Helmi", "Juho", "Kaisa", "Lauri", "Maija", "Niko", "Oona", "Pekka", "Riikka", "Sami", "Tiina", "Ville", "Elsa", "Onni", "Iida", "Leo", "Saara", "Aleksi"];
const LAST = ["Virtanen", "Korhonen", "Mäkinen", "Nieminen", "Mäkelä", "Hämäläinen", "Laine", "Heikkinen", "Koskinen", "Järvinen", "Lehtonen", "Saarinen"];
const STATUSES: Person["status"][] = ["active", "active", "active", "pending", "active", "unsubscribed", "active", "bounced"];
const PEOPLE: Person[] = Array.from({ length: 57 }, (_, i) => {
  const first = FIRST[(i * 7) % FIRST.length]!;
  const last = LAST[(i * 5) % LAST.length]!;
  const day = 1 + ((i * 11) % 28);
  const month = 1 + ((i * 3) % 11);
  return {
    name: `${first} ${last}`,
    email: `${first}.${last}`.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "") + `${i % 3 ? "" : i}@example.fi`,
    status: STATUSES[i % STATUSES.length]!,
    joined: `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    opens: (i * 37) % 96,
  };
});
const STATUS_BADGE: Record<Person["status"], { label: string; tone: "success" | "warning" | "neutral" | "danger" }> = {
  active: { label: "Active", tone: "success" },
  pending: { label: "Pending", tone: "warning" },
  unsubscribed: { label: "Unsubscribed", tone: "neutral" },
  bounced: { label: "Bounced", tone: "danger" },
};
const fmtDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

// ---------- Pieces ----------

/** A component's showcase: what it is, the live thing, and the call that made it. */
function specimen(ui: Ui, id: string, title: string, about: Content, example: Content, code: string): Html {
  return html`<section class="kb-sg-specimen" id="${id}" aria-labelledby="${id}-title">
<div class="kb-sg-specimen-head"><h2 class="kb-sg-specimen-title" id="${id}-title"><a href="#${id}">${title}</a></h2><p class="text-muted-foreground">${about}</p></div>
<div class="kb-sg-stage">${example}</div>
${ui.code(code.trim(), { label: "TypeScript" })}
</section>`;
}

function tokens(site: Site, ui: Ui): Html {
  // [token, its Tailwind class (written out so the CSS build sees it), use]
  const colours = [
    ["background", "bg-background", "Page background"],
    ["foreground", "bg-foreground", "Body text"],
    ["card", "bg-card", "Cards, bars"],
    ["popover", "bg-popover", "Menus, dialogs, toasts"],
    ["primary", "bg-primary", "Primary buttons, marks (the site's accent)"],
    ["primary-foreground", "bg-primary-foreground", "Text on primary"],
    ["secondary", "bg-secondary", "Secondary fills"],
    ["muted", "bg-muted", "Table heads, hover, code"],
    ["muted-foreground", "bg-muted-foreground", "Secondary text"],
    ["accent", "bg-accent", "Hovered menu items"],
    ["border", "bg-border", "Card and divider lines"],
    ["input", "bg-input", "Form control borders"],
    ["ring", "bg-ring", "Focus ring"],
    ["destructive", "bg-destructive", "Errors, destructive actions"],
    ["success", "bg-success", "Success text (kamubase's)"],
    ["warning", "bg-warning", "Warning text (kamubase's)"],
    ["sidebar", "bg-sidebar", "The app shell's sidebar"],
    ["chart-1", "bg-chart-1", "Charts (--chart-1 to --chart-5)"],
  ];
  const swatches = html`<div class="kb-sg-swatches">${colours.map(
    ([name, cls, use]) => html`<div class="kb-sg-swatch"><span class="kb-sg-chip ${cls}"></span><div><code>--${name}</code><p class="text-sm text-muted-foreground">${use}</p></div></div>`,
  )}</div>`;
  const sizes = [
    ["text-3xl", "text-3xl"],
    ["text-2xl", "text-2xl"],
    ["text-xl", "text-xl"],
    ["text-lg", "text-lg"],
    ["text-base", "text-base"],
    ["text-sm", "text-sm"],
    ["text-xs", "text-xs"],
  ].map(([name, cls]) => html`<div class="kb-sg-type-row"><code>${name}</code><span class="${cls}">Kurssit, kommentit ja uutiskirjeet</span></div>`);
  const space = [
    ["1", "w-1"],
    ["2", "w-2"],
    ["3", "w-3"],
    ["4", "w-4"],
    ["6", "w-6"],
    ["8", "w-8"],
    ["10", "w-10"],
    ["12", "w-12"],
  ].map(([n, cls]) => html`<div class="kb-sg-space-row"><code>--spacing(${n})</code><span class="kb-sg-bar ${cls}"></span></div>`);
  const shapes = [
    ["rounded-sm", "--radius-sm"],
    ["rounded-md", "--radius-md"],
    ["rounded-lg", "--radius-lg (--radius)"],
    ["rounded-xl", "--radius-xl"],
  ].map(([cls, name]) => html`<div class="kb-sg-shape ${cls}"><code>${name}</code></div>`);
  const shadows = ["shadow-xs", "shadow-sm", "shadow-md", "shadow-lg"].map((cls) => html`<div class="kb-sg-shape rounded-lg ${cls}"><code>${cls}</code></div>`);
  const ratio = (a: string, b: string) => contrast(a, b).toFixed(1);
  return html`<section class="kb-sg-specimen" id="tokens" aria-labelledby="tokens-title">
<div class="kb-sg-specimen-head"><h2 class="kb-sg-specimen-title" id="tokens-title"><a href="#tokens">Tokens</a></h2>
<p class="text-muted-foreground">shadcn/ui's custom properties (Basecoat's defaults), light on <code>:root</code> and dark on <code>.dark</code> (set on <code>&lt;html&gt;</code> from the system's scheme). A customer repo's theme block in <code>src/ui/site.css</code> restyles these pages and its own with the same names. The primary colour is this site's <code>KAMUBASE_SITE_ACCENT</code> (${site.accent}, ${ratio(site.accent, "#ffffff")}:1 on white); its dark-mode variant and the focus ring are derived from it.</p></div>
<div class="kb-sg-stage flex flex-col gap-6">
<div><h3 class="kb-sg-label">Colour roles</h3>${swatches}</div>
<div><h3 class="kb-sg-label">Type scale <span class="text-muted-foreground">(Tailwind's sizes, the system font stack)</span></h3><div class="kb-sg-type">${sizes}</div></div>
<div class="kb-sg-columns"><div><h3 class="kb-sg-label">Spacing (Tailwind's 4px grid)</h3><div class="kb-sg-space">${space}</div></div>
<div><h3 class="kb-sg-label">Radii and depth</h3><div class="kb-sg-shapes">${shapes}${shadows}</div></div></div>
</div>
${ui.code(`/* src/ui/site.css in a customer repo (a shadcn theme block) */\n:root {\n  --radius: 0.375rem;\n  --primary: oklch(0.45 0.15 260);\n  --primary-foreground: oklch(0.985 0 0);\n}\n.dark {\n  --primary: oklch(0.7 0.15 260);\n}`, { label: "CSS" })}
</section>`;
}

function components(site: Site, ui: Ui): Html {
  const people = PEOPLE.slice(0, 4);
  const sampleTable = ui.table({
    caption: "Subscribers",
    columns: [
      { label: "Name", primary: true, sort: "asc", sortHref: "#tables" },
      { label: "Status" },
      { label: "Joined", sort: "none", sortHref: "#tables" },
      { label: "Opens", numeric: true },
      { label: "Actions", actions: true },
    ],
    rows: people.map((p) => [
      html`<span class="kb-cell-user">${ui.avatar({ name: p.name, size: "sm" })}<span><span class="kb-cell-title">${p.name}</span><span class="kb-cell-sub">${p.email}</span></span></span>`,
      ui.badge(STATUS_BADGE[p.status].label, STATUS_BADGE[p.status].tone, { dot: true }),
      fmtDate(p.joined),
      p.opens,
      ui.menu({
        label: `Actions for ${p.name}`,
        icon: "more",
        iconOnly: true,
        variant: "ghost",
        size: "sm",
        items: [
          { label: "View", icon: "eye", href: "#tables" },
          { label: "Send test email", icon: "mail" },
          "separator",
          { label: "Remove", icon: "trash", danger: true, attrs: { "data-kb-confirm": `Remove ${p.name}?`, "data-kb-confirm-danger": "" } },
        ],
      }),
    ]),
  });

  return html`
${specimen(
  ui,
  "buttons",
  "Buttons",
  "One primary action per view; secondary for the rest, ghost in dense rows, danger only for what cannot be undone. Icon-only buttons carry their name for screen readers.",
  html`<div class="flex flex-col gap-4">
<div class="flex flex-wrap items-center gap-2">${ui.button({ label: "Publish course", variant: "primary" })}${ui.button({ label: "Preview" })}${ui.button({ label: "Duplicate", variant: "ghost" })}${ui.button({ label: "Delete", variant: "danger" })}${ui.button({ label: "Revoke access", variant: "danger-outline" })}</div>
<div class="flex flex-wrap items-center gap-2">${ui.button({ label: "New lesson", variant: "primary", icon: "plus", size: "sm" })}${ui.button({ label: "Export CSV", icon: "download", size: "sm" })}${ui.button({ label: "Settings", icon: "settings", iconOnly: true })}${ui.button({ label: "More", icon: "more", iconOnly: true, variant: "ghost" })}${ui.button({ label: "Continue", variant: "primary", size: "lg", iconEnd: "chevron-right" })}</div>
<div class="flex flex-wrap items-center gap-2">${ui.button({ label: "Saving", variant: "primary", busy: true })}${ui.button({ label: "Disabled", disabled: true })}${ui.button({ label: "Open docs", href: "#buttons", iconEnd: "external", variant: "ghost" })}</div>
</div>`,
  `
app.ui.button({ label: "Publish course", variant: "primary" })
app.ui.button({ label: "New lesson", variant: "primary", icon: "plus", size: "sm" })
app.ui.button({ label: "Settings", icon: "settings", iconOnly: true })
app.ui.button({ label: "Saving", variant: "primary", busy: true })   // aria-busy spinner
app.ui.button({ label: "Delete", variant: "danger", confirm: { text: "Delete the course?", danger: true } })
app.ui.button({ label: "Open", href: "/courses/1" })                   // a link that looks like a button`,
)}

${specimen(
  ui,
  "inputs",
  "Inputs",
  "Every control has a visible label above it; hints and errors are tied to it with aria-describedby. Errors say what to do, not just what is wrong.",
  html`<div class="kb-form-grid">
${ui.input({ label: "Course title", name: "title", value: "Leivonnan perusteet", required: true })}
${ui.input({ label: "Address", name: "slug", value: "leivonnan-perusteet", mono: true, hint: "Lowercase letters, digits and dashes. Shown in the course's URL." })}
${ui.input({ label: "Email", name: "email", type: "email", value: "aino@exmple", error: "Check the address: it needs a domain such as example.fi." })}
${ui.input({ label: "Product code", name: "sku", optional: true, placeholder: "e.g. LEIPA-101" })}
${ui.select({ label: "Who can enrol", name: "access", value: "paid", options: [{ value: "open", label: "Anyone signed in" }, { value: "paid", label: "Buyers of the product" }, { value: "invite", label: "Invited people only" }] })}
${ui.input({ label: "Starts", name: "starts", type: "date", value: "2027-01-12" })}
${ui.textarea({ label: "Description", name: "description", full: true, rows: 3, value: "Kuuden oppitunnin kurssi hapanjuuren hoidosta ensimmäiseen limppuun." })}
${ui.input({ label: "Instance id", name: "instance", value: "kb-7f3a9", disabled: true, hint: "Set by the platform." })}
</div>`,
  `
app.ui.input({ label: "Address", name: "slug", mono: true, hint: "Lowercase letters, digits and dashes." })
app.ui.input({ label: "Email", name: "email", type: "email", error: "Check the address: it needs a domain." })
app.ui.select({ label: "Who can enrol", name: "access", value, options: [{ value: "open", label: "Anyone" }] })
app.ui.textarea({ label: "Description", name: "description", rows: 3, full: true })`,
)}

${specimen(
  ui,
  "choices",
  "Checkboxes, switches and radios",
  "A switch applies at once; a checkbox is part of a form that is saved. Group radios in a fieldset with a legend.",
  html`<div class="kb-sg-columns">
<div class="flex flex-col gap-4">${ui.checkbox({ label: "Published", name: "published", checked: true, hint: "Visible on the course list." })}${ui.checkbox({ label: "Lessons in order", name: "sequential", hint: "A lesson opens when the previous one is done." })}${ui.checkbox({ label: "Archived", name: "archived", disabled: true })}</div>
<div class="flex flex-col gap-4">${ui.checkbox({ label: "Email me about new comments", name: "notify", switch: true, checked: true })}${ui.checkbox({ label: "Weekly digest", name: "digest", switch: true })}
${ui.radios({ legend: "Moderation", name: "moderation", value: "first", options: [{ value: "first", label: "Approve first comments", hint: "Later ones show at once." }, { value: "all", label: "Approve every comment" }, { value: "none", label: "No moderation" }] })}</div>
</div>`,
  `
app.ui.checkbox({ label: "Published", name: "published", checked: true, hint: "Visible on the course list." })
app.ui.checkbox({ label: "Weekly digest", name: "digest", switch: true })
app.ui.radios({ legend: "Moderation", name: "moderation", value, options: [{ value: "first", label: "Approve first comments" }] })`,
)}

${specimen(
  ui,
  "cards",
  "Cards",
  "The unit of grouping. Title and description at the top, actions on the right, an optional footer strip for a hint and the card's own save.",
  html`<div class="grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))]">
${ui.card({ title: "Leivonnan perusteet", description: "6 lessons · 128 students", actions: ui.badge("Published", "success", { dot: true }), body: html`<p class="text-muted-foreground">From starter care to the first loaf. Updated 2 days ago.</p>` })}
${ui.card({ title: "Email sender", description: "The name your subscribers see.", body: ui.input({ label: "Sender name", name: "from", value: site.name }), footer: { text: "Up to 60 characters.", actions: ui.button({ label: "Save", variant: "primary", size: "sm" }) } })}
</div>`,
  `
app.ui.card({ title, description: "6 lessons · 128 students", actions: app.ui.badge("Published", "success"), body })
app.ui.card({ title: "Email sender", body: field, footer: { text: "Up to 60 characters.", actions: saveButton } })`,
)}

${specimen(
  ui,
  "tables",
  "Tables",
  "Dense rows with a muted head. The first column names the row; numbers align right in tabular figures; row actions go in a menu on the far right. On a phone each row becomes a small card with labelled cells.",
  sampleTable,
  `
app.ui.table({
  caption: "Subscribers",
  columns: [
    { label: "Name", primary: true, sort: "asc", sortHref: "?sort=-name" },
    { label: "Status" },
    { label: "Opens", numeric: true },
    { label: "Actions", actions: true },
  ],
  rows: people.map((p) => [p.name, app.ui.badge(p.status, "success"), p.opens, actionsMenu(p)]),
  empty: app.ui.empty({ title: "No subscribers yet" }),
})`,
)}

${specimen(
  ui,
  "badges",
  "Badges and status",
  "Short states in a pill: success, warning, danger, accent and neutral, with an optional dot. The same four states as a task list's pills (open, in progress, done, blocked).",
  html`<div class="flex flex-wrap items-center gap-2">${ui.badge("Active", "success", { dot: true })}${ui.badge("Pending", "warning", { dot: true })}${ui.badge("Bounced", "danger", { dot: true })}${ui.badge("Draft", "neutral")}${ui.badge("New", "accent")}${ui.badge("12 waiting", "warning")}</div>`,
  `app.ui.badge("Active", "success", { dot: true })`,
)}

${specimen(
  ui,
  "alerts",
  "Alerts and banners",
  "In-flow messages about the page. Errors use role=alert, the rest role=status. A banner runs edge to edge at the top of the content.",
  html`<div class="flex flex-col gap-4">
${ui.alert({ tone: "accent", title: "Comments wait for approval", text: "A first comment from a new person shows once a moderator has approved it." })}
${ui.alert({ tone: "success", text: "The course is published. Students who bought it got an email." })}
${ui.alert({ tone: "warning", title: "Sender not verified", text: "Newsletters go out from the platform's address until your domain is verified.", actions: ui.button({ label: "Verify domain", size: "sm" }) })}
${ui.alert({ tone: "danger", title: "Upload failed", text: "The video is over 2 GB. Compress it or split it into two lessons." })}
<div class="kb-sg-banner-frame">${ui.alert({ banner: true, tone: "warning", text: "This instance runs in maintenance mode until 14:00.", actions: ui.button({ label: "Details", size: "sm", variant: "ghost" }) })}</div>
</div>`,
  `
app.ui.alert({ tone: "warning", title: "Sender not verified", text: "...", actions: app.ui.button({ label: "Verify domain", size: "sm" }) })
app.ui.alert({ tone: "danger", title: "Upload failed", text: "..." })   // role="alert"
app.ui.alert({ banner: true, tone: "warning", text: "Maintenance until 14:00." })`,
)}

${specimen(
  ui,
  "empty",
  "Empty states",
  "Say what will be here and offer the first step. Inside a table's frame when a list is empty; bare inside a card.",
  html`<div class="kb-sg-columns">${ui.empty({ icon: "message", title: "Nothing to approve", text: "New comments that wait for a moderator show up here." })}${ui.empty({ icon: "book", title: "No courses yet", text: "Create a course, add lessons, then publish it.", actions: ui.button({ label: "New course", variant: "primary", icon: "plus" }) })}</div>`,
  `app.ui.empty({ icon: "book", title: "No courses yet", text: "...", actions: app.ui.button({ label: "New course", variant: "primary" }) })`,
)}

${specimen(
  ui,
  "pagination",
  "Pagination",
  "Links, so every page has an address. The current page, its neighbours and both ends; on a phone only the arrows and the current page.",
  html`<div class="flex flex-col gap-4">${ui.pagination({ page: 4, pages: 12, href: (n) => `#pagination-${n}`, total: 231, perPage: 20 })}${ui.pagination({ page: 1, pages: 3, href: (n) => `#pagination-${n}` })}</div>`,
  `app.ui.pagination({ page, pages, total, perPage: 20, href: (n) => \`?page=\${n}\` })`,
)}

${specimen(
  ui,
  "tabs",
  "Tabs",
  "Link tabs switch between views of one thing and keep an address (the usual case). In-page tabs (role=tablist, arrow keys) only for small panels.",
  html`<div class="flex flex-col gap-4">
${ui.tabs([{ label: "Waiting", href: "#tabs", current: true, count: 3 }, { label: "Visible", href: "#tabs", count: 148 }, { label: "Hidden", href: "#tabs", count: 7 }], "Comment status")}
<div class="tabs"><nav role="tablist" aria-label="Embed code" data-variant="line" aria-orientation="horizontal"><button role="tab" type="button" id="sg-tab-html" aria-selected="true" aria-controls="sg-panel-html">HTML</button><button role="tab" type="button" id="sg-tab-astro" aria-selected="false" aria-controls="sg-panel-astro" tabindex="-1">Astro</button></nav>
<div role="tabpanel" id="sg-panel-html" aria-labelledby="sg-tab-html" tabindex="0">${ui.code('<div id="kamutalk"></div>\n<script src="https://talk.example.fi/embed.js" defer></script>', { label: "HTML" })}</div>
<div role="tabpanel" id="sg-panel-astro" aria-labelledby="sg-tab-astro" tabindex="0" hidden>${ui.code('<div id="kamutalk"></div>\n<script is:inline src="https://talk.example.fi/embed.js" defer></script>', { label: "Astro" })}</div></div>
</div>`,
  `app.ui.tabs([{ label: "Waiting", href: "?status=pending", current: true, count: 3 }, { label: "Visible", href: "?status=visible" }], "Comment status")`,
)}

${specimen(
  ui,
  "overlays",
  "Dialogs, confirm and toasts",
  "A dialog is a native <dialog> opened by data-kb-open; Escape and the backdrop close it. data-kb-confirm asks before a button, link or form goes ahead. Toasts confirm what just happened (kb.toast in page scripts).",
  html`<div class="flex flex-wrap items-center gap-2">
${ui.button({ label: "Invite a teacher", icon: "users", attrs: { "data-kb-open": "sg-dialog" } })}
${ui.button({ label: "Delete course", variant: "danger-outline", icon: "trash", confirm: { title: "Delete the course?", text: "Its 6 lessons and 128 enrolments are deleted too. This cannot be undone.", confirmLabel: "Delete", danger: true } })}
${ui.button({ label: "Show a toast", attrs: { "data-sg-toast": "Saved. Students see the change at once." } })}
</div>
${ui.dialog({
  id: "sg-dialog",
  title: "Invite a teacher",
  body: html`<p class="text-muted-foreground">They get a link that works once and expires in 7 days.</p><form class="grid gap-4" id="sg-invite" method="dialog">${ui.input({ label: "Email", name: "email", type: "email", placeholder: "name@example.fi" })}</form>`,
  footer: html`${ui.button({ label: "Cancel", attrs: { "data-kb-close": true } })}${ui.button({ label: "Send invite", variant: "primary", type: "submit", attrs: { form: "sg-invite" } })}`,
})}`,
  `
app.ui.button({ label: "Invite a teacher", attrs: { "data-kb-open": "invite" } })
app.ui.dialog({ id: "invite", title: "Invite a teacher", body, footer })
app.ui.button({ label: "Delete course", variant: "danger-outline", confirm: { title: "Delete the course?", text: "...", danger: true } })
// in a page script, after a fetch:
kb.toast("Saved."); kb.toastAfterReload("Approved."); location.reload();`,
)}

${specimen(
  ui,
  "menus",
  "Dropdown menus",
  "Basecoat's dropdown menu (basecoat.js): Escape, outside clicks and arrow keys; it starts on menus a partial update brings in too. Inside a table or card the open list is pinned to the viewport, so it is never clipped.",
  html`<div class="flex flex-wrap items-center gap-2">${ui.menu({ label: "Export", icon: "download", align: "start", items: [{ heading: "Export subscribers" }, { label: "CSV", href: "#menus" }, { label: "JSON", href: "#menus" }] })}${ui.menu({
    label: "Course actions",
    icon: "more",
    iconOnly: true,
    align: "start",
    items: [{ label: "Edit", icon: "edit", href: "#menus" }, { label: "Copy link", icon: "link", attrs: { "data-kb-copy": "https://kurssit.example.fi/courses/leivonnan-perusteet" } }, "separator", { label: "Delete", icon: "trash", danger: true }],
  })}</div>`,
  `
app.ui.menu({ label: "Export", icon: "download", items: [{ label: "CSV", href: "?format=csv" }, { label: "JSON", href: "?format=json" }] })
app.ui.menu({ label: "Actions", icon: "more", iconOnly: true, variant: "ghost", items: [..., "separator", { label: "Delete", danger: true }] })`,
)}

${specimen(
  ui,
  "navigation",
  "Breadcrumbs and avatars",
  "Breadcrumbs above a page title when it sits under another page. Avatars show initials on a hue picked from the name, so a person keeps their colour.",
  html`<div class="flex flex-col gap-4">${ui.breadcrumbs([{ label: "Courses", href: "#navigation" }, { label: "Leivonnan perusteet", href: "#navigation" }, { label: "Lesson 3" }])}
<div class="flex flex-wrap items-center gap-2">${PEOPLE.slice(0, 8).map((p) => ui.avatar({ name: p.name }))}${ui.avatar({ name: "Aino Virtanen", size: "sm" })}${ui.avatar({ name: "Aino Virtanen", size: "lg" })}</div></div>`,
  `
app.ui.breadcrumbs([{ label: "Courses", href: "/admin/courses" }, { label: course.title }])
app.ui.avatar({ name: user.name, size: "sm" })`,
)}

${specimen(
  ui,
  "data",
  "Stats and details",
  "Stat tiles for the few numbers that matter (a KPI row), a description list for a record's fields.",
  html`<div class="flex flex-col gap-4">${ui.stats([{ label: "Subscribers", value: "1,284", delta: "+48 this month", tone: "success" }, { label: "Open rate", value: "61%", delta: "−3 pts", tone: "danger" }, { label: "Waiting comments", value: "3" }, { label: "Students", value: "128" }])}
${ui.card({ body: ui.dl([["Status", ui.badge("Active", "success", { dot: true })], ["Email", "aino.virtanen@example.fi"], ["Joined", "12 Mar 2026"], ["Source", "Signup form on /uutiskirje"]]) })}</div>`,
  `
app.ui.stats([{ label: "Subscribers", value: "1,284", delta: "+48 this month", tone: "success" }])
app.ui.dl([["Email", user.email], ["Joined", date]])`,
)}

${specimen(
  ui,
  "code",
  "Code and copy",
  "Snippets people paste somewhere else, with a copy button. Inline code for names in running text.",
  html`<div class="flex flex-col gap-4">${ui.code('<div id="kamutalk"></div>\n<script src="https://talk.example.fi/embed.js" defer></script>', { label: "Add to your page" })}<p>Set <code>KAMUBASE_SITE_ACCENT</code> and press <kbd class="kbd">Enter</kbd>.</p></div>`,
  `app.ui.code(snippet, { label: "Add to your page" })`,
)}

${specimen(
  ui,
  "loading",
  "Loading",
  "Skeletons where content is coming, in its shape, so nothing jumps when it arrives. A spinner only inside a control.",
  html`<div class="kb-sg-columns">${ui.card({ body: ui.skeleton("row", 3) })}${ui.card({ body: html`<div class="flex flex-col gap-4">${ui.skeleton("title")}${ui.skeleton("text", 3)}<div class="flex flex-wrap items-center gap-2">${ui.spinner()}<span class="text-muted-foreground">Loading comments</span></div></div>` })}</div>`,
  `
app.ui.skeleton("row", 3)
app.ui.spinner()`,
)}

${specimen(
  ui,
  "icons",
  "Icons",
  "A small built-in set on a 24px grid, drawn with currentColor. Decorative by default (aria-hidden); pass a label when the icon is the only content.",
  html`<div class="kb-sg-icons">${ICON_NAMES.map((name) => html`<div class="kb-sg-icon">${ui.icon(name)}<code>${name}</code></div>`)}</div>`,
  `app.ui.icon("mail")   // or { label: "Email" } when it stands alone`,
)}`;
}

function listPage(ui: Ui, url: URL): Omit<AppPageOptions, "nav"> {
  const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
  const status = url.searchParams.get("status") ?? "all";
  const filtered = PEOPLE.filter(
    (p) => (status === "all" || p.status === status) && (!q || p.name.toLowerCase().includes(q) || p.email.includes(q)),
  );
  const per = 10;
  const pages = Math.max(1, Math.ceil(filtered.length / per));
  const page = Math.min(Math.max(1, Number(url.searchParams.get("page")) || 1), pages);
  const href = (params: Record<string, string>) => {
    const u = new URLSearchParams(url.search);
    for (const [k, v] of Object.entries(params)) {
      if (v) u.set(k, v);
      else u.delete(k);
    }
    const s = u.toString();
    return `${BASE}/list${s ? `?${s}` : ""}`;
  };
  const count = (s: string) => PEOPLE.filter((p) => s === "all" || p.status === s).length;
  const tabs = ui.tabs(
    [
      { label: "All", href: href({ status: "", page: "" }), current: status === "all", count: count("all") },
      { label: "Active", href: href({ status: "active", page: "" }), current: status === "active", count: count("active") },
      { label: "Pending", href: href({ status: "pending", page: "" }), current: status === "pending", count: count("pending") },
      { label: "Unsubscribed", href: href({ status: "unsubscribed", page: "" }), current: status === "unsubscribed", count: count("unsubscribed") },
    ],
    "Subscriber status",
    { target: "sg-list" },
  );
  const toolbar = ui.toolbar({
    target: "sg-list",
    action: `${BASE}/list`,
    hidden: status === "all" ? {} : { status },
    search: { name: "q", value: url.searchParams.get("q") ?? "", placeholder: "Search by name or email", label: "Search subscribers" },
    filters: html`<label class="sr-only" for="sg-list">List</label><select class="select" id="sg-list" name="list"><option>All lists</option><option>Uutiskirje</option><option>Kurssiuutiset</option></select>`,
    actions: html`${ui.button({ label: "Export", icon: "download" })}`,
  });
  const rows = filtered.slice((page - 1) * per, page * per);
  const table = ui.table({
    caption: "Subscribers",
    columns: [
      { label: "Name", primary: true, sort: "asc", sortHref: href({ sort: "name" }) },
      { label: "Status" },
      { label: "Joined", sort: "none", sortHref: href({ sort: "joined" }) },
      { label: "Opens", numeric: true },
      { label: "Actions", actions: true },
    ],
    rows: rows.map((p) => [
      html`<span class="kb-cell-user">${ui.avatar({ name: p.name, size: "sm" })}<span><span class="kb-cell-title">${p.name}</span><span class="kb-cell-sub">${p.email}</span></span></span>`,
      ui.badge(STATUS_BADGE[p.status].label, STATUS_BADGE[p.status].tone, { dot: true }),
      fmtDate(p.joined),
      p.opens,
      ui.menu({
        label: `Actions for ${p.name}`,
        icon: "more",
        iconOnly: true,
        variant: "ghost",
        size: "sm",
        items: [
          { label: "View", icon: "eye", href: `${BASE}/form` },
          { label: "Resend confirmation", icon: "mail" },
          "separator",
          { label: "Remove", icon: "trash", danger: true, attrs: { "data-kb-confirm": `Remove ${p.name} from the list?`, "data-kb-confirm-danger": "" } },
        ],
      }),
    ]),
    empty: ui.empty({
      icon: "search",
      title: "No subscribers match",
      text: q ? `Nothing matches “${q}”. Try a shorter search or another status.` : "Nobody has this status yet.",
      actions: ui.button({ label: "Clear search", href: `${BASE}/list`, target: "sg-list" }),
    }),
    target: "sg-list",
  });
  const pagination = filtered.length
    ? ui.pagination({ page, pages, total: filtered.length, perPage: per, href: (n) => href({ page: n === 1 ? "" : String(n) }), target: "sg-list" })
    : "";
  return {
    title: "Subscribers",
    description: "Everyone on your mailing lists. Pending people have not opened their confirmation link yet.",
    actions: html`${ui.button({ label: "Import", icon: "download" })}${ui.button({ label: "Add subscriber", variant: "primary", icon: "plus" })}`,
    main: ui.region("sg-list", html`${tabs}${toolbar}${table}${pagination}`),
  };
}

// ---------- Partial updates: a small working demo ----------

interface Task {
  id: number;
  title: string;
  done: boolean;
}
interface Tasks {
  list: Task[];
  next: number;
}
const DONE_TEXT: Record<string, string> = {
  added: "Task added.",
  done: "Task marked done.",
  reopened: "Task opened again.",
  removed: "Task removed.",
  slow: "Saved, slowly.",
};

function partialPage(ui: Ui, url: URL, tasks: Tasks, form: { error?: string; value?: string } = {}): Omit<AppPageOptions, "nav"> {
  const done = url.searchParams.get("done") ?? "";
  const flash = DONE_TEXT[done] ? ui.alert({ tone: "success", text: DONE_TEXT[done] }) : "";
  const open = tasks.list.filter((x) => !x.done).length;
  const act = (what: string, id: number, button: Parameters<Ui["button"]>[0]) =>
    ui.form({ action: `${BASE}/partial`, target: ["sg-tasks", "kb-page-header"], hidden: { do: what, id: String(id) }, body: ui.button({ type: "submit", size: "sm", ...button }) });
  const table = ui.table({
    caption: "Tasks",
    columns: [{ label: "Task", primary: true }, { label: "State" }, { label: "", actions: true }],
    rows: tasks.list.map((x) => [
      x.title,
      x.done ? ui.badge("Done", "success") : ui.badge("Open", "warning"),
      html`${act("toggle", x.id, { label: x.done ? "Reopen" : "Done", icon: x.done ? "x" : "check", variant: x.done ? "ghost" : "secondary" })}${act("remove", x.id, {
        label: "Remove",
        icon: "trash",
        iconOnly: true,
        variant: "ghost",
        confirm: { text: `Remove “${x.title}”?`, confirmLabel: "Remove", danger: true },
      })}`,
    ]),
    empty: ui.empty({ icon: "check-circle", title: "Nothing to do", text: "Add a task below.", bare: true }),
  });
  const add = ui.form({
    action: `${BASE}/partial`,
    target: ["sg-tasks", "kb-page-header"],
    class: "kb-sg-add",
    hidden: { do: "add" },
    body: html`${ui.input({ label: "New task", name: "title", value: form.value ?? "", error: form.error, hint: form.error ? undefined : "1 to 60 characters. Leave it empty to see a validation error." })}${ui.button({ label: "Add", type: "submit", variant: "primary", icon: "plus" })}`,
  });
  const states = html`<div class="flex flex-wrap items-center gap-2">${(
    [
      ["slow", "Slow answer (1.5 s)", "Shows the loading state: the button spins, the region dims after 150 ms."],
      ["fail", "Server error", "A 500: a toast says so and the page stays as it was."],
      ["away", "Redirect elsewhere", "A redirect to another page is followed as a full navigation."],
    ] as const
  ).map(([what, label, title]) => ui.form({ action: `${BASE}/partial`, target: "sg-tasks", hidden: { do: what }, body: ui.button({ label, type: "submit", attrs: { title } }) }))}</div>`;
  return {
    title: "Partial updates",
    description: `${open} open of ${tasks.list.length}. This header is a region too (kb-page-header), updated with the list.`,
    main: html`<div class="kb-settings">${ui.card({
      title: "How it works",
      body: html`<p>A form or link with a <code>target</code> is sent in the background with the header <code>KB-Partial</code>. The handler is the same as for a plain post: it does the work and redirects back (or answers 400 with the page and its errors). The library follows the redirect on the server and answers with just the named regions, which replace this page's. Focus stays on the control you used (or the same one in the next row), and a screen reader hears the message. Without JavaScript every form here posts and the page loads again; links are plain links.</p>`,
    })}
${ui.region("sg-tasks", html`${flash}${ui.card({ title: "Tasks", flush: true, body: table })}${add}${states}`)}
${ui.code(
  `// The page: a region, and forms that target it.
ui.region("tasks", html\`\${flash}\${table}\${addForm}\`)
ui.form({ action: "/admin/tasks/7/done", target: "tasks", body: ui.button({ label: "Done", type: "submit" }) })
ui.button({ label: "Next", href: "?page=2", target: "tasks" })   // links: ui.tabs, ui.pagination, ui.toolbar, ui.table take target too
ui.card({ form: { method: "post", action, ...ui.partial("tasks") } })

// The handler: the same for both paths.
routes.post("/admin/tasks/:id/done", async (c) => {
  const user = await requireEditor(c);
  ...;
  return c.redirect("/admin/tasks?done=done", 303);    // a 400 page with the errors for invalid input
});`,
  { label: "TypeScript" },
)}</div>`,
  };
}

function formPage(ui: Ui): Omit<AppPageOptions, "nav"> {
  return {
    title: "Leivonnan perusteet",
    description: "Edit the course's details. Lessons are on their own page.",
    breadcrumbs: [{ label: "Courses", href: `${BASE}/list` }, { label: "Leivonnan perusteet" }],
    actions: html`${ui.button({ label: "View as student", icon: "eye", href: `${BASE}/public` })}${ui.menu({ label: "More", icon: "more", iconOnly: true, items: [{ label: "Duplicate", icon: "copy" }, "separator", { label: "Delete course", icon: "trash", danger: true, attrs: { "data-kb-confirm": "Delete the course and its lessons?", "data-kb-confirm-danger": "" } }] })}`,
    width: "narrow",
    main: html`<form class="grid gap-4" id="sg-course" method="get" action="${BASE}/form">
${ui.formSection({
  title: "Basics",
  description: "The title and description show on the course list and the course page.",
  body: html`${ui.input({ label: "Title", name: "title", value: "Leivonnan perusteet", required: true, full: true })}
${ui.input({ label: "Address", name: "slug", value: "leivonnan-perusteet", mono: true, hint: "/courses/leivonnan-perusteet" })}
${ui.input({ label: "Product code", name: "sku", optional: true, value: "LEIPA-101", mono: true, hint: "Buyers of this product get access." })}
${ui.textarea({ label: "Description", name: "description", full: true, rows: 4, value: "Kuuden oppitunnin kurssi hapanjuuren hoidosta ensimmäiseen limppuun. Sopii aloittelijalle." })}`,
})}
${ui.formSection({
  title: "Access",
  description: "Who sees the course and how they move through it.",
  body: html`${ui.select({ label: "Who can enrol", name: "access", value: "paid", options: [{ value: "open", label: "Anyone signed in" }, { value: "paid", label: "Buyers of the product" }, { value: "invite", label: "Invited people only" }] })}
${ui.input({ label: "Seats", name: "seats", type: "number", value: 30, error: "There are 34 students already. Set at least 34 or remove some." })}
<div class="flex flex-col gap-4 kb-field-full">${ui.checkbox({ label: "Published", name: "published", checked: true, hint: "Shown on the course list. Unpublished courses are visible to teachers only." })}
${ui.checkbox({ label: "Lessons in order", name: "sequential", hint: "A lesson opens once the previous one is marked done." })}</div>`,
})}
${ui.formSection({
  title: "Notifications",
  description: "Emails to teachers. Students' emails are fixed.",
  body: html`<div class="flex flex-col gap-4 kb-field-full">${ui.checkbox({ label: "When someone enrols", name: "n_enrol", switch: true, checked: true })}${ui.checkbox({ label: "When a student finishes the course", name: "n_done", switch: true })}</div>`,
})}
${ui.saveBar({ form: "sg-course", text: "All changes saved", actions: html`${ui.button({ label: "Discard", type: "reset", variant: "ghost" })}${ui.button({ label: "Save changes", type: "submit", variant: "primary" })}` })}
</form>`,
  };
}

function settingsPage(site: Site, ui: Ui, url: URL): Omit<AppPageOptions, "nav"> {
  const tab = url.searchParams.get("tab") ?? "general";
  const tabs = ui.tabs(
    [
      { label: "General", href: `${BASE}/settings`, current: tab === "general" },
      { label: "Email", href: `${BASE}/settings?tab=email`, current: tab === "email" },
      { label: "Advanced", href: `${BASE}/settings?tab=advanced`, current: tab === "advanced" },
    ],
    "Settings",
  );
  const general = html`<div class="kb-settings">
${ui.card({ form: { method: "get", action: `${BASE}/settings` }, title: "Site name", description: "Shown in the top bar, page titles and the emails people get.", body: ui.input({ label: "Name", name: "name", value: site.name }), footer: { text: "Up to 80 characters.", actions: ui.button({ label: "Save", variant: "primary", size: "sm", type: "submit" }) } })}
${ui.card({ form: { method: "get", action: `${BASE}/settings` }, title: "Language", description: "The language of the pages and of sign-in emails.", body: ui.select({ label: "Language", name: "lang", value: site.lang, options: [{ value: "fi", label: "Suomi" }, { value: "sv", label: "Svenska" }, { value: "en", label: "English" }] }), footer: { text: "Set by KAMUBASE_SITE_LANG on the instance.", actions: ui.button({ label: "Save", variant: "primary", size: "sm", type: "submit" }) } })}
${ui.card({ title: "Moderation", description: "Applies at once.", body: html`<div class="flex flex-col gap-4">${ui.checkbox({ label: "Approve first comments", name: "approve_first", switch: true, checked: true, hint: "A person's later comments show at once." })}${ui.checkbox({ label: "Email moderators about waiting comments", name: "notify_mods", switch: true })}</div>` })}
${ui.card({ tone: "danger", title: "Delete all comments", description: "Removes every comment on every page. Accounts stay.", footer: { text: "This cannot be undone.", actions: ui.button({ label: "Delete comments", variant: "danger", size: "sm", confirm: { title: "Delete all comments?", text: "1,284 comments on 96 pages are deleted for good.", confirmLabel: "Delete all", danger: true } }) } })}
</div>`;
  const email = html`<div class="kb-settings">
${ui.card({ title: "Sender", description: "The From name on every email this site sends.", body: html`<div class="kb-form-grid">${ui.input({ label: "Display name", name: "from_name", value: site.name })}${ui.input({ label: "Reply-to", name: "reply_to", type: "email", optional: true, placeholder: "hello@example.fi" })}</div>`, footer: { text: "The address itself is the platform's.", actions: ui.button({ label: "Save", variant: "primary", size: "sm" }) } })}
${ui.card({ flush: true, title: "Recent sends", description: "The last emails this site sent.", body: ui.table({ caption: "Recent sends", columns: [{ label: "Subject", primary: true }, { label: "To" }, { label: "Status" }, { label: "Sent", numeric: true }], rows: [["Kirjautumislinkki", "aino.virtanen@example.fi", ui.badge("Delivered", "success", { dot: true }), "10:42"], ["Kurssi on valmiina: Leivonnan perusteet", "eero@example.fi", ui.badge("Delivered", "success", { dot: true }), "09:15"], ["Kirjautumislinkki", "kaisa@exmple.fi", ui.badge("Bounced", "danger", { dot: true }), "Yesterday"]] }) })}
</div>`;
  const advanced = html`<div class="kb-settings">${ui.alert({ tone: "warning", title: "For developers", text: "These change how the instance behaves for everyone. The platform sets most of them." })}
${ui.card({ title: "Style guide", description: "This page. On for local base URLs, or with KAMUBASE_STYLEGUIDE=1.", body: ui.code("KAMUBASE_STYLEGUIDE=1", { label: "env" }) })}</div>`;
  return {
    title: "Settings",
    description: "How this site looks and behaves.",
    width: "narrow",
    main: html`${tabs}${tab === "email" ? email : tab === "advanced" ? advanced : general}`,
  };
}

export interface StyleGuide {
  page(c: Context, page: string): Promise<Response> | Response;
  /** The partial-update demo's form posts (an in-memory list, reset on restart). */
  post(c: Context): Promise<Response>;
}

export function styleGuide(deps: Deps): StyleGuide {
  const { site } = deps;
  // The examples are written in English, so their helpers' own words are too;
  // the shell around them stays in the site's language.
  const ui = createUi("en");
  const app = (c: Context, page: Omit<AppPageOptions, "nav">) =>
    deps.renderAppPage(c, { ...page, nav: NAV, styles: STYLES, scripts: SCRIPTS, noindex: true });
  const tasks: Tasks = {
    list: [
      { id: 1, title: "Read the partial update guide", done: true },
      { id: 2, title: "Approve three comments in a row", done: false },
      { id: 3, title: "Try it with JavaScript off", done: false },
    ],
    next: 4,
  };
  const post = async (c: Context): Promise<Response> => {
    const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const str = (k: string) => (typeof form[k] === "string" ? (form[k] as string) : "");
    const id = Number(str("id"));
    const back = (done: string) => c.redirect(`${BASE}/partial?done=${done}`, 303);
    switch (str("do")) {
      case "add": {
        const title = str("title").trim();
        if (title.length < 1 || title.length > 60) {
          const error = title ? "At most 60 characters." : "Write the task first.";
          return app(c, { ...partialPage(ui, new URL(c.req.url), tasks, { error, value: str("title") }), status: 400 });
        }
        if (tasks.list.length >= 20) tasks.list.shift();
        tasks.list.push({ id: tasks.next++, title, done: false });
        return back("added");
      }
      case "toggle": {
        const task = tasks.list.find((x) => x.id === id);
        if (task) task.done = !task.done;
        return back(task?.done ? "done" : "reopened");
      }
      case "remove":
        tasks.list = tasks.list.filter((x) => x.id !== id);
        return back("removed");
      case "slow":
        await new Promise((r) => setTimeout(r, 1500));
        return back("slow");
      case "fail":
        return c.json({ error: "A server error, on purpose." }, 500);
      case "away":
        return c.redirect(BASE, 303);
      default:
        return c.json({ error: "Unknown action" }, 400);
    }
  };
  const page = (c: Context, page: string) => {
    const url = new URL(c.req.url);
    switch (page) {
      case "":
        return app(c, {
          title: "Style guide",
          description: html`The design system of every kamubase app. Each part below is drawn by the <code>app.ui</code> helper shown under it; the blueprints are in the sidebar.`,
          actions: ui.button({ label: "Front door", href: "/", icon: "home" }),
          main: html`<nav class="kb-sg-toc" aria-label="On this page">${["tokens", "buttons", "inputs", "choices", "cards", "tables", "badges", "alerts", "empty", "pagination", "tabs", "overlays", "menus", "navigation", "data", "code", "loading", "icons"].map((id) => html`<a href="#${id}">${id}</a>`)}</nav>${tokens(site, ui)}${components(site, ui)}`,
        });
      case "list":
        return app(c, listPage(ui, url));
      case "form":
        return app(c, formPage(ui));
      case "partial":
        return app(c, partialPage(ui, url, tasks));
      case "settings":
        return app(c, settingsPage(site, ui, url));
      case "public": {
        const failed = url.searchParams.get("state") === "error";
        const main = failed
          ? html`<section class="card kb-card-plain">${ui.result({ tone: "danger", title: "The link has expired", text: "Unsubscribe links work for 30 days. Ask for a new one and we send it to your address.", actions: ui.button({ label: "Send a new link", variant: "primary" }) })}</section>`
          : html`<section class="card kb-card-plain">${ui.result({ tone: "success", title: "You have unsubscribed", text: `aino.virtanen@example.fi gets no more newsletters from ${site.name}. Emails about your account still arrive.`, actions: html`${ui.button({ label: "Subscribe again" })}${ui.button({ label: "Back to the site", variant: "ghost", href: "/" })}` })}</section>
<p class="text-muted-foreground kb-sg-center">Wrong address? <a href="${BASE}/public?state=error">See the error state</a>.</p>`;
        return deps.renderPage(c, { title: `Unsubscribed · ${site.name}`, main, styles: STYLES, noindex: true });
      }
      case "focus":
        return deps.renderPage(c, {
          layout: "focus",
          title: `Confirm your email · ${site.name}`,
          noindex: true,
          styles: STYLES,
          main: html`<section class="card kb-card-plain"><div class="flex flex-col gap-4"><h1 class="kb-card-title">Confirm your subscription</h1><p class="text-muted-foreground">We sent a link to <strong>aino.virtanen@example.fi</strong>. Open it to start getting the newsletter.</p>${ui.alert({ tone: "accent", text: "The link works for 24 hours. Check the spam folder if it does not arrive in a few minutes." })}${ui.button({ label: "Send the link again", block: true })}</div></section><p class="text-muted-foreground kb-sg-center"><a href="${BASE}">Back to the style guide</a></p>`,
        });
      default:
        return c.json({ error: "Not found" }, 404);
    }
  };
  return { page, post };
}

export const STYLEGUIDE_PAGES = ["", "list", "form", "partial", "settings", "public", "focus"].map((p) => (p ? `${BASE}/${p}` : BASE));
