// Both databases must end up with the same tables and columns: a schema change needs a file in BOTH
// server/migrations (SQLite) and server/migrations-pg (Supabase).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dir = name => path.join(import.meta.dirname, '..', 'server', name);
const files = d => fs.readdirSync(dir(d)).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort();

function sqliteLayout() {
  const db = new DatabaseSync(':memory:');
  for (const f of files('migrations')) db.exec(fs.readFileSync(path.join(dir('migrations'), f), 'utf8'));
  const layout = {};
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
    layout[name] = db.prepare(`PRAGMA table_info(${name})`).all().map(c => c.name).sort();
  }
  return layout;
}

function pgLayout() {
  const layout = {};
  const sql = files('migrations-pg').map(f => fs.readFileSync(path.join(dir('migrations-pg'), f), 'utf8')).join('\n')
    .replace(/--.*$/gm, '');
  for (const m of sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(\w+)\s*\(([\s\S]*?)\n\);/g)) {
    layout[m[1]] = m[2].split('\n').map(l => l.trim().split(/\s+/)[0].replace(/,$/, ''))
      .filter(w => w && !/^(PRIMARY|UNIQUE|FOREIGN|CHECK|CONSTRAINT)$/i.test(w) && /^\w+$/.test(w));
  }
  for (const m of sql.matchAll(/ALTER TABLE (\w+) ADD COLUMN (?:IF NOT EXISTS )?(\w+)/g)) layout[m[1]].push(m[2]);
  for (const m of sql.matchAll(/ALTER TABLE (\w+) DROP COLUMN (?:IF EXISTS )?(\w+)/g)) layout[m[1]] = layout[m[1]].filter(c => c !== m[2]);
  for (const m of sql.matchAll(/DROP TABLE (?:IF EXISTS )?(\w+)/g)) delete layout[m[1]];
  for (const k of Object.keys(layout)) layout[k].sort();
  return layout;
}

test('SQLite and Supabase migrations give the same tables and columns', () => {
  const lite = sqliteLayout(), pg = pgLayout();
  delete pg.keep_awake; // Supabase only: the date the keep-awake ping updates
  assert.deepEqual(Object.keys(pg).sort(), Object.keys(lite).sort(), 'tables differ');
  for (const t of Object.keys(lite)) assert.deepEqual(pg[t], lite[t], `columns of ${t} differ`);
});

test('every Supabase table has Row Level Security switched on', () => {
  const sql = files('migrations-pg').map(f => fs.readFileSync(path.join(dir('migrations-pg'), f), 'utf8')).join('\n');
  for (const t of Object.keys(pgLayout())) {
    assert.match(sql, new RegExp(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`), `${t} has no RLS`);
  }
});

test('migration numbers have no gaps or doubles', () => {
  for (const d of ['migrations', 'migrations-pg']) {
    const nums = files(d).map(f => Number(f.slice(0, 3)));
    assert.deepEqual(nums, nums.map((_, i) => i + 1), d);
  }
});
