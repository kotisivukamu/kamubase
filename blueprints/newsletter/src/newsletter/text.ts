import type { Dictionary, SiteLang } from "@kamubase/core";

// Each page in the request's language (app.lang(c)); a subscriber's mail
// (the confirmation, the footer of every campaign) in their own. The
// blueprint speaks Finnish and English (index.ts, langs): the subscribers'
// texts below have Swedish too, the editors' pages (admintext.ts,
// sendingtext.ts) not yet, so an instance cannot list sv.

/** The languages the blueprint has every text in (`defineBlueprint({ langs })`). */
export type NewsLang = "fi" | "en";
export const NEWS_LANGS: readonly NewsLang[] = ["fi", "en"];

export interface PublicTexts {
  subscribeTitle: string;
  subscribeIntro(site: string): string;
  email: string;
  subscribe: string;
  invalidEmail: string;
  checkTitle: string;
  checkText: string;
  back: string;
  confirmTitle: string;
  confirmText(site: string): string;
  confirmButton: string;
  confirmedTitle: string;
  confirmedText(site: string): string;
  unsubTitle: string;
  unsubText(site: string): string;
  unsubButton: string;
  unsubDoneTitle: string;
  unsubDoneText(site: string): string;
  resubButton: string;
  /** The confirmation mail, unless the owner wrote their own in the settings. */
  confirmMailSubject(site: string): string;
  confirmMailText(site: string): string;
  confirmMailButton: string;
  confirmMailIgnore: string;
  greeting: string;
  /** Under every campaign, before the unsubscribe link. */
  footerReason(site: string): string;
  footerUnsubscribe: string;
  /** The first campaign's starting content. */
  starter: { subject: string; heading: string; text: string; button: string };
}

