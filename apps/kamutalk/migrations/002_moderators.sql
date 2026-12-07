CREATE TABLE moderators (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
-- One-time moderator invites. Only the hash of a code is kept.
CREATE TABLE _moderator_invites (
  code_hash TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL
);
