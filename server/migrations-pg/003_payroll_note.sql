-- Payroll: an explanation per meeting (e.g. "class trip"), typed on the Reports > Payroll screen. (= SQLite 006)
ALTER TABLE meetings ADD COLUMN payroll_note TEXT NOT NULL DEFAULT '';
