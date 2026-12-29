// The assistant's settings: what a version's `config` holds. Everything the
// owner controls about behaviour, actions, appearance, languages and limits
// is here, so the owner's agent reads and changes it as one JSON object
// (tools.ts) and a draft carries its own copy.
//
// Stored JSON may lack any field: `readConfig` fills in the defaults, so a
// new field needs no migration. `applyPatch` is the one place a change is
// checked, whoever makes it.

import { HTTPException } from "@kamubase/core";
import { type Lang, LANGS } from "./search.ts";

export type Texts = Partial<Record<Lang, string>>;

export interface Action {
  /** Its name for the model and the click log: lowercase letters, digits and -. */
  id: string;
  /** The button's text, per language. */
  label: Texts;
  /** Where it leads: an https address, usually a page of the business's site. */
  url: string;
  /** For the model, in English or the business's language: when to show it ("the visitor wants a quote"). */
  when: string;
}

export interface AssistantConfig {
  /** The assistant's name in the widget's header. */
  name: string;
  /** Who the business is and what it does, in a few sentences: the model's only background besides the content. */
  business: string;
  /** How it speaks ("short and friendly, uses first names"). */
  tone: string;
  /** What it may talk about. Anything else is politely declined. */
  topics: string;
  /** The first message, per language. */
  greeting: Texts;
  /** Questions offered as buttons under the greeting, per language. */
  suggestions: Partial<Record<Lang, string[]>>;
  /**
   * The languages a conversation may be in (default: all three). One: locked
   * to it, whatever the visitor writes. Several: the page's language if it
   * is among them (else the first), and a visitor who writes in another of
   * them is answered in it. The content need not be in the language: the
   * model answers in the conversation's language from what the content says.
   */
  languages: Lang[];
  /** The languages the content is written in: a question is searched with its words stemmed in each. */
  contentLanguages: Lang[];
  handoff: {
    /** Where a visitor's message to a person is mailed. Empty: kept in the admin area only. */
    email: string;
    /** Shown when the assistant cannot help or is unavailable. */
    phone: string;
    /** A contact page of the site. */
    url: string;
    /** Whether a visitor may leave a message through the widget. */
    form: boolean;
    /** When to offer a person, for the model ("complaints, anything about an existing order"). */
    when: string;
  };
  actions: Action[];
  appearance: {
    /** The widget's colour, #rrggbb. */
    color: string;
    /** The text colour on it, #rrggbb. */
    textColor: string;
    /** An https address of a small logo for the header, or empty. */
    logo: string;
    position: "right" | "left";
  };
  sources: {
    /** Pages of the business's site to read, each on one of the instance's trusted sites. */
    urls: string[];
    /** A sitemap.xml of the site: its pages are read too, up to maxPages in all. */
    sitemap: string;
    maxPages: number;
  };
  limits: {
    /** Answers in a calendar month, previews and tests included. 0: no limit. */
    monthlyAnswers: number;
    /** Spending in a calendar month in the prices' currency, counted from the prices below. 0: no limit. */
    monthlyBudget: number;
    /** Spending in a day (the business's time zone) by all visitors together, in the prices' currency. 0: no limit. */
    dailyBudget: number;
    /** Spending in a day caused by one visitor (one address), in the prices' currency. 0: no limit. */
    visitorDailyBudget: number;
    /** The model's price per million input and output tokens. 0: cost is not counted (the daily budgets then count with ASSUMED_PRICES). */
    inputPrice: number;
    outputPrice: number;
  };
  /** The model's name at the provider. Empty: the instance's ASSISTANT_LLM_MODEL, else the default. */
  model: string;
  /** Conversations are deleted this many days after their last message. */
  retentionDays: number;
  /** The site's privacy notice, linked from the widget. */
  privacyUrl: string;
}

export const DEFAULT_CONFIG: AssistantConfig = {
  name: "Avustaja",
  business: "",
  tone: "Short, plain and friendly.",
  topics: "The business, its products and services, prices, opening hours, ordering, delivery and contact details.",
  greeting: { fi: "Hei! Olen tekoälyavustaja. Kysy palveluistamme, hinnoista tai aukioloajoista.", en: "Hello! I am an AI assistant. Ask about our services, prices or opening hours.", sv: "Hej! Jag är en AI-assistent. Fråga om våra tjänster, priser eller öppettider." },
  suggestions: {},
  // All three until the owner narrows it: a visitor on an English page, or writing in Swedish, expects an answer in that language.
  languages: ["fi", "en", "sv"],
  contentLanguages: ["fi"],
  handoff: { email: "", phone: "", url: "", form: true, when: "The visitor asks for a person, has a complaint, or needs something only staff can do." },
  actions: [],
  appearance: { color: "#1f2937", textColor: "#ffffff", logo: "", position: "right" },
  sources: { urls: [], sitemap: "", maxPages: 50 },
  limits: { monthlyAnswers: 3000, monthlyBudget: 0, dailyBudget: 100, visitorDailyBudget: 0.5, inputPrice: 0, outputPrice: 0 },
  model: "",
  retentionDays: 90,
  privacyUrl: "",
};

