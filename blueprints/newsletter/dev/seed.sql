-- Test data for the newsletter: an editor, subscribers in fi and en, a sent and a draft campaign.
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

-- Aino holds the role editor.
INSERT INTO _kamubase_roles (user_id, role) VALUES ('seed-aino', 'editor');

-- The sender's settings (the app inserted the rows at boot).
UPDATE settings SET from_name = 'Esimerkki Oy', reply_to = 'info@example.fi', footer_identity = 'Esimerkki Oy, Esimerkkikatu 1, 00100 Helsinki' WHERE id = 1;

INSERT INTO subscribers (id, email, status, token, source, created_at, updated_at, confirmed_at, lang) VALUES
  (1, 'eero.testinen@example.fi', 'subscribed', 'seed-token-eero', 'form', '2026-01-15T10:00:00Z', '2026-01-15T10:05:00Z', '2026-01-15T10:05:00Z', 'fi'),
  (2, 'maija.mallikas@example.fi', 'subscribed', 'seed-token-maija', 'form', '2026-01-20T12:00:00Z', '2026-01-20T12:02:00Z', '2026-01-20T12:02:00Z', 'fi'),
  (3, 'helmi.koe@example.fi', 'subscribed', 'seed-token-helmi', 'form', '2026-02-01T08:00:00Z', '2026-02-01T08:03:00Z', '2026-02-01T08:03:00Z', 'en'),
  (4, 'john.sample@example.fi', 'subscribed', 'seed-token-john', 'import', '2026-02-05T09:00:00Z', '2026-02-05T09:00:00Z', NULL, 'en'),
  (5, 'ville.nayte@example.fi', 'pending', 'seed-token-ville', 'form', '2026-03-01T15:00:00Z', '2026-03-01T15:00:00Z', NULL, 'fi'),
  (6, 'vanha.tilaaja@example.fi', 'unsubscribed', 'seed-token-vanha', 'form', '2025-12-01T10:00:00Z', '2026-01-10T10:00:00Z', '2025-12-01T10:05:00Z', 'fi');

-- Campaigns: one sent to the subscribers of the time, one draft.
INSERT INTO campaigns (id, subject, document, status, html, text, send_key, created_at, updated_at, started_at, sent_at, lang) VALUES
  (1, 'Kevään uutiskirje', '{"root": {"type": "EmailLayout", "data": {"backdropColor": "#F5F5F5", "canvasColor": "#FFFFFF", "textColor": "#262626", "fontFamily": "MODERN_SANS", "subject": "Kevään uutiskirje", "childrenIds": ["heading", "text", "button", "signature"]}}, "heading": {"type": "Heading", "data": {"props": {"text": "Kevät tulee", "level": "h2"}, "style": {"padding": {"top": 16, "bottom": 16, "left": 24, "right": 24}}}}, "text": {"type": "Text", "data": {"props": {"text": "Tässä kuulumisia: uusi kurssi, uusia **tarjouksia** ja vinkkejä sivuston hoitoon.", "markdown": true}, "style": {"padding": {"top": 16, "bottom": 16, "left": 24, "right": 24}, "fontWeight": "normal"}}}, "button": {"type": "Button", "data": {"props": {"text": "Lue lisää", "url": "https://example.fi/", "buttonBackgroundColor": "#0F766E", "buttonTextColor": "#FFFFFF"}, "style": {"padding": {"top": 16, "bottom": 16, "left": 24, "right": 24}}}}, "signature": {"type": "Signature", "data": {"props": {"greeting": "Terveisin", "company": "Esimerkki Oy", "website": "https://example.fi/", "layout": "horizontal"}, "style": {"padding": {"top": 16, "bottom": 16, "left": 24, "right": 24}}}}}', 'sent', '<p>Kevät tulee</p>', 'Kevät tulee', 'seed-send-key-1', '2026-02-10T09:00:00Z', '2026-02-10T10:00:00Z', '2026-02-10T09:55:00Z', '2026-02-10T10:00:00Z', NULL),
  (2, 'Tervetuloa tilaajaksi', '{"root": {"type": "EmailLayout", "data": {"backdropColor": "#F5F5F5", "canvasColor": "#FFFFFF", "textColor": "#262626", "fontFamily": "MODERN_SANS", "subject": "Tervetuloa tilaajaksi", "childrenIds": ["heading", "text", "button", "signature"]}}, "heading": {"type": "Heading", "data": {"props": {"text": "Kiitos tilauksesta", "level": "h2"}, "style": {"padding": {"top": 16, "bottom": 16, "left": 24, "right": 24}}}}, "text": {"type": "Text", "data": {"props": {"text": "Tämä on **luonnos** seuraavaan kirjeeseen.", "markdown": true}, "style": {"padding": {"top": 16, "bottom": 16, "left": 24, "right": 24}, "fontWeight": "normal"}}}, "button": {"type": "Button", "data": {"props": {"text": "Katso sivusto", "url": "https://example.fi/", "buttonBackgroundColor": "#0F766E", "buttonTextColor": "#FFFFFF"}, "style": {"padding": {"top": 16, "bottom": 16, "left": 24, "right": 24}}}}, "signature": {"type": "Signature", "data": {"props": {"greeting": "Terveisin", "company": "Esimerkki Oy", "website": "https://example.fi/", "layout": "horizontal"}, "style": {"padding": {"top": 16, "bottom": 16, "left": 24, "right": 24}}}}}', 'draft', NULL, NULL, NULL, '2026-03-02T09:00:00Z', '2026-03-02T09:30:00Z', NULL, NULL, NULL);
INSERT INTO campaign_sends (campaign_id, subscriber_id, status, sent_at, result) VALUES
  (1, 1, 'sent', '2026-02-10T10:00:00Z', 'queued'),
  (1, 2, 'sent', '2026-02-10T10:00:00Z', 'queued'),
  (1, 3, 'sent', '2026-02-10T10:00:00Z', 'queued');
