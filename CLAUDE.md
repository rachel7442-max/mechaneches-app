# CLAUDE.md — Mechaneches Meeting Scheduling System

Local-only web app for a school office: manages student ↔ Mechaneches (plural: Mechanchos) meetings.
Replaces the "Master grid Mechaneches Meetings" Excel workbook. Full requirements outline:
`Sample-Data/Mechaneches Meeting Scheduling  new System.docx` (gitignored — school data folder).
Keep this file updated as stages are completed or decisions change.

## Hard requirements (do not break)
- **No CDNs, no external fonts/scripts, no paid services.** Everything bundled into `dist/`. System font stack only.
  USER DECISION (Dec 2026): the data may live in **Supabase** (free plan, Frankfurt) so several office computers share it —
  see "Supabase" below. Without data/supabase.txt the app is fully local as before.
- **Stack:** React (Vite) frontend + Node.js backend. **Minimal npm packages.**
  - Runtime dependencies: `exceljs`, `pg` (Supabase connector). Build-time: `vite`, `@vitejs/plugin-react`, `react`, `react-dom`.
  - Server uses Node built-ins: `node:http` (no Express), `node:sqlite` (`DatabaseSync`), `node:crypto` (scrypt).
  - Requires **Node ≥ 22.13** (dev Mac has Node 24).
- **DB:** single SQLite file `data/mechaneches.db` (WAL mode), OR Supabase when `data/supabase.txt` holds a postgres address
  (env `MECH_PG_URL` overrides). Override the data folder with env `MECH_DATA_DIR` (used for tests).