const PUBLIC = {
  fi: {
    subscribeTitle: "Tilaa uutiskirje",
    subscribeIntro: (s) => `Saat palvelun ${s} uutiskirjeen sähköpostiisi. Voit perua tilauksen milloin tahansa jokaisen viestin lopussa olevasta linkistä.`,
    email: "Sähköpostiosoite",
    subscribe: "Tilaa",
    invalidEmail: "Tarkista sähköpostiosoite.",
    checkTitle: "Tarkista sähköpostisi",
    checkText: "Jos osoite on oikein, saat hetken päästä viestin, jossa on vahvistuslinkki. Tilaus alkaa, kun avaat linkin ja vahvistat sen.",
    back: "Takaisin sivustolle",
    confirmTitle: "Vahvista tilaus",
    confirmText: (s) => `Vahvista, että haluat saada uutiskirjeen ${s}.`,
    confirmButton: "Vahvista tilaus",
    confirmedTitle: "Kiitos!",
    confirmedText: (s) => `Jos tilaus odotti vahvistusta, se on nyt voimassa ja saat uutiskirjeen ${s}.`,
    unsubTitle: "Peru uutiskirjeen tilaus",
    unsubText: (s) => `Haluatko lopettaa uutiskirjeen ${s} tilauksen?`,
    unsubButton: "Peru tilaus",
    unsubDoneTitle: "Tilaus on peruttu",
    unsubDoneText: (s) => `Et saa enää uutiskirjettä ${s}. Jos peruit vahingossa, voit tilata sen uudelleen.`,
    resubButton: "Tilaa uudelleen",
    confirmMailSubject: (s) => `Vahvista uutiskirjeen tilaus: ${s}`,
    confirmMailText: (s) => `Joku, toivottavasti sinä, tilasi tähän osoitteeseen uutiskirjeen ${s}. Vahvista tilaus alla olevasta painikkeesta.`,
    confirmMailButton: "Vahvista tilaus",
    confirmMailIgnore: "Jos et tilannut uutiskirjettä, voit jättää tämän viestin huomiotta. Sinulle ei lähetetä mitään ilman vahvistusta.",
    greeting: "Terveisin,",
    footerReason: (s) => `Saat tämän viestin, koska tilasit uutiskirjeen ${s}.`,
    footerUnsubscribe: "Peru tilaus",
    starter: {
      subject: "Uutiskirje",
      heading: "Hei!",
      text: "Kirjoita tähän uutiskirjeen sisältö. Voit lisätä lohkoja vasemmalta ja muokata niitä oikealta.",
      button: "Lue lisää",
    },
  },
  en: {
    subscribeTitle: "Subscribe to the newsletter",
    subscribeIntro: (s) => `Get the ${s} newsletter by email. You can unsubscribe at any time from the link at the end of every message.`,
    email: "Email address",
    subscribe: "Subscribe",
    invalidEmail: "Check the email address.",
    checkTitle: "Check your inbox",
    checkText: "If the address is right, a message with a confirmation link is on its way. Your subscription starts once you open the link and confirm.",
    back: "Back to the site",
    confirmTitle: "Confirm your subscription",
    confirmText: (s) => `Confirm that you want to get the ${s} newsletter.`,
    confirmButton: "Confirm subscription",
    confirmedTitle: "Thank you!",
    confirmedText: (s) => `If the subscription was waiting for confirmation, it is now active and you will get the ${s} newsletter.`,
    unsubTitle: "Unsubscribe from the newsletter",
    unsubText: (s) => `Do you want to stop getting the ${s} newsletter?`,
    unsubButton: "Unsubscribe",
    unsubDoneTitle: "You are unsubscribed",
    unsubDoneText: (s) => `You will no longer get the ${s} newsletter. If that was a mistake, you can subscribe again.`,
    resubButton: "Subscribe again",
    confirmMailSubject: (s) => `Confirm your subscription: ${s}`,
    confirmMailText: (s) => `Someone, hopefully you, subscribed this address to the ${s} newsletter. Confirm with the button below.`,
    confirmMailButton: "Confirm subscription",
    confirmMailIgnore: "If you did not subscribe, you can ignore this message. Nothing is sent to you without a confirmation.",
    greeting: "Best regards,",
    footerReason: (s) => `You get this message because you subscribed to the ${s} newsletter.`,
    footerUnsubscribe: "Unsubscribe",
    starter: {
      subject: "Newsletter",
      heading: "Hello!",
      text: "Write the newsletter here. Add blocks on the left and edit them on the right.",
      button: "Read more",
    },
  },
  sv: {
    subscribeTitle: "Prenumerera på nyhetsbrevet",
    subscribeIntro: (s) => `Få nyhetsbrevet från ${s} per e-post. Du kan avsluta prenumerationen när som helst via länken i slutet av varje meddelande.`,
    email: "E-postadress",
    subscribe: "Prenumerera",
    invalidEmail: "Kontrollera e-postadressen.",
    checkTitle: "Kolla din e-post",
    checkText: "Om adressen är rätt får du snart ett meddelande med en bekräftelselänk. Prenumerationen börjar när du öppnar länken och bekräftar.",
    back: "Tillbaka till webbplatsen",
    confirmTitle: "Bekräfta prenumerationen",
    confirmText: (s) => `Bekräfta att du vill få nyhetsbrevet från ${s}.`,
    confirmButton: "Bekräfta prenumerationen",
    confirmedTitle: "Tack!",
    confirmedText: (s) => `Om prenumerationen väntade på bekräftelse är den nu aktiv och du får nyhetsbrevet från ${s}.`,
    unsubTitle: "Avsluta prenumerationen",
    unsubText: (s) => `Vill du sluta få nyhetsbrevet från ${s}?`,
    unsubButton: "Avsluta prenumerationen",
    unsubDoneTitle: "Prenumerationen är avslutad",
    unsubDoneText: (s) => `Du får inte längre nyhetsbrevet från ${s}. Om det var ett misstag kan du prenumerera igen.`,
    resubButton: "Prenumerera igen",
    confirmMailSubject: (s) => `Bekräfta prenumerationen: ${s}`,
    confirmMailText: (s) => `Någon, förhoppningsvis du, prenumererade på nyhetsbrevet från ${s} med den här adressen. Bekräfta med knappen nedan.`,
    confirmMailButton: "Bekräfta prenumerationen",
    confirmMailIgnore: "Om du inte prenumererade kan du strunta i det här meddelandet. Inget skickas till dig utan bekräftelse.",
    greeting: "Hälsningar,",
    footerReason: (s) => `Du får det här meddelandet eftersom du prenumererar på nyhetsbrevet från ${s}.`,
    footerUnsubscribe: "Avsluta prenumerationen",
    starter: {
      subject: "Nyhetsbrev",
      heading: "Hej!",
      text: "Skriv nyhetsbrevet här. Lägg till block till vänster och redigera dem till höger.",
      button: "Läs mer",
    },
  },
} satisfies Dictionary<PublicTexts>;


export const publicTexts = (lang: SiteLang): PublicTexts => PUBLIC[lang];
export { type AdminTexts, adminTexts } from "./admintext.ts";

/** The front door's sentence when KAMUBASE_SITE_INTRO is unset. */
export const DEFAULT_INTRO: Dictionary<string> = {
  fi: "Tämä on uutiskirjepalvelu. Tilaa uutiskirje sähköpostiisi alla olevalla lomakkeella.",
  en: "This is a newsletter service. Subscribe below to get the newsletter by email.",
  sv: "Det här är en nyhetsbrevstjänst. Prenumerera nedan för att få nyhetsbrevet per e-post.",
};

/** The editors' card on the front door, in the page's language. */
export const FRONT_STAFF: Dictionary<{ title: string; text: string; button: string; panel: string }> = {
  fi: { title: "Toimittajille", text: "Uutiskirjeen toimittajat kirjautuvat sähköpostilinkillä osoitteella, johon kutsu tuli.", button: "Toimittajan kirjautuminen", panel: "Hallintapaneeli" },
  en: { title: "For editors", text: "The newsletter's editors sign in with an emailed link to the address they were invited at.", button: "Editor sign-in", panel: "Control panel" },
  sv: { title: "För redaktörer", text: "Nyhetsbrevets redaktörer loggar in med en e-postlänk till adressen de bjöds in till.", button: "Inloggning för redaktörer", panel: "Kontrollpanel" },
};
