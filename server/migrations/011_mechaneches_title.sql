-- Mechaneches: Title ("Mrs.") and first initial, next to the last name (short_name). (= PG 010)
-- The printed name (display_name) stays "Title Lastname"; existing titles are taken from it.
ALTER TABLE mechanchos ADD COLUMN title TEXT NOT NULL DEFAULT '';
ALTER TABLE mechanchos ADD COLUMN first_initial TEXT NOT NULL DEFAULT '';
UPDATE mechanchos SET title = TRIM(SUBSTR(display_name, 1, LENGTH(display_name) - LENGTH(short_name)))
  WHERE LENGTH(display_name) > LENGTH(short_name) AND LOWER(SUBSTR(display_name, -LENGTH(short_name) - 1)) = LOWER(' ' || short_name);
