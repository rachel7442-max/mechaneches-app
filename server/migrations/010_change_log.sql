-- Who changed what and when: bookings, moves, girls taken off, statuses, time / Mechaneches changes. (= PG 009)
-- Names and dates are copied in, so the record stays readable after a girl or a meeting is deleted.
CREATE TABLE change_log (
  id               INTEGER PRIMARY KEY,
  at               TEXT NOT NULL DEFAULT (datetime('now')),
  user_name        TEXT NOT NULL DEFAULT '',
  action           TEXT NOT NULL,
  week_id          INTEGER,
  meeting_id       INTEGER,
  student_name     TEXT NOT NULL DEFAULT '',
  meeting_date     TEXT,
  start_time       TEXT,
  mechaneches_name TEXT NOT NULL DEFAULT '',
  details          TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_change_log_week ON change_log(week_id, id);
