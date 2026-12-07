-- This customer's own table, applied after kamutalk's migrations. Prefix
-- customer files with custom_ so a name never clashes with one of kamutalk's.
CREATE TABLE page_titles (
  page TEXT PRIMARY KEY,
  title TEXT NOT NULL
);
