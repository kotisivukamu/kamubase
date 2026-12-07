-- This customer's own table, applied after kamunews's migrations. Prefix
-- customer files with custom_ so a name never clashes with one of kamunews's.
CREATE TABLE campaign_notes (
  campaign_id INTEGER PRIMARY KEY REFERENCES campaigns(id) ON DELETE CASCADE,
  note TEXT NOT NULL
);
