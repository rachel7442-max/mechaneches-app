-- Mechaneches: Title ("Mrs.") and first initial, next to the last name (short_name). (= SQLite 011)
ALTER TABLE mechanchos ADD COLUMN title TEXT NOT NULL DEFAULT '';
ALTER TABLE mechanchos ADD COLUMN first_initial TEXT NOT NULL DEFAULT '';
UPDATE mechanchos SET title = TRIM(LEFT(display_name, LENGTH(display_name) - LENGTH(short_name)))
  WHERE LENGTH(display_name) > LENGTH(short_name) AND LOWER(RIGHT(display_name, LENGTH(short_name) + 1)) = LOWER(' ' || short_name) COLLATE "C";
