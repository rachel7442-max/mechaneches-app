# Mechaneches Meeting Scheduling System

An app for the school office to plan and keep track of the girls' meetings with their Mechaneches.

## What it does

- **Plans each week.** The week starts from the regular timetable of when each Mechaneches is available.
  Changes for that week only are easy to make, and girls are booked into the open times.
- **Shows who should be next.** Girls who haven't met for a long time, or whose last meeting didn't happen,
  come first.
- **Prints everything for the week:** the notice board schedule, a pass for each girl to give her teacher,
  and a page for each Mechaneches with their meetings and room for comments.
- **Keeps track of every meeting:** which happened, and which were rescheduled and why.
  Each girl's record shows all her meetings for the year at a glance.
- **Handles last-minute changes:** a new time, a different girl, or a girl taken off.
  It also shows what changed since the schedule was last printed.
- **Keeps notes and reminders** about a girl, a Mechaneches or a date. They show up by themselves where they matter.
- **Gives reports:** all meetings for any dates, and payroll (how long each Mechaneches was needed each day).
- **Works with Excel:** import the list of girls and the timetable, and export everything.
- **Runs the school year:** changing classes each semester, and starting a new year with a new list of girls.
- **Lets several staff work at once**, each with their own login, from any office computer.

## How it runs

- The app runs on the office computers (and on the school server, which runs it all the time).
- Staff open it in **Chrome, Edge or Safari**: `http://localhost:3000` on the computer itself,
  or `http://SERVERNAME:3000` from another computer on the school network.
- **The data is kept online in Supabase** (free plan, in Frankfurt), so every office computer sees the same
  girls and meetings, and changes appear on the other screens by themselves.
- The address and password of the online database are in the file `data\supabase.txt`.
  That file is **never** on GitHub. Without it the app keeps its data only on that computer
  (in `data\mechaneches.db`).
- Backups are made automatically into `data\backups\` on every computer that runs the app.

---

## 1. Installing it on a computer

### What you need (once per computer)
- **Node.js** version 22.13 or newer: https://nodejs.org → the **LTS** button. Accept all the defaults.
- **Git**: https://git-scm.com → Download. Accept all the defaults. (A Mac may already have it.)

### Download the app
**Windows:** open **Command Prompt** (Start → type `cmd`) and type:
```
cd C:\
git clone https://github.com/rachel7442-max/mechaneches-app.git MechanechesApp
```
This makes the folder `C:\MechanechesApp`. Use a normal local folder, not a network drive or OneDrive.

**Mac:** open **Terminal** and type:
```
cd ~/Documents
git clone https://github.com/rachel7442-max/mechaneches-app.git MechanechesApp
```

### Connect it to the online data
1. Copy `supabase.txt` from the `data` folder of a computer where the app already works, using a **USB stick**.
   Never email it or paste it in a chat: it is the password to all the school's data.
2. In the new app folder, make a folder called `data` and put `supabase.txt` inside it.

Without this file the app starts with a new, **empty** database on that computer.

### Start it
- **Windows:** double-click **`START-APP.bat`**. Keep its black window open while using the app; closing it stops the app.
- **Mac:** double-click **`START-APP-MAC.command`**. The first time macOS may say it "cannot be opened":
  right-click it → **Open** → **Open**. To stop: close the Terminal window.

The first start takes a few minutes: it installs and builds the app by itself (needs internet), then opens the browser.

---

## 2. The school server (runs the app all the time)

1. Install it as in section 1 (Node.js, Git, download, `data\supabase.txt`).
2. In `C:\MechanechesApp`, double-click **`INSTALL-AUTOSTART.bat`** and click **Yes** when Windows asks for permission.
   It will:
   - install and build the app,
   - create a Windows **Scheduled Task** that starts the app whenever the computer starts
     (also after Windows updates), even if nobody logs in, and restarts it if it ever stops,
   - open **port 3000** in the Windows Firewall for the school network (private/domain networks only, never public ones),
   - start the app and show the address(es) office computers can use.

   For safety the app runs under a Windows account with very few rights ("Local Service"): it can only run itself
   and save in its own `data` folder. The install also **locks** `C:\MechanechesApp`: only an administrator can change
   its files, and only an administrator can open the `data` folder (it holds the database password).
   So on this computer, update with `UPDATE-APP.bat` (it asks for administrator permission).
3. **Power settings:** the server must not go to sleep. Windows Settings → System → Power →
   *When plugged in, put my device to sleep after*: **Never**.

To remove the automatic start: double-click **`UNINSTALL-AUTOSTART.bat`** (the data is kept).

### Opening it from other office computers
Either install the app on that computer too (section 1), or run **`MAKE-OFFICE-SHORTCUT.bat`** there once:
it asks for the server's computer name and puts a **"Mechaneches Meetings"** shortcut on the desktop.
If the name doesn't work, use the server's number address (e.g. `http://192.168.1.20:3000`):
`INSTALL-AUTOSTART.bat` shows it, and it is also in `data\logs\server.log`.

