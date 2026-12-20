import type { Dictionary } from "@kamubase/core";
import type { Lang } from "./text.ts";

// The teachers' pages in the admin shell and the students' certificate.
// Finnish and English; each page in the request's language. Plain and dry.

type Pair = { title: string; text: string };

export interface TeacherTexts {
  usageEnrolments: string;
  intro: string;
  courses: string;
  coursesText: string;
  coursesDescription: string;
  newCourse: string;
  tabsLabel: string;
  all: string;
  published: string;
  drafts: string;
  course: string;
  status: string;
  access: string;
  lessons: string;
  students: string;
  open: string;
  draft: string;
  live: string;
  accessOpen: string;
  accessEnrolled: string;
  accessSold(sku: string): string;
  coursesEmpty: Record<"all" | "published" | "drafts", Pair>;

  details: string;
  sectionBasics: Pair;
  title: string;
  slug: string;
  slugHint(base: string): string;
  slugHintNew: string;
  description: string;
  descriptionHint: string;
  sectionAccess: Pair;
  accessLegend: string;
  accessOpenLabel: string;
  accessOpenHint: string;
  accessEnrolledLabel: string;
  accessEnrolledHint: string;
  sku: string;
  skuHint: string;
  buyUrl: string;
  buyUrlHint: string;
  sectionPublish: Pair;
  publishedLabel: string;
  publishedHint: string;
  sequentialLabel: string;
  sequentialHint: string;
  save: string;
  create: string;
  cancel: string;
  viewAsStudent: string;
  deleteTitle: string;
  deleteText: string;
  deleteButton: string;
  deleteConfirm(title: string): string;

  lessonsDescription: string;
  lesson: string;
  freePreview: string;
  video: string;
  moveUp: string;
  moveDown: string;
  remove: string;
  removeLessonConfirm: string;
  lessonsEmpty: Pair;
  addLesson: string;
  addLessonHint: string;
  lessonTitle: string;
  add: string;

  sectionContent: Pair;
  body: string;
  bodyHint: string;
  freePreviewLabel: string;
  freePreviewHint: string;
  videoTitle: string;
  videoText: string;
  videoNone: string;
  videoSet: string;
  videoFile: string;
  videoUpload: string;
  videoReplace: string;
  videoUploading: string;
  videoFailed: string;
  videoRemove: string;
  videoRemoveConfirm: string;
  embedSet(provider: string): string;
  embedOpen: string;
  embedLabel: string;
  embedHint: string;
  embedSave: string;
  filesTitle: string;
  filesText(max: string, count: number): string;
  filesNone: string;
  filesPick: string;
  /** The file picker: its button, and what it says before and after a choice. */
  pickFile: string;
  noFileChosen: string;
  filesChosen(count: number): string;
  filesUpload: string;
  filesFailed: string;
  filesTooBig(max: string): string;
  filesTooMany(count: number): string;
  fileRemoveConfirm(name: string): string;
  previewLesson: string;

  studentsDescription: string;
  inviteTitle: string;
  inviteText: string;
  inviteEmail: string;
  inviteButton: string;
  student: string;
  source: string;
  sourceManual: string;
  sourceOrder: string;
  progress: string;
  added: string;
  notSignedIn: string;
  active: string;
  revoked: string;
  revoke: string;
  restore: string;
  revokeConfirm: string;
  studentsEmpty: Pair;
  openCourseNote: string;

  done: Record<"created" | "saved" | "deleted" | "lessonAdded" | "lessonDeleted" | "moved" | "invited" | "alreadyInvited" | "addedNoMail" | "revoked" | "restored" | "videoUploaded" | "videoRemoved" | "embedSaved" | "filesUploaded" | "fileRemoved", string>;
  errors: { slugTaken: string; slugInvalid: string; title: string; sku: string; buyUrl: string; buyUrlSku: string; email: string; embed: string; failed: string };

