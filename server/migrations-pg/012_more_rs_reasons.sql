-- Two more reasons a meeting didn't happen: 'schedule_change', 'teacher_overtime'. (= SQLite 013)
ALTER TABLE meetings DROP CONSTRAINT IF EXISTS meetings_rs_reason_check;
ALTER TABLE meetings ADD CONSTRAINT meetings_rs_reason_check
  CHECK (rs_reason IN ('', 'student_absent', 'mechaneches_absent', 'schedule_change', 'teacher_overtime', 'other'));
