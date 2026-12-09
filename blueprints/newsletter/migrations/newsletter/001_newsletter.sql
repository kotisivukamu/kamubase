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
  -- The unsubscribe token (A6): in every campaign mail (the footer link
  -- /u/<token> and the List-Unsubscribe one-click URL). Random, never
  -- derived from the address. It never confirms or resubscribes anyone.
  token TEXT NOT NULL UNIQUE,
  -- How the address came in: form (double opt-in), import or admin (the owner vouches for consent).
  source TEXT NOT NULL CHECK (source IN ('form', 'import', 'admin')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  -- Proof of consent for form sign-ups: when the confirmation was opened.
  confirmed_at TEXT,
  -- The last confirmation mail, to throttle the public form.
  confirm_sent_at TEXT,
  -- Evidence of the consent behind a subscription, kept only while the
  -- address is on the list (erasure deletes the row with it):
  --   signup_page: where the form was (origin and path of the page that sent it; never its query)
  --   signup_ip:   the address that sent the form (as the library trusts it: Fly's proxy header)
  --   confirm_ip:  the address that confirmed (confirmed_at is when)
  --   added_by:    for an import or an editor's addition, the editor who vouched for consent
  signup_page TEXT,
  signup_ip TEXT,
  confirm_ip TEXT,
  added_by TEXT,
  -- The last bounce or complaint the mail service reported for the address:
  -- 'bounce:permanent', 'bounce:transient', 'bounce:undetermined' or 'complaint'.
  -- A soft bounce does not change the status; it is shown to the editors.
  delivery_event TEXT,
  delivery_event_at TEXT,
  -- Confirms the sign-up: made fresh for each confirmation mail, accepted
  -- only while the address is pending or unsubscribed and the mail is under
  -- 30 days old, and cleared once used.
  confirm_token TEXT
);
CREATE INDEX subscribers_status ON subscribers (status, id);
CREATE UNIQUE INDEX subscribers_confirm_token ON subscribers (confirm_token) WHERE confirm_token IS NOT NULL;
-- The public form's housekeeping without full scans (A4): forgetting old
-- pending sign-ups, and counting the last hour's confirmation mails.
CREATE INDEX subscribers_status_created ON subscribers (status, created_at);
CREATE INDEX subscribers_confirm_sent ON subscribers (confirm_sent_at);

-- An erased subscriber leaves only this: a salted SHA-256 of the address
-- (salt in settings.erase_salt, per instance), so an import can never add the
-- address again. The person may still subscribe themselves through the form's
-- double opt-in; confirming removes the tombstone.
CREATE TABLE erased_addresses (
  hash TEXT PRIMARY KEY,
  erased_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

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
  events_cursor INTEGER NOT NULL DEFAULT 0,
  erase_salt TEXT NOT NULL DEFAULT '',
  -- Confirmation mails the instance-wide backstop refused (A5): when last,
  -- and how many since the count started again (after a quiet week). The
  -- editors see it on the subscribers page.
  confirms_refused_at TEXT,
  confirms_refused INTEGER NOT NULL DEFAULT 0
);

-- How this newsletter sends: through the customer's own sending account
-- (SMTP or Amazon SES), or the platform's mail service. One row (the app
-- inserts it at boot). The credentials are not here: they are secrets in
-- the instance's store (SMTP_PASSWORD; SES_ACCESS_KEY_ID and
-- SES_SECRET_ACCESS_KEY), set from the Kotisivukamu dashboard.
CREATE TABLE sending (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- '' (not chosen yet), smtp, ses, or platform (the Kamu mail service, only
  -- where it accepts bulk mail for this sender).
  transport TEXT NOT NULL DEFAULT '' CHECK (transport IN ('', 'smtp', 'ses', 'platform')),
  -- The From address, on the customer's own domain (smtp and ses).
  from_address TEXT NOT NULL DEFAULT '',
  smtp_host TEXT NOT NULL DEFAULT '',
  smtp_port INTEGER NOT NULL DEFAULT 587,
  smtp_security TEXT NOT NULL DEFAULT 'starttls' CHECK (smtp_security IN ('starttls', 'tls')),
  smtp_username TEXT NOT NULL DEFAULT '',
  ses_region TEXT NOT NULL DEFAULT '',
  -- The SNS topic whose bounce and complaint notifications are accepted at /hooks/ses.
  ses_topic_arn TEXT NOT NULL DEFAULT '',
  -- Throttling: messages per second, and messages per connection (a batch).
  per_second REAL NOT NULL DEFAULT 10 CHECK (per_second > 0 AND per_second <= 100),
  per_batch INTEGER NOT NULL DEFAULT 100 CHECK (per_batch BETWEEN 1 AND 1000),
  -- The last successful test: the fingerprint of the configuration it
  -- proved (settings, From, when each secret changed). Campaigns go out only
  -- while the current configuration has this fingerprint.
  tested_fingerprint TEXT,
  tested_at TEXT,
  tested_to TEXT,
  -- The last failed test, with the provider's own words (secrets removed).
  test_error TEXT,
  test_error_at TEXT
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
-- 'queued' until it goes out. SMTP has no idempotency key, so a send is
-- recorded 'sending' right before the message is committed (the final "."
-- of DATA, or the SES request), and 'sent' once the server accepted it. A
-- row still 'sending' when the instance comes back is 'uncertain' and is
-- never sent again: at most once per recipient. 'skipped': unsubscribed (or
-- bounced) after sending started, or suppressed by the mail service.
-- 'failed': the server refused this recipient for good (reply says why).
CREATE TABLE campaign_sends (
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  subscriber_id INTEGER NOT NULL REFERENCES subscribers(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'skipped', 'uncertain', 'failed')),
  sent_at TEXT,
  -- What the mail service answered: its message id, and 'queued' or
  -- 'suppressed' (the service refused the address: it bounced or
  -- complained before).
  message_id TEXT,
  result TEXT,
  -- The server's reply (or the reason) for a sent, failed or uncertain row.
  reply TEXT,
  PRIMARY KEY (campaign_id, subscriber_id)
);
CREATE INDEX campaign_sends_queue ON campaign_sends (campaign_id, status);
