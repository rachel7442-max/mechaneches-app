-- The last uploaded original of each kind ("students" = girls list Excel, "pictures" = picture page Word),
-- shown on the Data page to look at / download again. One per kind: a new upload replaces it. (= PG 007)
CREATE TABLE uploaded_files (
  kind        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  data        TEXT NOT NULL,   -- base64
  size        INTEGER NOT NULL,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
  uploaded_by TEXT NOT NULL DEFAULT ''
);
