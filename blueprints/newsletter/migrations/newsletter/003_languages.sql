-- Languages (README, "Languages"). A subscriber's language: the page's
-- language when they subscribed (or subscribed again); NULL (older rows,
-- imports) counts as the site's default language. Their confirmation mail
-- and the footer of each campaign go in it.
ALTER TABLE subscribers ADD COLUMN lang TEXT;
-- A campaign's audience: NULL goes to every subscriber (every campaign made
-- before this), a language only to subscribers of that language.
ALTER TABLE campaigns ADD COLUMN lang TEXT;
