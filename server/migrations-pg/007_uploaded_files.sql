-- The last uploaded girls list (Excel) and picture page (Word), for the Data page. (= SQLite 008)
CREATE TABLE uploaded_files (
  kind        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  data        TEXT NOT NULL,
  size        INTEGER NOT NULL,
  uploaded_at TEXT NOT NULL DEFAULT (mech_now()),
  uploaded_by TEXT NOT NULL DEFAULT ''
);
ALTER TABLE uploaded_files ENABLE ROW LEVEL SECURITY;
