-- A photo per girl, for the girls' pages printout. (= SQLite 007)
CREATE TABLE student_photos (
  student_id INTEGER PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
  photo      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (mech_now())
);
-- Like every table: Supabase's public API can't read it (Row Level Security on, no policies).
ALTER TABLE student_photos ENABLE ROW LEVEL SECURITY;
