import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { tailoredCvPath } from '../src/cv.ts';
import { createApp } from '../src/http.ts';
import { openDb } from '../src/db.ts';
import { createJobsRepo } from '../src/jobs.ts';
import { createLinkedinStore } from '../src/linkedin.ts';
import { COUNTRIES } from '../src/countries.ts';

const EXT = 'chrome-extension://abcdefghijklmnop';
const job = { title: 'Backend Engineer', company: 'Acme', url: 'https://www.linkedin.com/jobs/view/123/', description: 'Go backend role' };

async function withServer(
  fn: (base: string, repo: ReturnType<typeof createJobsRepo>, cvDir: string, dataDir: string, lettersDir: string) => Promise<void>, cvPrefix = 'my-tracker-cv-',
) {
  const db = openDb(':memory:');
  const repo = createJobsRepo(db);
  const cvDir = mkdtempSync(join(tmpdir(), cvPrefix));
  const dataDir = join(mkdtempSync(join(tmpdir(), 'my-tracker-data-')), 'data');
  const lettersDir = mkdtempSync(join(tmpdir(), 'my-tracker-letters-'));
  const server = createApp({ repo, cvDir, dataDir, lettersDir, linkedin: createLinkedinStore(db, repo) }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`, repo, cvDir, dataDir, lettersDir);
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

const sendJson = (url: string, body: unknown, origin?: string) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) }, body: JSON.stringify(body) });

function writeCv(cvDir: string, j: { id: number; company: string; title: string }, at = new Date('2026-12-01T10:00:00Z'), text = '%PDF-1.4 test') {
  const pdf = tailoredCvPath(cvDir, j, at).replace(/\.md$/, '.pdf');
  writeFileSync(pdf, text);
  return basename(pdf);
}

test('GET /api/jobs/:id returns the job with its timeline and CV flag', () => withServer(async (base, repo) => {
  const { job: j } = repo.upsert(job);
  repo.addEvent(j.id, 'note', 'Recruiter called');
  const res = await fetch(`${base}/api/jobs/${j.id}`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.title, 'Backend Engineer');
  assert.deepEqual(body.events.map((e: { text: string }) => e.text), ['Recruiter called']);
  assert.equal(body.hasCv, false);
}));

test('unknown or malformed ids are 404 on every job route', () => withServer(async (base) => {
  for (const id of ['999', 'abc', '1.5']) {
    assert.equal((await fetch(`${base}/api/jobs/${id}`)).status, 404, `GET ${id}`);
    assert.equal((await sendJson(`${base}/api/jobs/${id}/status`, { status: 'offer' })).status, 404, `status ${id}`);
    assert.equal((await sendJson(`${base}/api/jobs/${id}/notes`, { text: 'x' })).status, 404, `notes ${id}`);
    assert.equal((await fetch(`${base}/api/jobs/${id}/cv`)).status, 404, `cv ${id}`);
  }
}));

test('POST /api/jobs/:id/status changes the status and logs it', () => withServer(async (base, repo) => {
  const { job: j } = repo.upsert(job);
  const res = await sendJson(`${base}/api/jobs/${j.id}/status`, { status: 'interview', note: 'Tue 2pm' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, 'interview');
  assert.equal(repo.get(j.id)?.lastEvent?.text, 'applied → interview: Tue 2pm');
  const bad = await sendJson(`${base}/api/jobs/${j.id}/status`, { status: 'ghosted' });
  assert.equal(bad.status, 400);
  assert.equal(repo.get(j.id)?.status, 'interview');
}));

test('POST /api/jobs/:id/notes adds a note; blank notes are refused', () => withServer(async (base, repo) => {
  const { job: j } = repo.upsert(job);
  const res = await sendJson(`${base}/api/jobs/${j.id}/notes`, { text: '  Salary 5k  ' });
  assert.equal(res.status, 201);
  const ev = await res.json();
  assert.equal(ev.type, 'note');
  assert.equal(ev.text, 'Salary 5k');
  assert.equal((await sendJson(`${base}/api/jobs/${j.id}/notes`, { text: '   ' })).status, 400);
  assert.equal((await sendJson(`${base}/api/jobs/${j.id}/notes`, { text: 42 })).status, 400);
  assert.equal(repo.get(j.id)?.events.length, 1);
}));

test('GET /api/jobs/:id/cv serves only that job\'s tailored PDF', () => withServer(async (base, repo, cvDir) => {
  const { job: j } = repo.upsert(job);
  assert.equal((await fetch(`${base}/api/jobs/${j.id}/cv`)).status, 404);
  writeCv(cvDir, j);
  const res = await fetch(`${base}/api/jobs/${j.id}/cv`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.equal(await res.text(), '%PDF-1.4 test');
  const list = await (await fetch(`${base}/api/jobs`)).json();
  assert.equal(list[0].hasCv, true);
  assert.equal((await (await fetch(`${base}/api/jobs/${j.id}`)).json()).hasCv, true);
}));

test('a job lists every tailored CV, newest first, and /cv serves the newest', () => withServer(async (base, repo, cvDir) => {
  const { job: j } = repo.upsert(job);
  const older = writeCv(cvDir, j, new Date('2026-12-01T10:00:00Z'), '%PDF old');
  const newer = writeCv(cvDir, j, new Date('2026-12-05T10:00:00Z'), '%PDF new');
  const body = await (await fetch(`${base}/api/jobs/${j.id}`)).json();
  assert.deepEqual(body.cvs, [
    { file: newer, at: '2026-12-05T10:00:00.000Z', url: `/api/cvs/${encodeURIComponent(newer)}` },
    { file: older, at: '2026-12-01T10:00:00.000Z', url: `/api/cvs/${encodeURIComponent(older)}` },
  ]);
  assert.equal(await (await fetch(`${base}/api/jobs/${j.id}/cv`)).text(), '%PDF new');
}));

test('GET /api/cvs/:file serves a tailored CV by name and nothing else', () => withServer(async (base, repo, cvDir, dataDir) => {
  const { job: j } = repo.upsert({ ...job, company: 'شركة النور' });
  const name = writeCv(cvDir, j);
  const res = await fetch(`${base}/api/cvs/${encodeURIComponent(name)}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.equal(await res.text(), '%PDF-1.4 test');
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, 'base-cv.pdf'), PDF);
  writeFileSync(join(cvDir, `${name.replace(/\.pdf$/, '.md')}`), '# md');
  for (const bad of ['nope.pdf', '1-missing-20261201-100000.pdf', encodeURIComponent('../data/base-cv.pdf'), '..%5Cdata%5Cbase-cv.pdf',
    encodeURIComponent(name.replace(/\.pdf$/, '.md'))]) {
    const r = await fetch(`${base}/api/cvs/${bad}`);
    assert.equal(r.status, 404, bad);
    assert.match(r.headers.get('content-type') ?? '', /json/, bad);
  }
}));

