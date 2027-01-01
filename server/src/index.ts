import { join, resolve } from 'node:path';
import { openDb } from './db.ts';
import { createJobsRepo } from './jobs.ts';
import { createApp } from './http.ts';
import { createLinkedinStore } from './linkedin.ts';

const root = resolve(import.meta.dirname, '..', '..');
const port = Number(process.env.PORT) || 4177;
const db = openDb(join(root, 'data', 'tracker.db'));
const repo = createJobsRepo(db);
const cvDir = join(root, 'cvs');

createApp({ repo, cvDir, dataDir: join(root, 'data'), lettersDir: join(root, 'letters'), linkedin: createLinkedinStore(db, repo) }).listen(port, '127.0.0.1', () => {
  console.log(`MY-Tracker listening on http://127.0.0.1:${port} (MCP at /mcp)`);
});