  steps: Record<"course" | "lessons" | "publish" | "students", Pair>;
  exports: Record<"courses" | "lessons" | "enrollments" | "progress", Pair>;
  deleteNote: string;
  audit: Record<string, string>;

  certificate: {
    title: string;
    heading: string;
    completed: string;
    on(date: string): string;
    id: string;
    print: string;
    back: string;
    nameTitle: string;
    nameText: string;
    name: string;
    saveName: string;
    notYet: Pair;
  };
}

const FI: TeacherTexts = {
  usageEnrolments: "Kurssille liittymiset",
  intro: "Tämä on verkkokurssipalvelu. Opiskelijat ja opettajat kirjautuvat sähköpostilinkillä; opettajat jatkavat ylläpitoon.",
  courses: "Kurssit",
  coursesText: "Kurssit, oppitunnit ja opiskelijat.",
  coursesDescription: "Luonnos näkyy vain opettajille. Julkaistu kurssi näkyy kaikille; oppitunnit avautuvat sen pääsyn mukaan.",
  newCourse: "Uusi kurssi",
  tabsLabel: "Kurssien tila",
  all: "Kaikki",
  published: "Julkaistut",
  drafts: "Luonnokset",
  course: "Kurssi",
  status: "Tila",
  access: "Pääsy",
  lessons: "Oppitunnit",
  students: "Opiskelijat",
  open: "Avaa",
  draft: "Luonnos",
  live: "Julkaistu",
  accessOpen: "Kaikille kirjautuneille",
  accessEnrolled: "Kutsutuille",
  accessSold: (sku) => `Myynnissä (${sku})`,
  coursesEmpty: {
    all: { title: "Ei vielä kursseja", text: "Aloita kurssista: anna sille nimi, lisää oppitunnit ja julkaise." },
    published: { title: "Ei julkaistuja kursseja", text: "Julkaistu kurssi näkyy opiskelijoille." },
    drafts: { title: "Ei luonnoksia", text: "Uusi kurssi on luonnos, kunnes julkaiset sen." },
  },

  details: "Tiedot",
  sectionBasics: { title: "Perustiedot", text: "Nimi ja kuvaus näkyvät kurssilistassa ja kurssin sivulla." },
  title: "Nimi",
  slug: "Osoite",
  slugHint: (b) => `Kurssin sivu on ${b}/courses/osoite. Pienet kirjaimet, numerot ja väliviivat.`,
  slugHintNew: "Tyhjänä tehdään nimestä.",
  description: "Kuvaus",
  descriptionHint: "Lyhyt kuvaus kurssilistaan, pari virkettä.",
  sectionAccess: { title: "Pääsy", text: "Kuka voi avata oppitunnit. Ilmaiset esikatselut avautuvat kaikille." },
  accessLegend: "Kuka pääsee kurssille",
  accessOpenLabel: "Kaikki kirjautuneet",
  accessOpenHint: "Kuka tahansa voi kirjautua sähköpostilinkillä ja aloittaa.",
  accessEnrolledLabel: "Vain kutsutut ja ostaneet",
  accessEnrolledHint: "Kutsu opiskelijat Opiskelijat-välilehdeltä tai myy kurssia verkkokaupassa.",
  sku: "Verkkokaupan tuotekoodi (SKU)",
  skuHint: "Kun tuotteen tilaus maksetaan, ostaja pääsee kurssille. Tyhjänä kurssia ei myydä.",
  buyUrl: "Ostosivun osoite",
  buyUrlHint: "Kurssin tuotesivu verkkokaupassa, https://-alkuinen. Kurssin sivulla näkyy Osta kurssi -painike niille, joilla ei ole vielä pääsyä. Vaatii tuotekoodin.",
  sectionPublish: { title: "Julkaisu", text: "Mitä opiskelija näkee ja missä järjestyksessä." },
  publishedLabel: "Julkaistu",
  publishedHint: "Pois päältä kurssi näkyy vain opettajille.",
  sequentialLabel: "Oppitunnit järjestyksessä",
  sequentialHint: "Seuraava oppitunti avautuu, kun edellinen on merkitty tehdyksi.",
  save: "Tallenna",
  create: "Luo kurssi",
  cancel: "Peruuta",
  viewAsStudent: "Näytä opiskelijana",
  deleteTitle: "Poista kurssi",
  deleteText: "Kurssi, sen oppitunnit, videot, tiedostot, opiskelijoiden pääsyt ja edistyminen poistetaan pysyvästi.",
  deleteButton: "Poista kurssi",
  deleteConfirm: (t) => `Poistetaanko kurssi ${t} pysyvästi? Tätä ei voi perua.`,

  lessonsDescription: "Oppitunnit näytetään tässä järjestyksessä.",
  lesson: "Oppitunti",
  freePreview: "Ilmainen esikatselu",
  video: "Video",
  moveUp: "Siirrä ylös",
  moveDown: "Siirrä alas",
  remove: "Poista",
  removeLessonConfirm: "Poistetaanko oppitunti, sen video ja tiedostot? Opiskelijoiden merkinnät siitä poistuvat.",
  lessonsEmpty: { title: "Ei vielä oppitunteja", text: "Lisää ensimmäinen oppitunti alta. Tekstin ja videon lisäät oppitunnin sivulla." },
  addLesson: "Lisää oppitunti",
  addLessonHint: "Uusi oppitunti tulee viimeiseksi.",
  lessonTitle: "Oppitunnin nimi",
  add: "Lisää",

  sectionContent: { title: "Sisältö", text: "Teksti näytetään videon alla." },
  body: "Teksti",
  bodyHint: "Muotoilu: # otsikko, **lihavointi**, *kursiivi*, - lista, [linkki](https://…). Tyhjä rivi aloittaa uuden kappaleen.",
  freePreviewLabel: "Ilmainen esikatselu",
  freePreviewHint: "Kuka tahansa voi avata tämän oppitunnin kirjautumatta.",
  videoTitle: "Video",
  videoText: "Lataa videotiedosto (MP4, WebM tai MOV) tai liitä linkki YouTube- tai Vimeo-videoon. Video näytetään oppitunnin alussa. Uusi video korvaa entisen.",
  videoNone: "Oppitunnilla ei ole videota.",
  videoSet: "Oppitunnilla on video.",
  videoFile: "Videotiedosto",
  videoUpload: "Lataa video",
  videoReplace: "Korvaa video",
  videoUploading: "Ladataan…",
  videoFailed: "Videon lataus ei onnistunut. Yritä uudelleen.",
  videoRemove: "Poista video",
  videoRemoveConfirm: "Poistetaanko oppitunnin video?",
  embedSet: (p) => `Video tulee palvelusta ${p}.`,
  embedOpen: "Avaa videon sivu",
  embedLabel: "Linkki YouTube- tai Vimeo-videoon",
  embedHint: "Videon osoite, jakolinkki tai upotuskoodi. Myös listaamaton video käy. Opiskelija näkee videon soittimessa, joka ei aseta evästeitä ennen toistoa.",
  embedSave: "Tallenna linkki",
  filesTitle: "Tiedostot",
  filesText: (max, n) => `Tiedostot, jotka opiskelija voi ladata oppitunnilta, esimerkiksi pohjat ja tehtävät. Enintään ${n} tiedostoa, kukin enintään ${max}.`,
  filesNone: "Oppitunnilla ei ole tiedostoja.",
  filesPick: "Valitse tiedostot",
  pickFile: "Valitse tiedosto",
  noFileChosen: "Ei valittua tiedostoa",
  filesChosen: (n) => `${n} tiedostoa valittu`,
  filesUpload: "Lisää tiedostot",
  filesFailed: "Tiedoston lataus ei onnistunut. Yritä uudelleen.",
  filesTooBig: (max) => `Tiedosto on liian suuri. Enimmäiskoko on ${max}.`,
  filesTooMany: (n) => `Oppitunnilla voi olla enintään ${n} tiedostoa.`,
  fileRemoveConfirm: (name) => `Poistetaanko tiedosto ${name}?`,
  previewLesson: "Näytä opiskelijana",

  studentsDescription: "Kutsutut ja ostaneet. Opiskelija kirjautuu samalla sähköpostiosoitteella.",
  inviteTitle: "Kutsu opiskelija",
  inviteText: "Opiskelija saa sähköpostiin linkin kurssille ja kirjautuu sillä osoitteella.",
  inviteEmail: "Sähköpostiosoite",
  inviteButton: "Lähetä kutsu",
  student: "Opiskelija",
  source: "Lähde",
  sourceManual: "Kutsu",
  sourceOrder: "Tilaus",
  progress: "Edistyminen",
  added: "Lisätty",
  notSignedIn: "ei vielä kirjautunut",
  active: "Voimassa",
  revoked: "Peruttu",
  revoke: "Peru pääsy",
  restore: "Palauta",
  revokeConfirm: "Perutaanko opiskelijan pääsy kurssille? Edistyminen säilyy, jos pääsy palautetaan.",
  studentsEmpty: { title: "Ei vielä opiskelijoita", text: "Kutsu opiskelija yllä, tai myy kurssia verkkokaupassa." },
  openCourseNote: "Kurssi on avoin kaikille kirjautuneille, joten kutsu on vain muistutus. Lista näyttää kutsutut ja ostaneet.",

  done: {
    created: "Kurssi luotu. Lisää seuraavaksi oppitunnit.",
    saved: "Tallennettu.",
    deleted: "Kurssi poistettu.",
    lessonAdded: "Oppitunti lisätty.",
    lessonDeleted: "Oppitunti poistettu.",
    moved: "Järjestys tallennettu.",
    invited: "Kutsu lähetetty.",
    alreadyInvited: "Osoitteella on jo pääsy kurssille. Kutsua ei lähetetty uudelleen.",
    addedNoMail: "Pääsy lisätty. Kutsuviestiä ei lähetetty, koska osoitteeseen on jo lähetetty kutsu tälle kurssille tai sille on lähetetty viimeisen vuorokauden aikana jo kolme kutsua.",
    revoked: "Pääsy peruttu.",
    restored: "Pääsy palautettu.",
    videoUploaded: "Video ladattu.",
    videoRemoved: "Video poistettu.",
    embedSaved: "Videolinkki tallennettu.",
    filesUploaded: "Tiedostot lisätty.",
    fileRemoved: "Tiedosto poistettu.",
  },
  errors: {
    slugTaken: "Osoite on jo toisen kurssin käytössä. Valitse toinen.",
    slugInvalid: "Osoitteessa voi olla vain pieniä kirjaimia, numeroita ja väliviivoja.",
    title: "Anna kurssille nimi (enintään 200 merkkiä).",
    sku: "Tarkista tuotekoodi (enintään 200 merkkiä).",
    buyUrl: "Ostosivun osoitteen pitää alkaa https://.",
    buyUrlSku: "Ostosivun osoite tarvitsee tuotekoodin: vain verkkokaupassa myytävän kurssin voi ostaa.",
    email: "Tarkista sähköpostiosoite.",
    embed: "Linkki ei kelpaa. Liitä YouTube- tai Vimeo-videon linkki, esimerkiksi https://youtu.be/… tai https://vimeo.com/…. Muiden palvelujen videoita ei voi upottaa.",
    failed: "Ei onnistunut. Yritä uudelleen.",
  },

  steps: {
    course: { title: "Luo ensimmäinen kurssi", text: "Nimi, kuvaus ja kuka pääsee kurssille." },
    lessons: { title: "Lisää oppitunnit", text: "Teksti ja video oppitunti kerrallaan." },
    publish: { title: "Julkaise kurssi", text: "Luonnos näkyy vain opettajille." },
    students: { title: "Kutsu opiskelija tai myy kurssi", text: "Kutsu sähköpostilla tai liitä kurssi verkkokaupan tuotteeseen." },
  },
  exports: {
    courses: { title: "Kurssit", text: "Nimet, osoitteet, pääsy ja tila." },
    lessons: { title: "Oppitunnit", text: "Oppituntien nimet ja tekstit kursseittain." },
    enrollments: { title: "Opiskelijat", text: "Kurssien opiskelijat, lähteet ja pääsyn tila." },
    progress: { title: "Edistyminen", text: "Kuka on tehnyt minkäkin oppitunnin ja milloin." },
  },
  deleteNote: "Edistymisesi poistetaan. Kurssipääsysi (kutsu tai osto) on sidottu sähköpostiosoitteeseen ja säilyy, jos kirjaudut myöhemmin uudelleen.",
  audit: {
    "course.create": "loi kurssin",
    "course.update": "muokkasi kurssia",
    "course.delete": "poisti kurssin",
    "lesson.create": "lisäsi oppitunnin",
    "lesson.update": "muokkasi oppituntia",
    "lesson.delete": "poisti oppitunnin",
    "enrollment.invite": "kutsui opiskelijan",
    "enrollment.revoke": "perui opiskelijan pääsyn",
    "enrollment.restore": "palautti opiskelijan pääsyn",
    "lesson.reorder": "järjesti oppitunnit",
    "lesson.file_add": "lisäsi oppitunnille tiedoston",
    "lesson.file_delete": "poisti oppitunnin tiedoston",
  },

  certificate: {
    title: "Todistus",
    heading: "Kurssitodistus",
    completed: "on suorittanut kurssin",
    on: (d) => `${d}`,
    id: "Todistuksen tunniste",
    print: "Tulosta",
    back: "Takaisin kurssille",
    nameTitle: "Nimi todistuksessa",
    nameText: "Kirjoita nimesi niin kuin haluat sen todistukseen.",
    name: "Nimi",
    saveName: "Tallenna nimi",
    notYet: { title: "Todistus ei ole vielä valmis", text: "Todistus tulee, kun olet merkinnyt kaikki kurssin oppitunnit tehdyiksi." },
  },
};

