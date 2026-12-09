// Every string the pages show, Finnish and English. The language is the one
// the server answered this request in: the shell's <html lang> (the same as
// GET /api/site's lang).
// Finnish copy stays plain: no exclamation marks, no dashes as punctuation.

const fi = {
  courses: "Kurssit",
  language: "Kieli",
  skipToContent: "Siirry sisältöön",
  allCourses: "Kaikki kurssit",
  teacher: "Kurssien hallinta",
  account: "Oma tili",
  staffSignIn: "Opettajien kirjautuminen",
  certificate: "Todistus",
  signIn: "Kirjaudu",
  signOut: "Kirjaudu ulos",
  signedInAs: "Kirjautuneena",
  loading: "Ladataan...",
  retry: "Yritä uudelleen",
  notFound: "Sivua ei löytynyt.",
  notFoundTitle: "Ei löytynyt",
  toFrontPage: "Etusivulle",
  failed: "Ei onnistunut. Yritä uudelleen.",
  network: "Yhteys palvelimeen ei toimi. Yritä hetken päästä uudelleen.",
  forbidden: "Sinulla ei ole oikeutta tähän.",
  badInput: "Tarkista kentät.",
  slugTaken: "Tämä osoite on jo toisen kurssin käytössä.",
  needSignIn: "Kirjaudu ensin sisään.",

  noCourses: "Kursseja ei ole vielä julkaistu.",
  lessonCount: (n) => (n === 1 ? "1 oppitunti" : `${n} oppituntia`),
  doneOf: (d, n) => `Tehty ${d}/${n}`,
  available: "Käytettävissä",
  draft: "Luonnos",
  courseReason: {
    sign_in: "Kirjaudu nähdäksesi oppitunnit",
    not_enrolled: "Ei käyttöoikeutta",
  },

  courseSignIn: "Kirjaudu sisään nähdäksesi oppitunnit. Ilmaiset esikatselut voit avata ilman kirjautumista.",
  courseNotEnrolled: (email) =>
    `Sinulla ei ole tämän kurssin käyttöoikeutta. Jos olet ostanut kurssin, kirjaudu samalla sähköpostiosoitteella, jolla teit tilauksen. Nyt olet kirjautunut osoitteella ${email}.`,
  buy: "Osta kurssi",
  buySignedOut:
    "Kurssi on myynnissä verkkokaupassa. Oston jälkeen saat sähköpostiin linkin kurssille. Kirjaudu samalla sähköpostiosoitteella, jolla teit tilauksen. Ilmaiset esikatselut voit avata ilman kirjautumista.",
  buyNotEnrolled: (email) =>
    `Sinulla ei ole vielä tämän kurssin käyttöoikeutta. Kurssi on myynnissä verkkokaupassa, ja oston jälkeen saat sähköpostiin linkin kurssille. Jos olet jo ostanut sen, kirjaudu samalla sähköpostiosoitteella, jolla teit tilauksen. Nyt olet kirjautunut osoitteella ${email}.`,
  noLessons: "Kurssilla ei ole vielä oppitunteja.",
  lessons: "Oppitunnit",
  start: "Aloita kurssi",
  continueWith: (title) => `Jatka: ${title}`,
  freePreview: "Ilmainen esikatselu",
  done: "Tehty",
  video: "Video",
  lessonReason: {
    sign_in: "Kirjaudu sisään avataksesi",
    not_enrolled: "Vaatii kurssin käyttöoikeuden",
    previous_lesson: "Avautuu, kun edellinen oppitunti on tehty",
  },
  lockedTitle: "Oppitunti on lukittu",
  lockedExplain: {
    sign_in: "Kirjaudu sisään avataksesi tämän oppitunnin.",
    not_enrolled: "Tämä oppitunti kuuluu kurssiin, johon sinulla ei ole käyttöoikeutta.",
    previous_lesson: "Merkitse ensin edellinen oppitunti tehdyksi. Tämän kurssin oppitunnit avautuvat järjestyksessä.",
  },
  editCourse: "Muokkaa kurssia",

  lessonNofN: (i, n) => `Oppitunti ${i}/${n}`,
  backToCourse: "Takaisin kurssille",
  markDone: "Merkitse tehdyksi",
  isDone: "Merkitty tehdyksi.",
  undoDone: "Poista merkintä",
  signInToMark: "Kirjaudu, niin voit merkitä oppitunnit tehdyiksi.",
  previous: "Edellinen",
  next: "Seuraava",
  nextLocked: "Avautuu, kun tämä oppitunti on tehty",
  loadingVideo: "Ladataan videota...",
  videoFailed: "Videota ei voitu ladata.",
  courseDone: "Olet tehnyt kaikki kurssin oppitunnit.",
  files: "Tiedostot",

  signInTitle: "Kirjaudu",
  signInIntro: "Kirjautuminen tapahtuu sähköpostiin lähetettävällä linkillä. Salasanaa ei tarvita.",
  email: "Sähköpostiosoite",
  sendLink: "Lähetä kirjautumislinkki",
  sending: "Lähetetään...",
  checkEmail: "Tarkista sähköpostisi",
  linkSent: (email) =>
    `Lähetimme kirjautumislinkin osoitteeseen ${email}. Linkki on voimassa 5 minuuttia ja toimii kerran. Jos viestiä ei näy, katso myös roskapostikansio.`,
  useOther: "Käytä toista osoitetta",
  linkInvalid: "Kirjautumislinkki on vanhentunut tai jo käytetty. Pyydä uusi linkki.",
  tooMany: "Liian monta yritystä. Odota minuutti ja yritä uudelleen.",
  alreadySignedIn: (email) => `Olet kirjautunut osoitteella ${email}.`,
  continue: "Jatka",


  title: "Nimi",

};

