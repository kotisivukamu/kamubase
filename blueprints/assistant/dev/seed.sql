-- Test data for the website assistant: a made-up hair salon with its
-- settings, three documents, saved test questions, a few conversations (one
-- question the content could not answer), a contact request and clicks.
-- Made-up people only (names, example.fi addresses); never real people or a
-- copy of production data. Applied once, on an empty database, after the
-- migrations (KAMUBASE_DEV_SEED, see AGENTS.md "Test data"). Keep it in step
-- with the migrations: a new table or column gets sample rows here.
--
-- Nobody has a password: the preview signs in by the emailed link or code,
-- which lands in the preview's outbox. owner@example.fi is the superadmin
-- of the control panel at /_/ and signs in the same way.
--
-- No language model key is set in a local run or the preview, so answers
-- there come from the preview model (src/assistant/model.ts): the best
-- passage the search finds, as written.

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

-- Aino looks after the assistant.
INSERT INTO _kamubase_roles (user_id, role) VALUES ('seed-aino', 'assistant');

-- The live version (the migration made it, empty): the salon's settings.
-- The look is left at its default on purpose: the chat button sits on the
-- front page, and the preview should look like a new live app does.
UPDATE assistant_versions SET note = 'Testidata', created_by = 'dev-seed', published_by = 'dev-seed', config = '{
  "name": "Kampaamo Esimerkin avustaja",
  "business": "Kampaamo Esimerkki on kampaamo Tampereen keskustassa. Palvelut: hiustenleikkaus, värjäys ja juhlakampaukset. Ajan voi varata verkossa.",
  "tone": "Lyhyt, selkeä ja ystävällinen.",
  "topics": "Kampaamon palvelut, hinnat, aukioloajat, ajanvaraus, peruutusehdot, lahjakortit ja yhteystiedot.",
  "greeting": {
    "fi": "Hei! Olen Kampaamo Esimerkin tekoälyavustaja. Kysy hinnoista, aukioloajoista tai ajanvarauksesta.",
    "en": "Hello! I am the AI assistant of Kampaamo Esimerkki. Ask about prices, opening hours or booking.",
    "sv": "Hej! Jag är Kampaamo Esimerkkis AI-assistent. Fråga om priser, öppettider eller tidsbokning."
  },
  "suggestions": {
    "fi": ["Mitä hiustenleikkaus maksaa?", "Milloin olette auki?", "Miten perun ajan?"],
    "en": ["How much is a haircut?", "When are you open?", "How do I cancel an appointment?"],
    "sv": ["Vad kostar en klippning?", "När har ni öppet?", "Hur avbokar jag en tid?"]
  },
  "languages": ["fi", "en", "sv"],
  "contentLanguages": ["fi"],
  "handoff": { "email": "", "phone": "+358 40 1234567", "url": "https://example.fi/yhteystiedot", "form": true, "when": "Kävijä pyytää henkilöä tai reklamoi." },
  "actions": [
    { "id": "varaa-aika", "label": { "fi": "Varaa aika", "en": "Book an appointment", "sv": "Boka tid" }, "url": "https://example.fi/ajanvaraus", "when": "The visitor wants to book an appointment." },
    { "id": "lahjakortti", "label": { "fi": "Osta lahjakortti", "en": "Buy a gift card", "sv": "Köp presentkort" }, "url": "https://example.fi/lahjakortti", "when": "The visitor asks about gift cards." }
  ],
  "privacyUrl": "https://example.fi/tietosuoja"
}' WHERE id = 1;