test('a job lists its cover letters newest first, apart from its CVs', () => withServer(async (base, repo, cvDir, _dataDir, lettersDir) => {
  const { job: j } = repo.upsert(job);
  const cv = writeCv(cvDir, j);
  const older = writeCv(lettersDir, j, new Date('2026-12-01T10:00:00Z'), '%PDF letter old');
  const newer = writeCv(lettersDir, j, new Date('2026-12-05T10:00:00Z'), '%PDF letter new');
  const body = await (await fetch(`${base}/api/jobs/${j.id}`)).json();
  const url = (f: string) => `/api/letters/${encodeURIComponent(f)}`;
  assert.deepEqual(body.letters, [
    { file: newer, at: '2026-12-05T10:00:00.000Z', url: url(newer), textUrl: `${url(newer)}/text` },
    { file: older, at: '2026-12-01T10:00:00.000Z', url: url(older), textUrl: `${url(older)}/text` },
  ]);
  assert.deepEqual(body.cvs.map((c: { file: string }) => c.file), [cv]);
  assert.equal(await (await fetch(`${base}/api/jobs/${j.id}/cv`)).text(), '%PDF-1.4 test');
  const list = await (await fetch(`${base}/api/jobs`)).json();
  assert.equal(list[0].hasCv, true);
}));

