-- Why a comment waits for a moderator: 'first' (the commenter has no approved
-- comment yet) or 'link' (it has a link in it; those always wait). NULL for
-- comments made before this column, and for visible ones.
ALTER TABLE comments ADD COLUMN held_reason TEXT CHECK (held_reason IN ('first', 'link'));
CREATE INDEX comments_status ON comments (status, id);

-- The staff's "comments are waiting" mail, digest-friendly: at most one per
-- window (see kamutalk's notifyEveryMinutes), naming the comments since the
-- last one. One row.
CREATE TABLE moderation_notices (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_sent_at TEXT,
  -- The newest comment the last mail covered.
  last_comment_id INTEGER NOT NULL DEFAULT 0
);
-- Comments that waited before this existed are not news: start after them.
INSERT INTO moderation_notices (id, last_comment_id) SELECT 1, coalesce(max(id), 0) FROM comments;
