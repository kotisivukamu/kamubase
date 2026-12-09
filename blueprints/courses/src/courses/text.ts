// Every string the backend itself writes to people (mail), in Finnish and
// English. Each mail picks its recipient's language (see README.md,
// "Languages"). Plain and dry, no exclamation marks.
import type { Dictionary } from "@kamubase/core";

/** The languages the courses have texts in (the blueprint's `langs`). */
export const LANGS = ["fi", "en"] as const;
export type Lang = (typeof LANGS)[number];

export interface Texts {
  magicLink(url: string): { subject: string; text: string };
  courseReady(title: string, url: string): { subject: string; text: string };
  invited(title: string, url: string): { subject: string; text: string };
}

const fi: Texts = {
  invited: (title, url) => ({
    subject: `Sinut on lisätty kurssille: ${title}`,
    text:
      `Sinut on lisätty kurssille ${title}.\n\n${url}\n\n` +
      "Kirjaudu sivulla tällä sähköpostiosoitteella. Saat kirjautumislinkin sähköpostiisi; salasanaa ei tarvita.\n",
  }),
  magicLink: (url) => ({
    subject: "Kirjautumislinkki",
    text: `Kirjaudu kursseille tästä linkistä:\n\n${url}\n\nLinkki on voimassa rajoitetun ajan ja toimii kerran.\n`,
  }),
  courseReady: (title, url) => ({
    subject: `Kurssi on valmiina: ${title}`,
    text:
      `Kurssi ${title} on nyt käytettävissäsi.\n\n${url}\n\n` +
      "Kirjaudu sivulla samalla sähköpostiosoitteella, jolla teit tilauksen. Saat kirjautumislinkin sähköpostiisi.\n",
  }),
};

const en: Texts = {
  invited: (title, url) => ({
    subject: `You have been added to a course: ${title}`,
    text:
      `You have been added to the course ${title}.\n\n${url}\n\n` +
      "Sign in on that page with this email address. A sign-in link is sent to it; no password is needed.\n",
  }),
  magicLink: (url) => ({
    subject: "Sign-in link",
    text: `Sign in to the courses with this link:\n\n${url}\n\nThe link is valid for a limited time and works once.\n`,
  }),
  courseReady: (title, url) => ({
    subject: `Your course is ready: ${title}`,
    text:
      `The course ${title} is now available to you.\n\n${url}\n\n` +
      "Sign in on that page with the email address you ordered with. A sign-in link is sent to that address.\n",
  }),
};

const TEXTS = { fi, en } satisfies Dictionary<Texts, Lang>;

/** The texts in a language; one the courses lack (none can reach here: `langs` stops the start) reads Finnish. */
export function texts(lang: string): Texts {
  return lang === "en" ? TEXTS.en : TEXTS.fi;
}
