import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.ts';
import { createJobsRepo, NotFoundError, ValidationError } from '../src/jobs.ts';
import { createLinkedinStore, pickToOpen, type LinkedinCard, type PickContext } from '../src/linkedin.ts';

const card = (id: string, title = 'AI Engineer', company = 'Acme' + id): LinkedinCard =>
  ({ id, title, company, location: 'Berlin, Germany', posted: '1 day ago', notes: '' });
const ctx = (over: Partial<PickContext> = {}): PickContext =>
  ({ keyword: 'AI Engineer', yearsExperience: 3, isTracked: () => false, seen: new Set(), budget: 10, ...over });

/** A tracker with Germany (and the Netherlands, turned off for LinkedIn) and two titles. */
function setup(now = { at: new Date('2026-12-18T10:00:00Z') }) {
  const db = openDb(':memory:');
  const repo = createJobsRepo(db);
  repo.setTargetCountries(['DE', 'NL']);
  repo.setSiteCountriesOff({ linkedin: ['NL'] });
  repo.setProfile({ titles: ['AI Engineer', 'ML Engineer'], yearsExperience: 3 }, 'user');
  const store = createLinkedinStore(db, repo, () => now.at);
  return { db, repo, store, now };
}

test('pickToOpen drops level, aggregator, applied and off-title cards, then ranks by keyword words', () => {
  const r = pickToOpen([
    card('1', 'Principal AI Engineer'), card('2', 'Team Lead AI'), card('3', 'AI Engineer', 'Jobgether'),
    card('4', 'Sales Manager'), { ...card('5'), notes: 'Applied' }, card('6', 'Machine Learning Engineer'), card('7', 'AI Engineer'),
  ], ctx());
  assert.deepEqual(r.open, ['7', '6']);
  assert.deepEqual(r.skipped, { 1: 'level', 2: 'level', 3: 'aggregator', 4: 'off-title', 5: 'applied' });
});

test('pickToOpen keeps senior titles when yearsExperience is null or high enough', () => {
  assert.deepEqual(pickToOpen([card('1', 'Lead AI Engineer')], ctx({ yearsExperience: null })).open, ['1']);
  assert.deepEqual(pickToOpen([card('1', 'Staff AI Engineer')], ctx({ yearsExperience: 8 })).open, ['1']);
});

test('pickToOpen stops at the budget and marks the rest', () => {
  const r = pickToOpen([card('1'), card('2'), card('3')], ctx({ budget: 2 }));
  assert.deepEqual(r.open, ['1', '2']);
  assert.equal(r.skipped['3'], 'budget');
});

test('pickToOpen marks seen and tracked cards', () => {
  const r = pickToOpen([card('1'), card('2')], ctx({ seen: new Set(['1']), isTracked: (c) => c.id === '2' }));
  assert.deepEqual(r.open, []);
  assert.deepEqual(r.skipped, { 1: 'seen', 2: 'tracked' });
});

test('startRun plans every LinkedIn country × title and refuses without them', () => {
  const { repo, store } = setup();
  const plan = store.startRun();
  assert.match(plan.runId, /^[\w-]{8,}$/);
  assert.equal(plan.postedParam, 'r604800');
  assert.equal(plan.pagesPerTitle, 2);
  assert.deepEqual(plan.searches, [
    { country: 'DE', name: 'Germany', geoId: 101282230, title: 'AI Engineer' },
    { country: 'DE', name: 'Germany', geoId: 101282230, title: 'ML Engineer' },
  ]);
  const bare = openDb(':memory:');
  const noTitles = createJobsRepo(bare);
  noTitles.setTargetCountries(['DE']);
  assert.throws(() => createLinkedinStore(bare, noTitles).startRun(), ValidationError);
  repo.setSiteCountriesOff({ linkedin: ['DE', 'NL'] });
  assert.throws(() => store.startRun(), ValidationError);
});

test('a card seen twice is opened once', () => {
  const { db, store } = setup();
  const { runId } = store.startRun();
  assert.deepEqual(store.storeCards({ runId, country: 'DE', title: 'AI Engineer', cards: [card('4000001')] }), { stored: 1, open: ['4000001'] });
  assert.deepEqual(store.storeCards({ runId, country: 'DE', title: 'ML Engineer', cards: [card('4000001', 'ML Engineer')] }), { stored: 0, open: [] });
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM linkedin_candidates').get() as { n: number }).n, 1);
});

