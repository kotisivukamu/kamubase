// Which language a text is written in: Finnish, Swedish or English, or
// none of them. The assistant's language is locked by the service, and this
// is the check behind the lock: the start of every answer is read before it
// is shown, and the whole answer once it is complete (engine.ts).
//
// It is a safety net, so it errs towards letting text through. Short texts
// ("Kiitos!", "Hinta 65 euroa.") give no verdict, and names, links, quoted
// text and numbers are left out before anything is counted: a Finnish answer
// that names an English product or quotes an English sentence is Finnish.
// Estonian has a profile only so that it is never taken for Finnish.

import type { Lang } from "./search.ts";

type Profile = Lang | "et";

const words = (list: string) => new Set(list.split(" "));
const FUNCTION_WORDS: Record<Profile, Set<string>> = {
  fi: words(
    "ja on ei että se ole olla ovat oli myös tai vai kun jos niin kuin mutta sekä joka jotka mikä mitä miten missä mistä tämä nämä tuo ne he hän me te sinä minä " +
      "voit voi voimme voitte saat saa löydät löytyy kanssa ilman vain vielä jo nyt sitten koska eli noin lisää lisätietoja kiitos hei tässä täältä sieltä " +
      "meillä meidän meille teille teidän sinun sinulle minulla valitettavasti tietoa tiedossa ole emme en et eivät ette olemme olet olen ovat ollut " +
      "hinta hinnat maksaa alkaen asti kautta ennen jälkeen aikana mukaan yli alle noin varten",
  ),
  sv: words(
    "och är det den en ett att som på av för med till inte har kan du jag vi ni de om eller men så här där när vad hur var vår våra er din ditt " +
      "från efter också bara mer mycket finns får ska kommer vill hej tack tyvärr information här kontakta oss dig mig sig sin sitt sina " +
      "priset pris kostar under över utan mellan vid genom alla allt någon något denna detta dessa blir bli varit",
  ),
  en: words(
    "the and is are was were be been to of in on for with at by from this that these those it its you your we our they their he she i a an " +
      "not no yes can could will would should do does did have has had what how when where which who why if or but so as than then there here " +
      "also only more about please thank thanks sorry hello hi unfortunately information contact us me my price prices costs",
  ),
  et: words(
    "ja on ei see et ka kui mis või ning oma aga siis veel ole olen oli mida kus ainult väga palun tere tänan aitäh meie teie hind hinnad eurot " +
      "kas kuidas millal miks sest nii nagu selle seda need meil teil saab saate võite kahjuks rohkem lisaks pole",
  ),
};
// "ja", "on" and "ei" are Finnish and Estonian both: they count for both, which cancels out.

const CUES: Record<Profile, RegExp[]> = {
  fi: [/(aa|ää|ii|uu|yy|öö)/, /(ssa|ssä|lla|llä|sta|stä|nen|ksi|mme|vat|vät|taan|tään|isi|iin|ään|aan)$/, /(kk|pp|tt|ll|mm|nn|rr|ss).*[aeiouyäö]$/],
  sv: [/å/, /(ning|ningar|het|ande|ende|tion|lig|ligt|liga|arna|erna|orna|else|ad|ör)$/, /(sj|skj|tj|ck)/],
  en: [/(th|wh|gh)/, /(ing|tion|ed|ly|ous|ment|ness|able|ould|ight)$/, /w/],
  et: [/[õü]/, /(mine|sid|dele|tele|usi|ega|iga)$/],
};

/** What is left to judge the language by: no links, addresses, quoted text, code, numbers or names. */
function informative(text: string): string[] {
  const plain = text
    .replace(/\bhttps?:\/\/\S+|\bwww\.\S+|\S+@\S+/gi, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/"[^"\n]{0,300}"|“[^”\n]{0,300}”|”[^”\n]{0,300}”|«[^»\n]{0,300}»|»[^»\n]{0,300}»/g, " ")
    .replace(/\[(?:\d+|[^\]]{0,80})\]\([^)]*\)/g, " ");
  const out: string[] = [];
  // Sentence by sentence: a capitalised word that does not start one is a name.
  for (const sentence of plain.split(/(?<=[.!?:])\s+|\n+/)) {
    const tokens = sentence.match(/[\p{L}][\p{L}'’-]*/gu) ?? [];
    tokens.forEach((token, i) => {
      if (i > 0 && /^\p{Lu}/u.test(token)) return;
      if (token.length < 2) return;
      out.push(token.toLowerCase());
    });
  }
  return out;
}

export interface LanguageVerdict {
  /** The language, `other` (another language, for certain enough), or null: too little to tell. */
  lang: Lang | "other" | null;
  /** Words the verdict rests on. */
  words: number;
}

/** Fewer words than this give no verdict. */
export const MIN_WORDS = 5;

export function languageOf(text: string): LanguageVerdict {
  const tokens = informative(text);
  if (tokens.length < MIN_WORDS) return { lang: null, words: tokens.length };
  const score: Record<Profile, number> = { fi: 0, sv: 0, en: 0, et: 0 };
  for (const token of tokens) {
    for (const lang of Object.keys(score) as Profile[]) {
      if (FUNCTION_WORDS[lang].has(token)) score[lang] += 3;
      else if (CUES[lang].some((re) => re.test(token))) score[lang] += 1;
    }
  }
  const order = (Object.keys(score) as Profile[]).sort((a, b) => score[b] - score[a]);
  const best = order[0]!;
  const second = order[1]!;
  // Enough evidence per word, and clearly more than for the runner-up.
  if (score[best] < tokens.length * 0.6 || score[best] < score[second] * 1.4) return { lang: null, words: tokens.length };
  return { lang: best === "et" ? "other" : best, words: tokens.length };
}

/** Whether a text breaks the lock: it is clearly in a language that is not allowed. No verdict passes. */
export function wrongLanguage(text: string, allowed: Lang): boolean {
  const { lang } = languageOf(text);
  return lang !== null && lang !== allowed;
}