/**
 * What the daily budgets count with while the owner has set no prices: per
 * million input and output tokens. On the high side for a small fast model,
 * so that a budget without prices stops too early, not never.
 */
export const ASSUMED_PRICES = { input: 0.5, output: 2 };

/** The most pages the site reader takes, whatever the settings say. */
export const MAX_PAGES = 200;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A stored config with the defaults under it. Stored values were checked when written. */
export function readConfig(json: string): AssistantConfig {
  const stored = JSON.parse(json) as Partial<AssistantConfig>;
  return {
    ...DEFAULT_CONFIG,
    ...stored,
    handoff: { ...DEFAULT_CONFIG.handoff, ...stored.handoff },
    appearance: { ...DEFAULT_CONFIG.appearance, ...stored.appearance },
    sources: { ...DEFAULT_CONFIG.sources, ...stored.sources },
    limits: { ...DEFAULT_CONFIG.limits, ...stored.limits },
  };
}

const bad = (message: string): never => {
  throw new HTTPException(400, { message });
};

function text(v: unknown, name: string, max: number): string {
  if (typeof v !== "string") return bad(`${name} must be a string`);
  if (v.length > max) return bad(`${name} must be at most ${max} characters`);
  return v.trim();
}

function texts(v: unknown, name: string, max: number): Texts {
  if (!isObject(v)) return bad(`${name} must be an object of texts by language (${LANGS.join(", ")})`);
  const out: Texts = {};
  for (const [lang, value] of Object.entries(v)) {
    if (!LANGS.includes(lang as Lang)) return bad(`${name}: unknown language ${lang}`);
    out[lang as Lang] = text(value, `${name}.${lang}`, max);
  }
  return out;
}

function langs(v: unknown, name: string): Lang[] {
  if (!Array.isArray(v) || v.length === 0 || v.some((l) => !LANGS.includes(l as Lang))) return bad(`${name} must be a list of one or more of ${LANGS.join(", ")}`);
  return [...new Set(v as Lang[])];
}

/** An https address, or empty. `mailto:` and others are refused: these become links in the widget. */
function link(v: unknown, name: string): string {
  const s = text(v, name, 500);
  if (s === "") return s;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return bad(`${name} must be a full https address`);
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "localhost")) return bad(`${name} must be an https address`);
  return url.href;
}

function number(v: unknown, name: string, min: number, max: number, integer = true): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v))) return bad(`${name} must be ${integer ? "a whole number" : "a number"} from ${min} to ${max}`);
  return v;
}

const color = (v: unknown, name: string): string => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : bad(`${name} must be a colour as #rrggbb`));

function section<T extends object>(current: T, patch: unknown, name: string, fields: { [K in keyof T]: (v: unknown, name: string) => T[K] }): T {
  if (!isObject(patch)) return bad(`${name} must be an object`);
  const out = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    const check = fields[key as keyof T];
    if (!check) return bad(`${name}: unknown field ${key}`);
    out[key as keyof T] = check(value, `${name}.${key}`);
  }
  return out;
}

function actions(v: unknown): Action[] {
  if (!Array.isArray(v) || v.length > 20) return bad("actions must be a list of at most 20");
  const out = v.map((a, i) => {
    if (!isObject(a)) return bad(`actions[${i}] must be an object`);
    const id = text(a.id, `actions[${i}].id`, 40);
    if (!/^[a-z][a-z0-9-]*$/.test(id)) return bad(`actions[${i}].id must be lowercase letters, digits and -`);
    const label = texts(a.label, `actions[${i}].label`, 60);
    if (Object.keys(label).length === 0) return bad(`actions[${i}].label needs a text in at least one language`);
    const url = link(a.url, `actions[${i}].url`);
    if (url === "") return bad(`actions[${i}].url is missing`);
    return { id, label, url, when: text(a.when ?? "", `actions[${i}].when`, 300) };
  });
  if (new Set(out.map((a) => a.id)).size !== out.length) return bad("actions: two have the same id");
  return out;
}

