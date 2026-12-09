-- A superadmin's agent sends a campaign in two steps (the campaign_send_prepare
-- and campaign_send tools): prepare shows what would go out and hands out a
-- one-time confirmation token, bound to the campaign, the superadmin and the
-- campaign's content and recipients as they were then. Only the token's
-- SHA-256 is kept. A send uses it up; it lasts minutes.
CREATE TABLE send_confirmations (
  token_hash TEXT PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  superadmin TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  recipients_hash TEXT NOT NULL,
  recipients INTEGER NOT NULL,
  expires_at TEXT NOT NULL
);
