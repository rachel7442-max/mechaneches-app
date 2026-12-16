-- Migration 003: school years.
-- RULE: never edit a migration after it has been released. Add a new numbered file instead.
--
-- 1) school_years: when a new year starts, everything dated before its start_date is "archived"
--    (hidden from tracking/priorities, still downloadable as Excel).
-- 2) meetings.student_id becomes optional (ON DELETE SET NULL) so a girl who left can be deleted while her
--    archived meetings keep her name (student_name is a snapshot). SQLite can't change a column, so the table is rebuilt.

CREATE TABLE school_years (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,            -- e.g. "2027-2028"
  start_date TEXT NOT NULL UNIQUE,     -- 'YYYY-MM-DD' (a Sunday)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE meetings_new (
  id                      INTEGER PRIMARY KEY,
  week_id                 INTEGER NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  week_slot_id            INTEGER REFERENCES week_slots(id) ON DELETE SET NULL,
  student_id              INTEGER REFERENCES students(id) ON DELETE SET NULL,
  student_name            TEXT NOT NULL,
  class_name              TEXT NOT NULL DEFAULT '',
  assigned_mechaneches_id INTEGER REFERENCES mechanchos(id) ON DELETE SET NULL,
  mechaneches_id          INTEGER REFERENCES mechanchos(id) ON DELETE SET NULL,
  mechaneches_name        TEXT NOT NULL DEFAULT '',
  is_request              INTEGER NOT NULL DEFAULT 0,
  room_id                 INTEGER REFERENCES rooms(id) ON DELETE SET NULL,
  room_name               TEXT NOT NULL DEFAULT '',
  meeting_date            TEXT NOT NULL,
  start_time              TEXT NOT NULL DEFAULT '',
  period                  TEXT NOT NULL DEFAULT '',
  status                  TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'rs', 'rsa')),
  actual_date             TEXT,
  rs_reason               TEXT NOT NULL DEFAULT '' CHECK (rs_reason IN ('', 'student_absent', 'mechaneches_absent', 'other')),
  rs_note                 TEXT NOT NULL DEFAULT '',
  note                    TEXT NOT NULL DEFAULT '',
  source                  TEXT NOT NULL DEFAULT 'app' CHECK (source IN ('app', 'import')),
  created_at              TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at              TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO meetings_new SELECT id, week_id, week_slot_id, student_id, student_name, class_name, assigned_mechaneches_id,
  mechaneches_id, mechaneches_name, is_request, room_id, room_name, meeting_date, start_time, period, status, actual_date,
  rs_reason, rs_note, note, source, created_at, updated_at FROM meetings;
DROP TABLE meetings;
ALTER TABLE meetings_new RENAME TO meetings;
CREATE INDEX idx_meetings_student ON meetings(student_id, meeting_date);
CREATE INDEX idx_meetings_week ON meetings(week_id);
CREATE INDEX idx_meetings_date ON meetings(meeting_date);
CREATE UNIQUE INDEX idx_meetings_slot ON meetings(week_slot_id) WHERE week_slot_id IS NOT NULL;
