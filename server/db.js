import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.TRACKER_DATA_DIR || path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = path.join(DATA_DIR, 'tracker.db');

const SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE IF NOT EXISTS materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  start_ym TEXT,
  end_ym TEXT
);
CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE,
  is_hp INTEGER NOT NULL DEFAULT 0,
  carry_forward INTEGER NOT NULL DEFAULT 0,
  UNIQUE (material_id, name)
);
CREATE TABLE IF NOT EXISTS prices (
  incident_id INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  ym TEXT NOT NULL,
  price REAL NOT NULL,
  PRIMARY KEY (incident_id, ym)
);
CREATE TABLE IF NOT EXISTS hp_methods (
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  ym TEXT NOT NULL,
  method TEXT NOT NULL,
  sources TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (material_id, ym)
);
CREATE TABLE IF NOT EXISTS baselines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  price REAL NOT NULL,
  start_ym TEXT NOT NULL,
  end_ym TEXT
);
CREATE TABLE IF NOT EXISTS components (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);
CREATE TABLE IF NOT EXISTS component_materials (
  component_id INTEGER NOT NULL REFERENCES components(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id),
  pct REAL NOT NULL,
  PRIMARY KEY (component_id, material_id)
);
CREATE TABLE IF NOT EXISTS fvs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);
CREATE TABLE IF NOT EXISTS fv_components (
  fv_id INTEGER NOT NULL REFERENCES fvs(id) ON DELETE CASCADE,
  component_id INTEGER NOT NULL REFERENCES components(id),
  pct REAL NOT NULL,
  PRIMARY KEY (fv_id, component_id)
);
`;

// The database file lives in a OneDrive / SharePoint synced folder. An editor keeps it
// open; a viewer opens it read-only per request and closes it again so that OneDrive can
// replace the file when a newer version arrives.
let db = null;
let readOnly = false;
export function openDb(ro = false) {
  if (db && readOnly === ro) return;
  closeDb();
  if (ro && fs.existsSync(DB_PATH)) {
    db = new DatabaseSync(DB_PATH, { readOnly: true });
    db.exec('PRAGMA foreign_keys = ON;');
  } else {
    db = new DatabaseSync(DB_PATH);
    db.exec(SCHEMA);
    migrate();
    ro = false;
  }
  readOnly = ro;
}
/** Columns added after the first release. */
function migrate() {
  const cols = db.prepare('PRAGMA table_info(baselines)').all().map((c) => c.name);
  // kind: 'fixed' (a number), 'qoq' / 'hoh' / 'yoy' (calculated from the previous quarter / half-year / fiscal year).
  if (!cols.includes('kind')) db.exec("ALTER TABLE baselines ADD COLUMN kind TEXT NOT NULL DEFAULT 'fixed'");
  // calc: average / median / max / min, only for qoq and hoh.
  if (!cols.includes('calc')) db.exec('ALTER TABLE baselines ADD COLUMN calc TEXT');
}

export function closeDb() {
  if (!db) return;
  try { db.close(); } catch { /* already closed */ }
  db = null;
}

export const all = (sql, ...a) => db.prepare(sql).all(...a);
export const get = (sql, ...a) => db.prepare(sql).get(...a);
export const run = (sql, ...a) => db.prepare(sql).run(...a);
export function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}
