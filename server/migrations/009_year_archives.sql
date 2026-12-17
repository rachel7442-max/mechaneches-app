-- One Excel file per finished school year ("Mechaneches All Data 2026-2027"), made automatically when a new school
-- year starts, just before last year's meetings, notes and girls are deleted. Downloadable on the Data page. (= PG 008)
CREATE TABLE year_archives (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,             -- school year, e.g. "2026-2027"
  file_name   TEXT NOT NULL,
  data        TEXT NOT NULL,             -- base64 .xlsx
  size        INTEGER NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  created_by  TEXT NOT NULL DEFAULT ''
);
