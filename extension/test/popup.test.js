const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { JSDOM } = require('jsdom');

const dir = join(__dirname, '..');
const read = (f) => readFileSync(join(dir, f), 'utf8');

const PAGE_JOB = {
  title: 'Backend Engineer', company: 'Acme', location: 'Cairo', url: 'https://www.linkedin.com/jobs/view/123/',
  description: 'Go APIs', source: 'linkedin',
};

// Loads popup.html with its scripts and a fake chrome.* API. `server(job)` plays the local server.
async function openPopup({ server, pageJob = PAGE_JOB, injectFails = false, stored = [], pages = {}, linkedinRun }) {
  const html = read('popup.html').replace(/<script src="[^"]+"><\/script>/g, '');
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'chrome-extension://test/popup.html' });
  const w = dom.window;
  const store = { pendingJobs: stored, linkedinRun };
  const posted = [];
  const sent = [];
  const changed = [];
  w.chrome = {
    storage: {
      local: { get: async (k) => ({ [k]: store[k] }), set: async (o) => { Object.assign(store, o); } },
      onChanged: { addListener: (fn) => changed.push(fn) },
    },
    runtime: { sendMessage: async (m) => { sent.push(m); } },
    action: { setBadgeText: async (o) => { w.__badge = o.text; }, setBadgeBackgroundColor: async () => {} },
    tabs: { query: async () => [{ id: 1, url: pageJob.url || 'chrome://extensions/' }] },
    scripting: {
      executeScript: async ({ func }) => {
        if (injectFails) throw new Error('Cannot access a chrome:// URL');
        return func ? [{ result: pageJob }] : [];
      },
    },
  };
  let tail = Promise.resolve();
  Object.defineProperty(w.navigator, 'locks', {
    value: { request: (_name, fn) => { const r = tail.then(fn); tail = r.catch(() => {}); return r; } },
  });
  w.fetch = async (url, opts) => {
    if (!opts || !opts.method) { // GET: a job page the picker reads
      const html = pages[url];
      return { ok: html !== undefined, status: html === undefined ? 404 : 200, text: async () => html || '' };
    }
    const job = JSON.parse(opts.body);
    posted.push(job);
    const res = await server(job);
    return { ok: res.status < 300, status: res.status, json: async () => res.body };
  };
  // Browser <script> tags share top-level consts; separate evals don't, so run them as one script.
  w.eval(['queue.js', 'common.js', 'extract.js', 'popup.js'].map(read).join('\n;\n'));
  await settle();
  const change = (key, newValue) => changed.forEach((fn) => fn({ [key]: { newValue } }, 'local'));
  return { w, $: (id) => w.document.getElementById(id), store, posted, sent, change };
}

const settle = () => new Promise((r) => setTimeout(r, 30));
const offline = () => { throw new TypeError('Failed to fetch'); };

async function submit(p) {
  p.$('form').dispatchEvent(new p.w.Event('submit', { cancelable: true }));
  await settle();
}

test('fills the form from the page and saves', async () => {
  const p = await openPopup({ server: async () => ({ status: 201, body: { created: true } }) });
  assert.equal(p.$('title').value, 'Backend Engineer');
  assert.equal(p.$('company').value, 'Acme');
  assert.equal(p.$('save').disabled, false);
  await submit(p);
  assert.equal(p.$('status').textContent, '✓ Saved');
  assert.equal(p.posted[0].applied, true);
  assert.equal(p.posted[0].source, 'linkedin');
  assert.deepEqual(p.store.pendingJobs, []);
});

test('apply later sends applied:false', async () => {
  const p = await openPopup({ server: async () => ({ status: 201, body: { created: true } }) });
  p.w.document.querySelector('input[value="no"]').checked = true;
  await submit(p);
  assert.equal(p.posted[0].applied, false);
  assert.equal(p.$('status').textContent, '✓ Saved for later');
});

test('already tracked job says updated', async () => {
  const p = await openPopup({ server: async () => ({ status: 200, body: { created: false } }) });
  await submit(p);
  assert.equal(p.$('status').textContent, '✓ Already tracked — updated');
});

test('server offline: job is kept, popup and badge say so', async () => {
  const p = await openPopup({ server: offline });
  await submit(p);
  assert.match(p.$('status').textContent, /Server offline — saved locally, will retry \(1 waiting\)/);
  assert.equal(p.store.pendingJobs.length, 1);
  assert.equal(p.store.pendingJobs[0].job.title, 'Backend Engineer');
  assert.equal(p.w.__badge, '1');
  assert.match(p.$('pending').textContent, /1 job waiting/);
});

test('server validation error is shown and not queued', async () => {
  const p = await openPopup({ server: async () => ({ status: 400, body: { error: 'company is required' } }) });
  await submit(p);
  assert.equal(p.$('status').textContent, 'company is required');
  assert.deepEqual(p.store.pendingJobs, []);
});

test('page that cannot be read: empty form, save disabled until filled', async () => {
  const p = await openPopup({ server: offline, injectFails: true, pageJob: { url: 'chrome://extensions/' } });
  assert.equal(p.$('title').value, '');
  assert.equal(p.$('save').disabled, true);
  p.$('title').value = 'Dev';
  p.$('company').value = 'Acme';
  p.$('form').dispatchEvent(new p.w.Event('input'));
  assert.equal(p.$('save').disabled, true, 'chrome:// url is not a web link');
  p.$('url').value = 'https://acme.com/jobs/1';
  p.$('form').dispatchEvent(new p.w.Event('input'));
  assert.equal(p.$('save').disabled, false);
});

