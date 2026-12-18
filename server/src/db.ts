import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS jobs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  company     TEXT NOT NULL,
  url         TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  source      TEXT,
  location    TEXT,
  status      TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  applied_at  TEXT,
  updated_at  TEXT NOT NULL,
  rating      TEXT
);
CREATE TABLE IF NOT EXISTS events (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  at     TEXT NOT NULL,
  type   TEXT NOT NULL,
  text   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_job ON events(job_id);
CREATE TABLE IF NOT EXISTS base_cv (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  markdown TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS linkedin_runs (
  id          TEXT PRIMARY KEY,
  started_at  TEXT NOT NULL,
  finished_at TEXT,
  state       TEXT NOT NULL,
  stopped     TEXT,
  opened      TEXT NOT NULL DEFAULT '{}',
  countries   INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS linkedin_candidates (
  id           TEXT PRIMARY KEY,
  run_id       TEXT NOT NULL,
  country      TEXT NOT NULL,
  keyword      TEXT NOT NULL,
  title        TEXT NOT NULL,
  company      TEXT NOT NULL,
  location     TEXT NOT NULL DEFAULT '',
  posted       TEXT NOT NULL DEFAULT '',
  notes        TEXT NOT NULL DEFAULT '',
  header       TEXT NOT NULL DEFAULT '[]',
  description  TEXT NOT NULL DEFAULT '',
  signals      TEXT NOT NULL DEFAULT '',
  skip         TEXT NOT NULL DEFAULT '',
  state        TEXT NOT NULL DEFAULT 'new',
  collected_at TEXT NOT NULL,
  opened_at    TEXT,
  requested    INTEGER NOT NULL DEFAULT 0
);
`;

export function openDb(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  // Databases made before ratings existed lack the column.
  const cols = db.prepare('PRAGMA table_info(jobs)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'rating')) db.exec('ALTER TABLE jobs ADD COLUMN rating TEXT');
  // Collection runs made before countries shared openPerRun lack the count.
  const runCols = db.prepare('PRAGMA table_info(linkedin_runs)').all() as { name: string }[];
  if (!runCols.some((c) => c.name === 'countries')) db.exec('ALTER TABLE linkedin_runs ADD COLUMN countries INTEGER NOT NULL DEFAULT 1');
  // Candidates stored before the assistant could request unopened ones lack the flag.
  const candCols = db.prepare('PRAGMA table_info(linkedin_candidates)').all() as { name: string }[];
  if (!candCols.some((c) => c.name === 'requested')) db.exec('ALTER TABLE linkedin_candidates ADD COLUMN requested INTEGER NOT NULL DEFAULT 0');
  return db;
}
