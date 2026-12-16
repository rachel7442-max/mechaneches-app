# Mechaneches Meeting Scheduling System

A web app for the school office that replaces the Mechaneches meetings Excel workbook.
It runs **only on the school's own network**: no internet, no cloud, no monthly costs.

- One computer (the **server**, a Windows PC) runs the app all the time.
- Office staff open it in **Chrome, Edge or Safari** at `http://SERVERNAME:3000`.
- All the information is kept in **one file** on the server: `data\mechaneches.db`.
- Backups are made automatically into `data\backups\`.

**Built so far:** Stage 1 (office logins, students, Mechanchos, rooms, weekly availability templates,
Excel import with preview and export, backups, dashboard) and Stage 2 (weekly scheduling: prepare a week from the
template, week-only changes, booking girls by priority, marking meetings Completed / RS, past history imported from Excel).

---

## 1. Running it on your own computer (for testing / development)

You need **Node.js version 22.13 or newer** (the "LTS" version from https://nodejs.org).

### On the Mac
- **Easiest:** double-click **`START-APP-MAC.command`** in this folder.
  The first time, macOS may say it "cannot be opened". Then right-click it → **Open** → **Open**.
  It installs and builds if needed, starts the app, and opens the browser at http://localhost:3000.
  To stop: close the Terminal window (or press Ctrl+C in it).
- **Or in the VS Code terminal:**
  ```
  npm install        (only the first time, and after package changes)
  npm run build      (after changing anything in src/)
  npm start          (starts the app at http://localhost:3000)
  ```
- **While developing the screens:** `npm run dev` and open http://localhost:5173.
  Changes to the screens appear instantly, and the server restarts itself when server files change.

### On a Windows computer
Double-click **`START-APP.bat`**. Keep its black window open while using the app; closing it stops the app.

The test data on your computer is separate from the school's data: each computer has its own `data` folder.

---

## 2. Installing it on the school server (one time)

1. **Install Node.js** on the server: https://nodejs.org → "LTS" → Windows Installer (.msi). Accept all the defaults.
2. **Copy this app folder** to the server, for example to **`C:\MechanechesApp`**.
   - Use a normal local folder. Not a network drive, not inside OneDrive.
   - Don't copy your own `data` folder (that has your test data), unless you want to start with it.
   - If the server has **no internet**, also copy the `node_modules` and `dist` folders — best taken from your
     **Windows** computer after running `npm install` and `npm run build` there.
3. In `C:\MechanechesApp`, double-click **`INSTALL-AUTOSTART.bat`** and click **Yes** when Windows asks for permission.
   It will:
   - install and build the app (needs internet the first time, unless you copied `node_modules` and `dist`),
   - create a Windows **Scheduled Task** that starts the app whenever the computer starts
     (also after Windows updates), even if nobody logs in, and restarts it if it ever stops,
   - open **port 3000** in the Windows Firewall for the school network (private/domain networks only — never public ones),
   - start the app and show the address(es) office computers should use.
4. Open http://localhost:3000 on the server. The first time it asks you to **create the first office account**.
5. Go to **Import from Excel** and load the Master grid workbook.
6. **Power settings:** the server must not go to sleep. Windows Settings → System → Power → *When plugged in, put my device to sleep after*: **Never**.

To remove the automatic start: double-click **`UNINSTALL-AUTOSTART.bat`** (your data is kept).

---

## 3. How the office opens it

On each office computer, run **`MAKE-OFFICE-SHORTCUT.bat`** once (copy just that file over on a USB stick, or open it
from a shared folder). It asks for the server's computer name and puts a **"Mechaneches Meetings"** shortcut on the desktop.

- The address is `http://SERVERNAME:3000` (for example `http://OFFICE-SERVER:3000`).
- If the name doesn't work, use the server's number address instead (e.g. `http://192.168.1.20:3000`) —
  `INSTALL-AUTOSTART.bat` shows it, and it is also printed in `data\logs\server.log`.
- Several people can use it at the same time. Changes are saved immediately.
- Each staff member should have their own login (Settings → Add office user).

---

## 4. Updates (new versions)

You develop on your Mac/Windows computer and test there with your own test data.
The school's real data stays on the server and is never overwritten by an update.

**With GitHub (once it's set up):**
1. On your computer: commit and push the changes.
2. On the server: double-click **`UPDATE-APP.bat`**. It stops the app, downloads the latest version (`git pull`),
   installs, builds, and starts the app again (about a minute).

**Without GitHub:** copy the new version of the app files over the old ones on the server
(**never** copy over the server's `data` folder), then double-click **`UPDATE-APP.bat`**.

When the app starts it automatically upgrades the database if the new version needs it ("migrations"),
always keeping the existing data. A backup is made at every start, so there is always a copy from just before an update.

---

## 5. A new school year

Once a year, when you have the new list of girls:

1. Prepare an Excel file with the new girls: columns **Name**, **Mechaneches**, **Class** (one girl per row).
2. In the app: **Settings → Start a new school year…**
3. Choose the first day of the new year and the Excel file. A preview shows exactly what will happen:
   - last year's meetings are **archived** — they disappear from all screens, but stay downloadable under
     **Settings → Past school years**;
   - new girls are added; returning girls (same name) are kept and updated;
   - girls who are **not** on the new list are removed (tick the box after checking the list);
   - weekly templates, rooms, Mechanchos and office accounts stay as they are.
4. Click **Start school year**. A backup is made first.

## 6. Backups

- Made automatically: **every time the app starts**, **once a day**, and **before every Excel import**.
- Also: Settings → **Back up now**.
- Stored in `data\backups\` on the server. The newest **60** are kept.
- **Extra safety (recommended):** now and then copy the `data\backups` folder to a USB stick or another computer.

### Restoring a backup
1. Stop the app: run `UNINSTALL-AUTOSTART.bat` (or close the START-APP window).
2. In the `data` folder, rename `mechaneches.db` to `mechaneches-broken.db` (and delete `mechaneches.db-wal` / `mechaneches.db-shm` if they exist).
3. Copy the backup you want from `data\backups` into `data` and rename it to `mechaneches.db`.
4. Start the app again: run `INSTALL-AUTOSTART.bat` (or `START-APP.bat`).

---

## 7. If something goes wrong

| Problem | What to do |
|---|---|
| Office computers can't open the app | Is the server on? On the server, open http://localhost:3000. If that works, try the number address instead of the name. |
| It doesn't work on the server either | Restart the server computer (the app starts by itself). Still not working? Look at `data\logs\server.log` and `data\logs\supervisor.log`. |
| Forgot a password | Another office user can reset it in Settings. |
| Everyone forgot their password | On the server, open Command Prompt in the app folder and type `node scripts\reset-password.js` to see the usernames, then `node scripts\reset-password.js USERNAME NEWPASSWORD`. |

---

## 8. Privacy

School data must **never** go to GitHub or the internet. The `.gitignore` file keeps out the `data` folder,
the `Sample-Data` folder, and every `.xlsx`, `.docx` and `.db` file. Students' "Additional information" is only
visible to logged-in office staff and is left out of Excel exports unless you tick the box.

---

## For developers

- **Frontend:** React, built with Vite into `dist/` (`src/`).
- **Backend:** Node.js built-in `http` + built-in SQLite (`node:sqlite`), no web framework (`server/`).
- **Excel:** `exceljs` — the only package the running app needs.
- **Database changes:** add a new numbered file in `server/migrations/` (e.g. `002_weekly_schedule.sql`).
  Never edit a migration that has already run. See `CLAUDE.md` for all project decisions and the stage plan.
