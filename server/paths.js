import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.MECH_DATA_DIR || path.join(ROOT_DIR, 'data');
export const BACKUP_DIR = path.join(DATA_DIR, 'backups');
export const LOG_DIR = path.join(DATA_DIR, 'logs');
export const DB_FILE = path.join(DATA_DIR, 'mechaneches.db');
export const DIST_DIR = path.join(ROOT_DIR, 'dist');
export const MIGRATIONS_DIR = path.join(ROOT_DIR, 'server', 'migrations');
export const MIGRATIONS_PG_DIR = path.join(ROOT_DIR, 'server', 'migrations-pg');

for (const d of [DATA_DIR, BACKUP_DIR, LOG_DIR]) fs.mkdirSync(d, { recursive: true });