const en = {
  courses: "Courses",
  language: "Language",
  skipToContent: "Skip to content",
  allCourses: "All courses",
  teacher: "Manage courses",
  account: "Your account",
  staffSignIn: "Teachers' sign-in",
  certificate: "Certificate",
  signIn: "Sign in",
  signOut: "Sign out",
  signedInAs: "Signed in as",
  loading: "Loading...",
  retry: "Try again",
  notFound: "Page not found.",
  notFoundTitle: "Not found",
  toFrontPage: "To the front page",
  failed: "That did not work. Try again.",
  network: "Cannot reach the server. Try again in a moment.",
  forbidden: "You are not allowed to do this.",
  badInput: "Check the fields.",
  slugTaken: "Another course already uses this address.",
  needSignIn: "Sign in first.",

  noCourses: "No courses have been published yet.",
  lessonCount: (n) => (n === 1 ? "1 lesson" : `${n} lessons`),
  doneOf: (d, n) => `Done ${d}/${n}`,
  available: "Available",
  draft: "Draft",
  courseReason: {
    sign_in: "Sign in to see the lessons",
    not_enrolled: "No access",
  },

  courseSignIn: "Sign in to see the lessons. Free previews open without signing in.",
  courseNotEnrolled: (email) =>
    `You do not have access to this course. If you bought it, sign in with the email address you ordered with. You are now signed in as ${email}.`,
  buy: "Buy the course",
  buySignedOut:
    "This course is sold in the shop. After buying you get an email with the course's link. Sign in with the email address you ordered with. Free previews open without signing in.",
  buyNotEnrolled: (email) =>
    `You do not have access to this course yet. It is sold in the shop, and after buying you get an email with the course's link. If you already bought it, sign in with the email address you ordered with. You are now signed in as ${email}.`,
  noLessons: "This course has no lessons yet.",
  lessons: "Lessons",
  start: "Start the course",
  continueWith: (title) => `Continue: ${title}`,
  freePreview: "Free preview",
  done: "Done",
  video: "Video",
  lessonReason: {
    sign_in: "Sign in to open",
    not_enrolled: "Needs access to the course",
    previous_lesson: "Opens once the previous lesson is done",
  },
  lockedTitle: "This lesson is locked",
  lockedExplain: {
    sign_in: "Sign in to open this lesson.",
    not_enrolled: "This lesson belongs to a course you do not have access to.",
    previous_lesson: "Mark the previous lesson as done first. The lessons of this course open in order.",
  },
  editCourse: "Edit course",

  lessonNofN: (i, n) => `Lesson ${i} of ${n}`,
  backToCourse: "Back to the course",
  markDone: "Mark as done",
  isDone: "Marked as done.",
  undoDone: "Remove the mark",
  signInToMark: "Sign in to mark lessons as done.",
  previous: "Previous",
  next: "Next",
  nextLocked: "Opens once this lesson is done",
  loadingVideo: "Loading the video...",
  videoFailed: "The video could not be loaded.",
  courseDone: "You have done every lesson of this course.",
  files: "Files",

  signInTitle: "Sign in",
  signInIntro: "You sign in with a link sent to your email. No password is needed.",
  email: "Email address",
  sendLink: "Send sign-in link",
  sending: "Sending...",
  checkEmail: "Check your email",
  linkSent: (email) =>
    `We sent a sign-in link to ${email}. The link is valid for 5 minutes and works once. If you do not see it, check your spam folder too.`,
  useOther: "Use another address",
  linkInvalid: "The sign-in link has expired or was already used. Ask for a new one.",
  tooMany: "Too many attempts. Wait a minute and try again.",
  alreadySignedIn: (email) => `You are signed in as ${email}.`,
  continue: "Continue",


  title: "Title",

};

export const lang = document.documentElement.lang === "en" ? "en" : "fi";
export const t = lang === "en" ? en : fi;
export const strings = { fi, en };
/** Each language's name in itself, for the language switch. */
export const langNames = { fi: "Suomi", en: "English", sv: "Svenska" };

export const formatDate = (iso) => new Date(iso).toLocaleDateString(lang === "en" ? "en-GB" : "fi-FI");
