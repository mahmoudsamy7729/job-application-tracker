const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createCollector } = require('../collector.js');

const PLAN = {
  runId: 'run-1', postedParam: 'r604800', pagesPerTitle: 2,
  searches: [
    { country: 'DE', name: 'Germany', geoId: 101282230, title: 'AI Engineer' },
    { country: 'DE', name: 'Germany', geoId: 101282230, title: 'ML Engineer' },
  ],
};
const cards = (from, n) => Array.from({ length: n }, (_, i) => ({ id: String(from + i), title: 'AI Engineer', company: 'C' + i, location: '', posted: '', notes: '' }));

/** Fake deps that record every call; `pages` are the collectCards answers in order, `grant(body)` the ids to open. */
function fakes({ pages, grant = (b) => b.cards.slice(0, 1).map((c) => c.id), saved = null, random = () => 0.5, job = (id) => ({ id, header: ['Berlin · 1 day ago'], description: 'Text ' + id }) } = {}) {
  const calls = [];
  let state = saved;
  const statuses = [];
  const log = (name, ...args) => calls.push([name, ...args]);
  const deps = {
    api: {
      startRun: async () => { log('startRun'); return PLAN; },
      postCards: async (b) => { log('postCards', b.title, b.cards.length); return { stored: b.cards.length, open: grant(b) }; },
      postDetails: async (b) => { log('postDetails', b.id); return { signals: '' }; },
      finishRun: async (runId, b) => { log('finishRun', runId, b.state, b.stopped); return { ok: true }; },
    },
    browser: {
      openTab: async (url) => { log('openTab', url); return 7; },
      navigate: async (tabId, url) => { log('navigate', tabId, url); },
      collectCards: async () => { log('collectCards'); return pages.shift(); },
      openJob: async (tabId, id) => { log('openJob', id); return job(id); },
      closeTab: async (tabId) => { log('closeTab', tabId); },
      isOurTab: async (tabId) => { log('isOurTab', tabId); return true; },
    },
    store: { get: async () => state, set: async (s) => { state = s && JSON.parse(JSON.stringify(s)); } },
    status: async (s) => { statuses.push(s); },
    sleep: async (ms) => { log('sleep', ms); },
    random,
  };
  return { deps, calls, statuses, state: () => state, names: () => calls.map((c) => c[0]).filter((n) => n !== 'sleep' && n !== 'isOurTab') };
}

test('walks pages and opens only the granted jobs', async () => {
  const f = fakes({ pages: [{ cards: cards(1000001, 25) }, { cards: cards(1000101, 10) }, { cards: cards(1000201, 3) }] });
  await createCollector(f.deps).start();
  assert.deepEqual(f.names(), [
    'startRun', 'openTab', 'collectCards', 'postCards', 'openJob', 'postDetails',
    'navigate', 'collectCards', 'postCards', 'openJob', 'postDetails',
    'navigate', 'collectCards', 'postCards', 'openJob', 'postDetails',
    'finishRun', 'closeTab',
  ]);
  const urls = f.calls.filter((c) => c[0] === 'openTab' || c[0] === 'navigate').map((c) => c.at(-1));
  assert.deepEqual(urls, [
    'https://www.linkedin.com/jobs/search-results/?keywords=AI%20Engineer&geoId=101282230&f_TPR=r604800&sortBy=DD',
    'https://www.linkedin.com/jobs/search-results/?keywords=AI%20Engineer&geoId=101282230&f_TPR=r604800&sortBy=DD&start=25',
    'https://www.linkedin.com/jobs/search-results/?keywords=ML%20Engineer&geoId=101282230&f_TPR=r604800&sortBy=DD',
  ]);
  assert.deepEqual(f.calls.find((c) => c[0] === 'finishRun'), ['finishRun', 'run-1', 'done', undefined]);
  assert.equal(f.state(), null);
  assert.equal(f.statuses.at(-1).state, 'done');
  assert.deepEqual(f.statuses.at(-1).counts, { pages: 3, cards: 38, opened: 3 });
});

