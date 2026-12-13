import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../src/http.ts';
import { openDb } from '../src/db.ts';
import { createJobsRepo } from '../src/jobs.ts';

type ToolResult = { content: { type: string; text: string }[]; isError?: boolean };

async function withClient(fn: (client: Client, repo: ReturnType<typeof createJobsRepo>) => Promise<void>) {
  const repo = createJobsRepo(openDb(':memory:'));
  const server = createApp({ repo, cvDir: tmpdir() }).listen(0, '127.0.0.1');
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

test('lists the eight tools', () => withClient(async (client) => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'add_note', 'find_jobs_for_email', 'get_base_cv', 'get_job', 'list_jobs', 'save_tailored_cv', 'set_base_cv', 'update_status',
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
