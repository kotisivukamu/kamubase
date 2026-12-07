-- Consent evidence, erasure tombstones and delivery results.

-- Evidence of the consent behind a subscription, kept only while the address
-- is on the list (erasure deletes the row with it):
--   signup_page: where the form was (origin and path of the page that sent it; never its query)
--   signup_ip:   the address that sent the form (as the library trusts it: Fly's proxy header)
--   confirm_ip:  the address that confirmed (confirmed_at is when)
--   added_by:    for an import or a staff addition, the staff member who vouched for consent
ALTER TABLE subscribers ADD COLUMN signup_page TEXT;
ALTER TABLE subscribers ADD COLUMN signup_ip TEXT;
ALTER TABLE subscribers ADD COLUMN confirm_ip TEXT;
ALTER TABLE subscribers ADD COLUMN added_by TEXT;
-- The last bounce or complaint the mail service reported for the address:
-- 'bounce:permanent', 'bounce:transient', 'bounce:undetermined' or 'complaint'.
-- A soft bounce does not change the status; it is shown to the staff.
ALTER TABLE subscribers ADD COLUMN delivery_event TEXT;
ALTER TABLE subscribers ADD COLUMN delivery_event_at TEXT;

-- An erased subscriber leaves only this: a salted SHA-256 of the address
-- (salt in settings.erase_salt, per instance), so an import can never add the
-- address again. The person may still subscribe themselves through the form's
-- double opt-in; confirming removes the tombstone.
CREATE TABLE erased_addresses (
  hash TEXT PRIMARY KEY,
  erased_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
ALTER TABLE settings ADD COLUMN erase_salt TEXT NOT NULL DEFAULT '';

-- What the mail service answered for each recipient: its message id, and
-- 'queued' or 'suppressed' (the service refused the address: it bounced or
-- complained before). A suppressed recipient's row is 'skipped'.
ALTER TABLE campaign_sends ADD COLUMN message_id TEXT;
ALTER TABLE campaign_sends ADD COLUMN result TEXT;