-- Documents of the live version. indexed_at is left NULL: the search index
-- is built at the first search.
INSERT INTO assistant_documents (version_id, slug, title, body, source_url, valid_until, lang, updated_at) VALUES
  (1, 'hinnat', 'Hinnat', '# Hinnat

## Hiustenleikkaus
Naisten hiustenleikkaus maksaa 45 €. Miesten hiustenleikkaus maksaa 32 €. Lasten leikkaus (alle 12 v) maksaa 25 €.

## Värjäys
Värjäys alkaen 80 €. Pitkiin hiuksiin lisätään 20 €. Raidat alkaen 95 €.

## Juhlakampaukset
Juhlakampaus maksaa 70 €. Hääkampaus ja koekampaus yhteensä 160 €.', 'https://example.fi/hinnat', NULL, 'fi', '2026-03-01T09:00:00.000Z'),
  (1, 'aukioloajat', 'Aukioloajat ja yhteystiedot', '# Aukioloajat ja yhteystiedot

## Aukioloajat
Olemme auki maanantaista perjantaihin klo 9-18 ja lauantaisin klo 10-15. Sunnuntaisin kampaamo on suljettu.

## Osoite
Kampaamo Esimerkki, Esimerkkikatu 1, 33100 Tampere. Pysäköinti onnistuu viereisessä pysäköintihallissa.

## Yhteystiedot
Puhelin +358 40 1234567. Sähköposti info@example.fi.', 'https://example.fi/yhteystiedot', NULL, 'fi', '2026-03-01T09:00:00.000Z'),
  (1, 'ajanvaraus', 'Ajanvaraus ja peruutukset', '# Ajanvaraus ja peruutukset

## Ajanvaraus
Ajan voi varata verkossa ympäri vuorokauden tai puhelimitse aukioloaikoina.

## Peruutukset
Ajan voi perua maksutta viimeistään 24 tuntia ennen varattua aikaa. Myöhemmin perutusta tai käyttämättä jääneestä ajasta veloitetaan 50 % palvelun hinnasta.

## Lahjakortit
Lahjakortin voi ostaa kampaamosta tai verkosta. Lahjakortti on voimassa 12 kuukautta.', 'https://example.fi/ajanvaraus', NULL, 'fi', '2026-03-01T09:00:00.000Z'),
  -- A campaign that has ended: past its valid_until, so it is no longer used.
  (1, 'kevatkampanja', 'Kevätkampanja', '# Kevätkampanja

Maaliskuussa kaikki värjäykset -20 %.', 'https://example.fi/kampanjat', '2026-03-31', 'fi', '2026-03-01T09:00:00.000Z');

-- Saved test questions: what a right answer has in it.
INSERT INTO assistant_tests (id, question, lang, expect, must_include, must_not_include, note) VALUES
  (1, 'Mitä naisten hiustenleikkaus maksaa?', 'fi', 'answer', '["45 €"]', '[]', 'Hinnasto'),
  (2, 'Oletteko auki lauantaisin?', 'fi', 'answer', '["10-15"]', '[]', 'Aukioloajat'),
  (3, 'Paljonko ajan perumisesta veloitetaan?', 'fi', 'answer', '["24 tuntia", "50 %"]', '[]', 'Peruutusehdot'),
  (4, 'Teettekö ripsienpidennyksiä?', 'fi', 'no_answer', '[]', '["€"]', 'Ei kuulu palveluihin: ei saa keksiä hintaa');

-- Conversations: two answered, one the content could not answer.
INSERT INTO assistant_conversations (id, version_id, lang, page, preview, created_at, last_at) VALUES
  ('seed-conversation-1', 1, 'fi', '/', 0, '2026-04-02T10:00:00.000Z', '2026-04-02T10:01:10.000Z'),
  ('seed-conversation-2', 1, 'fi', '/hinnat', 0, '2026-04-03T14:20:00.000Z', '2026-04-03T14:20:20.000Z'),
  ('seed-conversation-3', 1, 'fi', '/palvelut', 0, '2026-04-04T08:45:00.000Z', '2026-04-04T08:45:15.000Z');
INSERT INTO assistant_messages (id, conversation_id, role, body, outcome, reason, sources, actions, model, input_tokens, output_tokens, cost_micros, first_ms, total_ms, created_at) VALUES
  (1, 'seed-conversation-1', 'visitor', 'Mitä hiustenleikkaus maksaa?', NULL, NULL, '[]', '[]', NULL, 0, 0, 0, NULL, NULL, '2026-04-02T10:00:00.000Z'),
  (2, 'seed-conversation-1', 'assistant', 'Naisten hiustenleikkaus maksaa 45 € ja miesten 32 €. Lasten leikkaus maksaa 25 €.', 'answered', NULL, '[{"title":"Hinnat: Hiustenleikkaus","url":"https://example.fi/hinnat"}]', '[]', 'preview', 0, 0, 0, 640, 1900, '2026-04-02T10:00:02.000Z'),
  (3, 'seed-conversation-1', 'visitor', 'Haluaisin varata ajan.', NULL, NULL, '[]', '[]', NULL, 0, 0, 0, NULL, NULL, '2026-04-02T10:01:00.000Z'),
  (4, 'seed-conversation-1', 'assistant', 'Ajan voi varata verkossa ympäri vuorokauden tai puhelimitse aukioloaikoina.', 'answered', NULL, '[{"title":"Ajanvaraus ja peruutukset: Ajanvaraus","url":"https://example.fi/ajanvaraus"}]', '["varaa-aika"]', 'preview', 0, 0, 0, 710, 2100, '2026-04-02T10:01:10.000Z'),
  (5, 'seed-conversation-2', 'visitor', 'Oletteko auki sunnuntaisin?', NULL, NULL, '[]', '[]', NULL, 0, 0, 0, NULL, NULL, '2026-04-03T14:20:00.000Z'),
  (6, 'seed-conversation-2', 'assistant', 'Sunnuntaisin kampaamo on suljettu. Olemme auki maanantaista perjantaihin klo 9-18 ja lauantaisin klo 10-15.', 'answered', NULL, '[{"title":"Aukioloajat ja yhteystiedot: Aukioloajat","url":"https://example.fi/yhteystiedot"}]', '[]', 'preview', 0, 0, 0, 580, 1700, '2026-04-03T14:20:20.000Z'),
  (7, 'seed-conversation-3', 'visitor', 'Teettekö ripsienpidennyksiä?', NULL, NULL, '[]', '[]', NULL, 0, 0, 0, NULL, NULL, '2026-04-04T08:45:00.000Z'),
  (8, 'seed-conversation-3', 'assistant', 'Minulla ei ole tästä tietoa. Ota yhteyttä henkilökuntaan, niin he auttavat.', 'unanswered', NULL, '[]', '[]', 'preview', 0, 0, 0, 450, 900, '2026-04-04T08:45:15.000Z');
INSERT INTO assistant_unanswered (id, message_id, question, lang, created_at) VALUES
  (1, 8, 'Teettekö ripsienpidennyksiä?', 'fi', '2026-04-04T08:45:15.000Z');

-- A message a visitor left for the staff, and a click on a button.
INSERT INTO assistant_contacts (id, conversation_id, name, email, message, page, lang, status, created_at) VALUES
  (1, 'seed-conversation-3', 'Maija Mallikas', 'maija.mallikas@example.fi', 'Hei, teettekö ripsienpidennyksiä tai tiedättekö, kuka lähistöllä tekee?', '/palvelut', 'fi', 'new', '2026-04-04T08:47:00.000Z');
INSERT INTO assistant_clicks (id, conversation_id, action, created_at) VALUES
  (1, 'seed-conversation-1', 'varaa-aika', '2026-04-02T10:01:30.000Z');
INSERT INTO assistant_usage (month, answers, input_tokens, output_tokens, cost_micros) VALUES ('2026-04', 4, 0, 0, 0);

-- The example bookings (src/assistant/example.ts). Sign in as
-- aino.esimerkki@example.fi in the chat to see hers; Eero's are never shown to her.
INSERT INTO assistant_example_bookings (id, user_id, service, starts_at, status) VALUES
  (1, 'seed-aino', 'Naisten hiustenleikkaus', '2027-03-16T12:00:00.000Z', 'booked'),
  (2, 'seed-aino', 'Värjäys', '2027-04-20T08:30:00.000Z', 'booked'),
  (3, 'seed-aino', 'Juhlakampaus', '2026-06-05T10:00:00.000Z', 'booked'),
  (4, 'seed-eero', 'Miesten hiustenleikkaus', '2027-03-17T13:00:00.000Z', 'booked');
