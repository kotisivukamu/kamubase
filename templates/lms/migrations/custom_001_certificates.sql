-- This customer's own table, applied after the LMS's migrations. Prefix
-- customer files with custom_ so a name never clashes with one of the LMS's.
CREATE TABLE certificates (
  id INTEGER PRIMARY KEY,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  issued_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX certificates_email ON certificates (email);
