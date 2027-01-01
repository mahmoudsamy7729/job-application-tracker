import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUS_ORDER, statusLabel, countByStatus, filterJobs, sortJobs, relativeTime, formatDate, eventSummary, lastUpdate, timeline,
  connectionStatus, cleanList, profilePatch, searchCountries, matchBand, decisionLabel, siteGrid,
} from '../public/view.js';

type J = Parameters<typeof countByStatus>[0][number];
let n = 0;
function job(over: Partial<J> = {}): J {
  n++;
  return {
    id: n, title: `Engineer ${n}`, company: 'Acme', url: `https://x.test/${n}`, description: '', source: null, location: null,
    status: 'applied', displayStatus: 'applied', createdAt: '2026-12-01T12:00:00.000Z', appliedAt: '2026-12-01T12:00:00.000Z',
    updatedAt: '2026-12-01T12:00:00.000Z', lastActivityAt: '2026-12-01T12:00:00.000Z', lastEvent: null, hasCv: false, rating: null, ...over,
  };
}

test('statuses are listed in pipeline order with labels', () => {
  assert.deepEqual(STATUS_ORDER, ['saved', 'applied', 'assessment', 'interview', 'offer', 'rejected', 'withdrawn', 'ghosted']);
  assert.equal(statusLabel('interview'), 'Interview');
  assert.equal(statusLabel('ghosted'), 'Ghosted');
});

test('counts use the displayed status, so ghosted jobs are not counted as applied', () => {
  const jobs = [job(), job({ displayStatus: 'ghosted' }), job({ status: 'saved', displayStatus: 'saved' })];
  const c = countByStatus(jobs);
  assert.equal(c.all, 3);
  assert.equal(c.applied, 1);
  assert.equal(c.ghosted, 1);
  assert.equal(c.saved, 1);
  assert.equal(c.offer, 0);
});

test('filter by status and by case-insensitive search over title, company, location and description', () => {
  const a = job({ title: 'Backend Engineer', company: 'Acme' });
  const b = job({ title: 'Analyst', company: 'Globex', description: 'SQL dashboards', displayStatus: 'ghosted' });
  const c = job({ title: 'Dev', company: 'Initech', location: 'Berlin, Germany' });
  assert.deepEqual(filterJobs([a, b, c], { status: 'ghosted', search: '' }), [b]);
  assert.deepEqual(filterJobs([a, b, c], { status: 'all', search: 'DASHBOARD' }), [b]);
  assert.deepEqual(filterJobs([a, b, c], { status: 'all', search: 'globex' }), [b]);
  assert.deepEqual(filterJobs([a, b, c], { status: 'all', search: 'berlin' }), [c]);
  assert.deepEqual(filterJobs([a, b, c], { status: 'applied', search: '  ' }), [a, c]);
});

test('sort newest, oldest, and by last update without changing the input', () => {
  const a = job({ createdAt: '2026-12-01T00:00:00Z', lastActivityAt: '2026-12-09T00:00:00Z' });
  const b = job({ createdAt: '2026-12-03T00:00:00Z', lastActivityAt: '2026-12-03T00:00:00Z' });
  const c = job({ createdAt: '2026-12-02T00:00:00Z', lastActivityAt: '2026-12-05T00:00:00Z' });
  const input = [a, b, c];
  assert.deepEqual(sortJobs(input, 'newest'), [b, c, a]);
  assert.deepEqual(sortJobs(input, 'oldest'), [a, c, b]);
  assert.deepEqual(sortJobs(input, 'updated'), [a, c, b]);
  assert.deepEqual(input, [a, b, c]);
});

test('relative time', () => {
  const now = new Date('2026-12-13T12:00:00Z');
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const MIN = 60_000, H = 60 * MIN, D = 24 * H;
  assert.equal(relativeTime(ago(20_000), now), 'just now');
  assert.equal(relativeTime(ago(5 * MIN), now), '5 min ago');
  assert.equal(relativeTime(ago(1 * H), now), '1 hour ago');
  assert.equal(relativeTime(ago(3 * H), now), '3 hours ago');
  assert.equal(relativeTime(ago(30 * H), now), 'yesterday');
  assert.equal(relativeTime(ago(4 * D), now), '4 days ago');
  assert.equal(relativeTime('2026-10-06T12:00:00Z', now), '6 Oct 2026');
  assert.equal(formatDate('2026-12-06T12:00:00Z'), '6 Dec 2026');
});

