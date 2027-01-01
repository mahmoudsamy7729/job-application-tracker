import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../src/http.ts';
import { openDb } from '../src/db.ts';
import { createJobsRepo } from '../src/jobs.ts';
import { createLinkedinStore, type LinkedinStore } from '../src/linkedin.ts';

type ToolResult = { content: { type: string; text: string }[]; isError?: boolean };

async function withClient(
  fn: (client: Client, repo: ReturnType<typeof createJobsRepo>, dataDir: string, linkedin: LinkedinStore) => Promise<void>, clock?: () => Date,
) {
  const db = openDb(':memory:');
  const repo = createJobsRepo(db, clock);
  const dataDir = join(mkdtempSync(join(tmpdir(), 'my-tracker-data-')), 'data');
  const linkedin = createLinkedinStore(db, repo);
  const lettersDir = mkdtempSync(join(tmpdir(), 'my-tracker-letters-'));
  const server = createApp({ repo, cvDir: tmpdir(), dataDir, lettersDir, linkedin }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address() as AddressInfo;
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
  try {
    await fn(client, repo, dataDir, linkedin);
  } finally {
    await client.close();
    server.close();
  }
}

const call = async (client: Client, name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args })) as ToolResult;
const json = (r: ToolResult) => JSON.parse(r.content[0]!.text);

test('lists the tracker tools', () => withClient(async (client) => {
  const { tools } = await client.listTools();
  const board = tools.find(t => t.name === 'search_jobspy')!.inputSchema.properties!.site as { enum: string[] };
  for (const site of ['ziprecruiter', 'bayt', 'google_jobs', 'hellowork', 'seek']) assert.ok(board.enum.includes(site));
  assert.ok(!board.enum.includes('google'), 'Google Careers has a separate source');
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'add_note', 'find_jobs_for_email', 'finish_setup', 'get_base_cv', 'get_job', 'get_search_settings', 'get_setup_status', 'import_cv_pdf', 'list_jobs', 'save_job', 'save_rating',
    'get_jobspy_candidate', 'save_jobspy_candidate', 'search_jobspy',
    'list_linkedin_candidates', 'get_linkedin_candidate', 'save_linkedin_candidate', 'dismiss_linkedin_candidates', 'request_linkedin_candidates',
    'save_cover_letter', 'save_tailored_cv', 'set_base_cv', 'set_profile', 'set_site_countries', 'set_target_countries', 'set_visa_needs', 'update_status',
  ].sort());
  for (const t of tools) assert.ok(t.description && t.description.length > 20, `${t.name} needs a description`);
}));