test('opening the popup sends jobs left from before', async () => {
  const stored = [{ qid: 'a', job: { title: 'Old', company: 'Globex', url: 'https://globex.com/1' } }];
  const p = await openPopup({ server: async () => ({ status: 201, body: { created: true } }), stored });
  assert.equal(p.$('title').value, 'Backend Engineer');
  assert.deepEqual(p.posted.map((j) => j.title), ['Old']);
  assert.deepEqual(p.store.pendingJobs, []);
  assert.equal(p.$('pending').textContent, '');
});

const G = 'https://www.google.com/about/careers/applications/jobs/results/';
const LIST = { list: [
  { title: 'Data Analyst', company: 'Google', location: 'Dublin, Ireland', url: `${G}111-data-analyst`, source: 'google' },
  { title: 'SRE Manager', company: 'Google Cloud', location: 'Zürich', url: `${G}222-sre-manager`, source: 'google' },
  { title: 'Designer', company: 'YouTube', location: 'London', url: `${G}333-designer`, source: 'google' },
] };
const JOB_PAGE = `<div><div><h2>Data Analyst</h2><span><i>corporate_fare</i><span>Google</span></span>
  <span><i>place</i><span>Dublin, Ireland</span></span></div>
  <div><h3>Minimum qualifications:</h3><ul><li>SQL.</li></ul></div><div><h3>About the job</h3><p>Numbers.</p></div></div>`;

test('a page of jobs shows a picker and saves the ticked ones with their descriptions', async () => {
  const p = await openPopup({ server: async () => ({ status: 201, body: { created: true } }), pageJob: LIST, pages: { [`${G}111-data-analyst`]: JOB_PAGE } });
  assert.equal(p.$('form').hidden, true);
  assert.equal(p.$('picker').hidden, false);
  const items = [...p.w.document.querySelectorAll('#jobs li')];
  assert.deepEqual(items.map((li) => li.querySelector('.title').textContent), ['Data Analyst', 'SRE Manager', 'Designer']);
  assert.equal(items[1].querySelector('.meta').textContent, 'Google Cloud · Zürich');
  assert.equal(p.$('save-many').disabled, true);

  const boxes = items.map((li) => li.querySelector('input'));
  boxes[0].checked = true;
  boxes[1].checked = true;
  p.$('jobs').dispatchEvent(new p.w.Event('change'));
  assert.equal(p.$('save-many').textContent, 'Save 2 selected');
  assert.equal(p.$('all').indeterminate, true);

  p.$('save-many').click();
  await settle();
  assert.deepEqual(p.posted.map((j) => j.title), ['Data Analyst', 'SRE Manager']);
  assert.match(p.posted[0].description, /Minimum qualifications:[\s\S]*SQL\.[\s\S]*Numbers\./);
  assert.equal(p.posted[0].applied, false);
  assert.equal(p.posted[0].source, 'google');
  assert.equal(p.posted[1].description, undefined, 'job page not found: the card alone is saved');
  assert.equal(p.posted[1].company, 'Google Cloud');
  assert.deepEqual(items.map((li) => li.querySelector('.result').textContent), ['✓ Saved', '✓ Saved', '']);
  assert.equal(p.$('many-status').textContent, '✓ 2 saved for later');
});

test('picker: select all, and server offline keeps the jobs', async () => {
  const p = await openPopup({ server: offline, pageJob: LIST });
  p.$('all').checked = true;
  p.$('all').dispatchEvent(new p.w.Event('change'));
  assert.equal(p.$('save-many').textContent, 'Save 3 selected');
  p.$('save-many').click();
  await settle();
  assert.equal(p.store.pendingJobs.length, 3);
  assert.match(p.$('many-status').textContent, /Server offline — 3 saved locally/);
  assert.match(p.$('pending').textContent, /3 jobs waiting/);
});

const ok201 = async () => ({ status: 201, body: { created: true } });

test('Collect LinkedIn jobs sends linkedin:start and shows Stop', async () => {
  const p = await openPopup({ server: ok201 });
  assert.equal(p.$('li-stop').hidden, true);
  p.$('li-start').click();
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(p.sent)), [{ type: 'linkedin:start' }]);
  assert.equal(p.$('li-start').hidden, true);
  assert.equal(p.$('li-stop').hidden, false);
});

test('LinkedIn status line shows the stopped reason', async () => {
  const p = await openPopup({ server: ok201, linkedinRun: { state: 'stopped', stopped: 'LinkedIn showed a security check (/checkpoint) on Germany × AI Engineer page 2', counts: {} } });
  assert.match(p.$('li-status').textContent, /Germany × AI Engineer page 2/);
  assert.equal(p.$('li-start').hidden, false);
});

test('Stop shows while running, sends linkedin:stop, and the line follows the run', async () => {
  const p = await openPopup({ server: ok201, linkedinRun: { state: 'running', step: 'Germany × AI Engineer page 1', counts: { pages: 1, cards: 25, opened: 2 } } });
  assert.match(p.$('li-status').textContent, /Germany × AI Engineer page 1/);
  assert.equal(p.$('li-stop').hidden, false);
  p.$('li-stop').click();
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(p.sent)), [{ type: 'linkedin:stop' }]);
  p.change('linkedinRun', { state: 'done', step: '', counts: { pages: 4, cards: 80, opened: 12 } });
  assert.match(p.$('li-status').textContent, /12 opened/);
  assert.equal(p.$('li-start').hidden, false);
});
