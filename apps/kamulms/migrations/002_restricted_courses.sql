-- A course only enrolled students open (invited by a teacher, or bought),
-- with or without a shop product. Before this, only a SKU made a course
-- closed; a course with a SKU stays closed whatever this says.
ALTER TABLE courses ADD COLUMN restricted INTEGER NOT NULL DEFAULT 0 CHECK (restricted IN (0, 1));
UPDATE courses SET restricted = 1 WHERE sku IS NOT NULL;
-- Who invited a student (a staff address), for the teacher's list.
ALTER TABLE enrollments ADD COLUMN invited_by TEXT;
