import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.ts';
import { createJobsRepo, NotFoundError, ValidationError } from '../src/jobs.ts';
import { createLinkedinStore, pickToOpen, type LinkedinCard, type PickContext } from '../src/linkedin.ts';

const card = (id: string, title = 'AI Engineer', company = 'Acme' + id): LinkedinCard =>
  ({ id, title, company, location: 'Berlin, Germany', posted: '1 day ago', notes: '' });
const ctx = (over: Partial<PickContext> = {}): PickContext =>
  ({ keyword: 'AI Engineer', yearsExperience: 3, isTracked: () => false, seen: new Set(), requested: new Set(), budget: 10, ...over });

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

test('pickToOpen drops aggregator, applied and off-title cards, ranks by keyword words, and puts senior titles last', () => {
  const r = pickToOpen([
    card('1', 'Principal AI Engineer'), card('2', 'Team Lead AI'), card('3', 'AI Engineer', 'Jobgether'),
    card('4', 'Sales Manager'), { ...card('5'), notes: 'Applied' }, card('6', 'Machine Learning Engineer'), card('7', 'AI Engineer'),
  ], ctx());
  assert.deepEqual(r.open, ['7', '6', '1', '2']);
  assert.deepEqual(r.skipped, { 3: 'aggregator', 4: 'off-title', 5: 'applied' });
});

test('pickToOpen gives a senior title the budget only after the others, and says why it was left', () => {
  const r = pickToOpen([card('1', 'Principal AI Engineer'), card('2', 'ML Engineer'), card('3', 'AI Engineer')], ctx({ budget: 2 }));
  assert.deepEqual(r.open, ['3', '2']);
  assert.deepEqual(r.skipped, { 1: 'level' });
});

test('pickToOpen opens requested cards first, even off-title, senior or from an aggregator', () => {
  const requested = new Set(['1', '2', '3']);
  const r = pickToOpen([card('9', 'AI Engineer'), card('1', 'Python Developer'), card('2', 'Head of AI'), card('3', 'AI Engineer', 'Jobgether')],
    ctx({ budget: 3, requested }));
  assert.deepEqual(r.open, ['1', '2', '3']);
  assert.deepEqual(r.skipped, { 9: 'budget' });
});