test('event summaries', () => {
  const at = '2026-12-01T00:00:00Z';
  assert.deepEqual(eventSummary({ at, type: 'status_change', text: 'applied → interview' }),
    { title: 'Moved to Interview', detail: 'Applied → Interview', tone: 'interview' });
  assert.deepEqual(eventSummary({ at, type: 'status_change', text: 'applied → interview: Tue 2pm' }),
    { title: 'Moved to Interview', detail: 'Tue 2pm', tone: 'interview' });
  assert.deepEqual(eventSummary({ at, type: 'note', text: 'Called Sara' }), { title: 'Note', detail: 'Called Sara', tone: 'note' });
  assert.deepEqual(eventSummary({ at, type: 'email', text: 'Interview invite' }), { title: 'Interview invite', detail: 'From email', tone: 'email' });
  assert.deepEqual(eventSummary({ at, type: 'cv', text: '1-acme-dev.pdf' }), { title: 'Tailored CV saved', detail: '1-acme-dev.pdf', tone: 'cv' });
  assert.deepEqual(eventSummary({ at, type: 'cover_letter', text: '1-acme-dev.pdf' }),
    { title: 'Cover letter saved', detail: '1-acme-dev.pdf', tone: 'cv' });
});

test('last update falls back to how the job was added', () => {
  assert.equal(lastUpdate(job({ status: 'saved', displayStatus: 'saved', appliedAt: null })).text, 'Saved for later');
  assert.equal(lastUpdate(job()).text, 'Applied');
  assert.equal(lastUpdate(job({ lastEvent: { at: '2026-12-02T00:00:00Z', type: 'note', text: 'Ping HR' } })).text, 'Note: Ping HR');
  assert.equal(lastUpdate(job({ lastEvent: { at: '2026-12-02T00:00:00Z', type: 'email', text: 'Invite' } })).text, 'Invite');
});

test('timeline is newest first and ends with how the job was added', () => {
  const j = { ...job({ source: 'linkedin', status: 'interview', displayStatus: 'interview' }), events: [
    { id: 1, jobId: 1, at: '2026-12-02T00:00:00Z', type: 'note' as const, text: 'a' },
    { id: 2, jobId: 1, at: '2026-12-03T00:00:00Z', type: 'status_change' as const, text: 'applied → interview' },
  ] };
  const t = timeline(j);
  assert.deepEqual(t.map((e) => e.title), ['Moved to Interview', 'Note', 'Added as applied']);
  assert.equal(t[2].detail, 'From linkedin');
  const saved = { ...job({ status: 'saved', displayStatus: 'saved', appliedAt: null }), events: [] };
  assert.equal(timeline(saved)[0].title, 'Saved for later');
});

test('connectionStatus', () => {
  const now = new Date('2026-12-13T12:00:00Z');
  const seen = { claude: '2026-12-13T10:00:00Z', extension: null, gmail: null, gmailConfirmed: false };
  assert.deepEqual(connectionStatus('claude', seen, now), { tone: 'ok', label: 'Connected · used 2 hours ago' });
  assert.deepEqual(connectionStatus('extension', seen, now), { tone: 'wait', label: 'Not yet' });
  assert.deepEqual(connectionStatus('gmail', seen, now), { tone: 'wait', label: 'Not yet' });
  assert.deepEqual(connectionStatus('gmail', { ...seen, gmailConfirmed: true }, now), { tone: 'ok', label: 'You connected it' });
  const used = connectionStatus('gmail', { ...seen, gmail: '2026-12-13T11:30:00Z', gmailConfirmed: true }, now);
  assert.equal(used.tone, 'ok');
  assert.equal(used.label, 'Used by your assistant 30 min ago');
});

test('cleanList', () => {
  assert.deepEqual(cleanList([' A ', 'a', '', '  ', 'B', 'C'], 2), ['A', 'B']);
  assert.deepEqual(cleanList([], 5), []);
});

test('profilePatch sends only what the person changed', () => {
  const loaded = {
    titles: ['AI Engineer'], yearsExperience: 3, languages: ['English'], skills: ['Python'], livesIn: 'Egypt',
  };
  assert.deepEqual(profilePatch(loaded, { ...loaded }), {});
  assert.deepEqual(profilePatch(loaded, { ...loaded, livesIn: 'Germany' }), { livesIn: 'Germany' });
  assert.deepEqual(profilePatch(loaded, { ...loaded, titles: ['AI Engineer', 'LLM Engineer'], languages: [] }),
    { titles: ['AI Engineer', 'LLM Engineer'], languages: [] });
  const empty = { titles: [] as string[], yearsExperience: null as number | null, languages: [] as string[], skills: [] as string[], livesIn: '' };
  assert.deepEqual(profilePatch(empty, { ...empty, yearsExperience: 2 }), { yearsExperience: 2 });
});

