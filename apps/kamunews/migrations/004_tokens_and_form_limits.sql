-- One token per purpose (A6). `token` is the unsubscribe token from now on:
-- it is in every campaign mail (the footer link /u/<token> and the
-- List-Unsubscribe one-click URL), so links already sent keep unsubscribing.
-- It no longer confirms or resubscribes anyone.
-- `confirm_token` confirms: made fresh for each confirmation mail, accepted
-- only while the address is pending or unsubscribed and the mail is under 30
-- days old, and cleared once used. Sign-ups pending before this have none:
-- their earlier confirmation links no longer confirm, and the form sends a
-- new one.
ALTER TABLE subscribers ADD COLUMN confirm_token TEXT;
CREATE UNIQUE INDEX subscribers_confirm_token ON subscribers (confirm_token) WHERE confirm_token IS NOT NULL;

-- The public form's housekeeping without full scans (A4): forgetting old
-- pending sign-ups, and counting the last hour's confirmation mails.
CREATE INDEX subscribers_status_created ON subscribers (status, created_at);
CREATE INDEX subscribers_confirm_sent ON subscribers (confirm_sent_at);

-- Confirmation mails the instance-wide backstop refused (A5): when last,
-- and how many since the count started again (after a quiet week). The
-- editors see it on the subscribers page.
ALTER TABLE settings ADD COLUMN confirms_refused_at TEXT;
ALTER TABLE settings ADD COLUMN confirms_refused INTEGER NOT NULL DEFAULT 0;
