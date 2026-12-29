// Search over the assistant's content, without a model or a dependency:
// words reduced to stems, passages ranked by BM25.
//
// Finnish is the reason for the stemmer. A plain word match scores "hinta"
// against "hinnat" as nothing in common, and a visitor asks with the one
// while the price list is headed with the other. The stemmer here is light:
// it strips case and plural endings, then writes the consonant gradation
// (nt/nn, kk/k, t/d ...) one way, so both forms meet at "hinn". It makes no
// claim to give a real base form: two words of one family only need the same
// stem, and a wrong merge now and then costs a little ranking, nothing more.
// English and Swedish get a few suffix rules each.

export type Lang = "fi" | "en" | "sv";
export const LANGS: readonly Lang[] = ["fi", "en", "sv"];

/** Lowercase words and numbers of a text, in order. One-letter words are dropped. */
export function tokenize(text: string): string[] {
  return (text.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1);
}

const VOWEL = /[aeiouyäöå]/;
const isVowel = (ch: string | undefined) => ch !== undefined && VOWEL.test(ch);

/** Strips the first ending that fits and leaves at least `min` letters. */
function strip(word: string, endings: readonly string[], min: number): string {
  for (const e of endings) if (word.length - e.length >= min && word.endsWith(e)) return word.slice(0, -e.length);
  return word;
}

const FI_CLITICS = ["kaan", "kään", "kin", "han", "hän", "ko", "kö", "pa", "pä"];
const FI_POSSESSIVES = ["nsa", "nsä", "mme", "nne"];
// Longest first. The illative (taloon, maahan, huoneeseen) and the partitive -ta are handled apart.
const FI_CASES = ["ssa", "ssä", "sta", "stä", "lla", "llä", "lta", "ltä", "lle", "ksi", "tta", "ttä", "den", "en", "a", "ä", "n", "t"];

/** Drops the vowels at the end, down to three letters. */
function dropVowels(w: string): string {
  while (w.length > 3 && isVowel(w.at(-1))) w = w.slice(0, -1);
  return w;
}

function stemFi(input: string): string {
  let w = input;
  if (w.length <= 3) return w;
  w = strip(w, FI_CLITICS, 3);
  w = strip(w, FI_POSSESSIVES, 3);
  // ilmainen, ilmaiset, ilmaista: the -nen words inflect on -s-.
  if (w.length > 4 && w.endsWith("nen")) w = `${w.slice(0, -3)}s`;
  // Illative: -seen (huoneeseen), h + vowel + n (maahan), a long vowel and n (hintaan).
  else if (w.length > 5 && w.endsWith("seen")) w = w.slice(0, -4);
  else if (w.length > 4 && /h[aeiouyäö]n$/.test(w) && w.at(-2) === w.at(-4)) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("n") && isVowel(w.at(-2)) && w.at(-2) === w.at(-3)) w = w.slice(0, -2);
  // Partitive -ta after a vowel or s (palveluita, toimitusta), never the t of the stem (hinta).
  else if (w.length > 4 && /[aeiouyäös]t[aä]$/.test(w) && !/(s|t)t[aä]$/.test(w)) w = w.slice(0, -2);
  else w = strip(w, FI_CASES, 3);
  w = dropVowels(w);
  // The plural's j (palveluja), and the -ja of a doer (kampaaja, kampaajat), go the same way.
  if (w.length > 3 && w.endsWith("j")) w = dropVowels(w.slice(0, -1));
  // toimitus, toimitukset, toimitusta: -ks- back to -s, then the -s itself, so
  // the noun also meets its verb (palautus, palauttaa).
  if (w.length > 4 && w.endsWith("ks")) w = `${w.slice(0, -2)}s`;
  if (w.length > 4 && w.endsWith("s")) w = dropVowels(w.slice(0, -1));
  // Consonant gradation, written one way: the double first (kauppa: kaupp,
  // kaup), then the pair or the single stop (hinta: hint, hinn; katu: kat, kad).
  if (/(kk|pp|tt)$/.test(w)) w = w.slice(0, -1);
  const pair: Record<string, string> = { nt: "nn", nk: "ng", mp: "mm", lt: "ll", rt: "rr" };
  const last2 = w.slice(-2);
  if (pair[last2]) w = w.slice(0, -2) + pair[last2];
  else if (w.endsWith("t")) w = `${w.slice(0, -1)}d`;
  else if (w.endsWith("p")) w = `${w.slice(0, -1)}v`;
  else if (w.length > 3 && w.endsWith("k")) w = w.slice(0, -1);
  return w;
}

