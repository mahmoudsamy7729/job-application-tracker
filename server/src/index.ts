import { join, resolve } from 'node:path';
import { openDb } from './db.ts';
import { createJobsRepo } from './jobs.ts';
import { createApp } from './http.ts';

const root = resolve(import.meta.dirname, '..', '..');
const port = Number(process.env.PORT) || 4177;
const repo = createJobsRepo(openDb(join(root, 'data', 'tracker.db')));
const cvDir = join(root, 'cvs');

createApp({ repo, cvDir, dataDir: join(root, 'data') }).listen(port, '127.0.0.1', () => {
  console.log(`MY-Tracker listening on http://127.0.0.1:${port} (MCP at /mcp)`);
});
