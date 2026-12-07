-- One list per instance. An address is one row for good: unsubscribing,
-- a hard bounce or a complaint changes its status and keeps the row, so an
-- import can never bring it back.
CREATE TABLE subscribers (
  id INTEGER PRIMARY KEY,
  -- Lowercased on the way in.
  email TEXT NOT NULL UNIQUE,
  -- pending: asked on the form, has not opened the confirmation yet.
  -- subscribed: gets campaigns. unsubscribed: asked to stop.
  -- bounced / complained: the mail service reported a hard bounce or a spam complaint.
  status TEXT NOT NULL CHECK (status IN ('pending', 'subscribed', 'unsubscribed', 'bounced', 'complained')),
  -- In every link to this subscriber (confirm, unsubscribe). Random, never derived from the address.
  token TEXT NOT NULL UNIQUE,
  -- How the address came in: form (double opt-in), import or admin (the owner vouches for consent).
  source TEXT NOT NULL CHECK (source IN ('form', 'import', 'admin')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  -- Proof of consent for form sign-ups: when the confirmation was opened.
  confirmed_at TEXT,
  -- The last confirmation mail, to throttle the public form.
  confirm_sent_at TEXT
);
CREATE INDEX subscribers_status ON subscribers (status, id);

-- The sender's settings. One row (the app inserts it at boot). footer_identity (who sends, with a postal
-- address) is required before the first campaign goes out.
CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  from_name TEXT NOT NULL DEFAULT '',
  reply_to TEXT NOT NULL DEFAULT '',
  footer_identity TEXT NOT NULL DEFAULT '',
  confirm_subject TEXT NOT NULL DEFAULT '',
  confirm_text TEXT NOT NULL DEFAULT '',
  -- Cursor into the mail service's bounce and complaint events.
  events_cursor INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE campaigns (
  id INTEGER PRIMARY KEY,
  subject TEXT NOT NULL DEFAULT '',
  -- The email editor's document (JSON). The source of truth while a draft.
  document TEXT NOT NULL,
  -- draft: being edited. sending: recipients fixed, going out. sent: every recipient done.
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sending', 'sent')),
  -- Rendered when sending starts and never again, so a resumed send mails the same thing.
  html TEXT,
  text TEXT,
  -- Random, set when sending starts: the idempotency keys are
  -- news-<send_key>-<subscriber id>. The mail service keeps keys per sender
  -- for good, so a key built from the row id alone would make a campaign of
  -- a rebuilt database (ids start over) a silent no-op.
  send_key TEXT UNIQUE,
  -- Why sending stopped (the mail service refused, the sender is paused); cleared on resume.
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  started_at TEXT,
  sent_at TEXT
);

-- One row per recipient of a campaign, made when sending starts. A row is
-- 'queued' until the mail service has accepted its message; the
-- idempotency key (campaign and subscriber) makes a resend after a crash
-- between the two a no-op at the service.
CREATE TABLE campaign_sends (
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  subscriber_id INTEGER NOT NULL REFERENCES subscribers(id) ON DELETE CASCADE,
  -- skipped: unsubscribed (or bounced) after sending started.
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'skipped')),
  sent_at TEXT,
  PRIMARY KEY (campaign_id, subscriber_id)
);
CREATE INDEX campaign_sends_queue ON campaign_sends (campaign_id, status);
