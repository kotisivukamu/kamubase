-- Test data for the comment sections: a moderator, commenters, threads on two pages.
-- Made-up people only (names, example.fi addresses); never real people or a
-- copy of production data. Applied once, on an empty database, after the
-- migrations (KAMUBASE_DEV_SEED, see AGENTS.md "Test data"). Keep it in step
-- with the migrations: a new table or column gets sample rows here.
--
-- Nobody has a password: the preview signs in by the emailed link or code,
-- which lands in the preview's outbox. owner@example.fi is the superadmin
-- of the control panel at /_/ and signs in the same way.

INSERT OR IGNORE INTO _kamubase_superadmins (email, source, invited_by) VALUES ('owner@example.fi', 'invite', 'dev-seed');

-- Users (Better Auth's table; verified, so that roles count).
INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES
  ('seed-aino', 'Aino Esimerkki', 'aino.esimerkki@example.fi', 1, '2026-01-10T09:00:00.000Z', '2026-01-10T09:00:00.000Z'),
  ('seed-eero', 'Eero Testinen', 'eero.testinen@example.fi', 1, '2026-01-11T09:00:00.000Z', '2026-01-11T09:00:00.000Z'),
  ('seed-maija', 'Maija Mallikas', 'maija.mallikas@example.fi', 1, '2026-01-12T09:00:00.000Z', '2026-01-12T09:00:00.000Z'),
  ('seed-ville', 'Ville Näyte', 'ville.nayte@example.fi', 1, '2026-01-13T09:00:00.000Z', '2026-01-13T09:00:00.000Z'),
  ('seed-helmi', 'Helmi Koe', 'helmi.koe@example.fi', 1, '2026-01-14T09:00:00.000Z', '2026-01-14T09:00:00.000Z');
INSERT INTO _kamubase_user_state (user_id, lang) VALUES
  ('seed-aino', 'fi'),
  ('seed-eero', 'fi'),
  ('seed-maija', 'fi'),
  ('seed-ville', 'fi'),
  ('seed-helmi', 'en');

-- Aino holds the role moderator.
INSERT INTO _kamubase_roles (user_id, role) VALUES ('seed-aino', 'moderator');

-- Page /blogi/ensimmainen-kirjoitus: two threads, replies, one comment held
-- for a link, one hidden by a moderator.
INSERT INTO comments (id, page, parent_id, user_id, body, status, created_at, held_reason) VALUES
  (1, '/blogi/ensimmainen-kirjoitus', NULL, 'seed-eero', 'Hyvä kirjoitus, kiitos! Tämä selvensi paljon.', 'visible', '2026-02-01T10:00:00Z', NULL),
  (2, '/blogi/ensimmainen-kirjoitus', 1, 'seed-aino', 'Kiitos palautteesta, Eero. Lisää on tulossa.', 'visible', '2026-02-01T11:30:00Z', NULL),
  (3, '/blogi/ensimmainen-kirjoitus', 1, 'seed-maija', 'Samaa mieltä. Toivottavasti seuraava osa tulee pian.', 'visible', '2026-02-02T08:15:00Z', NULL),
  (4, '/blogi/ensimmainen-kirjoitus', NULL, 'seed-ville', 'Katso myös https://example.fi/tarjous, siellä on hyvä vertailu.', 'pending', '2026-02-03T14:00:00Z', 'link'),
  (5, '/blogi/ensimmainen-kirjoitus', NULL, 'seed-maija', 'Tämä viesti on poistettu ylläpidon toimesta (testi).', 'hidden', '2026-02-03T15:45:00Z', NULL);
-- Page /blogi/kevaan-tarjous: a thread, and a first comment waiting.
INSERT INTO comments (id, page, parent_id, user_id, body, status, created_at, held_reason) VALUES
  (6, '/blogi/kevaan-tarjous', NULL, 'seed-maija', 'Onko tarjous voimassa myös verkkokaupassa?', 'visible', '2026-03-05T09:20:00Z', NULL),
  (7, '/blogi/kevaan-tarjous', 6, 'seed-aino', 'On, koodi löytyy kassalta.', 'visible', '2026-03-05T10:05:00Z', NULL),
  (8, '/blogi/kevaan-tarjous', NULL, 'seed-ville', 'Ensimmäinen kommenttini: kiva sivusto!', 'pending', '2026-03-06T18:40:00Z', 'first');