test('waits between pages and between jobs', async () => {
  for (const r of [0, 0.999]) {
    const f = fakes({ pages: [{ cards: cards(1000001, 5) }, { cards: cards(1000101, 5) }], random: () => r });
    await createCollector(f.deps).start();
    const before = (name) => f.calls.flatMap((c, i) => (c[0] === name ? [f.calls[i - 1]] : []));
    for (const s of [...before('openTab'), ...before('navigate')]) {
      assert.equal(s[0], 'sleep');
      assert.ok(s[1] >= 5000 && s[1] <= 10000, `page wait ${s[1]}`);
    }
    for (const s of before('openJob')) {
      assert.equal(s[0], 'sleep');
      assert.ok(s[1] >= 4000 && s[1] <= 7000, `job wait ${s[1]}`);
    }
  }
});

test('stops on a block and keeps the tab', async () => {
  const f = fakes({ pages: [{ cards: cards(1000001, 25) }, { blocked: '/checkpoint/challenge', cards: [] }] });
  await createCollector(f.deps).start();
  const finish = f.calls.find((c) => c[0] === 'finishRun');
  assert.equal(finish[2], 'stopped');
  assert.match(finish[3], /Germany × AI Engineer page 2/);
  assert.match(finish[3], /checkpoint/);
  assert.ok(!f.names().includes('closeTab'));
  assert.equal(f.names().filter((n) => n === 'collectCards').length, 2);
  assert.equal(f.statuses.at(-1).state, 'stopped');
  assert.equal(f.state(), null);
});

test('a block while opening a job stops the run too', async () => {
  const f = fakes({ pages: [{ cards: cards(1000001, 25) }], job: (id) => ({ id, blocked: 'unusual activity' }) });
  await createCollector(f.deps).start();
  assert.match(f.calls.find((c) => c[0] === 'finishRun')[3], /unusual activity/);
  assert.ok(!f.names().includes('postDetails'));
});

test('a job pane that did not load is skipped, not saved', async () => {
  const f = fakes({ pages: [{ cards: cards(1000001, 3) }, { cards: [] }], job: (id) => ({ id, missing: 'job pane did not load' }) });
  await createCollector(f.deps).start();
  assert.ok(!f.names().includes('postDetails'));
  assert.equal(f.statuses.at(-1).state, 'done');
});

test('resumes from saved state', async () => {
  const saved = {
    runId: 'run-1', searches: PLAN.searches, postedParam: 'r604800', pagesPerTitle: 2,
    search: 0, page: 1, lastPage: false, tabId: 7, toOpen: ['1000009'], counts: { pages: 1, cards: 25, opened: 2 },
  };
  const f = fakes({ saved, pages: [{ cards: cards(1000101, 3) }, { cards: cards(1000201, 3) }] });
  await createCollector(f.deps).resume();
  assert.deepEqual(f.names().slice(0, 4), ['openJob', 'postDetails', 'navigate', 'collectCards']);
  assert.equal(f.calls.find((c) => c[0] === 'openJob')[1], '1000009');
  assert.match(f.calls.find((c) => c[0] === 'navigate')[2], /AI%20Engineer.*&start=25$/);
  assert.ok(!f.names().includes('startRun'));
  assert.equal(f.statuses.at(-1).state, 'done');
});

