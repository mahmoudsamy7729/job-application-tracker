import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.ts';
import { createJobsRepo, NotFoundError, ValidationError } from '../src/jobs.ts';

const DAY = 86_400_000;

function setup() {
  let now = new Date('2026-12-01T10:00:00Z');
  const clock = () => now;
  const advance = (days: number) => { now = new Date(now.getTime() + days * DAY); };
  const repo = createJobsRepo(openDb(':memory:'), clock);
  return { repo, clock, advance };
}

const acme = {
  title: 'Backend Engineer',
  company: 'Acme Inc.',
  url: 'https://www.linkedin.com/jobs/view/123/',
  description: 'Build APIs in Go',
  source: 'linkedin',
};

test('upsert creates a job with status applied', () => {
  const { repo, clock } = setup();
  const { job, created } = repo.upsert(acme);
  assert.equal(created, true);
  assert.equal(job.status, 'applied');
  assert.equal(job.displayStatus, 'applied');
  assert.equal(job.appliedAt, clock().toISOString());
  assert.equal(job.company, 'Acme Inc.');
});

test('upsert with same job under a tracking URL updates, not duplicates', () => {
  const { repo, advance } = setup();
  const first = repo.upsert(acme).job;
  advance(1);
  const second = repo.upsert({ ...acme, url: 'https://www.linkedin.com/jobs/view/123/?trackingId=z', title: 'Senior Backend Engineer' });
  assert.equal(second.created, false);
  assert.equal(second.job.id, first.id);
  assert.equal(second.job.title, 'Senior Backend Engineer');
  assert.equal(repo.list().length, 1);

  repo.updateStatus(first.id, 'interview');
  advance(1);
  const third = repo.upsert(acme).job;
  assert.equal(third.status, 'interview');
  assert.equal(third.appliedAt, first.appliedAt);
});

test('upsert rejects blank title/company and non-http url', () => {
  const { repo } = setup();
  assert.throws(() => repo.upsert({ ...acme, title: '  ' }), ValidationError);
  assert.throws(() => repo.upsert({ ...acme, company: '' }), ValidationError);
  assert.throws(() => repo.upsert({ ...acme, url: 'chrome://x' }), ValidationError);
  assert.equal(repo.list().length, 0);
});

test('upsert with applied:false saves for later', () => {
  const { repo, advance } = setup();
  const { job } = repo.upsert({ ...acme, applied: false });
  assert.equal(job.status, 'saved');
  assert.equal(job.appliedAt, null);
  advance(30);
  assert.equal(repo.get(job.id)!.displayStatus, 'saved');
});

test('re-save of a saved job with applied:true moves it to applied', () => {
  const { repo, advance, clock } = setup();
  const saved = repo.upsert({ ...acme, applied: false }).job;
  advance(5);
  const { job, created } = repo.upsert({ ...acme, applied: true });
  assert.equal(created, false);
  assert.equal(job.id, saved.id);
  assert.equal(job.status, 'applied');
  assert.equal(job.appliedAt, clock().toISOString());
  const events = repo.get(job.id)!.events;
  assert.equal(events.length, 1);
  assert.equal(events[0]!.type, 'status_change');
  assert.equal(events[0]!.text, 'saved → applied');
  advance(20);
  assert.equal(repo.get(job.id)!.displayStatus, 'applied');
});

test('re-save with applied:false never downgrades', () => {
  const { repo } = setup();
  const { job } = repo.upsert(acme);
  repo.updateStatus(job.id, 'interview');
  assert.equal(repo.upsert({ ...acme, applied: false }).job.status, 'interview');
  const applied = repo.upsert({ ...acme, url: 'https://example.com/jobs/1' }).job;
  assert.equal(repo.upsert({ ...acme, url: 'https://example.com/jobs/1', applied: false }).job.status, 'applied');
  assert.equal(applied.status, 'applied');
});

test('updateStatus on a saved job sets appliedAt', () => {
  const { repo, advance, clock } = setup();
  const { job } = repo.upsert({ ...acme, applied: false });
  advance(2);
  const updated = repo.updateStatus(job.id, 'applied');
  assert.equal(updated.appliedAt, clock().toISOString());
});