test('save_cover_letter refuses a letter with a [ ] placeholder and saves nothing', () => withClient(async (client, repo) => {
  const { job } = repo.upsert({ title: 'Engineer', company: 'Acme', url: 'https://acme.com/j/1' });
  const res = await call(client, 'save_cover_letter', { id: job.id, markdown: 'Dear [ ],\n\nHello' });
  assert.equal(res.isError, true);
  assert.match(res.content[0]!.text, /placeholder/);
  assert.equal(repo.get(job.id)!.events.length, 0);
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

test('list_jobs brief gives only what skipping tracked jobs needs', () => withClient(async (client, repo) => {
  repo.upsert({ title: 'A', company: 'Acme', url: 'https://acme.com/j/1', description: 'x' });
  repo.upsert({ title: 'B', company: 'Globex', url: 'https://globex.com/j/1', applied: false });
  assert.deepEqual(json(await call(client, 'list_jobs', { brief: true, company: 'Globex' })), {
    columns: ['id', 'title', 'company', 'status', 'url'], rows: [[2, 'B', 'Globex', 'saved', 'https://globex.com/j/1']],
  });
}));

test('base CV tools', () => withClient(async (client) => {
  assert.match((await call(client, 'get_base_cv')).content[0]!.text, /No base CV saved yet/);
  await call(client, 'set_base_cv', { markdown: '# Me' });
  assert.match((await call(client, 'get_base_cv')).content[0]!.text, /^# Me/);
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
  repo.setTargetCountries(['NL', 'IE', 'CA']);
  const first = json(await call(client, 'get_search_settings'));
  assert.deepEqual(first.countries, [
    { code: 'NL', name: 'Netherlands', geoId: 102890719, needsVisa: true },
    { code: 'IE', name: 'Ireland', geoId: 104738515, needsVisa: true },
    { code: 'CA', name: 'Canada', geoId: 101174742, needsVisa: true },
  ]);
  repo.setTargetCountries(['DE'], { DE: false });
  assert.deepEqual(json(await call(client, 'get_search_settings')).countries, [{ code: 'DE', name: 'Germany', geoId: 101282230, needsVisa: false }]);
  repo.setTargetCountries([]);
  const empty = json(await call(client, 'get_search_settings'));
  assert.deepEqual(empty.countries, []);
  assert.ok(empty.notes.some((n: string) => /Settings/.test(n) && /countries/.test(n)));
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

test('get_search_settings returns the search limits from Settings', () => withClient(async (client, repo) => {
  assert.deepEqual(json(await call(client, 'get_search_settings')).limits,
    { savePerCountry: 10, openPerCountry: 25, openPerRun: 80, pagesPerTitle: 2, postedWithin: 'week', postedWithinParam: 'r604800' });
  repo.setSearchLimits({ openPerRun: 40, postedWithin: 'month' });
  const { limits } = json(await call(client, 'get_search_settings'));
  assert.deepEqual([limits.openPerRun, limits.postedWithinParam], [40, 'r2592000']);
}));

test('get_search_settings also lists every available country', () => withClient(async (client, repo) => {
  repo.setTargetCountries([]);
  const body = json(await call(client, 'get_search_settings'));
  assert.equal(body.available.length, 63);
  assert.deepEqual(body.available.find((c: { code: string }) => c.code === 'EG'), { code: 'EG', name: 'Egypt', geoId: 106155005, needsVisa: true });
  assert.deepEqual(body.available.find((c: { code: string }) => c.code === 'DE'), { code: 'DE', name: 'Germany', geoId: 101282230, needsVisa: true });
}));

const writePdf = (dataDir: string) => {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, 'base-cv.pdf'), '%PDF-1.7\n%%EOF\n');
};
const text = (r: ToolResult) => r.content[0]!.text;
const FULL = { titles: ['AI Engineer'], yearsExperience: 3, languages: ['English', 'Arabic'], skills: ['Python'], livesIn: 'Egypt' };

test('get_base_cv points Claude to an uploaded PDF', () => withClient(async (client, repo, dataDir) => {
  repo.setProfile(FULL, 'user');
  writePdf(dataDir);
  repo.recordCvPdfUpload();
  const first = text(await call(client, 'get_base_cv'));
  assert.ok(first.includes(join(dataDir, 'base-cv.pdf')), first);
  assert.match(first, /set_base_cv/);
  await call(client, 'set_base_cv', { markdown: '# Me' });
  assert.equal(text(await call(client, 'get_base_cv')), '# Me');
}));

test('get_base_cv prefers a newer PDF over older text', () => {
  let now = new Date('2026-12-01T10:00:00Z');
  return withClient(async (client, repo, dataDir) => {
    repo.setProfile(FULL, 'user');
    repo.setBaseCv('# Old');
    assert.equal(text(await call(client, 'get_base_cv')), '# Old');
    now = new Date('2026-12-02T10:00:00Z');
    writePdf(dataDir);
    repo.recordCvPdfUpload();
    const r = text(await call(client, 'get_base_cv'));
    assert.ok(r.includes(join(dataDir, 'base-cv.pdf')), r);
    assert.doesNotMatch(r, /# Old/);
  }, () => now);
});

test('get_base_cv keeps the text when the PDF file is gone', () => withClient(async (client, repo) => {
  repo.setProfile(FULL, 'user');
  repo.recordCvPdfUpload();
  repo.setBaseCv('# Me');
  assert.equal(text(await call(client, 'get_base_cv')), '# Me');
}));

test('get_base_cv asks Claude to fill an empty profile', () => withClient(async (client, repo) => {
  repo.setBaseCv('# Me');
  const r = text(await call(client, 'get_base_cv'));
  assert.match(r, /^# Me/);
  assert.match(r, /set_profile/);
  repo.setProfile({ titles: ['AI Engineer'] }, 'claude');
  assert.equal(text(await call(client, 'get_base_cv')), '# Me');
}));

test('set_profile fills the profile as Claude', () => withClient(async (client, repo) => {
  const r = await call(client, 'set_profile', FULL);
  assert.equal(r.isError, undefined);
  assert.equal(json(r).profile.filledBy, 'claude');
  const p = repo.getProfile();
  assert.deepEqual(p.titles, ['AI Engineer']);
  assert.equal(p.yearsExperience, 3);
  assert.deepEqual(p.languages, ['English', 'Arabic']);
  assert.equal(p.livesIn, 'Egypt');
  assert.equal(p.filledBy, 'claude');
}));

test('set_visa_needs saves only answers the user gave', () => withClient(async (client, repo) => {
  repo.setTargetCountries(['NL', 'AE']);
  const guessed = await call(client, 'set_visa_needs', { needsVisa: { AE: false } });
  assert.equal(guessed.isError, true);
  assert.equal(repo.getVisaNeeds().AE, true);
  const r = json(await call(client, 'set_visa_needs', { needsVisa: { AE: false }, confirmedByUser: true }));
  assert.deepEqual(r.countries.map((c: { code: string; needsVisa: boolean }) => [c.code, c.needsVisa]), [['NL', true], ['AE', false]]);
  assert.equal(repo.getVisaNeeds().AE, false);
  assert.deepEqual(repo.getTargetCountries(), ['NL', 'AE']);
  const bad = await call(client, 'set_visa_needs', { needsVisa: { XX: true }, confirmedByUser: true });
  assert.equal(bad.isError, true);
}));

test('set_profile rejects bad input', () => withClient(async (client, repo) => {
  const r = await call(client, 'set_profile', { titles: [] });
  assert.equal(r.isError, true);
  assert.deepEqual(repo.getProfile().titles, []);
}));

test('get_search_settings returns the profile and what is missing', () => withClient(async (client, repo) => {
  const fresh = json(await call(client, 'get_search_settings'));
  assert.deepEqual(fresh.countries, []);
  assert.deepEqual(fresh.profile.titles, []);
  assert.equal(fresh.notes.length, 2);
  assert.ok(fresh.notes.some((n: string) => /set_profile/.test(n) && /CV/.test(n)));
  repo.setTargetCountries(['NL']);
  repo.setProfile(FULL, 'user');
  const done = json(await call(client, 'get_search_settings'));
  assert.equal(done.notes, undefined);
  assert.ok(!('needsSponsorship' in done.profile));
}));

test('find_jobs_for_email marks Gmail as used', () => withClient(async (client, repo) => {
  assert.equal(repo.getSetupState().seen.gmail, null);
  await call(client, 'find_jobs_for_email', { sender: 'a@b.c', subject: 'Hi' });
  assert.notEqual(repo.getSetupState().seen.gmail, null);
}));

const rating = { score: 64, decision: 'tailor', summary: 'Good stack, CV hides the AWS work', strengths: ['Node.js'], gaps: ['Asks 5 years'], cvTips: 'Move the AWS migration to the summary' };

test('save_rating stores the rating and list_jobs returns it', () => withClient(async (client, repo) => {
  const { job } = repo.upsert({ title: 'Engineer', company: 'Acme', url: 'https://acme.com/j/1', applied: false });
  const res = await call(client, 'save_rating', { id: job.id, ...rating });
  assert.equal(res.isError, undefined);
  assert.equal(json(res).rating.score, 64);
  assert.equal(json(res).description, undefined);
  const [listed] = json(await call(client, 'list_jobs', { status: 'saved' }));
  assert.equal(listed.rating.decision, 'tailor');
  assert.equal(listed.rating.cvTips, 'Move the AWS migration to the summary');
  assert.equal(listed.status, 'saved');
}));

test('save_rating refuses tailor without cvTips', () => withClient(async (client, repo) => {
  const { job } = repo.upsert({ title: 'Engineer', company: 'Acme', url: 'https://acme.com/j/1', applied: false });
  const { cvTips: _c, ...noTips } = rating;
  const res = await call(client, 'save_rating', { id: job.id, ...noTips });
  assert.equal(res.isError, true);
  assert.equal(repo.get(job.id)!.rating, null);
}));

test('save_rating on an unknown job errors', () => withClient(async (client) => {
  const res = await call(client, 'save_rating', { id: 999, ...rating });
  assert.equal(res.isError, true);
}));

// ---------- Setup ----------

const scratch = () => mkdtempSync(join(tmpdir(), 'my-tracker-setup-'));
const pdfBytes = Buffer.from('%PDF-1.7\n% demo CV\n%%EOF\n');

test('import_cv_pdf copies a PDF and get_base_cv then asks to read it', () => withClient(async (client, repo, dataDir) => {
  const src = join(scratch(), 'My CV.pdf');
  writeFileSync(src, pdfBytes);
  const res = await call(client, 'import_cv_pdf', { path: src });
  assert.equal(res.isError, undefined, res.content[0]!.text);
  assert.deepEqual(readFileSync(join(dataDir, 'base-cv.pdf')), pdfBytes);
  assert.equal(json(res).cv.pdf, true);
  assert.ok(repo.getSetupState().cvPdfAt);
  const cv = (await call(client, 'get_base_cv')).content[0]!.text;
  assert.match(cv, /base-cv\.pdf\. Read it/);
}));

test('import_cv_pdf refuses relative, missing, non-PDF and too-big files', () => withClient(async (client, _repo, dataDir) => {
  const dir = scratch();
  const text = join(dir, 'cv.pdf');
  writeFileSync(text, 'not a pdf');
  const big = join(dir, 'big.pdf');
  writeFileSync(big, Buffer.concat([pdfBytes, Buffer.alloc(5 * 1024 * 1024)]));
  for (const path of ['cv.pdf', join(dir, 'missing.pdf'), text, big, dir]) {
    const res = await call(client, 'import_cv_pdf', { path });
    assert.equal(res.isError, true, path);
  }
  assert.equal(existsSync(join(dataDir, 'base-cv.pdf')), false);
}));

test('set_target_countries saves countries and visa answers', () => withClient(async (client, repo) => {
  const res = await call(client, 'set_target_countries', { countries: ['NL', 'DE'], needsVisa: { NL: true, DE: false }, confirmedByUser: true });
  assert.equal(res.isError, undefined, res.content[0]!.text);
  assert.deepEqual(repo.getTargetCountries(), ['NL', 'DE']);
  assert.equal(repo.getVisaNeeds().DE, false);
  assert.deepEqual(json(res).countries.map((c: { code: string }) => c.code), ['NL', 'DE']);
}));

test('set_target_countries refuses without confirmedByUser, with unknown codes, or an empty list', () => withClient(async (client, repo) => {
  repo.setTargetCountries(['NL']);
  for (const args of [{ countries: ['DE'] }, { countries: ['XX'], confirmedByUser: true }, { countries: [], confirmedByUser: true }]) {
    assert.equal((await call(client, 'set_target_countries', args)).isError, true, JSON.stringify(args));
  }
  assert.deepEqual(repo.getTargetCountries(), ['NL']);
}));

test('get_setup_status lists what is left', () => withClient(async (client) => {
  const s = json(await call(client, 'get_setup_status'));
  assert.equal(s.setupDone, false);
  assert.equal(s.cv.pdf, false);
  const left = s.left.join('\n');
  for (const step of [/CV/, /profile/i, /countr/i, /extension/i, /Gmail/]) assert.match(left, step);
}));

test('finish_setup marks setup done and records gmail when connected', () => withClient(async (client, repo) => {
  const res = await call(client, 'finish_setup', { gmailConnected: true });
  assert.equal(res.isError, undefined);
  assert.equal(repo.getSetupState().setupDone, true);
  assert.equal(repo.getSetupState().seen.gmailConfirmed, true);
  assert.equal(json(res).setupDone, true);
  assert.doesNotMatch(json(res).left.join('\n'), /Gmail/);
}));

test('get_search_settings lists the countries each site searches', () => withClient(async (client, repo) => {
  repo.setTargetCountries(['NL', 'DE']);
  const { sites } = json(await call(client, 'get_search_settings'));
  assert.deepEqual(sites.map((s: { id: string }) => s.id), ['linkedin', 'google', 'arbeitnow', 'relocate.me', 'hn', 'workable', 'arbeitsagentur', 'mycareersfuture', 'sponsoredjobs.uk', 'landing.jobs', 'dice', 'indeed', 'glassdoor', 'ziprecruiter', 'bayt', 'google_jobs', 'hellowork', 'seek']);
  assert.deepEqual(sites[0], { id: 'linkedin', name: 'LinkedIn', countries: ['NL', 'DE'], notCovered: [], off: [], covers: 'all', via: 'browser' });
  assert.deepEqual(sites[2], { id: 'arbeitnow', name: 'Arbeitnow', countries: ['DE'], notCovered: ['NL'], off: [], covers: ['DE', 'GB', 'FR', 'CH'], via: 'browser' });
  const hellowork = sites.find((s: { id: string }) => s.id === 'hellowork');
  assert.deepEqual(hellowork, { id: 'hellowork', name: 'HelloWork', countries: [], notCovered: ['NL', 'DE'], off: [], covers: ['FR'], via: 'jobspy' });
}));

test("set_site_countries saves the user's choice per site", () => withClient(async (client, repo) => {
  repo.setTargetCountries(['NL', 'DE']);
  repo.setSiteCountriesOff({ linkedin: ['NL'] });
  const res = await call(client, 'set_site_countries', { sites: { google: ['NL'] }, confirmedByUser: true });
  assert.equal(res.isError, undefined);
  const google = json(res).sites.find((s: { id: string }) => s.id === 'google');
  assert.deepEqual(google.countries, ['NL']);
  assert.deepEqual(google.off, ['DE']);
  assert.deepEqual(repo.getSiteCountriesOff().linkedin, ['NL']);
}));

test('set_site_countries refuses without the user and bad codes', () => withClient(async (client, repo) => {
  repo.setTargetCountries(['NL', 'DE']);
  for (const args of [
    { sites: { google: ['NL'] } },
    { sites: { arbeitnow: ['NL'] }, confirmedByUser: true },
    { sites: { nosuch: ['NL'] }, confirmedByUser: true },
    { sites: { hellowork: ['NL'] }, confirmedByUser: true },
    { sites: { google: ['EE'] }, confirmedByUser: true },
  ]) {
    assert.equal((await call(client, 'set_site_countries', args)).isError, true, JSON.stringify(args));
  }
  assert.deepEqual(repo.getSiteCountriesOff().google, []);
}));

test('get_search_settings gives where each site has jobs', () => withClient(async (client, repo) => {
  repo.setTargetCountries(['NL']);
  const { sites } = json(await call(client, 'get_search_settings'));
  assert.equal(sites[0].covers, 'all');
  assert.deepEqual(sites[2].covers, ['DE', 'GB', 'FR', 'CH']);
}));

test('LinkedIn candidate tools list, read, save and dismiss', () => withClient(async (client, repo, _dataDir, linkedin) => {
  const { tools } = await client.listTools();
  for (const name of ['list_linkedin_candidates', 'get_linkedin_candidate', 'save_linkedin_candidate', 'dismiss_linkedin_candidates']) {
    assert.ok(tools.some(t => t.name === name), name);
  }
  repo.setTargetCountries(['DE']);
  repo.setProfile({ titles: ['AI Engineer'] }, 'user');
  const { runId } = linkedin.startRun();
  const card = (id: string) => ({ id, title: 'AI Engineer', company: 'Acme ' + id, location: 'Berlin', posted: '', notes: '' });
  linkedin.storeCards({ runId, country: 'DE', title: 'AI Engineer', cards: [card('8000001'), card('8000002')] });
  linkedin.storeDetails({ runId, id: '8000001', header: [], description: 'Python agents.' });
  linkedin.storeDetails({ runId, id: '8000002', header: [], description: 'Java.' });
  assert.equal(json(await call(client, 'list_linkedin_candidates')).rows.length, 2);
  assert.match(json(await call(client, 'get_linkedin_candidate', { ref: '8000001' })).description, /Python agents/);
  const saved = json(await call(client, 'save_linkedin_candidate', { ref: '8000001', note: 'Why it fits: Python.' }));
  assert.equal(saved.created, true);
  assert.deepEqual(json(await call(client, 'dismiss_linkedin_candidates', { refs: ['8000002'] })), { dismissed: 1 });
  assert.equal(json(await call(client, 'list_linkedin_candidates')).rows.length, 0);
  assert.equal((await call(client, 'get_linkedin_candidate', { ref: 'abc' })).isError, true);
}));

test('request_linkedin_candidates marks unopened cards for the next collection', () => withClient(async (client, repo, _dataDir, linkedin) => {
  repo.setTargetCountries(['DE']);
  repo.setProfile({ titles: ['AI Engineer'] }, 'user');
  repo.setSearchLimits({ openPerCountry: 1 });
  const { runId } = linkedin.startRun();
  const card = (id: string, title: string) => ({ id, title, company: 'Acme ' + id, location: 'Berlin', posted: '', notes: '' });
  linkedin.storeCards({ runId, country: 'DE', title: 'AI Engineer', cards: [card('8100001', 'AI Engineer'), card('8100002', 'Python Developer')] });
  const listed = json(await call(client, 'list_linkedin_candidates'));
  assert.deepEqual(listed.unopened.DE.rows.map((r: string[]) => r[0]), ['8100001', '8100002']);
  assert.deepEqual(json(await call(client, 'request_linkedin_candidates', { refs: ['8100002'] })), { requested: 1 });
  assert.deepEqual(json(await call(client, 'list_linkedin_candidates')).requested, { DE: 1 });
}));