test('stops when the tracker is down', async () => {
  const f = fakes({ pages: [{ cards: cards(1000001, 5) }] });
  f.deps.api.postCards = async () => { throw Object.assign(new TypeError('Failed to fetch'), { offline: true }); };
  await createCollector(f.deps).start();
  assert.equal(f.statuses.at(-1).state, 'error');
  assert.match(f.statuses.at(-1).stopped, /MY-Tracker isn't running/);
  assert.equal(f.state(), null);
});

test('a refused start shows the tracker\'s reason', async () => {
  const f = fakes({ pages: [] });
  f.deps.api.startRun = async () => { const e = new Error('Fill the job titles in Settings first.'); e.status = 400; throw e; };
  await createCollector(f.deps).start();
  assert.equal(f.statuses.at(-1).state, 'error');
  assert.equal(f.statuses.at(-1).stopped, 'Fill the job titles in Settings first.');
});

test('a second start while running does nothing', async () => {
  let release;
  const f = fakes({ pages: [{ cards: cards(1000001, 2) }, { cards: [] }] });
  const first = f.deps.browser.openTab;
  f.deps.browser.openTab = async (url) => { await new Promise((r) => { release = r; }); return first(url); };
  const collector = createCollector(f.deps);
  const running = collector.start();
  await new Promise((r) => setImmediate(r));
  await collector.start();
  release();
  await running;
  assert.equal(f.names().filter((n) => n === 'startRun').length, 1);
});

test('stop ends the run and closes the tab', async () => {
  const f = fakes({ pages: [{ cards: cards(1000001, 25) }, { cards: cards(1000101, 25) }] });
  const collector = createCollector(f.deps);
  f.deps.api.postDetails = async () => { await collector.stop(); return { signals: '' }; };
  await collector.start();
  const finish = f.calls.find((c) => c[0] === 'finishRun');
  assert.equal(finish[2], 'stopped');
  assert.match(finish[3], /stopped by you/);
  assert.ok(f.names().includes('closeTab'));
  assert.equal(f.names().filter((n) => n === 'collectCards').length, 1);
});

test('a start right after a cold resume still starts', async () => {
  const f = fakes({ pages: [{ cards: [] }, { cards: [] }] });
  f.deps.store.get = async () => { await new Promise((r) => setTimeout(r, 5)); return null; };
  const collector = createCollector(f.deps);
  const resumed = collector.resume();
  const started = collector.start();
  await Promise.all([resumed, started]);
  assert.equal(f.names().filter((n) => n === 'startRun').length, 1);
  assert.equal(f.statuses.at(-1).state, 'done');
});

test('a stale tab after a browser restart is replaced, never used or closed', async () => {
  const saved = {
    runId: 'run-1', searches: PLAN.searches.slice(0, 1), postedParam: 'r604800', pagesPerTitle: 1,
    search: 0, page: 1, lastPage: true, tabId: 7, toOpen: ['1000009'], counts: { pages: 1, cards: 3, opened: 0 },
  };
  const f = fakes({ saved, pages: [{ cards: cards(1000001, 3) }] });
  f.deps.browser.isOurTab = async (tabId) => tabId === 8;
  f.deps.browser.openTab = async (url) => { f.calls.push(['openTab', url]); return 8; };
  await createCollector(f.deps).resume();
  assert.ok(!f.calls.some((c) => c[1] === 7 && c[0] !== 'isOurTab'), 'tab 7 untouched');
  assert.match(f.calls.find((c) => c[0] === 'openTab')[1], /AI%20Engineer.*sortBy=DD$/, 'the page is loaded again');
  assert.deepEqual(f.calls.filter((c) => c[0] === 'closeTab'), [['closeTab', 8]]);
  assert.equal(f.statuses.at(-1).state, 'done');
});

test('a browser error says so and finishes the run', async () => {
  const f = fakes({ pages: [{ cards: cards(1000001, 3) }] });
  f.deps.browser.openJob = async () => { throw new Error('No tab with id: 7.'); };
  await createCollector(f.deps).start();
  assert.equal(f.statuses.at(-1).state, 'error');
  assert.match(f.statuses.at(-1).stopped, /LinkedIn tab.*No tab with id/);
  assert.doesNotMatch(f.statuses.at(-1).stopped, /isn't running/);
  assert.equal(f.calls.find((c) => c[0] === 'finishRun')[2], 'stopped');
});

test('a job the tracker refuses is skipped and the run goes on', async () => {
  const f = fakes({ pages: [{ cards: cards(1000001, 3) }, { cards: [] }], grant: (b) => b.cards.slice(0, 2).map((c) => c.id) });
  let n = 0;
  f.deps.api.postDetails = async () => { if (n++ === 0) { const e = new Error('description is empty'); e.status = 400; throw e; } return { signals: '' }; };
  await createCollector(f.deps).start();
  assert.equal(f.statuses.at(-1).state, 'done');
  assert.equal(f.statuses.at(-1).counts.opened, 1);
});
