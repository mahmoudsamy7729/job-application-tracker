import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../src/http.ts';
import { openDb } from '../src/db.ts';
import { createJobsRepo } from '../src/jobs.ts';

type ToolResult = { content: { type: string; text: string }[]; isError?: boolean };

async function withClient(fn: (client: Client, repo: ReturnType<typeof createJobsRepo>) => Promise<void>) {
  const repo = createJobsRepo(openDb(':memory:'));
  const server = createApp({ repo, cvDir: tmpdir(), dataDir: join(mkdtempSync(join(tmpdir(), 'my-tracker-data-')), 'data') }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address() as AddressInfo;
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
  try {
    await fn(client, repo);
  } finally {
    await client.close();
    server.close();
  }
}

const call = async (client: Client, name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args })) as ToolResult;
const json = (r: ToolResult) => JSON.parse(r.content[0]!.text);

test('lists the ten tools', () => withClient(async (client) => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'add_note', 'find_jobs_for_email', 'get_base_cv', 'get_job', 'get_search_settings', 'list_jobs', 'save_job',
    'save_tailored_cv', 'set_base_cv', 'update_status',
  ]);
  for (const t of tools) assert.ok(t.description && t.description.length > 20, `${t.name} needs a description`);
}));

test('update_status changes status and records the event', () => withClient(async (client, repo) => {
  const { job } = repo.upsert({ title: 'Engineer', company: 'Acme', url: 'https://acme.com/j/1' });
  const res = await call(client, 'update_status', { id: job.id, status: 'interview', note: 'Invite 12 Dec' });
  assert.equal(res.isError, undefined);
  const full = json(await call(client, 'get_job', { id: job.id }));
  assert.equal(full.status, 'interview');
  assert.equal(full.events[0].text, 'applied → interview: Invite 12 Dec');
}));

test('update_status refuses ghosted', () => withClient(async (client, repo) => {
  const { job } = repo.upsert({ title: 'Engineer', company: 'Acme', url: 'https://acme.com/j/1' });
  const res = await call(client, 'update_status', { id: job.id, status: 'ghosted' });
  assert.equal(res.isError, true);
  assert.equal(repo.get(job.id)!.status, 'applied');
}));

test('find_jobs_for_email matches ATS mail', () => withClient(async (client, repo) => {
  const { job } = repo.upsert({ title: 'Engineer', company: 'Acme', url: 'https://acme.com/j/1', description: 'long text' });
  const found = json(await call(client, 'find_jobs_for_email', { sender: '"Acme Recruiting" <no-reply@greenhouse.io>', subject: 'Next steps' }));
  assert.deepEqual(found.map((j: { id: number }) => j.id), [job.id]);
  assert.equal(found[0].description, undefined);
}));

test('list_jobs omits descriptions and filters by status', () => withClient(async (client, repo) => {
  repo.upsert({ title: 'A', company: 'Acme', url: 'https://acme.com/j/1', description: 'x' });
  repo.upsert({ title: 'B', company: 'Globex', url: 'https://globex.com/j/1', applied: false });
  const saved = json(await call(client, 'list_jobs', { status: 'saved' }));
  assert.deepEqual(saved.map((j: { company: string }) => j.company), ['Globex']);
  assert.equal(saved[0].description, undefined);
}));

test('base CV tools', () => withClient(async (client) => {
  assert.match((await call(client, 'get_base_cv')).content[0]!.text, /No base CV saved yet/);
  await call(client, 'set_base_cv', { markdown: '# Me' });
  assert.equal((await call(client, 'get_base_cv')).content[0]!.text, '# Me');
}));

test('get_job with unknown id is an error', () => withClient(async (client) => {
  const res = await call(client, 'get_job', { id: 999 });
  assert.equal(res.isError, true);
  assert.match(res.content[0]!.text, /not found/);
}));

test('save_job saves a new job for later', () => withClient(async (client, repo) => {
  const res = await call(client, 'save_job', {
    title: 'AI Engineer', company: 'Acme', url: 'https://www.linkedin.com/jobs/view/42/?trk=x',
    description: 'Python, LLMs', location: 'Amsterdam, Netherlands', source: 'linkedin',
  });
  assert.equal(res.isError, undefined);
  const body = json(res);
  assert.equal(body.created, true);
  assert.equal(body.job.status, 'saved');
  assert.equal(body.job.description, undefined);
  assert.equal(repo.get(body.job.id)!.description, 'Python, LLMs');
}));

test('save_job on a tracked job keeps its status', () => withClient(async (client, repo) => {
  const { job } = repo.upsert({ title: 'AI Engineer', company: 'Acme', url: 'https://www.linkedin.com/jobs/view/42/' });
  repo.updateStatus(job.id, 'interview');
  const body = json(await call(client, 'save_job', { title: 'AI Engineer', company: 'Acme', url: 'https://www.linkedin.com/jobs/view/42/' }));
  assert.equal(body.created, false);
  assert.equal(body.job.status, 'interview');
}));

test('save_job refuses a bad url', () => withClient(async (client, repo) => {
  const res = await call(client, 'save_job', { title: 'AI Engineer', company: 'Acme', url: 'not a link' });
  assert.equal(res.isError, true);
  assert.equal(repo.list().length, 0);
}));

test('get_search_settings returns the target countries with LinkedIn ids', () => withClient(async (client, repo) => {
  const first = json(await call(client, 'get_search_settings'));
  assert.deepEqual(first.countries, [
    { code: 'NL', name: 'Netherlands', geoId: 102890719 },
    { code: 'IE', name: 'Ireland', geoId: 104738515 },
    { code: 'CA', name: 'Canada', geoId: 101174742 },
  ]);
  repo.setTargetCountries(['DE']);
  assert.deepEqual(json(await call(client, 'get_search_settings')).countries, [{ code: 'DE', name: 'Germany', geoId: 101282230 }]);
  repo.setTargetCountries([]);
  const empty = json(await call(client, 'get_search_settings'));
  assert.deepEqual(empty.countries, []);
  assert.match(empty.note, /Search settings/);
}));

test('save_job leaves an already tracked job untouched', () => withClient(async (client, repo) => {
  const { job } = repo.upsert({
    title: 'Senior Engineer', company: 'Acme', url: 'https://www.linkedin.com/jobs/view/999/', description: 'The full original posting text',
  });
  repo.updateStatus(job.id, 'interview');
  const body = json(await call(client, 'save_job', {
    title: 'Eng (re)', company: 'Acme BV', url: 'https://nl.linkedin.com/jobs/view/999/?trk=x', description: 'short',
  }));
  assert.equal(body.created, false);
  assert.equal(body.job.id, job.id);
  const after = repo.get(job.id)!;
  assert.equal(after.title, 'Senior Engineer');
  assert.equal(after.company, 'Acme');
  assert.equal(after.description, 'The full original posting text');
  assert.equal(after.status, 'interview');
}));

test('get_search_settings also lists every available country', () => withClient(async (client, repo) => {
  repo.setTargetCountries([]);
  const body = json(await call(client, 'get_search_settings'));
  assert.equal(body.available.length, 26);
  assert.deepEqual(body.available.find((c: { code: string }) => c.code === 'DE'), { code: 'DE', name: 'Germany', geoId: 101282230 });
}));
