CREATE TABLE comments (
  id INTEGER PRIMARY KEY,
  -- Path of the page the comment is on, e.g. /blogi/eka-kirjoitus
  page TEXT NOT NULL,
  parent_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  -- pending: waits for a moderator. visible: shown to everyone. hidden: removed by a moderator.
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'visible', 'hidden')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX comments_page ON comments (page, id);
CREATE INDEX comments_user ON comments (user_id, created_at);