test('pickToOpen never opens a requested card that is tracked or applied', () => {
  const r = pickToOpen([{ ...card('1'), notes: 'Applied' }, card('2')], ctx({ requested: new Set(['1', '2']), isTracked: (c) => c.id === '2' }));
  assert.deepEqual(r.open, []);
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
  // Two countries share openPerRun 4: each may open min(openPerCountry 3, 4 / 2) = 2.
  assert.equal(store.storeCards({ runId, country: 'DE', title: 'ML Engineer', cards: ids(200, 5) }).open.length, 0);
  assert.equal(store.storeCards({ runId, country: 'NL', title: 'AI Engineer', cards: ids(300, 5) }).open.length, 2);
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

test('storeDetails finds the place line wherever the header puts it, else keeps the card location', () => {
  const { db, store } = setup();
  const { runId } = store.startRun();
  store.storeCards({ runId, country: 'AE', title: 'AI Engineer', cards: [card('5100001'), card('5100002'), card('5100003')] });
  const place = (id: string) => (db.prepare('SELECT location FROM linkedin_candidates WHERE id = ?').get(id) as { location: string }).location;
  // As LinkedIn's pane reads now: company, title, then "place · when · applicants".
  store.storeDetails({ runId, id: '5100001', description: 'Agents.', header: [
    'TP', 'Machine Learning Engineer', 'Qesm El Maadi, Cairo, Egypt · 2 hours ago · 91 applicants',
    'Promoted by hirer · No response insights available yet', 'Hybrid'] });
  assert.equal(place('5100001'), 'Qesm El Maadi, Cairo, Egypt');
  // Title, "Company • place", company, title, then the place line.
  store.storeDetails({ runId, id: '5100002', description: 'Agents.', header: [
    'Forward Deployed Engineer', 'Edrak • Dubai, United Arab Emirates (Remote)', 'Edrak', 'Forward Deployed Engineer',
    'Dubai, United Arab Emirates · 13 hours ago · Over 100 applicants'] });
  assert.equal(place('5100002'), 'Dubai, United Arab Emirates');
  const before = place('5100003');
  store.storeDetails({ runId, id: '5100003', description: 'Agents.', header: ['Acme', 'AI Engineer', 'Promoted by hirer · Actively reviewing'] });
  assert.equal(place('5100003'), before);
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

/** A run with two granted cards (the first opened) and one off-title card. */
function collected() {
  const s = setup();
  const { runId } = s.store.startRun();
  s.store.storeCards({ runId, country: 'DE', title: 'AI Engineer', cards: [card('7000001'), card('7000002'), card('7000003', 'Sales Manager')] });
  s.store.storeDetails({ runId, id: '7000001', header: ['Berlin, Germany · 1 day ago'], description: 'Python agents. ' + 'x'.repeat(7000) });
  return { ...s, runId };
}

test('list is empty before any run', () => {
  const { store } = setup();
  assert.deepEqual(store.list(), {
    run: null, columns: ['ref', 'country', 'title', 'company', 'location', 'posted', 'signals'], rows: [], notOpened: {}, unopened: {}, requested: {},
  });
});

test('list shows opened candidates only, with the last run', () => {
  const { store } = collected();
  const r = store.list();
  assert.equal(r.run?.state, 'running');
  assert.equal(r.run?.startedAt, '2026-12-18T10:00:00.000Z');
  assert.deepEqual(r.rows.map(row => row[0]), ['7000001']);
});

test('list leaves out jobs saved meanwhile', () => {
  const { repo, store } = collected();
  repo.upsert({ title: 'AI Engineer', company: 'Acme7000001', url: 'https://www.linkedin.com/jobs/view/7000001/' });
  assert.deepEqual(store.list().rows, []);
});

test('save creates the job with the note once and dismiss hides the rest', () => {
  const { repo, store, runId } = collected();
  const saved = store.save('7000001', 'Why it fits: Python agents.');
  assert.equal(saved.created, true);
  const job = repo.get(saved.id)!;
  assert.deepEqual([job.source, job.url, job.location, job.status], ['linkedin', 'https://www.linkedin.com/jobs/view/7000001/', 'Berlin, Germany', 'saved']);
  assert.match(job.description, /^Python agents\. x{7000}$/);
  assert.equal(job.events.filter(e => e.type === 'note').length, 1);
  assert.deepEqual(store.save('7000001', 'again'), { created: false, id: saved.id });
  store.storeDetails({ runId, id: '7000002', header: [], description: 'Other job.' });
  assert.deepEqual(store.dismiss(['7000002', '7999999']), { dismissed: 1 });
  assert.deepEqual(store.list().rows, []);
  assert.throws(() => store.save('7000003'), /not opened/);
});

test('read trims and full shows everything', () => {
  const { store } = collected();
  const short = store.read('7000001');
  assert.equal(short.url, 'https://www.linkedin.com/jobs/view/7000001/');
  assert.ok(short.description.length <= 6000);
  assert.match(short.cut!, /more characters not shown/);
  const full = store.read('7000001', true);
  assert.equal(full.description.length, 'Python agents. '.length + 7000);
  assert.equal(full.cut, undefined);
  assert.throws(() => store.read('7999999'), NotFoundError);
});

test('a card off-title under one title is opened under the title it matches', () => {
  const { repo, store } = setup();
  repo.setProfile({ titles: ['ML Engineer', 'Data Scientist'] }, 'user');
  const { runId } = store.startRun();
  const ds = card('9100001', 'Data Scientist');
  assert.deepEqual(store.storeCards({ runId, country: 'DE', title: 'ML Engineer', cards: [ds] }).open, []);
  assert.deepEqual(store.storeCards({ runId, country: 'DE', title: 'Data Scientist', cards: [ds] }).open, ['9100001']);
  store.storeDetails({ runId, id: '9100001', header: [], description: 'Models.' });
  assert.equal(store.list().rows.length, 1);
});

test('a card skipped for budget is opened by a later run', () => {
  const { repo, store } = setup();
  repo.setSearchLimits({ openPerCountry: 1 });
  const first = store.startRun();
  assert.deepEqual(store.storeCards({ runId: first.runId, country: 'DE', title: 'AI Engineer', cards: [card('9200001'), card('9200002')] }).open, ['9200001']);
  store.storeDetails({ runId: first.runId, id: '9200001', header: [], description: 'Read.' });
  const second = store.startRun();
  assert.deepEqual(store.storeCards({ runId: second.runId, country: 'DE', title: 'AI Engineer', cards: [card('9200001'), card('9200002')] }).open, ['9200002']);
});

test('countries share openPerRun, so the last country still gets jobs', () => {
  const { repo, store } = setup();
  repo.setTargetCountries(['DE', 'NL', 'GB', 'IE', 'SE']);
  repo.setSiteCountriesOff({});
  repo.setProfile({ titles: ['AI Engineer'] }, 'user');
  const { runId } = store.startRun();
  const opened = ['DE', 'NL', 'GB', 'IE', 'SE'].map((country, n) =>
    store.storeCards({ runId, country, title: 'AI Engineer', cards: Array.from({ length: 25 }, (_, i) => card(String(9_300_000 + n * 100 + i))) }).open.length);
  assert.deepEqual(opened, [16, 16, 16, 16, 16]);
});

test('a reloaded page gets its unread grants back without spending more', () => {
  const { repo, store } = setup();
  repo.setSearchLimits({ openPerCountry: 2 });
  const { runId } = store.startRun();
  const page = [card('9400001'), card('9400002'), card('9400003')];
  assert.deepEqual(store.storeCards({ runId, country: 'DE', title: 'AI Engineer', cards: page }).open, ['9400001', '9400002']);
  store.storeDetails({ runId, id: '9400001', header: [], description: 'Read.' });
  assert.deepEqual(store.storeCards({ runId, country: 'DE', title: 'AI Engineer', cards: page }).open, ['9400002']);
});

test('list rows carry the country, and notOpened is per country', () => {
  const { store } = collected();
  const r = store.list();
  assert.deepEqual(r.columns, ['ref', 'country', 'title', 'company', 'location', 'posted', 'signals']);
  assert.deepEqual(r.rows[0], ['7000001', 'DE', 'AI Engineer', 'Acme7000001', 'Berlin, Germany', '1 day ago', '']);
  assert.deepEqual(r.notOpened, { DE: { 'off-title': 1, unread: 1 } });
});

test('a requested card is opened first in the next collection, within the country budget', () => {
  const { repo, store } = setup();
  repo.setSearchLimits({ openPerCountry: 1 });
  const page = [card('9500001'), card('9500002', 'Python Developer')];
  const first = store.startRun();
  assert.deepEqual(store.storeCards({ runId: first.runId, country: 'DE', title: 'AI Engineer', cards: page }).open, ['9500001']);
  store.storeDetails({ runId: first.runId, id: '9500001', header: [], description: 'Read.' });
  assert.deepEqual(store.request(['9500002']), { requested: 1 });
  const second = store.startRun();
  assert.deepEqual(store.storeCards({ runId: second.runId, country: 'DE', title: 'AI Engineer', cards: page }).open, ['9500002']);
  store.storeDetails({ runId: second.runId, id: '9500002', header: [], description: 'Python services.' });
  assert.deepEqual(store.list().requested, {});
});

test('request takes only unopened, undecided candidates', () => {
  const { store } = collected();
  assert.deepEqual(store.request(['7000001', '7999999', '7000003']), { requested: 1 });
});

test('a job picked but never read is opened by the next collection', () => {
  const { store } = collected();
  const { runId } = store.startRun();
  assert.deepEqual(store.storeCards({ runId, country: 'DE', title: 'AI Engineer', cards: [card('7000002')] }).open, ['7000002']);
});

test('list shows each country\'s unopened cards, leaving requested ones out and counting them', () => {
  const { store } = collected();
  assert.deepEqual(store.list().unopened, {
    DE: { columns: ['ref', 'title', 'company', 'location', 'why'], rows: [
      ['7000002', 'AI Engineer', 'Acme7000002', 'Berlin, Germany', 'unread'],
      ['7000003', 'Sales Manager', 'Acme7000003', 'Berlin, Germany', 'off-title'],
    ] },
  });
  store.request(['7000003']);
  const r = store.list();
  assert.deepEqual(r.unopened.DE.rows.map((row: string[]) => row[0]), ['7000002']);
  assert.deepEqual(r.requested, { DE: 1 });
});
