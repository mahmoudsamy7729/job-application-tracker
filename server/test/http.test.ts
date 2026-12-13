import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { createApp } from '../src/http.ts';
import { openDb } from '../src/db.ts';
import { createJobsRepo } from '../src/jobs.ts';

const EXT = 'chrome-extension://abcdefghijklmnop';
const job = { title: 'Backend Engineer', company: 'Acme', url: 'https://www.linkedin.com/jobs/view/123/', description: 'Go backend role' };

async function withServer(fn: (base: string, repo: ReturnType<typeof createJobsRepo>) => Promise<void>) {
  const repo = createJobsRepo(openDb(':memory:'));
  const server = createApp({ repo, cvDir: tmpdir() }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`, repo);
  } finally {
    server.close();
  }
}

const post = (base: string, body: unknown, origin = EXT) =>
  fetch(`${base}/api/jobs`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) });

test('health', () => withServer(async (base) => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
}));

test('POST /api/jobs creates then updates', () => withServer(async (base) => {
  const first = await post(base, job);
  assert.equal(first.status, 201);
  assert.equal((await first.json()).created, true);
  const second = await post(base, { ...job, url: job.url + '?trackingId=1' });
  assert.equal(second.status, 200);
  const body = await second.json();
  assert.equal(body.created, false);
  assert.equal(body.job.status, 'applied');
}));

test('POST /api/jobs with applied:false saves for later', () => withServer(async (base) => {
  const res = await post(base, { ...job, applied: false });
  assert.equal((await res.json()).job.status, 'saved');
}));

test('POST with blank title is 400', () => withServer(async (base) => {
  const res = await post(base, { ...job, title: ' ' });
  assert.equal(res.status, 400);
  assert.equal(typeof (await res.json()).error, 'string');
}));

test('other websites are refused', () => withServer(async (base, repo) => {
  const res = await post(base, job, 'https://evil.example');
  assert.equal(res.status, 403);
  const get = await fetch(`${base}/api/jobs`, { headers: { origin: 'https://evil.example' } });
  assert.equal(get.status, 403);
  const mcp = await fetch(`${base}/mcp`, { method: 'POST', headers: { origin: 'https://evil.example' } });
  assert.equal(mcp.status, 403);
  assert.equal(repo.list().length, 0);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
}));

test('requests for another host name are refused (DNS rebinding)', () => withServer(async (base, repo) => {
  repo.upsert(job);
  const { port } = new URL(base);
  const status = await new Promise<number>((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: '/api/jobs', headers: { host: `evil.example:${port}` } }, (res) => {
      res.resume();
      resolve(res.statusCode!);
    }).on('error', reject).end();
  });
  assert.equal(status, 403);
}));

test('localhost host name is allowed', () => withServer(async (base) => {
  const { port } = new URL(base);
  const res = await fetch(`http://localhost:${port}/api/health`).catch(() => null);
  // localhost may resolve to ::1 where we don't listen; only assert when it connected
  if (res) assert.equal(res.status, 200);
}));

test('GET /api/jobs filters', () => withServer(async (base) => {
  await post(base, job);
  await post(base, { title: 'Analyst', company: 'Globex', url: 'https://globex.com/j/1' });
  const res = await fetch(`${base}/api/jobs?search=backend`);
  const jobs = await res.json();
  assert.deepEqual(jobs.map((j: { company: string }) => j.company), ['Acme']);
}));
