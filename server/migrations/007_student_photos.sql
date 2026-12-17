-- A photo per girl (from the picture page or uploaded on her record), for the girls' pages printout.
-- Stored as a small JPEG data URL (made small in the browser). Deleted with the girl. (= PG 006)
CREATE TABLE student_photos (
  student_id INTEGER PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
  photo      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
