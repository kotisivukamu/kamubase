-- Files a lesson offers for download (templates, worksheets), kept in the
-- instance's storage under `key`. A row is made when the teacher's upload
-- URL is handed out (ready = 0, with the name, type and size the URL is
-- signed for) and marked ready once the upload is done; students see ready
-- files only. Rows go with the lesson; the app deletes the stored files.
CREATE TABLE lesson_files (
  id INTEGER PRIMARY KEY,
  lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size >= 0),
  ready INTEGER NOT NULL DEFAULT 0 CHECK (ready IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX lesson_files_lesson_idx ON lesson_files (lesson_id, id);
