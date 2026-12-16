#!/bin/bash
# Mac (for testing): double-click this file to start the app and open it in the browser.
# Close this Terminal window (or press Ctrl+C) to stop the app.
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Download the LTS version from https://nodejs.org and try again."
  read -r -p "Press Enter to close..." ; exit 1
fi

# The installed parts must come from THIS computer: a node_modules folder copied from Windows does not work on a Mac.
if [ -d node_modules ] && { [ ! -x node_modules/.bin/vite ] || ! ls node_modules/@rollup 2>/dev/null | grep -q darwin; }; then
  echo "The installed parts were copied from another computer - reinstalling them for this Mac..."
  rm -rf node_modules
fi
if [ ! -d node_modules ]; then
  echo "First run: installing (needs internet once)..."
  npm install || { read -r -p "Install failed. Press Enter to close..." ; exit 1; }
fi

# Parts added in a later version (e.g. the Supabase connector "pg"): install them if missing.
if [ ! -d node_modules/pg ]; then
  echo "Installing a new part the app needs (needs internet)..."
  npm install || { read -r -p "Install failed. Press Enter to close..." ; exit 1; }
fi

if [ ! -f dist/index.html ] || [ -n "$(find src index.html -newer dist/index.html 2>/dev/null | head -1)" ]; then
  echo "Building the app..."
  npm run build || { read -r -p "Build failed. Press Enter to close..." ; exit 1; }
fi

(sleep 2; open "http://localhost:3000") &
node server/index.js