test('skips tracked jobs', () => {
  const { repo, store } = setup();
  repo.upsert({ title: 'AI Engineer', company: 'Acme1', url: 'https://www.linkedin.com/jobs/view/1110001/' });
  repo.upsert({ title: 'AI Engineer', company: 'Acme2000002', url: 'https://jobs.example.com/acme2', location: 'Berlin, Germany' });
  const { runId } = store.startRun();
  const r = store.storeCards({ runId, country: 'DE', title: 'AI Engineer', cards: [card('1110001'), card('2000002'), card('3000003')] });
  assert.deepEqual(r.open, ['3000003']);
});

test('openPerCountry and openPerRun bound the grants across calls', () => {
  const { repo, store } = setup();
  repo.setSiteCountriesOff({});
  repo.setSearchLimits({ openPerCountry: 3, openPerRun: 4 });
  const { runId } = store.startRun();
  const ids = (from: number, n: number) => Array.from({ length: n }, (_, i) => card(String(1_000_000 + from + i)));
  assert.equal(store.storeCards({ runId, country: 'DE', title: 'AI Engineer', cards: ids(100, 2) }).open.length, 2);
  assert.equal(store.storeCards({ runId, country: 'DE', title: 'ML Engineer', cards: ids(200, 5) }).open.length, 1);
  assert.equal(store.storeCards({ runId, country: 'NL', title: 'AI Engineer', cards: ids(300, 5) }).open.length, 1);
  assert.equal(store.storeCards({ runId, country: 'NL', title: 'ML Engineer', cards: ids(400, 5) }).open.length, 0);
});

test('storeCards needs a known run', () => {
  const { store } = setup();
  assert.throws(() => store.storeCards({ runId: 'nope', country: 'DE', title: 'AI Engineer', cards: [card('1000001')] }), NotFoundError);
});

test('storeDetails needs a granted id, saves the description with signals and the header place', () => {
  const { db, store } = setup();
  const { runId } = store.startRun();
  store.storeCards({ runId, country: 'DE', title: 'AI Engineer', cards: [card('5000001'), card('5000002', 'Sales Manager')] });
  const details = { runId, id: '5000002', header: ['Munich, Germany · 2 days ago'], description: 'Sell things.' };
  assert.throws(() => store.storeDetails(details), NotFoundError);
  const r = store.storeDetails({ ...details, id: '5000001', description: 'Build agents in Python. Note: no visa sponsorship is available.' });
  assert.match(r.signals, /^no-visa "no visa sponsorship/);
  const row = db.prepare('SELECT location, description, opened_at FROM linkedin_candidates WHERE id = ?').get('5000001') as Record<string, string>;
  assert.equal(row.location, 'Munich, Germany');
  assert.match(row.description, /Build agents/);
  assert.ok(row.opened_at);
  assert.throws(() => store.storeDetails({ ...details, id: '5000001', description: '  ' }), ValidationError);
});

test('finishRun records stopped and startRun prunes candidates older than 14 days', () => {
  const { db, store, now } = setup();
  const first = store.startRun();
  store.storeCards({ runId: first.runId, country: 'DE', title: 'AI Engineer', cards: [card('6000001')] });
  store.finishRun({ runId: first.runId, state: 'stopped', stopped: 'Germany × AI Engineer page 2' });
  const run = db.prepare('SELECT state, stopped, finished_at FROM linkedin_runs WHERE id = ?').get(first.runId) as Record<string, string>;
  assert.deepEqual([run.state, run.stopped, run.finished_at], ['stopped', 'Germany × AI Engineer page 2', '2026-12-18T10:00:00.000Z']);
  assert.throws(() => store.finishRun({ runId: 'nope', state: 'done' }), NotFoundError);
  now.at = new Date('2027-01-02T10:00:01Z');
  store.startRun();
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM linkedin_candidates').get() as { n: number }).n, 0);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM linkedin_runs').get() as { n: number }).n, 1);
});
