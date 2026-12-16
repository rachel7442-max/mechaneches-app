-- Migration 004: Stage 4 - publishing.
-- RULE: never edit a migration after it has been released. Add a new numbered file instead.
--
-- Each time a week is published (posted on the notice board / passes handed out) a snapshot of its meetings is saved.
-- Later changes are compared with the latest snapshot, so updated schedules can highlight what changed.

CREATE TABLE week_publications (
  id           INTEGER PRIMARY KEY,
  week_id      INTEGER NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  version      INTEGER NOT NULL,
  published_at TEXT NOT NULL DEFAULT (datetime('now')),
  published_by TEXT NOT NULL DEFAULT '',
  snapshot     TEXT NOT NULL,             -- JSON array of the meetings as published
  UNIQUE (week_id, version)
);
