-- A comment its author or a moderator deletes while others have replied to
-- it stays as a placeholder ("deleted"), so the replies stay: deleted_at is
-- set and the body emptied. A comment without replies is deleted outright,
-- and a placeholder goes when its last reply does.
ALTER TABLE comments ADD COLUMN deleted_at TEXT;

-- The widget reads a page thread by thread (each first comment, then its
-- replies), a page of rows at a time.
CREATE INDEX comments_thread ON comments (page, coalesce(parent_id, id), id);
CREATE INDEX comments_parent ON comments (parent_id);
