-- The website assistant: what it knows and how it behaves (versions,
-- documents, crawled pages and their search index), what visitors asked
-- (conversations, unanswered questions, contact requests, clicks), the
-- saved test questions, and what it has cost.

-- A version is the assistant's settings (config, JSON; missing fields take
-- the defaults in src/assistant/config.ts) and its documents. One is live
-- (what visitors get), at most one is the draft being prepared, the rest
-- are old ones kept for rollback.
CREATE TABLE assistant_versions (
  id INTEGER PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('draft', 'live', 'old')),
  config TEXT NOT NULL DEFAULT '{}',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_by TEXT NOT NULL DEFAULT '',
  -- The last change to the draft's settings or documents: a test run older than this proves nothing.
  changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  published_at TEXT,
  published_by TEXT
);
CREATE UNIQUE INDEX assistant_versions_live ON assistant_versions (status) WHERE status = 'live';
CREATE UNIQUE INDEX assistant_versions_draft ON assistant_versions (status) WHERE status = 'draft';
-- Every instance starts with a live version: the defaults and no documents.
INSERT INTO assistant_versions (id, status, published_at) VALUES (1, 'live', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- A document the owner wrote or approved: prices, a FAQ, delivery terms.
-- Markdown. Belongs to one version (a draft starts as a copy of the live one's).
CREATE TABLE assistant_documents (
  id INTEGER PRIMARY KEY,
  version_id INTEGER NOT NULL REFERENCES assistant_versions(id) ON DELETE CASCADE,
  -- Its name within the version, e.g. hinnat or usein-kysytyt.
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  -- Where the visitor can read the same: shown as the answer's source link.
  source_url TEXT NOT NULL DEFAULT '',
  -- YYYY-MM-DD: after this day the document is no longer used in answers (a campaign price). NULL: no end.
  valid_until TEXT,
  -- The language it is written in (fi, en, sv); '' is the assistant's first content language.
  lang TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- NULL: its search index is to be built (at the next search).
  indexed_at TEXT,
  UNIQUE (version_id, slug)
);

-- A page of the business's website, fetched on a schedule and on demand
-- (the list is the live version's sources). Not versioned: a new price on
-- the site is in the answers after the next refresh. A failed refresh
-- keeps the last text that worked and records the error.
CREATE TABLE assistant_pages (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL DEFAULT '',
  -- SHA-256 of the body: an unchanged page is not indexed again.
  hash TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'ok', 'failed')),
  -- The last attempt's error, a short code such as HTTP_404 or NOT_HTML.
  error TEXT,
  fetched_at TEXT,
  -- The last successful fetch.
  ok_at TEXT,
  indexed_at TEXT
);

-- The search index: documents and pages cut into passages, and each
-- passage's words reduced to stems (src/assistant/search.ts), so that
-- "hinta" finds "hinnat".
CREATE TABLE assistant_chunks (
  id INTEGER PRIMARY KEY,
  document_id INTEGER REFERENCES assistant_documents(id) ON DELETE CASCADE,
  page_id INTEGER REFERENCES assistant_pages(id) ON DELETE CASCADE,
  heading TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  -- Number of indexed words, for ranking.
  words INTEGER NOT NULL,
  CHECK ((document_id IS NULL) <> (page_id IS NULL))
);
CREATE INDEX assistant_chunks_document ON assistant_chunks (document_id);
CREATE INDEX assistant_chunks_page ON assistant_chunks (page_id);
CREATE TABLE assistant_terms (
  term TEXT NOT NULL,
  chunk_id INTEGER NOT NULL REFERENCES assistant_chunks(id) ON DELETE CASCADE,
  -- How many times the stem is in the passage (its heading counts double).
  n INTEGER NOT NULL,
  PRIMARY KEY (term, chunk_id)
);
CREATE INDEX assistant_terms_chunk ON assistant_terms (chunk_id);

-- A visitor's chat: anonymous, known only by the random id the widget keeps
-- for the browser tab. Deleted with its messages after the retention period.
CREATE TABLE assistant_conversations (
  id TEXT PRIMARY KEY,
  version_id INTEGER NOT NULL,
  lang TEXT NOT NULL,
  -- The path of the page the chat started on.
  page TEXT NOT NULL DEFAULT '',
  -- 1: a preview of the draft by the owner or their agent, left out of the figures.
  preview INTEGER NOT NULL DEFAULT 0,
  -- The signed-in visitor, once a question of the chat was asked signed in (it may then hold
  -- their own records). Such a conversation is deleted with the account. NULL: anonymous.
  user_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX assistant_conversations_last ON assistant_conversations (last_at);
CREATE INDEX assistant_conversations_user ON assistant_conversations (user_id) WHERE user_id IS NOT NULL;

CREATE TABLE assistant_messages (
  id INTEGER PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('visitor', 'assistant')),
  body TEXT NOT NULL,
  -- Of an answer: answered (from content), unanswered (the content did not
  -- have it), declined (not the business's topic), handoff (a contact form
  -- was offered), fallback (a fixed text: a limit, the model unavailable,
  -- or an answer in the wrong language twice).
  outcome TEXT CHECK (outcome IN ('answered', 'unanswered', 'declined', 'handoff', 'fallback')),
  -- Why a fallback: LIMIT_MONTH, LIMIT_BUDGET, UNAVAILABLE, LANGUAGE, ERROR.
  reason TEXT,
  -- JSON: [{"title": "...", "url": "..."}], the sources shown under the answer.
  sources TEXT NOT NULL DEFAULT '[]',
  -- JSON: the ids of the actions shown.
  actions TEXT NOT NULL DEFAULT '[]',
  model TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  -- Millionths of the currency the prices are set in.
  cost_micros INTEGER NOT NULL DEFAULT 0,
  -- Milliseconds to the first shown text, and to the end.
  first_ms INTEGER,
  total_ms INTEGER,
  -- JSON: what the answer searched for and what each search found, in order:
  -- [{"query": "värjäys hinta", "found": ["Hinnat: Värjäys"]}]. Tells a poor
  -- answer's cause apart: the content lacks it, or the search missed it.
  searches TEXT NOT NULL DEFAULT '[]',
  -- JSON: the business's own tools the answer called (src/assistant/visitor.ts) with each
  -- result's code, never their data: [{"name": "my_bookings", "code": "OK"}].
  tools TEXT NOT NULL DEFAULT '[]',
  -- What the visitor said of the answer in the widget, if anything.
  feedback TEXT CHECK (feedback IN ('good', 'bad')),
  feedback_at TEXT,
  -- What the owner or their agent found when reading the answer: ok, or poor
  -- (wrong, incomplete, off in tone) with a note of what was wrong. NULL: not read yet.
  review TEXT CHECK (review IN ('ok', 'poor')),
  review_note TEXT,
  reviewed_at TEXT,
  reviewed_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX assistant_messages_conversation ON assistant_messages (conversation_id, id);
CREATE INDEX assistant_messages_outcome ON assistant_messages (outcome, id);
CREATE INDEX assistant_messages_review ON assistant_messages (review, id) WHERE role = 'assistant';

-- Questions the content could not answer: the main source of improvements.
-- The owner or their agent marks one resolved once the content covers it.
CREATE TABLE assistant_unanswered (
  id INTEGER PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES assistant_messages(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  lang TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  resolved_at TEXT,
  resolved_note TEXT
);
CREATE INDEX assistant_unanswered_open ON assistant_unanswered (resolved_at, id);
CREATE INDEX assistant_unanswered_message ON assistant_unanswered (message_id);

-- A message a visitor left for a person, sent only after they reviewed it.
CREATE TABLE assistant_contacts (
  id INTEGER PRIMARY KEY,
  conversation_id TEXT REFERENCES assistant_conversations(id) ON DELETE SET NULL,
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  page TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'handled')),
  -- When the notice went to the business's address; NULL if none is set or the mail failed.
  mailed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  handled_at TEXT
);
CREATE INDEX assistant_contacts_status ON assistant_contacts (status, id);
CREATE INDEX assistant_contacts_conversation ON assistant_contacts (conversation_id);

-- A change a tool wants to make to the signed-in visitor's own records
-- (src/assistant/visitor.ts), waiting for the visitor to confirm it with the
-- button in the chat. Nothing is changed before that. Good for 15 minutes, once.
CREATE TABLE assistant_pending (
  -- Random; what the widget's button sends back.
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  -- JSON: the tool's checked input.
  input TEXT NOT NULL,
  -- What the visitor was asked to confirm.
  text TEXT NOT NULL,
  lang TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- When it was confirmed (and run) or cancelled; NULL: waiting.
  done_at TEXT
);
CREATE INDEX assistant_pending_created ON assistant_pending (created_at);
CREATE INDEX assistant_pending_conversation ON assistant_pending (conversation_id);

-- A click on a button the assistant showed.
CREATE TABLE assistant_clicks (
  id INTEGER PRIMARY KEY,
  conversation_id TEXT REFERENCES assistant_conversations(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX assistant_clicks_created ON assistant_clicks (created_at);
CREATE INDEX assistant_clicks_conversation ON assistant_clicks (conversation_id);

-- What the model has used per calendar month (UTC), previews and test runs
-- included: the monthly limits count from here.
CREATE TABLE assistant_usage (
  month TEXT PRIMARY KEY,
  answers INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micros INTEGER NOT NULL DEFAULT 0
);

-- What the model cost in a day (the business's time zone), in millionths of
-- the prices' currency: one row for all visitors together (client '*') and
-- one per visitor, by a hash of their address. The daily budgets read it.
CREATE TABLE assistant_spend (
  day TEXT NOT NULL,
  client TEXT NOT NULL,
  cost_micros INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, client)
);

-- Saved questions with what a right answer has in it. They run against a
-- draft before it is published; a failing one blocks the publish.
CREATE TABLE assistant_tests (
  id INTEGER PRIMARY KEY,
  question TEXT NOT NULL,
  lang TEXT NOT NULL,
  -- answer: the content has it. no_answer: it does not, and the assistant must say so instead of guessing.
  expect TEXT NOT NULL DEFAULT 'answer' CHECK (expect IN ('answer', 'no_answer')),
  -- JSON arrays of strings: each must (or must not) be in the answer, compared without case and spacing.
  must_include TEXT NOT NULL DEFAULT '[]',
  must_not_include TEXT NOT NULL DEFAULT '[]',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- When the test was added or last changed: a run older than this did not include it as it is now.
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE assistant_test_runs (
  id INTEGER PRIMARY KEY,
  version_id INTEGER NOT NULL REFERENCES assistant_versions(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  passed INTEGER NOT NULL,
  failed INTEGER NOT NULL,
  -- JSON: [{"test": 3, "ok": false, "answer": "...", "outcome": "...", "problems": ["missing: 65 €"]}]
  results TEXT NOT NULL
);
CREATE INDEX assistant_test_runs_version ON assistant_test_runs (version_id, id);

-- The example for tools for signed-in visitors (src/assistant/example.ts):
-- made-up bookings, filled only by the test data. Replace with the app's own
-- records (in migrations/app/) when you write your own tools.
CREATE TABLE assistant_example_bookings (
  id INTEGER PRIMARY KEY,
  -- The user the booking belongs to: every query of a tool is bound to it.
  user_id TEXT NOT NULL,
  service TEXT NOT NULL,
  -- ISO time, UTC.
  starts_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'cancelled'))
);
CREATE INDEX assistant_example_bookings_user ON assistant_example_bookings (user_id, starts_at);
