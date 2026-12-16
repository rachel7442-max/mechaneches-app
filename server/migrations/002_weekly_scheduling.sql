-- Migration 002: Stage 2 - weekly scheduling, week availability, meetings (+ simple status marking).
-- RULE: never edit a migration after it has been released. Add a new numbered file instead.

-- One row per school week. week_start = the Sunday ('YYYY-MM-DD').
CREATE TABLE weeks (
  id           INTEGER PRIMARY KEY,
  week_start   TEXT NOT NULL UNIQUE,
  status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'finalized', 'published')),
  template_id  INTEGER REFERENCES availability_templates(id) ON DELETE SET NULL, -- template the week was loaded from
  title        TEXT NOT NULL DEFAULT '',   -- e.g. "WEEK 8- November 22nd" for imported weeks
  notes        TEXT NOT NULL DEFAULT '',
  source       TEXT NOT NULL DEFAULT 'app' CHECK (source IN ('app', 'import')),
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- The availability of ONE week: a copy of the template that can be changed for that week only.
CREATE TABLE week_slots (
  id               INTEGER PRIMARY KEY,
  week_id          INTEGER NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  day_of_week      INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 5),
  period           TEXT NOT NULL DEFAULT '',
  start_time       TEXT NOT NULL,
  mechaneches_id   INTEGER REFERENCES mechanchos(id) ON DELETE SET NULL,
  room_id          INTEGER REFERENCES rooms(id) ON DELETE SET NULL,
  template_slot_id INTEGER REFERENCES template_slots(id) ON DELETE SET NULL, -- where it was copied from
  is_added         INTEGER NOT NULL DEFAULT 0,  -- added for this week only
  is_changed       INTEGER NOT NULL DEFAULT 0,  -- changed for this week only
  is_removed       INTEGER NOT NULL DEFAULT 0,  -- not available this week (kept so the office sees what changed)
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_week_slots_week ON week_slots(week_id, day_of_week, start_time);

-- A student's meeting. Names/class/room are SNAPSHOTS so history stays correct when people change later.
CREATE TABLE meetings (
  id                      INTEGER PRIMARY KEY,
  week_id                 INTEGER NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  week_slot_id            INTEGER REFERENCES week_slots(id) ON DELETE SET NULL,
  student_id              INTEGER NOT NULL REFERENCES students(id),
  student_name            TEXT NOT NULL,
  class_name              TEXT NOT NULL DEFAULT '',
  assigned_mechaneches_id INTEGER REFERENCES mechanchos(id) ON DELETE SET NULL, -- her regular Mechaneches at booking time
  mechaneches_id          INTEGER REFERENCES mechanchos(id) ON DELETE SET NULL, -- who the meeting is with
  mechaneches_name        TEXT NOT NULL DEFAULT '',
  is_request              INTEGER NOT NULL DEFAULT 0, -- requested by a different Mechaneches (mechaneches_id)
  room_id                 INTEGER REFERENCES rooms(id) ON DELETE SET NULL,
  room_name               TEXT NOT NULL DEFAULT '',
  meeting_date            TEXT NOT NULL,  -- scheduled date 'YYYY-MM-DD'
  start_time              TEXT NOT NULL DEFAULT '',
  period                  TEXT NOT NULL DEFAULT '',
  status                  TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'rs', 'rsa')),
  actual_date             TEXT,           -- when it really happened (completed)
  rs_reason               TEXT NOT NULL DEFAULT '' CHECK (rs_reason IN ('', 'student_absent', 'mechaneches_absent', 'other')),
  rs_note                 TEXT NOT NULL DEFAULT '',
  note                    TEXT NOT NULL DEFAULT '',
  source                  TEXT NOT NULL DEFAULT 'app' CHECK (source IN ('app', 'import')),
  created_at              TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at              TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_meetings_student ON meetings(student_id, meeting_date);
CREATE INDEX idx_meetings_week ON meetings(week_id);
CREATE UNIQUE INDEX idx_meetings_slot ON meetings(week_slot_id) WHERE week_slot_id IS NOT NULL;
