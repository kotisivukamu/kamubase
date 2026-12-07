-- Moderators are staff now (the library's staff pool, /admin). The old
-- moderators table becomes legacy `moderator` role grants, which the library
-- carries into the staff pool once at boot: holders with a verified address
-- become staff admins, the rest are dropped (see AGENTS.md, "Staff and
-- users"). Moderator invites that were never redeemed die with their table.
INSERT OR IGNORE INTO _kamubase_roles (user_id, role) SELECT user_id, 'moderator' FROM moderators;
DROP TABLE moderators;
DROP TABLE _moderator_invites;
