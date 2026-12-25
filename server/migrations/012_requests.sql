-- Requests (USER, Dec 2026): a girl should meet a certain Mechaneches (asked by the girl and/or the Mechaneches). (= PG 011)
-- Open until a COMPLETED meeting of that girl with that Mechaneches on/after the request date (or marked done by hand).
CREATE TABLE requests (
  id             INTEGER PRIMARY KEY,
  student_id     INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  mechaneches_id INTEGER NOT NULL REFERENCES mechanchos(id) ON DELETE CASCADE,
  by_girl        INTEGER NOT NULL DEFAULT 1,
  by_mechaneches INTEGER NOT NULL DEFAULT 0,
  important      INTEGER NOT NULL DEFAULT 0,
  comment        TEXT NOT NULL DEFAULT '',
  request_date   TEXT NOT NULL,              -- 'YYYY-MM-DD', the day the request was made
  done_at        TEXT,                       -- marked done by hand
  created_by     TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_requests_mech ON requests(mechaneches_id);
CREATE INDEX idx_requests_student ON requests(student_id);