test('searchCountries matches names, codes and common short names, best first', () => {
  const list = [
    { code: 'NL', name: 'Netherlands' }, { code: 'DE', name: 'Germany' }, { code: 'GB', name: 'United Kingdom' },
    { code: 'AE', name: 'United Arab Emirates' }, { code: 'US', name: 'United States' }, { code: 'SE', name: 'Sweden' },
  ];
  const codes = (q: string) => searchCountries(list, q).map((c) => c.code);
  assert.deepEqual(codes(''), ['NL', 'DE', 'GB', 'AE', 'US', 'SE']);
  assert.deepEqual(codes('  ger '), ['DE']);
  assert.deepEqual(codes('united'), ['GB', 'AE', 'US']);
  assert.deepEqual(codes('states'), ['US']);
  assert.deepEqual(codes('uk'), ['GB']);
  assert.deepEqual(codes('UAE'), ['AE']);
  assert.deepEqual(codes('holland'), ['NL']);
  assert.deepEqual(codes('de'), ['DE', 'SE']); // the code first, then names containing it ("Sweden")
  assert.deepEqual(codes('xyz'), []);
});

const rated = (score: number, createdAt = '2026-12-01T00:00:00Z') => job({
  createdAt,
  rating: { score, decision: 'apply', summary: 's', strengths: [], gaps: [], cvTips: '', ratedAt: '2026-12-14T00:00:00Z' },
});

test('match bands: 75+ good, 50–74 fair, under 50 poor', () => {
  assert.equal(matchBand(100), 'good');
  assert.equal(matchBand(75), 'good');
  assert.equal(matchBand(74), 'fair');
  assert.equal(matchBand(50), 'fair');
  assert.equal(matchBand(49), 'poor');
  assert.equal(matchBand(0), 'poor');
});

test('decision labels', () => {
  assert.equal(decisionLabel('apply'), 'Apply');
  assert.equal(decisionLabel('tailor'), 'Tailor CV, then apply');
  assert.equal(decisionLabel('skip'), 'Skip');
});

test('best-match sort puts the highest score first and unrated jobs last', () => {
  const unratedNew = job({ createdAt: '2026-12-10T00:00:00Z' });
  const low = rated(40);
  const highOld = rated(90, '2026-11-01T00:00:00Z');
  const highNew = rated(90, '2026-12-05T00:00:00Z');
  const unratedOld = job({ createdAt: '2026-11-01T00:00:00Z' });
  assert.deepEqual(sortJobs([unratedNew, low, highOld, unratedOld, highNew], 'match'), [highNew, highOld, low, unratedNew, unratedOld]);
});

const gridCountries = [
  { code: 'NL', name: 'Netherlands', selected: true },
  { code: 'IE', name: 'Ireland', selected: false },
  { code: 'DE', name: 'Germany', selected: true },
];
const gridSites = [
  { id: 'google', name: 'Google Careers', covers: 'all' as const, off: ['DE'] },
  { id: 'arbeitnow', name: 'Arbeitnow', covers: ['DE', 'GB'], off: [] },
  { id: 'seek', name: 'SEEK', covers: ['AU'], via: 'jobspy' as const, off: [] },
];

test('siteGrid marks covered and turned-off cells', () => {
  const grid = siteGrid(gridSites, gridCountries);
  assert.deepEqual(grid.columns, [{ code: 'NL', name: 'Netherlands' }, { code: 'DE', name: 'Germany' }]);
  assert.deepEqual(grid.rows, [
    { id: 'google', name: 'Google Careers', via: 'browser', cells: [{ code: 'NL', covered: true, on: true }, { code: 'DE', covered: true, on: false }] },
    { id: 'arbeitnow', name: 'Arbeitnow', via: 'browser', cells: [{ code: 'NL', covered: false, on: false }, { code: 'DE', covered: true, on: true }] },
    { id: 'seek', name: 'SEEK', via: 'jobspy', cells: [{ code: 'NL', covered: false, on: false }, { code: 'DE', covered: false, on: false }] },
  ]);
});

test('siteGrid with no countries has no columns', () => {
  const grid = siteGrid(gridSites, gridCountries.map((c) => ({ ...c, selected: false })));
  assert.deepEqual(grid.columns, []);
  assert.ok(grid.rows.every((r) => r.cells.length === 0));
});
