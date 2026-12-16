-- Migration 005: Stage 3 - notes & reminders.
-- RULE: never edit a migration after it has been released. Add a new numbered file instead.
--
-- A note can be about a girl, a Mechaneches, or nobody (general), and can have a date (the week it matters).
-- Notes are reminders only: writing one never changes the schedule.

CREATE TABLE notes (
  id             INTEGER PRIMARY KEY,
  text           TEXT NOT NULL,
  student_id     INTEGER REFERENCES students(id) ON DELETE SET NULL,
  mechaneches_id INTEGER REFERENCES mechanchos(id) ON DELETE SET NULL,
  note_date      TEXT,                     -- 'YYYY-MM-DD' (any day in the week it is about), or NULL
  kind           TEXT NOT NULL DEFAULT 'temporary' CHECK (kind IN ('temporary', 'ongoing')),
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ongoing', 'postponed', 'completed', 'irrelevant')),
  created_by     TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at   TEXT
);
CREATE INDEX idx_notes_status ON notes(status);
CREATE INDEX idx_notes_student ON notes(student_id);
CREATE INDEX idx_notes_mech ON notes(mechaneches_id);
CREATE INDEX idx_notes_date ON notes(note_date);