const EN: TeacherTexts = {
  usageEnrolments: "Enrolments",
  intro: "This is an online course service. Students and teachers sign in with an emailed link; teachers go on to the admin pages.",
  courses: "Courses",
  coursesText: "Courses, lessons and students.",
  coursesDescription: "A draft shows to teachers only. A published course shows to everyone; its lessons open by its access.",
  newCourse: "New course",
  tabsLabel: "Course status",
  all: "All",
  published: "Published",
  drafts: "Drafts",
  course: "Course",
  status: "Status",
  access: "Access",
  lessons: "Lessons",
  students: "Students",
  open: "Open",
  draft: "Draft",
  live: "Published",
  accessOpen: "Anyone signed in",
  accessEnrolled: "Invited",
  accessSold: (sku) => `On sale (${sku})`,
  coursesEmpty: {
    all: { title: "No courses yet", text: "Start with a course: give it a name, add lessons and publish it." },
    published: { title: "No published courses", text: "A published course shows to students." },
    drafts: { title: "No drafts", text: "A new course is a draft until you publish it." },
  },

  details: "Details",
  sectionBasics: { title: "Basics", text: "The name and description show in the course list and on the course's page." },
  title: "Name",
  slug: "Address",
  slugHint: (b) => `The course's page is ${b}/courses/address. Lowercase letters, digits and dashes.`,
  slugHintNew: "Empty means made from the name.",
  description: "Description",
  descriptionHint: "A short description for the course list, a sentence or two.",
  sectionAccess: { title: "Access", text: "Who can open the lessons. Free previews open to everyone." },
  accessLegend: "Who gets in",
  accessOpenLabel: "Anyone signed in",
  accessOpenHint: "Anyone can sign in with an emailed link and start.",
  accessEnrolledLabel: "Invited and paying students only",
  accessEnrolledHint: "Invite students on the Students tab, or sell the course in the shop.",
  sku: "Shop product code (SKU)",
  skuHint: "When an order of the product is paid, the buyer gets in. Empty means the course is not sold.",
  buyUrl: "Where to buy",
  buyUrlHint: "The course's product page in the shop, starting with https://. The course's page shows a Buy the course button to those without access. Needs a product code.",
  sectionPublish: { title: "Publishing", text: "What students see, and in which order." },
  publishedLabel: "Published",
  publishedHint: "Off, the course shows to teachers only.",
  sequentialLabel: "Lessons in order",
  sequentialHint: "The next lesson opens once the previous one is marked done.",
  save: "Save",
  create: "Create course",
  cancel: "Cancel",
  viewAsStudent: "View as a student",
  deleteTitle: "Delete course",
  deleteText: "The course, its lessons, videos, files, students' access and progress are deleted for good.",
  deleteButton: "Delete course",
  deleteConfirm: (t) => `Delete the course ${t} for good? This cannot be undone.`,

  lessonsDescription: "Lessons show in this order.",
  lesson: "Lesson",
  freePreview: "Free preview",
  video: "Video",
  moveUp: "Move up",
  moveDown: "Move down",
  remove: "Delete",
  removeLessonConfirm: "Delete the lesson, its video and files? Students' marks for it go too.",
  lessonsEmpty: { title: "No lessons yet", text: "Add the first lesson below. Its text and video go on the lesson's page." },
  addLesson: "Add a lesson",
  addLessonHint: "A new lesson goes last.",
  lessonTitle: "Lesson name",
  add: "Add",

  sectionContent: { title: "Content", text: "The text shows under the video." },
  body: "Text",
  bodyHint: "Formatting: # heading, **bold**, *italic*, - list, [link](https://…). A blank line starts a new paragraph.",
  freePreviewLabel: "Free preview",
  freePreviewHint: "Anyone can open this lesson without signing in.",
  videoTitle: "Video",
  videoText: "Upload a video file (MP4, WebM or MOV) or paste a link to a YouTube or Vimeo video. The video shows at the start of the lesson. A new video replaces the old one.",
  videoNone: "The lesson has no video.",
  videoSet: "The lesson has a video.",
  videoFile: "Video file",
  videoUpload: "Upload video",
  videoReplace: "Replace video",
  videoUploading: "Uploading…",
  videoFailed: "The upload did not work. Try again.",
  videoRemove: "Remove video",
  videoRemoveConfirm: "Remove the lesson's video?",
  embedSet: (p) => `The video comes from ${p}.`,
  embedOpen: "Open the video's page",
  embedLabel: "Link to a YouTube or Vimeo video",
  embedHint: "The video's address, share link or embed code. An unlisted video works too. Students see it in a player that sets no cookies before playback.",
  embedSave: "Save link",
  filesTitle: "Files",
  filesText: (max, n) => `Files students can download from the lesson, such as templates and exercises. At most ${n} files, each at most ${max}.`,
  filesNone: "The lesson has no files.",
  filesPick: "Choose files",
  pickFile: "Choose file",
  noFileChosen: "No file chosen",
  filesChosen: (n) => `${n} files chosen`,
  filesUpload: "Add files",
  filesFailed: "The upload did not work. Try again.",
  filesTooBig: (max) => `The file is too large. The largest allowed is ${max}.`,
  filesTooMany: (n) => `A lesson can have at most ${n} files.`,
  fileRemoveConfirm: (name) => `Delete the file ${name}?`,
  previewLesson: "View as a student",

  studentsDescription: "Invited and paying students. A student signs in with the same email address.",
  inviteTitle: "Invite a student",
  inviteText: "The student gets an email with the course's link and signs in with that address.",
  inviteEmail: "Email address",
  inviteButton: "Send invite",
  student: "Student",
  source: "Source",
  sourceManual: "Invite",
  sourceOrder: "Order",
  progress: "Progress",
  added: "Added",
  notSignedIn: "not signed in yet",
  active: "Active",
  revoked: "Revoked",
  revoke: "Revoke access",
  restore: "Restore",
  revokeConfirm: "Revoke the student's access to the course? Their progress stays if access is restored.",
  studentsEmpty: { title: "No students yet", text: "Invite a student above, or sell the course in the shop." },
  openCourseNote: "The course is open to anyone signed in, so an invite is only a reminder. The list shows invited and paying students.",

  done: {
    created: "Course created. Add its lessons next.",
    saved: "Saved.",
    deleted: "Course deleted.",
    lessonAdded: "Lesson added.",
    lessonDeleted: "Lesson deleted.",
    moved: "Order saved.",
    invited: "Invite sent.",
    alreadyInvited: "The address already has access. No new invite was sent.",
    addedNoMail: "Access added. No invite mail was sent: this address already got one for this course, or it got three invites in the last 24 hours.",
    revoked: "Access revoked.",
    restored: "Access restored.",
    videoUploaded: "Video uploaded.",
    videoRemoved: "Video removed.",
    embedSaved: "Video link saved.",
    filesUploaded: "Files added.",
    fileRemoved: "File deleted.",
  },
  errors: {
    slugTaken: "Another course uses that address. Pick another one.",
    slugInvalid: "The address may hold lowercase letters, digits and dashes only.",
    title: "Give the course a name (at most 200 characters).",
    sku: "Check the product code (at most 200 characters).",
    buyUrl: "The address must start with https://.",
    buyUrlSku: "Where to buy needs a product code: only a course sold in the shop can be bought.",
    email: "Check the email address.",
    embed: "That link does not work here. Paste a YouTube or Vimeo video link, such as https://youtu.be/… or https://vimeo.com/…. Videos from other services cannot be embedded.",
    failed: "That did not work. Try again.",
  },

  steps: {
    course: { title: "Create your first course", text: "A name, a description and who gets in." },
    lessons: { title: "Add lessons", text: "Text and video, one lesson at a time." },
    publish: { title: "Publish the course", text: "A draft shows to teachers only." },
    students: { title: "Invite a student or sell the course", text: "Invite by email, or link the course to a shop product." },
  },
  exports: {
    courses: { title: "Courses", text: "Names, addresses, access and status." },
    lessons: { title: "Lessons", text: "Lesson names and texts by course." },
    enrollments: { title: "Students", text: "Each course's students, sources and access." },
    progress: { title: "Progress", text: "Who did which lesson, and when." },
  },
  deleteNote: "Your progress is deleted. Your access to courses (an invite or a purchase) belongs to your email address and stays if you sign in again later.",
  audit: {
    "course.create": "created a course",
    "course.update": "edited a course",
    "course.delete": "deleted a course",
    "lesson.create": "added a lesson",
    "lesson.update": "edited a lesson",
    "lesson.delete": "deleted a lesson",
    "enrollment.invite": "invited a student",
    "enrollment.revoke": "revoked a student's access",
    "enrollment.restore": "restored a student's access",
    "lesson.reorder": "reordered the lessons",
    "lesson.file_add": "added a file to a lesson",
    "lesson.file_delete": "deleted a lesson's file",
  },

  certificate: {
    title: "Certificate",
    heading: "Certificate of completion",
    completed: "has completed the course",
    on: (d) => `${d}`,
    id: "Certificate id",
    print: "Print",
    back: "Back to the course",
    nameTitle: "Name on the certificate",
    nameText: "Write your name as you want it on the certificate.",
    name: "Name",
    saveName: "Save name",
    notYet: { title: "The certificate is not ready yet", text: "It is ready once you have marked every lesson of the course done." },
  },
};

export const TEACHER_TEXTS = { fi: FI, en: EN } satisfies Dictionary<TeacherTexts, Lang>;
const TEXTS = TEACHER_TEXTS;

/** The texts in a language (Finnish for one the courses lack: `langs` keeps those from starting). */
export const teacherTexts = (lang: string): TeacherTexts => (lang === "en" ? TEXTS.en : TEXTS.fi);
