-- Where a course with a SKU is bought (the shop's product page): an https
-- address the teacher sets, shown to those without access. NULL: none.
ALTER TABLE courses ADD COLUMN buy_url TEXT;