test('updateStatus records a status_change event with note', () => {
  const { repo } = setup();
  const { job } = repo.upsert(acme);
  const updated = repo.updateStatus(job.id, 'interview', 'Phone screen invite');
  assert.equal(updated.status, 'interview');
  const events = repo.get(job.id)!.events;
  assert.equal(events.length, 1);
  assert.equal(events[0]!.type, 'status_change');
  assert.equal(events[0]!.text, 'applied → interview: Phone screen invite');
});

test('updateStatus on missing id throws NotFoundError', () => {
  const { repo } = setup();
  assert.throws(() => repo.updateStatus(999, 'offer'), NotFoundError);
  assert.throws(() => repo.addEvent(999, 'note', 'x'), NotFoundError);
});

test('ghosted after 21 days without activity, revived by an event', () => {
  const { repo, advance } = setup();
  const { job } = repo.upsert(acme);
  advance(22);
  assert.equal(repo.get(job.id)!.displayStatus, 'ghosted');
  assert.deepEqual(repo.list({ status: 'ghosted' }).map((j) => j.id), [job.id]);
  assert.equal(repo.list({ status: 'applied' }).length, 0);
  repo.addEvent(job.id, 'note', 'x');
  assert.equal(repo.get(job.id)!.displayStatus, 'applied');
});

test('list filters by company and search, case-insensitive', () => {
  const { repo, advance } = setup();
  repo.upsert(acme);
  advance(1);
  repo.upsert({ title: 'Data Analyst', company: 'Globex', url: 'https://globex.com/jobs/7', description: 'SQL and dashboards' });
  assert.deepEqual(repo.list().map((j) => j.company), ['Globex', 'Acme Inc.']); // newest first
  assert.deepEqual(repo.list({ company: 'acme' }).map((j) => j.company), ['Acme Inc.']);
  assert.deepEqual(repo.list({ search: 'DASHBOARDS' }).map((j) => j.company), ['Globex']);
  assert.deepEqual(repo.list({ search: 'backend' }).map((j) => j.company), ['Acme Inc.']);
});

test('base CV round-trip', () => {
  const { repo } = setup();
  assert.equal(repo.getBaseCv(), null);
  repo.setBaseCv('# Old');
  repo.setBaseCv('# Me');
  assert.equal(repo.getBaseCv(), '# Me');
});

test('list and get include the latest event', () => {
  const { repo, advance } = setup();
  const { job } = repo.upsert(acme);
  assert.equal(repo.list()[0].lastEvent, null);
  repo.addEvent(job.id, 'note', 'hi');
  repo.updateStatus(job.id, 'interview'); // same timestamp as the note: the later row wins
  const last = repo.list()[0].lastEvent;
  assert.equal(last?.type, 'status_change');
  assert.equal(last?.text, 'applied → interview');
  advance(1);
  repo.addEvent(job.id, 'email', 'Interview invite');
  assert.deepEqual(repo.get(job.id)?.lastEvent, { at: '2026-12-02T10:00:00.000Z', type: 'email', text: 'Interview invite' });
});

test('target countries default to NL, IE, CA', () => {
  const { repo } = setup();
  assert.deepEqual(repo.getTargetCountries(), ['NL', 'IE', 'CA']);
});

test('setTargetCountries de-duplicates, keeps list order and persists', () => {
  const db = openDb(':memory:');
  assert.deepEqual(createJobsRepo(db).setTargetCountries(['DE', 'NL', 'DE']), ['NL', 'DE']);
  assert.deepEqual(createJobsRepo(db).getTargetCountries(), ['NL', 'DE']);
});

test('setTargetCountries allows an empty selection', () => {
  const { repo } = setup();
  assert.deepEqual(repo.setTargetCountries([]), []);
  assert.deepEqual(repo.getTargetCountries(), []);
});

test('setTargetCountries rejects unknown codes and non-arrays', () => {
  const { repo } = setup();
  assert.throws(() => repo.setTargetCountries(['XX']), ValidationError);
  assert.throws(() => repo.setTargetCountries('NL'), ValidationError);
  assert.throws(() => repo.setTargetCountries(null), ValidationError);
  assert.throws(() => repo.setTargetCountries([1]), ValidationError);
  assert.deepEqual(repo.getTargetCountries(), ['NL', 'IE', 'CA']);
});

test('a stored code that is no longer in the list is dropped on read', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO settings (key, value) VALUES ('target_countries', ?)").run(JSON.stringify(['NL', 'ZZ']));
  assert.deepEqual(createJobsRepo(db).getTargetCountries(), ['NL']);
});
