-- Campaigns go out through the customer's own sending account (SMTP or
-- Amazon SES), not the platform's mail service by default.

-- How this newsletter sends. One row (the app inserts it at boot). The
-- credentials are not here: they are secrets in the instance's store
-- (SMTP_PASSWORD; SES_ACCESS_KEY_ID and SES_SECRET_ACCESS_KEY), set from
-- the Kotisivukamu dashboard.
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

-- Each recipient's send gets the states an SMTP send needs. SMTP has no
-- idempotency key, so a send is recorded 'sending' right before the
-- message is committed (the final "." of DATA, or the SES request), and
-- 'sent' once the server accepted it. A row still 'sending' when the
-- instance comes back is 'uncertain' and is never sent again: at most once
-- per recipient. 'failed': the server refused this recipient for good
-- (reply says why).
CREATE TABLE campaign_sends_v2 (
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  subscriber_id INTEGER NOT NULL REFERENCES subscribers(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'skipped', 'uncertain', 'failed')),
  sent_at TEXT,
  message_id TEXT,
  result TEXT,
  -- The server's reply (or the reason) for a sent, failed or uncertain row.
  reply TEXT,
  PRIMARY KEY (campaign_id, subscriber_id)
);
INSERT INTO campaign_sends_v2 (campaign_id, subscriber_id, status, sent_at, message_id, result)
  SELECT campaign_id, subscriber_id, status, sent_at, message_id, result FROM campaign_sends;
DROP TABLE campaign_sends;
ALTER TABLE campaign_sends_v2 RENAME TO campaign_sends;
CREATE INDEX campaign_sends_queue ON campaign_sends (campaign_id, status);