---

## 3. Getting a new version

When a new version has been uploaded to GitHub:

- **Windows:** double-click **`UPDATE-APP.bat`**. It stops the app, downloads the latest version from GitHub,
  installs, builds and starts the app again (about a minute).
- **Mac:** in Terminal, in the app folder, type `git pull`, then start the app again.

Updates never touch the data. If the new version needs a change to the database, the app does it by itself when it
starts, keeping all the existing data.

---

## 4. Internet and Supabase

- The computers need **internet** to use the app. If the internet (or Supabase) is down, the app shows a message
  and starts working again by itself when the connection is back.
- The free Supabase plan **pauses** a project after about 7 days without use. To prevent this:
  - while any computer runs the app, it keeps the database awake by itself;
  - for long vacations, a free daily job on **cron-job.org** keeps it awake;
  - if that job stopped working for more than 3 days, the **Dashboard** shows a yellow warning.
- If the project ever got paused: sign in at https://supabase.com, open the project and click **Restore**.

---

## 5. A new school year

**Settings → School year → Start a new school year…**

1. **Download this year's meetings** (Excel with two tabs: *Meetings - done* and *Meetings - all*). Keep that file
   safe: the app cannot start the new year until it has been downloaded.
2. **Upload the new list of girls:** an Excel file with the columns **Name**, **Class** and **Mechaneches**
   (one girl per row).
3. Check the preview and click start. A backup is made first. Then:
   - all weeks and meetings from before the new year are **deleted**;
   - new girls are added; returning girls (same name) are kept and updated;
   - girls who are **not** on the new list are removed (tick the box after checking the list);
   - templates, rooms, Mechanchos and office accounts stay as they are.

**Change of classes during the year** (the classes are mixed every semester): Students → **Change classes**,
upload an Excel with **Name** and **Class**, check the list, then Save.

---

## 6. Backups

- Made automatically: **every time the app starts**, **once a day**, and **before every Excel import**.
  Also: Settings → Backups → **Back up now**.
- Each computer that runs the app keeps its own copies of the online data in `data\backups\`. The newest **60** are kept.
- **Extra safety (recommended):** now and then copy the `data\backups` folder to a USB stick.

### Restoring a backup
This **replaces everything** in the online database with the backup, for all computers.

1. Open Command Prompt (or Terminal) in the app folder.
2. Type `node scripts/supabase.js restore data/backups/<the backup file name>` and answer **YES**.
3. Restart the app on every computer.

`node scripts/supabase.js status` shows which database the app uses and how much is in it.

---

## 7. If something goes wrong

| Problem | What to do |
|---|---|
| "The app cannot reach the online database" | Check the computer's internet. Check on https://supabase.com that the project isn't paused. |
| Yellow "The app was updated" line | Close the app and start it again (or restart the server computer). |
| Office computers can't open the app on the server | Is the server on? On the server, open http://localhost:3000. If that works, try the number address instead of the name. |
| It doesn't work on the server either | Restart the server computer (the app starts by itself). Still not working? Look at `data\logs\server.log` and `data\logs\supervisor.log`. |
| Forgot a password | Another office user can reset it in Settings → Office staff. |
| Everyone forgot their password | In the app folder type `node scripts/reset-password.js` to see the usernames, then `node scripts/reset-password.js USERNAME NEWPASSWORD`. |

---

## 8. Privacy

- School data **never** goes to GitHub. The `.gitignore` file keeps out the `data` folder (including `supabase.txt`
  and the backups), the `Sample-Data` folder, training videos, and every `.xlsx`, `.docx` and `.db` file.
- This GitHub page is **public**: never put real names of girls or Mechanchos in the code or its examples.
- The online data is protected: the connection is encrypted and checked, and the database refuses everything except
  the app itself (and the keep-awake ping).
- Girls' "Additional information" is only visible to logged-in office staff, never printed, and left out of Excel
  exports unless you tick the box.

---

## For developers

- **Frontend:** React, built with Vite into `dist/` (`src/`). `npm run dev` → http://localhost:5173 (screens update instantly).
- **Backend:** Node.js built-in `http` and `node:sqlite`, no web framework (`server/`).
- **Packages the running app needs:** `exceljs` (Excel) and `pg` (Supabase).
- **Database changes:** a new numbered file in **both** `server/migrations/` (SQLite) and `server/migrations-pg/` (Supabase).
  Never edit one that has already run.
- See `CLAUDE.md` for all project decisions.