function stemEn(w: string): string {
  if (w.length <= 3) return w;
  if (w.endsWith("ies") && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith("sses")) return w.slice(0, -2);
  if (w.endsWith("es") && /(ch|sh|x|z|s)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us")) w = w.slice(0, -1);
  w = strip(w, ["ing", "ed"], 4);
  if (w.length > 4 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

function stemSv(w: string): string {
  if (w.length <= 3) return w;
  w = strip(w, ["arnas", "ernas", "ornas", "arna", "erna", "orna", "ens", "ets", "ar", "er", "or", "en", "et", "na"], 3);
  if (w.length > 3 && /[ae]$/.test(w)) w = w.slice(0, -1);
  return w;
}

/** The stem of one lowercase word in a language. Numbers stay as they are. */
export function stem(word: string, lang: Lang): string {
  if (/^\p{N}/u.test(word)) return word;
  return lang === "fi" ? stemFi(word) : lang === "sv" ? stemSv(word) : stemEn(word);
}

// Words that say nothing about the topic: dropped from a question (never from the index).
const STOPWORDS = new Set(
  (
    "ja on ei se että ole olla onko oli mitä mikä mistä missä miten kuinka paljon paljonko voiko voinko saako saanko te me minä sinä hän he ne tämä tuo kun jos tai vai myös vain niin kuin teillä teidän teiltä minun " +
    "the an is are was do does did what how much many can could you your we our it of to in on for and or with at from have has there this that be me my " +
    "och är det den en ett vad hur mycket kan ni er du din jag vi på av till för med om har finns som eller i att"
  ).split(" "),
);

/** The stems to search with: each word of the question in every content language, stop words left out. */
export function queryStems(question: string, langs: readonly Lang[]): string[][] {
  const words = tokenize(question);
  const kept = words.filter((w) => !STOPWORDS.has(w));
  return (kept.length ? kept : words).map((w) => [...new Set(langs.map((l) => stem(w, l)))]);
}

/** A passage's stems with their counts; words of the heading count double. */
export function indexTerms(heading: string, body: string, lang: Lang): { terms: Map<string, number>; words: number } {
  const terms = new Map<string, number>();
  const add = (text: string, weight: number) => {
    const words = tokenize(text);
    for (const w of words) {
      const s = stem(w, lang);
      terms.set(s, (terms.get(s) ?? 0) + weight);
    }
    return words.length;
  };
  add(heading, 2);
  return { terms, words: Math.max(1, add(body, 1)) };
}

export interface Passage {
  heading: string;
  body: string;
}

/** The most a passage holds, in characters: a few paragraphs, so an answer's context stays whole. */
const PASSAGE_CHARS = 1100;

/**
 * Cuts Markdown (or plain text) into passages: a new one at each heading,
 * paragraphs packed up to PASSAGE_CHARS. Each passage is headed with the
 * title and the heading it sits under.
 */
export function passages(title: string, text: string): Passage[] {
  const out: Passage[] = [];
  let heading = title;
  let buffer: string[] = [];
  let size = 0;
  const flush = () => {
    const body = buffer.join("\n\n").trim();
    if (body) out.push({ heading, body });
    buffer = [];
    size = 0;
  };
  for (const block of text.replace(/\r\n?/g, "\n").split(/\n{2,}|\n(?=#{1,6} )|(?<=^#{1,6} .*)\n/m)) {
    const part = block.trim();
    if (!part) continue;
    const h = /^#{1,6} +(.+)$/.exec(part);
    if (h) {
      flush();
      const name = h[1]!.replace(/#+$/, "").trim();
      heading = name === title || !title ? name : `${title}: ${name}`;
      continue;
    }
    // A paragraph longer than a passage is cut at sentence ends.
    const pieces = part.length > PASSAGE_CHARS ? (part.match(new RegExp(`[\\s\\S]{1,${PASSAGE_CHARS}}(?:(?<=[.!?])\\s+|$)|[\\s\\S]{1,${PASSAGE_CHARS}}`, "g")) ?? [part]) : [part];
    for (const piece of pieces) {
      if (size + piece.length > PASSAGE_CHARS && buffer.length) flush();
      buffer.push(piece.trim());
      size += piece.length + 2;
    }
  }
  flush();
  return out;
}

export interface Posting {
  term: string;
  chunk: number;
  n: number;
  words: number;
}

export interface Ranked {
  chunk: number;
  score: number;
  /** How many of the question's words the passage has. */
  matched: number;
}

/**
 * BM25 over the postings of the question's stems. `groups` is one list of
 * stems per word of the question (its forms in each language); a word counts
 * once per passage, by its best form. `partial` marks postings found by a
 * stem's beginning (hinn -> hinnasto) or end (lei -> hiustenlei, a compound
 * word) only: they count for half. Passages
 * having more of the question's words come first among near-equal scores.
 */
export function rank(groups: string[][], postings: readonly (Posting & { partial?: boolean })[], totalChunks: number, averageWords: number): Ranked[] {
  const k1 = 1.4;
  const b = 0.6;
  const groupOf = new Map<string, number>();
  groups.forEach((g, i) => g.forEach((s) => groupOf.set(s, i)));
  const df = new Map<string, Set<number>>();
  for (const p of postings) (df.get(p.term) ?? df.set(p.term, new Set()).get(p.term)!).add(p.chunk);
  const scores = new Map<number, Map<number, number>>();
  for (const p of postings) {
    // A partial posting belongs to the word whose stem it begins or ends with.
    const group = groupOf.get(p.term) ?? groups.findIndex((g) => g.some((s) => p.term.startsWith(s) || p.term.endsWith(s)));
    if (group < 0) continue;
    const n = df.get(p.term)!.size;
    const idf = Math.log(1 + (totalChunks - n + 0.5) / (n + 0.5));
    const tf = (p.n * (k1 + 1)) / (p.n + k1 * (1 - b + (b * p.words) / Math.max(1, averageWords)));
    const score = idf * tf * (p.partial ? 0.5 : 1);
    const byGroup = scores.get(p.chunk) ?? scores.set(p.chunk, new Map()).get(p.chunk)!;
    if (score > (byGroup.get(group) ?? 0)) byGroup.set(group, score);
  }
  const out: Ranked[] = [];
  for (const [chunk, byGroup] of scores) {
    let sum = 0;
    for (const s of byGroup.values()) sum += s;
    const matched = byGroup.size;
    out.push({ chunk, matched, score: sum * (0.5 + (0.5 * matched) / groups.length) });
  }
  return out.sort((x, y) => y.score - x.score || x.chunk - y.chunk);
}