function suggestions(v: unknown): Partial<Record<Lang, string[]>> {
  if (!isObject(v)) return bad("suggestions must be an object of lists by language");
  const out: Partial<Record<Lang, string[]>> = {};
  for (const [lang, list] of Object.entries(v)) {
    if (!LANGS.includes(lang as Lang)) return bad(`suggestions: unknown language ${lang}`);
    if (!Array.isArray(list) || list.length > 4) return bad(`suggestions.${lang} must be a list of at most 4`);
    out[lang as Lang] = list.map((s, i) => text(s, `suggestions.${lang}[${i}]`, 80)).filter((s) => s !== "");
  }
  return out;
}

/**
 * The config with a partial change applied: only the fields named change, a
 * section (handoff, appearance, sources, limits) field by field. Lists
 * (actions, languages, suggestions per language, source addresses) are
 * replaced whole. Throws a 400 saying what is wrong; nothing is half applied.
 */
export function applyPatch(current: AssistantConfig, patch: unknown): AssistantConfig {
  if (!isObject(patch)) return bad("The change must be an object of settings");
  const next: AssistantConfig = { ...current };
  for (const [key, v] of Object.entries(patch)) {
    switch (key) {
      case "name":
        next.name = text(v, key, 40) || bad("name is empty");
        break;
      case "business":
        next.business = text(v, key, 2000);
        break;
      case "tone":
        next.tone = text(v, key, 500);
        break;
      case "topics":
        next.topics = text(v, key, 1000);
        break;
      case "greeting":
        next.greeting = { ...current.greeting, ...texts(v, key, 300) };
        break;
      case "suggestions":
        next.suggestions = { ...current.suggestions, ...suggestions(v) };
        break;
      case "languages":
        next.languages = langs(v, key);
        break;
      case "contentLanguages":
        next.contentLanguages = langs(v, key);
        break;
      case "handoff":
        next.handoff = section(current.handoff, v, key, {
          email: (x, n) => {
            const s = text(x, n, 200);
            return s === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : bad(`${n} must be an email address`);
          },
          phone: (x, n) => {
            const s = text(x, n, 40);
            return s === "" || /^\+?[0-9 ()-]{5,}$/.test(s) ? s : bad(`${n} must be a phone number`);
          },
          url: link,
          form: (x, n) => (typeof x === "boolean" ? x : bad(`${n} must be true or false`)),
          when: (x, n) => text(x, n, 500),
        });
        break;
      case "actions":
        next.actions = actions(v);
        break;
      case "appearance":
        next.appearance = section(current.appearance, v, key, {
          color,
          textColor: color,
          logo: link,
          position: (x, n) => (x === "right" || x === "left" ? x : bad(`${n} must be right or left`)),
        });
        break;
      case "sources":
        next.sources = section(current.sources, v, key, {
          urls: (x, n) => (Array.isArray(x) && x.length <= MAX_PAGES ? [...new Set(x.map((u, i) => link(u, `${n}[${i}]`)).filter((u) => u !== ""))] : bad(`${n} must be a list of at most ${MAX_PAGES} addresses`)),
          sitemap: link,
          maxPages: (x, n) => number(x, n, 1, MAX_PAGES),
        });
        break;
      case "limits":
        next.limits = section(current.limits, v, key, {
          monthlyAnswers: (x, n) => number(x, n, 0, 10_000_000),
          monthlyBudget: (x, n) => number(x, n, 0, 1_000_000, false),
          dailyBudget: (x, n) => number(x, n, 0, 1_000_000, false),
          visitorDailyBudget: (x, n) => number(x, n, 0, 1_000_000, false),
          inputPrice: (x, n) => number(x, n, 0, 10_000, false),
          outputPrice: (x, n) => number(x, n, 0, 10_000, false),
        });
        break;
      case "model":
        next.model = text(v, key, 100);
        break;
      case "retentionDays":
        next.retentionDays = number(v, key, 1, 730);
        break;
      case "privacyUrl":
        next.privacyUrl = link(v, key);
        break;
      default:
        return bad(`Unknown setting ${key}`);
    }
  }
  return next;
}

/** A text in the conversation's language, else in any language that has one. */
export const pick = (t: Texts, lang: Lang): string => t[lang] ?? t.fi ?? t.en ?? t.sv ?? "";
