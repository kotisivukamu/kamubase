-- Test data for the courses: a teacher, two courses, lessons, enrolled students.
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

-- Aino holds the role teacher.
INSERT INTO _kamubase_roles (user_id, role) VALUES ('seed-aino', 'teacher');

INSERT INTO courses (id, slug, title, description, published, sequential, restricted, created_at) VALUES
  (1, 'johdatus-verkkosivuihin', 'Johdatus verkkosivuihin', 'Kolme lyhyttä oppituntia oman sivuston aloittamiseen.', 1, 1, 1, '2026-02-01T09:00:00Z'),
  (2, 'sisaltoa-hakukoneille', 'Sisältöä hakukoneille', 'Luonnos: kurssi on vielä työn alla.', 0, 0, 0, '2026-03-01T09:00:00Z');

INSERT INTO lessons (id, course_id, position, title, body, free_preview, created_at) VALUES
  (1, 1, 1, 'Mihin sivusto tarvitaan', 'Aloitetaan siitä, kenelle sivusto tehdään ja mitä sen pitää kertoa.', 1, '2026-02-01T09:10:00Z'),
  (2, 1, 2, 'Sivun rakenne', 'Otsikko, ingressi ja yksi selkeä toimintakehote riittävät pitkälle.', 0, '2026-02-01T09:20:00Z'),
  (3, 1, 3, 'Julkaisu ja seuranta', 'Kun sivu on valmis, se julkaistaan ja kävijämääriä seurataan.', 0, '2026-02-01T09:30:00Z'),
  (4, 2, 1, 'Hakusanat', 'Luonnos.', 0, '2026-03-01T09:10:00Z');

-- Students: Eero and Maija invited by Aino, Ville bought the course (order ORD-1001).
-- Helmi has no enrolment, so the course is closed to her.
INSERT INTO enrollments (course_id, email, source, order_id, notified_at, created_at, invited_by) VALUES
  (1, 'eero.testinen@example.fi', 'manual', NULL, '2026-02-02T10:00:00Z', '2026-02-02T10:00:00Z', 'aino.esimerkki@example.fi'),
  (1, 'maija.mallikas@example.fi', 'manual', NULL, '2026-02-03T10:00:00Z', '2026-02-03T10:00:00Z', 'aino.esimerkki@example.fi'),
  (1, 'ville.nayte@example.fi', 'order', 'ORD-1001', '2026-02-10T12:00:00Z', '2026-02-10T12:00:00Z', NULL);

INSERT INTO progress (user_id, lesson_id, completed_at) VALUES
  ('seed-eero', 1, '2026-02-02T11:00:00Z'),
  ('seed-eero', 2, '2026-02-04T16:30:00Z'),
  ('seed-maija', 1, '2026-02-05T08:00:00Z');
