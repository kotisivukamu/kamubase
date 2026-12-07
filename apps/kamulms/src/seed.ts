// Development data: one published demo course with three lessons. Run by
// hand, never at boot (teachers are users given the teacher role by a
// superadmin, KAMUBASE_OWNER_EMAILS, in the control panel at /_/):
//   node src/seed.ts
// It uses the same environment as the server (KAMUBASE_DATA_DIR, KAMUBASE_URL).
import { createLms } from "./app.ts";

const SLUG = "leivonnan-perusteet";

const lessons = [
  {
    title: "Esittely",
    free_preview: 1,
    body: `# Tervetuloa kurssille

Tällä kurssilla opit leipomaan **hiivataikinasta** tavallisen vaalean leivän.
Kurssi etenee järjestyksessä: seuraava oppitunti avautuu, kun merkitset edellisen tehdyksi.

## Tarvitset

- vehnäjauhoja
- kuivahiivaa
- suolaa ja vettä
- uunin

Lisätietoa jauhoista löytyy esimerkiksi [Wikipediasta](https://fi.wikipedia.org/wiki/Vehn%C3%A4jauho).`,
  },
  {
    title: "Taikinan teko",
    free_preview: 0,
    body: `## Ainekset

1. 5 dl vettä
2. 1 pussi kuivahiivaa
3. 2 tl suolaa
4. noin 13 dl vehnäjauhoja

Sekoita hiiva jauhoihin ennen nesteen lisäämistä. Vesi saa olla *kädenlämpöistä*, noin 42 astetta.

Alusta taikinaa noin kymmenen minuuttia, kunnes se irtoaa kulhon reunoista.`,
  },
  {
    title: "Uunissa",
    free_preview: 0,
    body: `## Paistaminen

Anna taikinan kohota liinan alla noin 40 minuuttia. Muotoile leipä ja paista 200 asteessa noin 35 minuuttia.

Kypsyyden voi tarkistaa koputtamalla pohjaa: kypsä leipä kuulostaa ontolta.

\`\`\`
200 °C, 35 min, alataso
\`\`\``,
  },
];

const lms = await createLms();
const { db } = lms;
if (db.prepare("SELECT 1 FROM courses WHERE slug = ?").get(SLUG)) {
  console.log(`The course ${SLUG} exists already; it was left as it is.`);
} else {
  const course = db
    .prepare("INSERT INTO courses (slug, title, description, sku, published, sequential) VALUES (?, ?, ?, NULL, 1, 1)")
    .run(SLUG, "Leivonnan perusteet", "Vaalean hiivaleivän leipominen kolmessa oppitunnissa. Avoin kaikille kirjautuneille.");
  const insert = db.prepare("INSERT INTO lessons (course_id, position, title, body, free_preview) VALUES (?, ?, ?, ?, ?)");
  lessons.forEach((l, i) => insert.run(course.lastInsertRowid, i + 1, l.title, l.body, l.free_preview));
  console.log(`Created the course ${SLUG} with ${lessons.length} lessons.`);
}
const base = lms.config.baseUrl.replace(/\/+$/, "");
console.log(`Teachers sign in at ${base}/admin (owners: KAMUBASE_OWNER_EMAILS).`);
lms.close();
