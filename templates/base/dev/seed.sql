-- Test data for the empty app: a few people to sign in as.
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

-- This app declares no roles yet. When it does, give Aino one here:
-- INSERT INTO _kamubase_roles (user_id, role) VALUES ('seed-aino', 'staff');