test('GET /api/letters/:file serves a cover letter by name and nothing else', () => withServer(async (base, repo, cvDir, _dataDir, lettersDir) => {
  const { job: j } = repo.upsert({ ...job, company: 'شركة النور' });
  const name = writeCv(lettersDir, j, undefined, '%PDF letter');
  const cv = writeCv(cvDir, j, new Date('2026-12-02T10:00:00Z')); // another time, so its name isn't the letter's
  const res = await fetch(`${base}/api/letters/${encodeURIComponent(name)}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.equal(await res.text(), '%PDF letter');
  for (const bad of ['nope.pdf', encodeURIComponent(cv), encodeURIComponent(`../${basename(cvDir)}/${cv}`), '..%5Cx.pdf',
    encodeURIComponent(name.replace(/\.pdf$/, '.md'))]) {
    const r = await fetch(`${base}/api/letters/${bad}`);
    assert.equal(r.status, 404, bad);
    assert.match(r.headers.get('content-type') ?? '', /json/, bad);
  }
}));

test('GET /api/letters/:file/text returns the letter\'s markdown, if it is still there', () => withServer(async (base, repo, _cvDir, _dataDir, lettersDir) => {
  const { job: j } = repo.upsert(job);
  const name = writeCv(lettersDir, j);
  const textUrl = `${base}/api/letters/${encodeURIComponent(name)}/text`;
  assert.equal((await fetch(textUrl)).status, 404); // no .md next to the PDF
  writeFileSync(join(lettersDir, name.replace(/\.pdf$/, '.md')), 'Dear Hiring Team,\n\nمرحبا');
  const res = await fetch(textUrl);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(await res.text(), 'Dear Hiring Team,\n\nمرحبا');
  assert.equal((await fetch(`${base}/api/letters/nope.pdf/text`)).status, 404);
}));

test('the dashboard\'s own origin may write; other sites may not', () => withServer(async (base, repo) => {
  const { job: j } = repo.upsert(job);
  const own = await sendJson(`${base}/api/jobs/${j.id}/status`, { status: 'offer' }, base);
  assert.equal(own.status, 200);
  const evil = await sendJson(`${base}/api/jobs/${j.id}/status`, { status: 'rejected' }, 'https://evil.example');
  assert.equal(evil.status, 403);
  const evilNote = await sendJson(`${base}/api/jobs/${j.id}/notes`, { text: 'x' }, 'http://127.0.0.1:1');
  assert.equal(evilNote.status, 403);
  assert.equal(repo.get(j.id)?.status, 'offer');
  assert.equal(repo.get(j.id)?.events.length, 1);
}));

test('the dashboard page is served with a strict Content-Security-Policy', () => withServer(async (base) => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /text\/html/);
  const csp = res.headers.get('content-security-policy') ?? '';
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(await res.text(), /<title>MY-Tracker<\/title>/);
  const js = await fetch(`${base}/view.js`);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type') ?? '', /javascript/);
}));

test('the CV stays linked after a re-save changes the title', () => withServer(async (base, repo, cvDir) => {
  const { job: j } = repo.upsert({ ...job, applied: false });
  writeCv(cvDir, j);
  repo.upsert({ ...job, title: 'Senior Backend Engineer', applied: true }); // the "applied" re-save scraped a new title
  const list = await (await fetch(`${base}/api/jobs`)).json();
  assert.equal(list[0].hasCv, true);
  const res = await fetch(`${base}/api/jobs/${j.id}/cv`);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '%PDF-1.4 test');
}));

test('the CV is served when the install folder has a dot folder in its path', () => withServer(async (base, repo, cvDir) => {
  const { job: j } = repo.upsert(job);
  writeCv(cvDir, j);
  const res = await fetch(`${base}/api/jobs/${j.id}/cv`);
  assert.equal(res.status, 200);
}, '.my-tracker-cv-'));

const putSettings = (base: string, body: unknown, origin?: string) =>
  fetch(`${base}/api/settings`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', ...(origin ? { origin } : { origin: base }) },
    body: JSON.stringify(body),
  });

test('GET /api/settings lists every country, none selected on a fresh install', () => withServer(async (base) => {
  const res = await fetch(`${base}/api/settings`);
  assert.equal(res.status, 200);
  const { countries } = await res.json();
  assert.equal(countries.length, 63);
  assert.deepEqual(countries.filter((c: { selected: boolean }) => c.selected).map((c: { code: string }) => c.code), []);
  assert.deepEqual(countries[0], { code: 'NL', name: 'Netherlands', geoId: 102890719, selected: false, needsVisa: true });
}));

test('PUT /api/settings changes the selection', () => withServer(async (base, repo) => {
  const res = await putSettings(base, { countries: ['DE'] });
  assert.equal(res.status, 200);
  const sel = (await res.json()).countries.filter((c: { selected: boolean }) => c.selected).map((c: { code: string }) => c.code);
  assert.deepEqual(sel, ['DE']);
  assert.deepEqual(repo.getTargetCountries(), ['DE']);
}));

test('PUT /api/settings saves the visa answer per country', () => withServer(async (base, repo) => {
  const res = await putSettings(base, { countries: ['DE', 'AE'], needsVisa: { DE: true, AE: false } });
  assert.equal(res.status, 200);
  const { countries } = await res.json();
  const ae = countries.find((c: { code: string }) => c.code === 'AE');
  assert.deepEqual([ae.selected, ae.needsVisa], [true, false]);
  assert.equal(repo.getVisaNeeds().DE, true);
  assert.equal(repo.getVisaNeeds().AE, false);
}));

test('PUT /api/settings rejects bad input', () => withServer(async (base, repo) => {
  for (const body of [{ countries: 'DE' }, { countries: ['XX'] }, {}, null, { countries: ['DE'], needsVisa: { DE: 'yes' } }]) {
    const res = await putSettings(base, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(typeof (await res.json()).error, 'string');
  }
  assert.deepEqual(repo.getTargetCountries(), []);
}));

test('PUT /api/settings from another site is refused', () => withServer(async (base, repo) => {
  const res = await putSettings(base, { countries: ['DE'] }, 'https://evil.example');
  assert.equal(res.status, 403);
  assert.deepEqual(repo.getTargetCountries(), []);
}));

test('GET /api/settings includes the search limits', () => withServer(async (base) => {
  const { limits } = await (await fetch(`${base}/api/settings`)).json();
  assert.deepEqual(limits, { savePerCountry: 10, openPerCountry: 25, openPerRun: 80, pagesPerTitle: 2, postedWithin: 'week' });
}));

test('PUT /api/settings/limits saves the search limits', () => withServer(async (base, repo) => {
  const res = await fetch(`${base}/api/settings/limits`, {
    method: 'PUT', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ savePerCountry: 20, postedWithin: 'day' }),
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).limits.savePerCountry, 20);
  assert.equal(repo.getSearchLimits().postedWithin, 'day');
}));

test('PUT /api/settings/limits rejects bad input and other sites', () => withServer(async (base, repo) => {
  const put = (body: unknown, origin = base) => fetch(`${base}/api/settings/limits`, {
    method: 'PUT', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body),
  });
  const bad = await put({ openPerRun: 1000 });
  assert.equal(bad.status, 400);
  assert.equal(typeof (await bad.json()).error, 'string');
  assert.equal((await put({ savePerCountry: 20 }, 'https://evil.example')).status, 403);
  assert.equal(repo.getSearchLimits().savePerCountry, 10);
}));

test('GET /api/settings lists the sites', () => withServer(async (base) => {
  const { sites } = await (await fetch(`${base}/api/settings`)).json();
  assert.deepEqual(sites.map((s: { id: string }) => s.id), ['linkedin', 'google', 'arbeitnow', 'relocate.me', 'hn', 'workable', 'arbeitsagentur', 'mycareersfuture', 'sponsoredjobs.uk', 'landing.jobs', 'dice', 'indeed', 'glassdoor', 'ziprecruiter', 'bayt', 'google_jobs', 'hellowork', 'seek']);
  assert.deepEqual(sites[2], { id: 'arbeitnow', name: 'Arbeitnow', covers: ['DE', 'GB', 'FR', 'CH'], via: 'browser', off: [] });
  assert.deepEqual(sites.find((s: { id: string }) => s.id === 'seek'), { id: 'seek', name: 'SEEK', covers: ['AU', 'NZ', 'SG', 'HK', 'TH', 'ID', 'MY', 'PH'], via: 'jobspy', off: [] });
  assert.ok(sites.every((s: { off: string[] }) => s.off.length === 0));
}));

const putSites = (base: string, body: unknown, origin = base) => fetch(`${base}/api/settings/sites`, {
  method: 'PUT', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body),
});

test('PUT /api/settings/sites saves the boxes turned off', () => withServer(async (base, repo) => {
  const res = await putSites(base, { off: { google: ['EE'] } });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).sites[1].off, ['EE']);
  assert.deepEqual(repo.getSiteCountriesOff().google, ['EE']);
}));

test('PUT /api/settings/sites rejects bad input and other sites', () => withServer(async (base, repo) => {
  for (const body of [{ off: 'x' }, { off: { nosuch: [] } }, { off: { google: ['XX'] } }, {}]) {
    const res = await putSites(base, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(typeof (await res.json()).error, 'string');
  }
  assert.equal((await putSites(base, { off: { google: ['EE'] } }, 'https://evil.example')).status, 403);
  assert.deepEqual(repo.getSiteCountriesOff().google, []);
}));

const send =(base: string, method: string, path: string, body?: unknown, origin?: string) =>
  fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', origin: origin ?? base },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const putPdf = (base: string, body: Buffer | string, type = 'application/pdf', origin?: string) =>
  fetch(`${base}/api/cv`, { method: 'PUT', headers: { 'content-type': type, origin: origin ?? base }, body: typeof body === 'string' ? body : new Uint8Array(body) });
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n');

test('GET /api/setup on a fresh install', () => withServer(async (base) => {
  const res = await fetch(`${base}/api/setup`);
  assert.equal(res.status, 200);
  const s = await res.json();
  assert.equal(s.setupDone, false);
  assert.deepEqual(s.cv, { pdf: false, pdfAt: null, text: false, textAt: null });
  assert.deepEqual(s.countries, []);
  assert.deepEqual(s.profile.titles, []);
  assert.deepEqual(s.seen, { claude: null, extension: null, gmail: null, gmailConfirmed: false });
}));

test('PUT /api/setup marks setup done and records the Gmail tick', () => withServer(async (base, repo) => {
  let res = await send(base, 'PUT', '/api/setup', { gmailConfirmed: true });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).seen.gmailConfirmed, true);
  res = await send(base, 'PUT', '/api/setup', { done: true });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).setupDone, true);
  for (const body of [{}, { done: false }, { gmailConfirmed: 'yes' }, null]) {
    res = await send(base, 'PUT', '/api/setup', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(typeof (await res.json()).error, 'string');
  }
  assert.equal(repo.getSetupState().seen.gmailConfirmed, true);
}));

test('PUT /api/profile saves and validates', () => withServer(async (base, repo) => {
  let res = await send(base, 'PUT', '/api/profile', { titles: ['AI Engineer'], livesIn: 'Egypt' });
  assert.equal(res.status, 200);
  const { profile } = await res.json();
  assert.deepEqual(profile.titles, ['AI Engineer']);
  assert.equal(profile.livesIn, 'Egypt');
  assert.equal(profile.filledBy, 'user');
  res = await send(base, 'PUT', '/api/profile', { titles: [] });
  assert.equal(res.status, 400);
  assert.equal(typeof (await res.json()).error, 'string');
  assert.deepEqual(repo.getProfile().titles, ['AI Engineer']);
}));

test('DELETE /api/profile/fill clears the profile but not the visa answers', () => withServer(async (base, repo) => {
  repo.setTargetCountries(['DE'], { DE: false });
  repo.setProfile({ titles: ['AI Engineer'], skills: ['Python'] }, 'claude');
  const res = await send(base, 'DELETE', '/api/profile/fill');
  assert.equal(res.status, 200);
  const { profile } = await res.json();
  assert.deepEqual(profile.titles, []);
  assert.deepEqual(profile.skills, []);
  assert.equal(repo.getVisaNeeds().DE, false);
}));

test('PUT /api/cv stores a PDF', () => withServer(async (base, _repo, _cv, dataDir) => {
  const res = await putPdf(base, PDF);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(typeof body.pdfAt, 'string');
  assert.deepEqual(readFileSync(join(dataDir, 'base-cv.pdf')), PDF);
  const setup = await (await fetch(`${base}/api/setup`)).json();
  assert.equal(setup.cv.pdf, true);
  assert.equal(setup.cv.pdfAt, body.pdfAt);
  const got = await fetch(`${base}/api/cv`);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('content-type'), 'application/pdf');
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), PDF);
}));

test('PUT /api/cv refuses non-PDFs and big files', () => withServer(async (base, repo, _cv, dataDir) => {
  const big = Buffer.alloc(5 * 1024 * 1024 + 1, 0x20);
  PDF.copy(big);
  const cases: [Buffer | string, string, number][] = [
    ['%PDF-1.7 but text', 'text/plain', 400],
    ['hello', 'application/pdf', 400],
    [big, 'application/pdf', 413],
  ];
  for (const [body, type, status] of cases) {
    const res = await putPdf(base, body, type);
    assert.equal(res.status, status, `${type} ${body.length}`);
    assert.equal(typeof (await res.json()).error, 'string');
  }
  assert.equal(existsSync(join(dataDir, 'base-cv.pdf')), false);
  assert.equal(repo.getSetupState().cvPdfAt, null);
}));

test('PUT /api/cv from another site is refused', () => withServer(async (base, _repo, _cv, dataDir) => {
  const res = await putPdf(base, PDF, 'application/pdf', 'https://evil.example');
  assert.equal(res.status, 403);
  assert.equal(existsSync(join(dataDir, 'base-cv.pdf')), false);
}));

test('GET /api/cv without an upload is 404 JSON', () => withServer(async (base) => {
  const res = await fetch(`${base}/api/cv`);
  assert.equal(res.status, 404);
  assert.equal(typeof (await res.json()).error, 'string');
}));

test('CV text can be read and edited', () => withServer(async (base, repo) => {
  assert.deepEqual(await (await fetch(`${base}/api/cv/text`)).json(), { markdown: null });
  let res = await send(base, 'PUT', '/api/cv/text', { markdown: '# Me' });
  assert.equal(res.status, 200);
  assert.equal(repo.getBaseCv(), '# Me');
  assert.deepEqual(await (await fetch(`${base}/api/cv/text`)).json(), { markdown: '# Me' });
  for (const body of [{ markdown: '' }, { markdown: '   ' }, { markdown: 3 }, {}]) {
    res = await send(base, 'PUT', '/api/cv/text', body);
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  assert.equal(repo.getBaseCv(), '# Me');
}));

test('requests from the extension and Claude are recorded', () => withServer(async (base, repo) => {
  assert.equal(repo.getSetupState().seen.extension, null);
  await post(base, job);
  assert.notEqual(repo.getSetupState().seen.extension, null);
  assert.equal(repo.getSetupState().seen.claude, null);
  await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }),
  });
  assert.notEqual(repo.getSetupState().seen.claude, null);
}));

test('a dashboard visit is not recorded as the extension', () => withServer(async (base, repo) => {
  await fetch(`${base}/api/jobs`, { headers: { origin: base } });
  assert.equal(repo.getSetupState().seen.extension, null);
}));

test('every supported country has a flag the dashboard can load', () => withServer(async (base) => {
  for (const c of COUNTRIES) {
    const res = await fetch(`${base}/flags/${c.code.toLowerCase()}.svg`);
    assert.equal(res.status, 200, c.code);
    assert.match(res.headers.get('content-type') ?? '', /^image\/svg\+xml/, c.code);
    assert.match(await res.text(), /^<svg/, c.code);
  }
}));

test('LinkedIn collector endpoints: plan, cards, details, finish', () => withServer(async (base, repo) => {
  repo.setTargetCountries(['DE']);
  repo.setProfile({ titles: ['AI Engineer'] }, 'user');
  const send = (method: string, path: string, body: unknown, origin = EXT) =>
    fetch(`${base}/api/linkedin${path}`, { method, headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) });
  const started = await send('POST', '/runs', {});
  assert.equal(started.status, 201);
  const plan = await started.json();
  assert.equal(plan.searches.length, 1);
  const card = (id: string) => ({ id, title: 'AI Engineer', company: 'Acme ' + id, location: 'Berlin', posted: '1 day ago', notes: '' });
  const cards = await send('POST', '/cards', { runId: plan.runId, country: 'DE', title: 'AI Engineer', cards: [card('4100001'), card('4100002')] });
  assert.deepEqual(await cards.json(), { stored: 2, open: ['4100001', '4100002'] });
  const details = await send('POST', '/details', { runId: plan.runId, id: '4100001', header: ['Berlin, Germany · 1 day ago'], description: 'Python agents.' });
  assert.equal(details.status, 200);
  assert.equal(typeof (await details.json()).signals, 'string');
  const unknown = await send('POST', '/details', { runId: plan.runId, id: '4199999', header: [], description: 'x' });
  assert.equal(unknown.status, 404);
  const empty = await send('POST', '/details', { runId: plan.runId, id: '4100002', header: [], description: ' ' });
  assert.equal(empty.status, 400);
  const finished = await send('PUT', `/runs/${plan.runId}`, { state: 'stopped', stopped: 'Germany × AI Engineer page 2' });
  assert.deepEqual(await finished.json(), { ok: true });
  assert.equal((await send('PUT', '/runs/nope', { state: 'done' })).status, 404);
  assert.equal((await send('POST', '/runs', {}, 'https://evil.example')).status, 403);
}));

test('LinkedIn collector refuses to start without titles', () => withServer(async (base, repo) => {
  repo.setTargetCountries(['DE']);
  const res = await fetch(`${base}/api/linkedin/runs`, { method: 'POST', headers: { 'content-type': 'application/json', origin: EXT }, body: '{}' });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /job titles/);
}));
