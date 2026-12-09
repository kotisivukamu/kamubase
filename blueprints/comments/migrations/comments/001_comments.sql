CREATE TABLE comments (
  id INTEGER PRIMARY KEY,
  -- Path of the page the comment is on, e.g. /blogi/eka-kirjoitus
  page TEXT NOT NULL,
  parent_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  -- pending: waits for a moderator. visible: shown to everyone. hidden: removed by a moderator.
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'visible', 'hidden')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  -- Why a comment waits for a moderator: 'first' (the commenter has no
  -- approved comment yet) or 'link' (it has a link in it; those always
  -- wait). NULL for visible ones.
  held_reason TEXT CHECK (held_reason IN ('first', 'link')),
  -- A comment its author or a moderator deletes while others have replied
  -- to it stays as a placeholder ("deleted"), so the replies stay:
  -- deleted_at is set and the body emptied. A comment without replies is
  -- deleted outright, and a placeholder goes when its last reply does.
  deleted_at TEXT
);
CREATE INDEX comments_page ON comments (page, id);
CREATE INDEX comments_user ON comments (user_id, created_at);
CREATE INDEX comments_status ON comments (status, id);
-- The widget reads a page thread by thread (each first comment, then its
-- replies), a page of rows at a time.
CREATE INDEX comments_thread ON comments (page, coalesce(parent_id, id), id);
CREATE INDEX comments_parent ON comments (parent_id);

-- The moderators' "comments are waiting" mail, digest-friendly: at most one
-- per window (see kamutalk's notifyEveryMinutes), naming the comments since
-- the last one. One row, which the app reads and updates.
CREATE TABLE moderation_notices (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_sent_at TEXT,
  -- The newest comment the last mail covered.
  last_comment_id INTEGER NOT NULL DEFAULT 0
);
INSERT INTO moderation_notices (id) VALUES (1);
