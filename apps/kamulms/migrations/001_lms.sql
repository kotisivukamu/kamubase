-- Courses, lessons, enrolments and progress. Dates are ISO 8601 UTC text.

CREATE TABLE courses (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  -- kamucommerce product SKU that sells the course. NULL = open to any signed-in user.
  sku TEXT,
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
  sequential INTEGER NOT NULL DEFAULT 0 CHECK (sequential IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX courses_sku_idx ON courses (sku);

CREATE TABLE lessons (
  id INTEGER PRIMARY KEY,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  video_key TEXT,
  free_preview INTEGER NOT NULL DEFAULT 0 CHECK (free_preview IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX lessons_course_idx ON lessons (course_id, position);

-- Keyed by email, not user: a buyer is enrolled before they ever sign in.
CREATE TABLE enrollments (
  id INTEGER PRIMARY KEY,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK (email = lower(email)),
  source TEXT NOT NULL CHECK (source IN ('order', 'manual')),
  order_id TEXT,
  revoked_at TEXT,
  -- When the course-ready email went out. Set once, so it is never sent twice.
  notified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (course_id, email)
);
CREATE INDEX enrollments_email_idx ON enrollments (email);
CREATE INDEX enrollments_order_idx ON enrollments (order_id);

CREATE TABLE progress (
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  completed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (user_id, lesson_id)
);

-- What the commerce sync last did for an (order, course) pair. A pair is
-- acted on again only when the order's state changes, so a teacher's revoke
-- is not undone by the next sync of the same paid order.
CREATE TABLE commerce_orders (
  order_id TEXT NOT NULL,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('paid', 'void')),
  outcome TEXT NOT NULL CHECK (outcome IN ('enrolled', 'restored', 'already_enrolled', 'revoked', 'kept_by_other_order', 'nothing_to_revoke')),
  processed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (order_id, course_id)
);