- **Server:** listens on `0.0.0.0:3000` (env `PORT`, `HOST`). Several staff use it simultaneously.
- **Production server is Windows.** Dev happens on a Mac and a Windows PC; must run on both (`npm start`).
- **Runs without VS Code/developer:** Windows Scheduled Task as **LOCAL SERVICE** (low rights, USER Dec 2026; was SYSTEM)
  at startup, restart-on-failure. INSTALL-AUTOSTART locks the app folder (Lock-AppFolder in autostart.ps1, by SID):
  owner Administrators; Administrators/SYSTEM full, Users + Local Service read only; data\ = Administrators/SYSTEM full,
  Local Service modify, Users nothing (password + db). The app must never write outside data\. Refuses a folder or a Node
  under C:\Users (Local Service can't reach them). UPDATE-APP uses `git -c safe.directory=*` (folder owned by Administrators). Runs
  `node scripts/supervisor.js` which restarts `server/index.js` if it crashes (5s, then exponential backoff to 5 min;
  exit code 3 = port in use → retry in 30s). Server exits when supervisor's IPC channel disconnects.
- **Backups:** `VACUUM INTO data/backups/mechaneches-<YYYY-MM-DD_HH-MM-SS>-<reason>.db` on every start, daily
  (hourly check), before every import, and manual. Keep newest 60. With Supabase the same files are written by copying
  the online data into a new SQLite file (every office computer running the app keeps its own copies). USER DECISION: daily,
  on the computer only (not Google Drive).
- **School data never goes to GitHub.** `.gitignore` excludes node_modules/, dist/, data/, sample-data/, Sample-Data/,
  *.xlsx, *.xls, *.docx, *.doc, *.db(-wal/-shm). Also Training-Video/ and *.mp4/*.mov/*.m4v (the training video shows real students). Never commit or paste real student data anywhere external.
- UI: clean, large text (17px base), non-technical staff, sidebar nav, Chrome/Edge/Safari.

## Layout
```
server/index.js          HTTP server: static dist/ + JSON API, auth gate, CSRF header check, logging (data/logs/server.log)
server/http.js           tiny Router, body reader, static file serving
server/db.js             all/get/run/exec/transaction for BOTH backends (SQLite or Supabase), migrations runner, writeCount()
server/pg-translate.js   SQLite-dialect SQL -> PostgreSQL (?->$n, :name, datetime('now'), IS [NOT] x, camelCase aliases quoted, RETURNING id)
server/pg-worker.js      worker thread holding the Supabase connection; main thread waits (Atomics) so queries stay synchronous
server/migrations-pg/    Supabase migrations (001 = whole layout = SQLite 001-005; 002 = anon may read keep_awake; 003 = payroll_note (= SQLite 006);
                         004 = keep_awake_ping(); 005 = anon may execute ONLY keep_awake_ping). Numbering is
                         separate from SQLite's. A schema change needs a file in BOTH folders.
server/supabase.js       copy SQLite file <-> Supabase (first switch-over, backups, restore), hourly keep-awake
server/live.js           live updates: /api/events (Server-Sent Events) + Postgres LISTEN/NOTIFY between computers
scripts/supabase.js      status | backup | restore <backup file>  (restore replaces everything in Supabase, asks YES; keeps uploaded files - backups do not hold them)
server/migrations/NNN_*.sql   numbered migrations, each run once (schema_migrations table). NEVER edit an applied one.
server/auth.js           scrypt hashing, DB-backed sessions (cookie mech_session, 7 days, HttpOnly, SameSite=Lax)
server/backup.js         backups + schedule
server/util.js           clean(), stripTitle(), parseDay(), normalizeTime(), DAYS
server/excel/importer.js parseWorkbook → buildPlan (preview) → applyPlan (one transaction)
server/excel/exporter.js export sheets (re-importable)
server/routes/*.js       auth+users, data (students/mechanchos/rooms), templates (+slots), admin (import/export/backups/dashboard)
src/                     React app; hash routing (#/students); pages in src/pages; shared UI in src/components/ui.jsx
src/pages/Week.jsx       week page shell (tabs, header, modals); steps in src/pages/week/: Availability, Booking, Schedule,
                         PrintTab, Changes, forms.jsx (girl picker, last-minute, add girl / meeting). Week.jsx re-exports
                         ScheduleTab + StatusForm for the Dashboard.
server/health.js         Settings -> Backups "System health": database + ms, live updates (Supabase), last backup, problems
                         in server.log (last 7 days), free disk space. GET /api/health. Log lines start [YYYY-MM-DD HH:MM:SS].
server/datacheck.js      AUTOMATIC DATA CHECK (USER, Dec 2026; the app goes to a CLIENT, who must fix problems alone): 13 checks
                         (nameless girl, girl twice, meetings pointing to a gone week/slot/girl, slot booked twice, completed in
                         the future…) counted in ONE read-only question at start, hourly and on "Check again"; each startup/daily
                         backup is opened and its counts compared. Dashboard: ORANGE line (.data-alert) "Fix it" ->
                         #/settings/backups. Setup -> Backups -> "Data check" card (GET /api/data-check) lists the records with
                         "Open" (girl: #/students?edit=ID, meeting: its week) and a fix button for safe fixes (POST
                         /api/data-check/fix {key, ids}: backup 'fix' first, only rows STILL broken). The one exception to "girls
                         are never deleted one by one": "Delete this copy" for a girl listed twice, only the copy with 0 meetings.
server/changelog.js      who changed what: tracked(user, action, meetingId, fn) snapshots the meeting before/after and writes
                         change_log (SQLite 010 / PG 009). Week page -> "Changes" link (GET /api/weeks/:id/changes). Deleting a week deletes its entries.
server/titles.js         fillMissingTitles() at start + after a restore (older backups have no Mechaneches titles).
test/                    npm test (node:test, no packages): unit, migrations parity, api (real server on a temp SQLite folder)
scripts/supervisor.js    keep-alive wrapper used by the Windows task
scripts/dev.js           npm run dev: node --watch server + vite (5173, proxies /api to 3000)
scripts/reset-password.js emergency password reset from the server console
scripts/needs-build.js    exit 1 if dist/ is missing or older than src/ (used by the .bat files so a re-copied folder is rebuilt)
scripts/windows/autostart.ps1  install|uninstall|stop|start|status for task + firewall (called by the .bat files)
*.bat                    START-APP, INSTALL-AUTOSTART, UNINSTALL-AUTOSTART, MAKE-OFFICE-SHORTCUT, UPDATE-APP (CRLF!)
START-APP-MAC.command    Mac double-click launcher
```

## Conventions / decisions
- All mutating API requests must send header `X-Requested-With: mechaneches` (CSRF protection); `src/api.js` does this.
- Every API route requires login unless registered with `{ public: true }`.
- Errors shown to users are plain-English messages thrown as `bad('...')` / `HttpError`.
- Times stored as `'HH:MM'` 24h. **Input rule: hours 1–6 without AM/PM are PM** ("1:10" = 13:10). Excel time
  values/Date objects are read via UTC hours. Display as "1:10 PM".
- PERIOD -> TIME (USER, Dec 2026): in the slot forms (template, week availability, last-minute "Add a meeting", which now also has
  a Period box) typing a period fills in its usual time from the existing slots (`guessTime` in src/api.js, hook `usePeriodTime`
  in ui.jsx). Pattern = the Master Grid: meetings every 15 min from the period's start (its most used time), e.g. period 1 =
  9:15, 9:30, 9:45; period 2 = 10:05, 10:20, 10:35. Times on that pattern first, in order, skipping a time this Mechaneches
  already has that day; odd one-off times last. The time keeps following the period until the user types her own time.
  Hint "Usual time for period N". A week with NO slots (imported week, template not loaded) guesses from the week's template, else the biggest
  template. Dashboard shows "This week's time slots aren't loaded yet. Load the template" for such a week.
- Days: `day_of_week` 0=Sunday … 5=Friday. USER (Dec 2026): Friday meetings ALLOWED again (was Sun–Thu only) — `SCHOOL_DAYS`
  (src/api.js, Sun–Fri) for every day list/grid/choice, server accepts 0..5. Week labels still end Thursday (USER, Dec 2026: also for weeks WITH Friday meetings).
  The schedule (Dashboard + week Schedule tab) AND the printed notice board always show Sun–Wed; empty days say
  "No meetings today". THURSDAY and FRIDAY (`OPTIONAL_DAYS`) only when they have meetings (always shown in "Edit this week"
  mode). Availability/template grids show only days with slots. "+ Add slot" never suggests Friday. Mechaneches pages print with 10mm @page margin + 8mm padding (Safari ignores @page margins).
- Mechaneches: `short_name` = LAST NAME (e.g. "Levy", unique, used in DATA TAB / Excel) + `title` ("Mrs.") + `first_initial`
  ("R", no dot) (USER Dec 2026, SQLite 011 / PG 010) + `display_name` = "Title Lastname" ("Mrs. Levy", printouts), always built
  from title + last name on save (`printedName`; `titleOf` reads the title back from a printed name for imports).
  Settings -> Mechanchos table: Title | First initial | Last name | Phone | Email | Students | Weekly slots | Status.
  Her window: Assigned students, then "Other girls" = girls she met / is booked with this school year who aren't hers (+ dates).
  Linking "Mrs. Levy" → "Levy" strips titles: Mrs, Mr, Ms, Miss, Rebbetzin, Rabbi, Morah, Moreh, Dr.
- STUDENTS have no active/inactive any more (USER, Dec 2026: a girl who leaves is deleted; the `active` column stays, always 1;
  an Active column in Excel is ignored; not exported). Mechanchos/rooms/staff can still be deactivated. Permanent delete
  history stays intact via meeting snapshots. USER (Dec 2026): girls can NEVER be deleted one by one (no button, no
  DELETE /api/students route) — only the new-school-year wizard removes girls not on the new list.
  Templates and template slots can be deleted.
- Students' "Additional information" was REMOVED (USER, Dec 2026): no field, no export checkbox, import ignores that column,
  the API always saves ''. The `additional_info` column stays in the DB (empty) so no migration was needed.
- .bat/.ps1 files must keep CRLF line endings (`.gitattributes`). Avoid unescaped `(` `)` inside `if (...)` blocks in .bat.
- node_modules is platform-specific (vite/esbuild/rollup native parts). The launchers delete and reinstall a foreign one:
  Windows .bat files check `node_modules\.bin\vite.cmd`; the Mac launcher checks `.bin/vite` + `@rollup/*darwin*`.
- Firewall rule opens TCP 3000 for **Private and Domain** profiles (school PCs are often domain-joined), not Public.

## Weekly scheduling (stage 2) — server/scheduling.js, server/routes/weeks.js, src/pages/Weeks.jsx + Week.jsx
- Tables (migration 002): `weeks` (week_start = Sunday, status draft/finalized/published, template_id, source app/import),
  `week_slots` (the week's own copy of the template: is_added / is_changed / is_removed flags, template_slot_id),
  `meetings` (snapshots of student name, class, Mechaneches name, room, date, time; assigned_mechaneches_id at booking;
  is_request; status scheduled/completed/rs/rsa; actual_date; rs_reason student_absent/mechaneches_absent/other; rs_note).
- Workflow: "Prepare a new week" (pick any day → its Sunday; template; optional per-day other template e.g. Rosh Chodesh)
  → step 1 Availability (week-only changes; checkbox "also change the regular template from now on" edits the template;
  other prepared weeks unaffected because each week has its own copy) → step 2 Booking (two-sided screen) →
  step 3 Schedule & status (hang-up layout Time | Student | Teacher, print, mark Completed/RS one by one — USER removed "All done").
- Week status: only **draft** weeks allow slot/booking changes ("Back to draft" to edit). Status marking always allowed.
- LAST-MINUTE CHANGES (any status, no "back to draft"): Schedule tab → "Edit this week". Click a girl → move / put a
  different girl in the slot / take her off; click "+ add" on an open slot → add a girl. API: `lastMinute: true` on
  POST /api/meetings and PUT /api/meetings/:id (move); POST /api/meetings/:id/bump {rsReason, rsNote} and
  /replace {studentId, rsReason, rsNote, force}. A girl taken off = meeting becomes RS with the reason, `week_slot_id`
  set NULL (slot freed), note "Taken off this week (last-minute change)"; shown crossed out, not printed.
  Edit mode shows all days Sun-Fri, each with "+ Add" -> one window: time, Mechaneches, room, girl -> POST
  /api/weeks/:id/slots {lastMinute: true, studentId, force} creates the slot AND books her in one transaction.
  Weeks with Completed/RS meetings can't be deleted.
  "Change the Mechaneches" (every meeting, also slot-less/imported; default for those; survives later time/room changes:
  refreshMeetingFromSlot keepMech): PUT /api/meetings/:id/mechaneches
  {mechanechesId} sets who it is/was with (is_request = differs from her own); slot, time, status unchanged.
  Edit mode: the TIME of each row is a button → "Change the time" → PUT /api/week-slots/:id/time {time} (any week status;
  marks the slot changed, her meeting follows, template untouched; refuses a 2nd slot for the same Mechaneches + day + time)
  or PUT /api/meetings/:id/time for slot-less (imported) meetings. The grid re-sorts on reload; shows in "Changed since the last print".
- Booking rules (409 `needsConfirm` + `warnings[]`, client re-sends with `force`): student already booked this week;
  Mechaneches ≠ student's assigned (→ recorded as is_request "Requested by X", also shown on her own Mechaneches's list);
  same room + day + time already booked. Hard blocks: slot already booked, slot removed, inactive student, non-draft week.
- Priority (per week being scheduled): last completed = max(actual_date|meeting_date) of completed meetings before week end;
  weeksSince = SCHOOL weeks from the Sunday of that date to this week (USER, Dec 2026: a week with no completed/scheduled
  meeting at all = vacation, not counted; this week always counts). High = never met / ≥4 weeks /
  latest meeting before this week was RS(A) with no completed meeting after it. Approaching = 3 weeks. Low = ≤2.
  Sort: needs-RS first, then high/approaching/low, never-met first, most weeks first, last name.
- Imported meetings have no slot; when the week is prepared they're attached to the slot with the same day+time+Mechaneches
  (attachMeetings); the rest still show in step 3.

## School years (migration 003, server/years.js, server/routes/years.js, src/pages/SchoolYear.jsx)
- `school_years(name, start_date)`; current year starts at MAX(start_date) (`currentYearStart()`, '0000-01-01' if none).
  Everything dated before it is ARCHIVED: excluded from priorities, Students page counts/history, weeks list, prev-week,
  current "Past meetings" export; weeks before it can't be opened. Still downloadable per year (Settings → Past school years,
  `/api/export/meetings?from=&to=&name=`).
- Settings → "Start a new school year" wizard (USER DECISIONS): step 1 = download this year's data
  (/api/export/archive = the same "Mechaneches All Data <year>" file that is kept in year_archives; the old 'yearend' export is gone). The start button is
  disabled until clicked AND the server refuses /api/years/confirm unless yearend was downloaded in the last 2 days
  (app_settings 'yearend_download', years.js); step 2 = upload new girls list (any student format) →
  ALL weeks + meetings before the new start are DELETED (user decision Dec 2026, was "archived"; the `newyear` backup keeps them); returning girls matched by full name and updated; girls NOT in the file are DELETED
  (meetings.student_id is nullable ON DELETE SET NULL since migration 003; archived meetings keep the snapshot name);
  templates, rooms, Mechanchos, users kept; templates/history in the file are ignored. Backup reason `newyear` first.
  Must tick "I checked the list" when girls will be removed.
- YEAR ARCHIVE (USER, Dec 2026): on confirm, BEFORE deleting, the ending year is saved as one Excel "Mechaneches All Data
  <year>" (buildExport('archive'): About, Students, Mechanchos, Rooms, Template Slots, Meeting Tracker, Meetings - done, Notes)
  in table year_archives (SQLite 009 / PG 008, included in backups). Then ALL notes are deleted too ("everything else from the
  past year deleted"). Download: Settings → School year → "Past school years" (NOT on the Data page, USER) (/api/year-archives). Step 1 of the wizard now
  downloads the same file (/api/export/archive, still required).
- `transaction()` in db.js is nesting-safe (inner calls join the outer one).

## Excel import rules
- Export "Meeting Tracker" sheet (`/api/export/meetings`, also in "all") = LIKE THE MASTER GRID'S MEETING TRACKER (user request):
  ONE alphabetical list by last name (Name | Class | Mechaneches coloured), one row per girl with all her meeting
  dates ("Oct. 12") across the row, oldest first (user said: not by class). Plain = happened, "RS" red (reason in a cell note), "?" orange = not marked.
  CURRENT SCHOOL YEAR ONLY; past = date <= today OR already marked. Archived years (Settings, `?from=&to=`) use the same
  layout built from the meetings' snapshot names. Student history list on the Students page = all years.
  USER DECISION: the long-term record is only DATE + WHETHER IT HAPPENED (+ student, class, Mechaneches, RS reason).
  No time / day / period / room in history views or this export. (Times stay in the DB because booking needs them.) The importer skips sheets whose name starts with "meeting".
- **"Yearly Schedule"** (history): column blocks side by side, each starting at a "Period" header
  (Period | Time | Student | Class | Teacher | Date | Room | [Room] | Attended); row 2 = "WEEK n- November 22nd".
  Year inferred as the one nearest today; week = Sunday of that date. Attended: y → completed (actual = date),
  RS → rs (reason other, note "Imported from Excel"), RSA → rsa, blank → scheduled. Students matched by full name;
  unknown names are skipped with a warning (the sample had one misspelled name).
  Re-import is idempotent (same student + date + time = existing; only scheduled → marked is updated).
  Imported weeks get status published (draft if in the future), source 'import'. Sample: 315 meetings, 8 weeks
  (Oct 4 – Nov 22, 2026), 312 imported (226 completed, 2 RS, 84 unmarked).
- Original workbook: sheet **"DATA TAB"** = Order | First | Last | AM Class | First, Last (formula) | Mechaneches(short).
  Sheet **"TEMPLATE"** (only that exact name — "Weekly Merging Schedule" has the same columns but is a weekly schedule):
  day names alone in column A start a day; "WEEK n- …" rows skipped; slot rows = Period(A) Time(B) Teacher(E) Room(G)
  (column positions found from header if present). Goes into template **"Regular"** (name editable in preview).
- App exports: sheets "Students", "Mechanchos" (Short Name…), "Rooms", "Template Slots" (Template, Day, Period, Time…).
- Column finding is shared (`listColumns` in importer.js, USER Dec 2026 "make it flexible"): header row in the first 10 rows;
  name = First+Last, or one column like "Last, First" / "Student Name" / any header with name/student/girl; class = any header
  with "class"; Mechaneches = any header with "mechan" (not display/old). New semester adds unknown Mechanchos on Save.
- **Simple student list (any sheet name):** header row with a full-name column (Name / Girl's Name / Student / Full Name…)
  + a Mechaneches column (any header starting "mechan", not "…display…") + Class. Unnamed sheets need all three, so
  Meeting Tracker / weekly-schedule sheets aren't mistaken for student lists. Full name split at the last space
  ("Rivka Leah Gold" → "Rivka Leah" + "Gold"); "Last, First" also accepted; one-word names skipped with a warning;
  new names with 3+ words get a "check the split" warning. Mechaneches written with a title ("Mrs. Levy") is stripped to
  the short name, and the full text becomes the display name of a newly created Mechaneches. Only the first student sheet is used.
- Students matched by whole name "first last" (case/space-insensitive, so the first/last split doesn't matter).
- Importing a template **replaces** all slots of the template with the same name.
- Mechanchos/rooms referenced by students/slots are created automatically.
- Preview (`/api/import/preview`) keeps the parsed file in memory 30 min (token); confirm re-plans against the current DB,
  makes a backup, then applies in one transaction.
- Ignored: "Meeting Tracker", "Weekly Merging Schedule", "Student Schedule - Hang up" (layouts/merge sources, not new data).
- Sample workbook result (verified): 176 students, 10 Mechanchos,
  4 rooms (Mechaneches Room 1/2/3 + an office),
  66 slots (Sun 8, Mon 33, Tue 16, Wed 9). Export→re-import yields zero changes.

## Stage plan
1. **Data management — DONE.** Office logins (first-run setup, add/deactivate users, reset passwords),
   students, Mechanchos, rooms, named weekly availability templates (slots by day; copy day; copy template),
   Excel import with preview + export, backups, placeholder dashboard with counts, settings.
   Weekly Template page is laid out like the "Student Schedule - Hang up" sheet (days side by side).
2. **Weekly scheduling & availability — DONE** (+ two items pulled forward from stage 3 at the user's request:
   simple Completed/RS marking, and importing meeting history from "Yearly Schedule"). See "Weekly scheduling" below.
   Not yet: notes/reminders/special requests in the week prep panel (stage 3), "covering" for another Mechaneches.
3. **Notes & reminders — DONE** (migration 005, server/routes/notes.js, src/components/Notes.jsx, src/pages/Notes.jsx): note =
   text + optional girl / Mechaneches / date + temporary|ongoing + status pending|ongoing|postponed|completed|irrelevant.
   Every field is optional (at least one of text / girl / Mechaneches / date). Trash button on each note = permanent delete.
   Shown automatically: Dashboard + every week page = open notes dated in that week OR with no date; "Add a meeting" for a
   day = notes dated that day; Booking = selected Mechaneches's notes above her slots, a girl's notes under her name;
   girl's record = her notes. Notes page: Open/Done/All, search, print.
   Writing a note never changes the schedule. Still open from stage 3: covering for another Mechaneches, meeting search.
   Was planned as: full tracker views with search/filter by student, Mechaneches, date range, status;
   covering for another Mechaneches; notes & reminders (pending/completed/ongoing/postponed/no longer relevant),
   shown automatically when relevant (week prep, student, Mechaneches, dashboard); print notes.
   Possibly import "Meeting Tracker" sheet (free-text dates like "Oct.12"; mostly duplicates Yearly Schedule).
4. **Publishing — DONE** (details in "Publishing" below). Was planned as: notice-board schedule (Day → Mechaneches → time), changes after publishing highlighted,
   student passes 8 per page (layout in `Sample-Data/Mechaneches Meetings pass MM new.docx`: Date, Class,
   "Dear {Student}, You have a meeting with {teacher} in {Room} at {Time}. Please show the pass to the teacher as you
   leave the classroom. (If the door is closed please knock.)"), per-Mechaneches daily schedules with check boxes,
   print/PDF (browser print), reprint with statuses.
5. **Reports — DONE** (server/routes/reports.js, src/pages/Reports.jsx): Payroll (USER, Dec 2026) = TIME per Mechaneches per
   day: first booked meeting → last booked meeting start + 15 min (unbooked slots, girls taken off and future days don't
   count). Whole day paid even if some meetings were "RS – Mechaneches absent" (listed); ALL of them = "Didn't come" (times
   shown, 0 paid). One explanation box per meeting (meetings.payroll_note, SQLite 006 / PG 003, PUT
   /api/meetings/:id/payroll-note, saved on blur). Mechaneches filter. Excel: sheets Payroll (totals) + Days (remarks).
   "Administration" tab (USER, Dec 2026; adminReport, GET /api/reports/admin + .xlsx; opens on "School year"): one card per
   Mechaneches = table of HER girls (Name | Class | Held | all meetings in the dates as tracker chips, TrackerDate from
   Students.jsx; with another Mechaneches = her initials) + counts (girls, held, average per girl, with another Mechaneches,
   reschedules by reason, not marked, booked, never met); then "Other girls" she met / is booked with (Requested = "By girl /
   Mechaneches" from the requests table, else –) + counts. Header = all meetings held with her. Taken-off girls left out.
   Whose girl = PER MEETING (assigned_mechaneches_id at booking, not is_request): after New semester moves a girl, her old
   Mechaneches still lists her ("Earlier semester · now Mrs. X") with the meetings from then; under her NEW Mechaneches
   those old meetings show first as grey dotted chips with who met her (OldDate, `old: true`), a divider, then hers - and
   are NOT counted for the new one. "School year" here runs to the year's end (bookings
   show); each Reports tab keeps its own dates.
   Before: COMPLETED meetings per Mechaneches who held them, by actual date, for a date range (presets: this/last week, this/last month, school year,
   custom); "Attendance" tab (was Meetings, USER Dec 2026) = filter by dates, status, Mechaneches, girl; columns Date | Time | Period |
   Name | Class | Status (no Mechaneches / Met with); Excel the same (sheet "Attendance"). Screen + Excel + print. Was planned as: by student/Mechaneches/all, date filters (week/month/year/custom), status filters, payroll =
   completed meetings only, Excel/PDF/print.
6. **Permissions & advanced:** finer access levels, confidentiality, optional email.

Historical records must never be overwritten when current data changes (later stages should snapshot names/class/
Mechaneches on meeting rows).

## Design (UI)
- USER PREFERENCE: as few words as possible, no explanation paragraphs / "how it works" boxes / subtitles, no number
  boxes (stat rows) on the Dashboard or week page, light (not bold) text. Short labels ("High", "Room 1"). Show the last-met DATE ("Last met Oct 12"), never "N weeks ago".
- Palette/tokens in `:root` of `src/styles.css` (navy sidebar, blue primary #1f5fae, soft status colors). System font stack.
- Icons: `src/components/Icon.jsx` (inline SVG line icons, no emoji, no icon library). Logo: `src/components/Logo.jsx`.
- Hang-up-sheet layout = `src/components/SheetGrid.jsx` (+ Templates.jsx WeekGrid): each day is a card; cards wrap
  (`auto-fill, minmax(Npx, 1fr)`) on narrow screens; print forces all days in one row, landscape. Rows never wrap;
  rooms shown short ("Room 2") with full name in the tooltip (`shortRoom`).
- Downloads: `sendFile(res, buffer, name, type = XLSX)` in http.js makes the file name header-safe; XLSX / DOCX constants there.
- `[hidden] { display: none !important }` is required (buttons are display:inline-flex; hidden submit buttons in forms).
- Booking screen: each side scrolls inside its own sticky panel.
- Girl pickers (Booking list, All students, Add a meeting, last-minute): each girl has an "All meetings" link that opens her
  whole history (all years) inline (`PastMeetings` from Students.jsx). Add-a-meeting / last-minute picker: with a
  Mechaneches chosen, only HER girls + "+ Other girls (n)" button; searching shows everyone.
- Day headings on screen use `sheetDayShort` ("Wednesday- Nov 25th"), one line, so all day columns line up; print
  documents keep the full `sheetDayLabel`.
- Week page: NO number boxes (user removed them); only the yellow reminders (RS to reschedule, previous week not marked)
  and only when they apply.
- Week Availability tab (draft): trash icon at the right of each slot = DELETE /api/week-slots/:id (not available this week,
  crossed out, click to restore; booked slots refused with a message). No Print button there (USER).
  Under each Mechaneches's slots of a day: a wider divider line with "+" (SheetGrid separator row) = Add a slot prefilled with
  her, that day, same room, next time of the period pattern (`nextSlotFor` in api.js: same period, else next period, else +15 min).
  No Print button on step 3 either (printing = step 4).
  Week slots (add/edit in Availability, last-minute add): same week + day + time + room as another slot = 409 confirm
  ("Room 2 is already used at this time by …", `weekRoomClash`), like template slots. Also asked on "Change the time" and on
  restoring a removed slot. ONE Mechaneches can never have two slots at the same day+time in a week (`mechTwice`: add, edit
  when day/time/Mechaneches change, change the time, restore; message names the slot in the way). The room warning lists EVERY
  slot in that room (+ the booked girl); the booking then skips its own room question (skipRoomCheck). Last-minute add with a girl: room + booking warnings come in ONE 409 (one "Save anyway?").
  Trash: hidden on booked slots; on a slot ADDED this week it deletes for good, so it asks first.
- Notice board printout (.board-paper): bigger text (.84rem), more row space, stronger lines, 6mm paper padding; time never
  wraps, girl's and Mechaneches's names may wrap (USER, Dec 2026). Checked: fits one A4 landscape page.
- Availability / template grids (internal): short Mechaneches name (title in tooltip), columns Time | Mechaneches | Room,
  booked = green dot (tooltip = girl), week changes shown by row colour + legend (no per-row badges), "+" icon to add.
  Tested at ~1250px window width (user's browser is narrower than 1440). `SHOT_W=1250` for scripts/screenshots.mjs.
- Day grids are COMPACT and always one row (all days side by side, `repeat(n, minmax(0,1fr))`, small text, names may wrap) —
  the user wants the whole week on one line like the Excel hang-up sheet. Schedule status column is a tiny mark (✓ / RS / •).
- Dashboard = only THIS week: the week schedule (click to mark Completed/RS) + "Edit this week"
  (opens `#/weeks/ID?tab=booking|schedule`) + "Next week" only if it is prepared (USER: no "Prepare next week" button).
  Under the grid: "‹ Last week" | N meetings | "Next week ›" (open that week's Schedule tab; shown only if that week exists). No "past meetings not marked" banner (USER, Dec 2026). Week page reads `?tab=`.
- BACK ARROW (USER, Dec 2026): every screen shows "← Back" (history.back()) at the top when there is an earlier app screen in
  this tab: each history entry stores history.state.mechDepth (App.jsx useHashRoute); any replaceState must keep
  history.state (Week goTab does). Print pages keep their own Back button.
- Sidebar (user request) = daily work only: Dashboard, Weekly Scheduling, Notes (checkbox icon), then heading "Management":
  Meeting Tracker (= the Students page, #/students), Exports (#/exports, pages/Data.jsx, was "Data"), Reports (two-papers icon);
  then heading "System": Setup (#/settings, Settings.jsx) = tabs School year | Weekly Template | Excel | New semester
  (USER Dec 2026; "New semester" moved here from the Meeting Tracker = SemesterTab in Students.jsx), and Data (#/data/<tab>,
  DataPage.jsx, database icon) = Mechanchos | Rooms | Office staff | Backups (+ "Other office computers" address). The old
  Setup Students tab is GONE (girls are added/edited on the Meeting Tracker). Old #/settings/<moved tab> links redirect. No "Scheduling" heading. The sidebar "Print"
  page (#/publish) is hidden (user, Dec 2026): each week row in Weekly Scheduling has a Print button → #/weeks/ID?tab=publish. ALL SETUP is in
  Settings tabs (`#/settings/<tab>`): students (add/edit), mechanchos, rooms, template, staff (add, reset,
  DELETE, own password), excel (downloads only; USER Dec 2026: the general Excel upload was removed from Settings - girls come in via School year + New semester; #/import still works hidden, e.g. for an empty system), year, backups. Old pages (#/mechanchos, #/rooms, #/templates, #/import,
  #/export) still work but are hidden from the sidebar. Permanent DELETE endpoints for mechanchos/rooms/users (NOT students):
  links are set NULL; past meetings keep snapshot names. Can't delete yourself or the last active user.
- Students page has "Add a student". "New semester" is in Setup -> New semester (USER, Dec 2026: Change classes and/or Change Mechanchos, one window; Excel
  Name + Class and/or Mechaneches column, Mechaneches matched by short/display name without title, unknown ones listed;
  only students.class_name / mechaneches_id change — meetings keep their snapshot Mechaneches, so the tracker keeps the old one;
  POST /api/students/classes takes {id, className?, mechanechesId?}). Was "Change classes" (end of semester; USER: the school MIXES classes every semester, so
  no whole-class renaming): upload Excel with Name + Class (header row in first 10 rows, any sheet; full name / "Last, First" /
  First+Last; matched by whole name; empty class cell = unchanged) → POST /api/students/classes/preview (saves nothing) fills
  the single-girls list (yellow = changes, editable) → Save → POST /api/students/classes {changes:[{id,className}]}. A class change (also the single edit form) updates
  class_name on her not-yet-happened scheduled meetings (date >= today); past meetings keep the old class.
- MEETING TRACKER GRID (USER, Dec 2026): one COLUMN per meeting (1, 2, 3… so meeting 7 of every girl is under each other),
  Name/Class/Mechaneches sticky when scrolling sideways. Saving "New semester" (POST /api/students/classes, any change)
  records today in app_settings 'semester_starts' (JSON; not again within 30 days = corrections; only dates after the year
  start count; /api/students/tracker returns `semesters`). Each semester = its own block of columns after a thick line,
  as wide as the girl with the most meetings in it, numbering from 1 again (trackerGrid in Students.jsx). Columns 70px.
- Students page = like the Master Grid's Meeting Tracker (USER, Dec 2026): Name ("Last, First"; count of girls UNDER the table) | Class | Mechaneches (own colour) | all her
  meeting dates this school year across the row, oldest first (GET /api/students/tracker, one query): GREEN = happened,
  YELLOW = happened with ANOTHER Mechaneches (is_request or mechaneches_id <> assigned; her initials after the date, first
  initial + last-name initial, e.g. "Oct 27 RB", full name in the tooltip; initials also on RS/booked dates),
  red = did not happen (no "RS" text, USER; reason in tooltip), grey "?" = past but not marked, dashed blue = booked (future). No Mechaneches colours (user).
  Narrow fixed Name/Class/Mechaneches columns so ~8 dates fit on one line. Only the TABLE scrolls (title, buttons, filters, column headings
  stay on screen; colour key + girl count at the END of the scroll; .tracker-page flex column, screens wider than 860px). Click a row = edit her. Sort/filter kept.

## Requests (Dec 2026) — SQLite 012 / PG 011, server/routes/requests.js, src/components/Requests.jsx
- Notes page is split down the middle: Notes (left) | Requests (right), each with its own Print (prints only that side:
  body[data-print-side]) and "+" button, Open/Done/All + search.
- Request = girl + Mechaneches (both required, type-to-find pickers) + Requested by girl (default ticked) / by Mechaneches
  + Important + Comments; request_date = the day it was made. Open until a COMPLETED meeting of that girl with that
  Mechaneches dated on/after request_date, or marked done by hand (✓; click again = open again). Trash = delete.
- Booking screen: open requests put the girl on that Mechaneches's list (even if not her own) at the TOP (important first),
  badge "Requested by girl / Mechaneches / girl & Mechaneches" instead of the priority, red "Important", and a "Note"
  link (if a comment) -> #/notes?request=ID (opens that request). Booking her there asks no "not her Mechaneches" question
  (hasOpenRequest, only for a direct booking - moves/swaps still ask); the meeting is still is_request. "Open again" on a
  done request sets request_date = today (so a past meeting doesn't close it again).
- New school year deletes all requests (like notes). Deleting a girl / Mechaneches deletes her requests (ON DELETE CASCADE).
- Marking window says "Reschedule" (was "RS – Reschedule", USER).

## Publishing (stage 4) — migration 004, server/publishing.js, src/pages/Print.jsx, Week.jsx PublishTab
- USER REQUEST: the word "publish" is NOT shown anywhere. Sidebar / step 4 / buttons say "Print"; status `published` is shown
  as "Printed". There is no Publish button: clicking "Print / Save as PDF" on the NOTICE BOARD saves the snapshot
  (POST /api/weeks/:id/publish) after the print dialog; later changes are listed on the Print tab ("Changed since the last
  print") and highlighted on the next board print. Print tab = 3 cards only (Notice board, Student passes, Mechaneches pages).
- Week step 4 "Print & publish". Publish = snapshot of active meetings in `week_publications` (version 1, 2, …) + week status
  published. `changesSince()` compares with the latest snapshot: added / changed (day, time, Mechaneches, room) / cancelled
  (RS or removed; `movedTo` if the girl has another active meeting that week). Header "Publish…" opens step 4.
- Print pages: `#/print/<weekId>/<board|passes|mechanchos>?options` — rendered WITHOUT the sidebar (App.jsx), own
  `@page` via an injected <style> (A4 default, Letter option saved in localStorage). Preview on screen, then browser Print /
  Save as PDF. Options: board `changes=1` (yellow NEW/CHANGED, crossed CANCELLED) `status=1`; passes `days=0,1` `only=changed`
  `per` (default 10; the 8/10 choice was removed from the screen at the user's request) `sort=class|time`; mechanchos `mech=<id>` `days=0,1` (day ticks on the Print tab like passes; USER removed "Show Completed / RS" from this card).
  Board paper A4 / B4 / Letter (own localStorage key 'paper-board'; B4 only for the board).
- Passes copy the Word mail-merge (A4, 2 columns, dotted cut lines): "Date: Nov. 15" + class (bold, right), "Dear <name
  underlined>," … text in a formal serif (Georgia/Cambria/Palatino…, USER Dec 2026); only the girl's NAME stays handwritten ("Ink Free" /
  Segoe Print / Bradley Hand…, `.pass-name`); nothing downloaded. Always 10 per page
  (= the Word file; user removed the 8-per-page option). Each pass auto-shrinks its text if it would overflow.
- Mechaneches schedule: one page per Mechaneches PER DAY (USER, Dec 2026; sorted by day, then name) — Time | Student | Class | Room | Met (tick box) | Comments, "Requested"
  note, 6 ruled lines for comments/requests. Verified with real PDFs (Chrome printToPDF): page counts and sizes correct.

## Supabase (stage "online data", Dec 2026)
- Switch on: put the Session pooler address (`postgresql://postgres.<ref>:<password>@aws-…pooler.supabase.com:5432/postgres`) in
  `data/supabase.txt` and restart. Leftover `[ ]` around the password are removed automatically. No valid address = SQLite.
  First start with an EMPTY Supabase: creates the tables, copies data/mechaneches.db up, renames the local file to
  `mechaneches-before-supabase-<date>.db`, makes a backup (reason `supabase`). Supabase with data: used as is.
- Same SQL for both: write SQLite-style SQL; the translator handles the differences. Use explicit tie-breakers in ORDER BY
  (`, x.id`) because PostgreSQL returns ties in any order. Aliases in camelCase are fine (quoted automatically).
  PG side has helper functions: collation `nocase` (case-insensitive, like COLLATE NOCASE), `sum(boolean)`, `json_array_length(text)`, `mech_now()`.
- Certificate: `server/supabase-ca.crt` (Supabase Root 2021 CA, public, valid to 2031; `pgSsl()` in db.js) — both connections
  (worker + live.js listener) verify the server. Missing file = encrypted but unverified. Tested: wrong CA is refused.
  After its end date (2031-04-26) pgSsl() connects unverified instead of going offline; the Dashboard warns 6 months
  before (certEnding). To renew: Supabase → Database settings → SSL → download, replace the file, push, update every computer.
- Every table has Row Level Security ON with no policies (Supabase's public API can't read anything); the app connects as the
  owner. Only `keep_awake` (one date) is readable by the public key, for the outside keep-awake ping.
- Free plan pauses after ~7 days without activity: the app updates `keep_awake` hourly while any computer runs it; for long
  vacations cron-job.org (user's free account) calls POST https://<ref>.supabase.co/rest/v1/rpc/keep_awake_ping (body {},
  header `apikey: <publishable key>`) daily. The function (SECURITY DEFINER, no parameters) only sets keep_awake.outside_ping
  = now. Dashboard shows a yellow line if outside_ping is > 3 days old (never pinged = no warning) (`keepAwakeLate`).
  New Supabase projects grant anon NOTHING; pg 002 = SELECT on keep_awake; 005 = no function except the ping.
  Verified Dec 2026: publishable key gets 401 on every school table, on direct writes, and on other functions.
- Speed: every query is one trip to Frankfurt (~70 ms). Avoid one-query-per-row loops in screens; combine counts into one query
  (see WEEK_COUNTS / weekSummariesFrom, dashboard; week page = requireWeekWithCounts + one priorities query: 5 + 3 queries). `MECH_DEBUG_SQL=1` logs queries + ms per request. Sessions are cached 30 s,
  currentYearStart() 2 s (and after any local write).
- ANSWER MEMORY (server/cache.js, Dec 2026 "app is slow"): GET answers of the screens' data (CACHEABLE regex: dashboard,
  weeks…, students…, mechanchos, rooms, templates, notes, years) are remembered per URL and served with 0 queries. Cleared
  on ANY write by this server (index.js, before answering) and on every pg NOTIFY from another computer (live.js); while
  LISTEN isn't connected nothing is cached; TTL 2 min. A new cacheable route must not depend on the user. Data written
  outside requests shows within 2 min (TTL); scripts/supabase.js restore sends a NOTIFY. A failed NOTIFY is retried on
  the main connection and logged; a request that saved and then failed still clears the cache and notifies. Browser: api.get shares identical requests in flight (getOnce);
  useLoad remembers the last answer per URL in the tab (60 screens) and shows it AT ONCE on revisit while the fresh answer loads
  (stale-while-revalidate). Logos: read once into server memory, browser keeps them 1 day. /api/auth/status asks the user
  count only until an account exists.
  /api/files uses octet_length(data) (LENGTH read the whole 18 MB file: 2.5 s).
- Unreachable / paused: requests get 503 with a plain-English message (OFFLINE_MESSAGE); start-up retries every 30 s.
- Live updates: any request that changed data (writeCount) -> `dataChanged(X-Tab-Id)` -> SSE to this server's browsers + pg_notify to the
  others. Browser: src/live.js; useLoad() reloads quietly on a change (skips the tab that made it).
- Tested (Dec 2026, Mumbai test project, made-up names): 51 GET screens + 4 Excel files and a 64-step write sequence
  identical between SQLite and Supabase; new school year, import, backup, restore, live updates between two servers.

## Girls' pages, photos, logo, Data tab (Dec 2026)
- Sidebar "Exports" (src/pages/Data.jsx, #/exports; was "Data"): Girls' pages print (#/print/girls?sort=name|mech&mech=, one girl per page, photo top-right,
  Date | Synopsis | Follow-up table), Picture page upload (Word .docx only, server/docx.js reads pictures + nearby names,
  matchGirl; preview lets the office fix the matches) / download, Girls list download (the file used at the new school year).
- student_photos (SQLite 007 / PG 006) = one JPEG data URL per girl (shrunk in the browser); photo box on her record.
  uploaded_files (SQLite 008 / PG 007) = the original uploads (server/files.js); NOT copied into backups (NOT_IN_BACKUP).
  Each upload REPLACES the file of that kind, then runs a plain VACUUM (Dec 2026: failed chunked uploads had left 271 MB of
  dead space = half the 500 MB free plan; cleaned with VACUUM FULL, db now ~40 MB).
  keepFile() with Supabase sends the file in the BACKGROUND on its OWN pg.Client (the pg-worker blocks the whole app while a
  query runs, so an 18 MB upload there froze everything; 1 MB pieces via `data || ?` were also slow). Data page shows
  "Saving…" (in-memory isSaving) and re-checks every 5 s; rows with LENGTH(data) < 4*ceil(size/3) are treated as missing. Photos are saved 30 per request
  (one DELETE + one multi-row INSERT).
- School logo: app_settings 'school_logo' (colour, login page), 'school_logo_print' (black and white, EVERY printout) and
  'school_logo_light' (white on transparent, sidebar) — data URLs; GET /api/logo?kind=print|light (public, falls back to the
  colour one). USER: the logos are fixed — NO change option in the app (no PUT route). Not in the repo (public GitHub).
  USER (Dec 2026): the sidebar shows only the white logo (the "Mechaneches / Meeting Scheduling" brand block was removed);
  Dashboard: "Edit this week" sits right of the schedule's title (ScheduleTab editInTitle -> SheetGrid titleAction).
- Dashboard "Print today" (Sun–Thu of this week): today's Mechaneches pages, today's passes, latest notice board (`from=dash`).

## Review fixes (Dec 21, 2026 - "Mechaneches app fix list" PDF)
- Server never stops on a bad address/cookie (`handle()` wrapper in index.js, 400 for URIError; parseCookies tolerant).
- Supabase bridge (db.js + pg-worker.js): every question has an id, late answers are dropped; keepAlive; no answer in
  25 s = the worker thread is replaced (its connection closes, Supabase drops the question). NO `SET statement_timeout`
  in the worker (a SET inside an aborted transaction blocked the ROLLBACK). 5 s fail-fast after a REAL failure (fast-fail
  answers don't extend it). exec()/multi and everything inside `withLongQueries()` (all Supabase<->SQLite copies) wait
  120 s. A failed transaction rolls back and the next query works (tested on Supabase).
- Backups: written as `.part` then renamed; Supabase copy inside one REPEATABLE READ READ ONLY snapshot (skipped inside a
  transaction: `inTransaction()`); `sessions` + `uploaded_files` left out (both backends). Kept: newyear/import/supabase
  FOREVER, newest 20, newest per day for 60 days.
- Payroll: empty time = no time (was midnight -> 15 min/day). Days with no times = "Hours unknown" (daysNoTimes).
  Year archive Excel now has Payroll + Days sheets (addPayrollSheets/payrollReport exported from routes/reports.js).
- Print: the notice board asks "Printed?" after the print window; only "Yes, printed" saves the snapshot / status.
- Completed can't be dated after today (server + date max). RSA stays RSA when re-saved; nothing else can become RSA (-> RS). Shared `todayIso()` in api.js.
- Template slots: same template+day+time+room = 409 confirm ("Room is already used at this time by …").
- New week / Load template default = template of the latest prepared week (`defaultTemplateId()`), else most slots.
- Week summary: `open` = unbooked slots, `unslotted` = active meetings with no slot (imported). "+ Add slot" never suggests Friday.
- "Change the Mechaneches": 409 confirm if she already has a meeting at that date+time; refused for past school years.
- Live listener: keepAlive + SELECT 1 every 30 s (else reconnect, cache off meanwhile); retry runs once per connection.
- api.js: any POST/PUT/DELETE drops the shared in-flight GETs (a read started before a save is never reused after it).
- UPDATE-APP: npm ci, else npm install; on install/build failure the app task is started again.
- Modal: no close on outside click; Escape / X ask "Close this window?" if something was typed (dirty via onInput/onChange).
- useLoad: only the newest answer counts; a failed REload keeps the screen and shows a toast.
- data/supabase.txt OR supabase.txt.txt is read (computed once); such a file with no address STOPS the app (logged)
  instead of starting an empty local database. Any other name (supabase-off.txt) = local data.
- Settings hides "Other office computers" when HOST is local-only. Photos saved 10 per request. Week step kept in the
  address (?tab=, replaceState). UPDATE-APP.bat stops if git pull fails; uses npm ci.

## Review fixes (Dec 30, 2026)
- Renaming a girl / Mechaneches / room updates the snapshot names on her COMING meetings (status scheduled, date >= today;
  newNameOnComingMeetings in data.js); past / marked meetings keep the old name.
- New weeks / "use another template for a day" never copy slots of a DEACTIVATED Mechaneches.
- Templates: one Mechaneches can't have two slots at the same day + time (400; copy-day skips such doubles).
- Room clashes (two slots, same day + time + room): yellow line on the template page and the week's Availability /
  Booking tabs (`roomClashes` in api.js, RoomClashes in Templates.jsx; one line per day + room + people with all times).
- "Edit this week" on a girl marked Reschedule: "Put a different girl in this slot" / "Free the slot" (she stays
  Reschedule with her reason) + "Change the status". Moving a meeting (any status) makes it Scheduled again, no actual date.
- Templates page stays on a new / duplicated template (justMade ref). Payroll explanation box re-mounts when the saved
  text changes (key = id + note), so a revisit never shows old text.
- Passes without a time (imported) leave out "at …". Back arrow + links ask before leaving unsaved New semester changes
  (src/leave.js setLeaveGuard / okToLeave; the browser's own Back button is not covered).
- Change history also records: a booked slot changed on Availability ('Slot changed'), Finalized, Back to draft, Printed
  (logWeek: week rows with no meeting).
- SCREEN ERRORS: window errors, unhandled promise errors and broken screens (ScreenGuard in main.jsx: "Something went wrong
  on this screen" + Reload) -> POST /api/client-error (logged in; 30 per 10 min; same error once a minute) -> server.log
  "Screen error (...)" -> System health problems. Server messages shown on screen (err.data) are not reported.
- pg-translate ID_TABLES gained 'requests' (on Supabase a new request came back empty); unit test: every SQLite table with
  `id INTEGER PRIMARY KEY` must be in ID_TABLES.
- TESTS: test/screens.test.js opens 24 screens in headless Chrome/Edge (found automatically, CHROME_PATH overrides; skipped
  if none or if dist/ is out of date -> npm run build) on a temp server; fails on exceptions, console errors, red error
  boxes, the broken-screen message, the login page, or "Screen error" in the log. Moves by location.hash (full reloads pile
  up SSE connections). `npm run test:supabase` = api tests on a SEPARATE Supabase TEST project (address in
  data/supabase-test.txt): refused if it is the school's project (same ref as data/supabase.txt); a project with data is
  emptied only if marked app_settings test_project = yes (set by the first run). Tests change data only via srv.sql()
  (SQLite or Supabase; on Supabase it sends a NOTIFY so the server forgets its answers).

## Jan 1, 2027 changes
- Dashboard Notes box has "+ Request" too (RemindersBox withRequest). Her record (Meeting Tracker) and the Mechaneches window
  show their open requests (RequestsBox; GET /api/requests?studentId= / ?mechanechesId=).
- Schedule (Dashboard + week Schedule tab): the empty circle (.st-mark, only not-marked meetings dated today or earlier, not
  in Edit mode) = ONE click Completed (actual date = meeting date). Clicking the girl's name still opens the full window.
- Reschedule reasons + 'schedule_change' (Schedule change) and 'teacher_overtime' (Teacher overtime): SQLite 013 (meetings
  rebuilt) / PG 012 (CHECK replaced). Lists: RS_REASONS (src/api.js) = RS_REASON_KEYS (server/scheduling.js), changelog, exporter, reports.
  Report counts: `reasons: { key: n }` (no more girlAbsent/mechAbsent/otherRs).
- Reports -> Administration: the counts are BIG (AdminStats: number + label) ABOVE each table (screen + print); reschedules
  last with the breakdown under it.
- Setup tabs = Weekly Template | New semester | School year (default Weekly Template). School year tab also has the
  Picture page card (upload/download, was on Exports). Setup -> Excel is gone (#/settings/excel -> #/exports/main).
- Exports (#/exports/<tab>, pages/Data.jsx) = Main (Excel downloads; "all" file = "Mechaneches Meeting System All Data <date>.xlsx";
  girls list) | Mechaneches Booklet (#/print/booklet?parts=cover,log,girls&mech=&sort=name, pages/Booklet.jsx): per Mechaneches
  (by last name) cover page (purple border, school name, "Mechaneches Log", Hebrew year from the school year = hebrewYear(),
  her name, colour logo), log (her CURRENT girls "Last, First" + Meeting 1-6 empty boxes, 24 per page), her girls' pages
  (GirlPage from Print.jsx); sort=name puts all girls' pages by name at the end. Made from the Word files "Mechaneches log
  cover" / "Mechaneches logs". School name = app_settings 'school_name' (typed on the Booklet tab, PUT /api/booklet/school-name;
  never in the code - public repo). GET /api/booklet.

## Restart detection
- `server/selfcheck.js`: if any file under server/ is newer than the running process, `/api/auth/status` returns
  `restartNeeded: true` and the UI shows a yellow "The app was updated, please restart" banner. Unknown API routes return a
  plain-English "please restart the app" message. (The user often refreshes the browser without restarting the server.)

## Testing tips
- `npm test` runs everything (about 20 s; screens.test.js needs a current `npm run build`): test/unit.test.js (times, dates, SQL translator, guessTime),
  test/migrations.test.js (SQLite and PG migrations give the same tables/columns, RLS on every PG table, numbering),
  test/api.test.js (starts server/index.js on a temp MECH_DATA_DIR, random port, MECH_PG_URL removed; whole flow with
  made-up names). Add a test for every new rule. NEVER real names in tests (public repo).
- Visual check: `scripts/screenshots.mjs` (headless Chrome over CDP; instructions at the top of the file). Never kill
  processes by name (`pkill node`) — the user may have the real app running; kill test processes by PID.
- Use a scratch DB: `MECH_DATA_DIR=/some/tmp PORT=3999 node server/index.js`.
- API needs cookie + `X-Requested-With: mechaneches` header for POST/PUT/DELETE.
- Windows scripts can't be executed on the Mac — test them on the Windows PC.
