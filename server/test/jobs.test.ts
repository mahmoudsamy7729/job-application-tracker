import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.ts';
import { createJobsRepo, NotFoundError, ValidationError } from '../src/jobs.ts';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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

test('target countries default to none', () => {
  const { repo } = setup();
  assert.deepEqual(repo.getTargetCountries(), []);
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
  assert.deepEqual(repo.getTargetCountries(), []);
});

test('a stored code that is no longer in the list is dropped on read', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO settings (key, value) VALUES ('target_countries', ?)").run(JSON.stringify(['NL', 'ZZ']));
  assert.deepEqual(createJobsRepo(db).getTargetCountries(), ['NL']);
});

test('a visa is needed everywhere by default, except where the user lives', () => {
  const { repo } = setup();
  const v = repo.getVisaNeeds();
  assert.equal(Object.keys(v).length, 63);
  assert.ok(Object.values(v).every((x) => x === true));
  repo.setProfile({ titles: ['AI Engineer'], livesIn: ' germany ' }, 'user');
  assert.equal(repo.getVisaNeeds().DE, false);
  assert.equal(repo.getVisaNeeds().NL, true);
  for (const [livesIn, code] of [['UK', 'GB'], ['UAE', 'AE'], ['USA', 'US'], ['NL', 'NL'], ['The Netherlands', 'NL'], ['Egypt', 'EG'], ['Turkey', 'TR'], ['Czech Republic', 'CZ']]) {
    repo.setProfile({ livesIn }, 'user');
    assert.equal(repo.getVisaNeeds()[code], false, livesIn);
  }
});

test('setTargetCountries saves the visa answer per country and keeps it when a country is unticked', () => {
  const db = openDb(':memory:');
  const repo = createJobsRepo(db);
  assert.deepEqual(repo.setTargetCountries(['NL', 'AE'], { NL: true, AE: false }), ['NL', 'AE']);
  assert.equal(createJobsRepo(db).getVisaNeeds().AE, false);
  assert.equal(createJobsRepo(db).getVisaNeeds().NL, true);
  repo.setTargetCountries(['NL']);
  assert.equal(repo.getVisaNeeds().AE, false);
  // A saved answer wins over the default from where the user lives.
  repo.setProfile({ titles: ['X'], livesIn: 'Netherlands' }, 'user');
  assert.equal(repo.getVisaNeeds().NL, true);
});

test('setTargetCountries rejects bad visa answers and changes nothing', () => {
  const { repo } = setup();
  for (const bad of ['yes', [], { XX: true }, { NL: 'yes' }, { NL: null }]) {
    assert.throws(() => repo.setTargetCountries(['NL'], bad), ValidationError, JSON.stringify(bad));
  }
  assert.deepEqual(repo.getTargetCountries(), []);
  assert.equal(repo.getVisaNeeds().NL, true);
});

test('the old single sponsorship answer moves to each selected country', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO settings (key, value) VALUES ('target_countries', ?)").run(JSON.stringify(['NL', 'DE']));
  db.prepare("INSERT INTO settings (key, value) VALUES ('profile', ?)").run(JSON.stringify({ titles: ['AI Engineer'], needsSponsorship: false, livesIn: 'Egypt' }));
  const repo = createJobsRepo(db);
  assert.equal(repo.getVisaNeeds().NL, false);
  assert.equal(repo.getVisaNeeds().DE, false);
  assert.equal(repo.getVisaNeeds().IE, true);
  assert.deepEqual(repo.getProfile().titles, ['AI Engineer']);
  assert.ok(!('needsSponsorship' in JSON.parse((db.prepare("SELECT value FROM settings WHERE key = 'profile'").get() as { value: string }).value)));
  // An unanswered (null) old question moves nothing.
  const db2 = openDb(':memory:');
  db2.prepare("INSERT INTO settings (key, value) VALUES ('target_countries', ?)").run(JSON.stringify(['NL']));
  db2.prepare("INSERT INTO settings (key, value) VALUES ('profile', ?)").run(JSON.stringify({ titles: ['X'], needsSponsorship: null }));
  assert.equal(createJobsRepo(db2).getVisaNeeds().NL, true);
  assert.equal(db2.prepare("SELECT 1 FROM settings WHERE key = 'country_visa'").get(), undefined);
});

const EMPTY_PROFILE = {
  titles: [], yearsExperience: null, languages: [], skills: [], livesIn: '', filledBy: null, filledAt: null,
};

test('profile starts empty', () => {
  assert.deepEqual(setup().repo.getProfile(), EMPTY_PROFILE);
});

test('setProfile merges, records who filled it, and persists', () => {
  const db = openDb(':memory:');
  const now = new Date('2026-12-01T10:00:00Z');
  const repo = createJobsRepo(db, () => now);
  const p1 = repo.setProfile({ titles: ['AI Engineer'], yearsExperience: 3 }, 'claude');
  assert.deepEqual(p1.titles, ['AI Engineer']);
  assert.equal(p1.yearsExperience, 3);
  assert.equal(p1.filledBy, 'claude');
  assert.equal(p1.filledAt, '2026-12-01T10:00:00.000Z');
  const p2 = repo.setProfile({ livesIn: 'Egypt' }, 'user');
  assert.deepEqual(p2.titles, ['AI Engineer']);
  assert.equal(p2.livesIn, 'Egypt');
  assert.equal(p2.filledBy, 'user');
  assert.deepEqual(createJobsRepo(db).getProfile(), p2);
});

const many = (n: number) => Array.from({ length: n }, (_, i) => `item ${i}`);

test('setProfile rejects bad input and changes nothing', () => {
  const { repo } = setup();
  repo.setProfile({ titles: ['AI Engineer'] }, 'user');
  const before = repo.getProfile();
  const bad: unknown[] = [
    null, 'x', [], { titles: 'AI' }, { titles: [] }, { titles: ['x'.repeat(61)] }, { titles: ['  '] },
    { yearsExperience: 51 }, { yearsExperience: -1 }, { yearsExperience: 2.5 }, { yearsExperience: '3' },
    { languages: many(11) }, { livesIn: 'x'.repeat(61) },
    { livesIn: 3 },
  ];
  for (const b of bad) {
    assert.throws(() => repo.setProfile(b, 'user'), ValidationError, JSON.stringify(b));
    assert.deepEqual(repo.getProfile(), before);
  }
});

test('setProfile takes any number of titles and skills', () => {
  const { repo } = setup();
  const p = repo.setProfile({ titles: many(30), skills: many(100) }, 'user');
  assert.equal(p.titles.length, 30);
  assert.equal(p.skills.length, 100);
});

test('setProfile trims and de-duplicates list items', () => {
  const { repo } = setup();
  const p = repo.setProfile({ titles: [' AI Engineer ', 'ai engineer', 'LLM Engineer'], languages: ['English', 'English '] }, 'user');
  assert.deepEqual(p.titles, ['AI Engineer', 'LLM Engineer']);
  assert.deepEqual(p.languages, ['English']);
});

test('clearInferredProfile empties the profile and keeps the visa answers', () => {
  const { repo } = setup();
  repo.setTargetCountries(['DE'], { DE: false });
  repo.setProfile({ titles: ['AI Engineer'], yearsExperience: 3, languages: ['English'], skills: ['Python'], livesIn: 'Egypt' }, 'user');
  assert.deepEqual(repo.clearInferredProfile(), EMPTY_PROFILE);
  assert.deepEqual(repo.getProfile(), EMPTY_PROFILE);
  assert.equal(repo.getVisaNeeds().DE, false);
});

test('a stored corrupt profile reads as empty', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO settings (key, value) VALUES ('profile', '{bad')").run();
  assert.deepEqual(createJobsRepo(db).getProfile(), EMPTY_PROFILE);
  db.prepare("UPDATE settings SET value = ? WHERE key = 'profile'").run(JSON.stringify({ titles: 'x', yearsExperience: 'old', languages: ['English', 3] }));
  assert.deepEqual(createJobsRepo(db).getProfile(), { ...EMPTY_PROFILE, languages: ['English'] });
});

test('a fresh install is not set up', () => {
  const s = setup().repo.getSetupState();
  assert.equal(s.setupDone, false);
  assert.deepEqual(s, { setupDone: false, cvTextAt: null, cvPdfAt: null, seen: { claude: null, extension: null, gmail: null, gmailConfirmed: false } });
});

test('existing install counts as set up', () => {
  const a = openDb(':memory:');
  createJobsRepo(a); // the old version had no setup state; simulate its data written before this one starts
  a.prepare("DELETE FROM settings WHERE key = 'setup_done'").run();
  a.prepare("INSERT INTO base_cv (id, markdown) VALUES (1, '# CV')").run();
  assert.equal(createJobsRepo(a).getSetupState().setupDone, true);
  const b = openDb(':memory:');
  createJobsRepo(b).upsert(acme);
  b.prepare("DELETE FROM settings WHERE key = 'setup_done'").run();
  assert.equal(createJobsRepo(b).getSetupState().setupDone, true);
});

test('activity on a fresh install does not skip the setup', () => {
  const { repo } = setup();
  repo.upsert(acme);
  repo.setBaseCv('# CV');
  assert.equal(repo.getSetupState().setupDone, false);
});

test('setSetupDone sticks', () => {
  const db = openDb(':memory:');
  createJobsRepo(db).setSetupDone();
  assert.equal(createJobsRepo(db).getSetupState().setupDone, true);
});

test('CV timestamps', () => {
  const { repo, advance } = setup();
  repo.setBaseCv('# CV');
  assert.equal(repo.getSetupState().cvTextAt, '2026-12-01T10:00:00.000Z');
  assert.equal(repo.getSetupState().cvPdfAt, null);
  advance(1);
  repo.recordCvPdfUpload();
  assert.equal(repo.getSetupState().cvPdfAt, '2026-12-02T10:00:00.000Z');
});

test('markSeen writes at most once a minute', () => {
  let now = new Date('2026-12-01T10:00:00Z');
  const repo = createJobsRepo(openDb(':memory:'), () => now);
  repo.markSeen('claude');
  assert.equal(repo.getSetupState().seen.claude, '2026-12-01T10:00:00.000Z');
  now = new Date('2026-12-01T10:00:30Z');
  repo.markSeen('claude');
  assert.equal(repo.getSetupState().seen.claude, '2026-12-01T10:00:00.000Z');
  repo.markSeen('extension');
  assert.equal(repo.getSetupState().seen.extension, '2026-12-01T10:00:30.000Z');
  now = new Date('2026-12-01T10:01:01Z');
  repo.markSeen('claude');
  assert.equal(repo.getSetupState().seen.claude, '2026-12-01T10:01:01.000Z');
  assert.equal(repo.getSetupState().seen.gmail, null);
});

test('gmail confirmation', () => {
  const { repo } = setup();
  repo.setGmailConfirmed(true);
  assert.equal(repo.getSetupState().seen.gmailConfirmed, true);
  repo.setGmailConfirmed(false);
  assert.equal(repo.getSetupState().seen.gmailConfirmed, false);
});

// ---------- Rating ----------

const goodRating = {
  score: 82, decision: 'apply' as const, summary: 'Strong Go and API match',
  strengths: ['Go APIs, 4 years'], gaps: ['No Kafka'], cvTips: '',
};

test('new jobs have no rating', () => {
  const { repo } = setup();
  assert.equal(repo.upsert(acme).job.rating, null);
});

test('setRating stores a rating on the job', () => {
  const { repo, clock } = setup();
  const { job } = repo.upsert(acme);
  const rated = repo.setRating(job.id, goodRating);
  const expected = { ...goodRating, ratedAt: clock().toISOString() };
  assert.deepEqual(rated.rating, expected);
  assert.deepEqual(repo.get(job.id)!.rating, expected);
  assert.deepEqual(repo.list()[0]!.rating, expected);
});

test('setRating replaces the old rating and leaves status and updatedAt alone', () => {
  const { repo, advance } = setup();
  const { job } = repo.upsert({ ...acme, applied: false });
  repo.setRating(job.id, goodRating);
  advance(1);
  const again = repo.setRating(job.id, { ...goodRating, score: 40, decision: 'skip', summary: 'Needs German' });
  assert.equal(again.rating!.score, 40);
  assert.equal(again.rating!.decision, 'skip');
  assert.equal(again.status, 'saved');
  assert.equal(again.updatedAt, job.updatedAt);
  assert.equal(repo.get(job.id)!.events.length, 0);
});

test('setRating validates its input', () => {
  const { repo } = setup();
  const { job } = repo.upsert(acme);
  const bad = [
    { ...goodRating, score: 101 }, { ...goodRating, score: -1 }, { ...goodRating, score: 2.5 },
    { ...goodRating, decision: 'maybe' }, { ...goodRating, summary: '  ' },
    { ...goodRating, decision: 'tailor', cvTips: ' ' },
  ];
  for (const b of bad) assert.throws(() => repo.setRating(job.id, b as never), ValidationError, JSON.stringify(b));
  assert.equal(repo.get(job.id)!.rating, null);
});

test('setRating on a missing job throws NotFoundError', () => {
  const { repo } = setup();
  assert.throws(() => repo.setRating(999, goodRating), NotFoundError);
});

test('a malformed stored rating reads as null', () => {
  const db = openDb(':memory:');
  const repo = createJobsRepo(db);
  const { job } = repo.upsert(acme);
  db.prepare('UPDATE jobs SET rating = ? WHERE id = ?').run('{', job.id);
  assert.equal(repo.get(job.id)!.rating, null);
  db.prepare('UPDATE jobs SET rating = ? WHERE id = ?').run('{"score":"high"}', job.id);
  assert.equal(repo.get(job.id)!.rating, null);
});

test('openDb adds the rating column to an old database', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'my-tracker-old-')), 'old.db');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, company TEXT NOT NULL,
    url TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '', source TEXT, location TEXT, status TEXT NOT NULL,
    created_at TEXT NOT NULL, applied_at TEXT, updated_at TEXT NOT NULL)`);
  old.prepare(`INSERT INTO jobs (title, company, url, status, created_at, updated_at) VALUES ('Dev', 'Old Co', 'https://old.test/1', 'saved', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')`).run();
  old.close();
  const db = openDb(path);
  const repo = createJobsRepo(db);
  assert.equal(repo.list()[0]!.company, 'Old Co');
  assert.equal(repo.list()[0]!.rating, null);
  repo.setRating(repo.list()[0]!.id, goodRating);
  assert.equal(repo.list()[0]!.rating!.score, 82);
  db.close();
});

test('search limits start at the defaults', () => {
  const { repo } = setup();
  assert.deepEqual(repo.getSearchLimits(), { savePerCountry: 10, openPerCountry: 25, openPerRun: 80, pagesPerTitle: 2, postedWithin: 'week' });
});

test('setSearchLimits changes only the fields given', () => {
  const { repo } = setup();
  const next = repo.setSearchLimits({ savePerCountry: 15, postedWithin: 'month' });
  assert.deepEqual(next, { savePerCountry: 15, openPerCountry: 25, openPerRun: 80, pagesPerTitle: 2, postedWithin: 'month' });
  assert.deepEqual(repo.getSearchLimits(), next);
});

test('setSearchLimits rejects values out of range and changes nothing', () => {
  const { repo } = setup();
  for (const bad of [{ savePerCountry: 0 }, { savePerCountry: 2.5 }, { openPerCountry: 51 }, { openPerRun: 151 }, { pagesPerTitle: 5 },
    { postedWithin: 'year' }, { savePerCountry: '10' }, null, [1]]) {
    assert.throws(() => repo.setSearchLimits(bad), ValidationError, JSON.stringify(bad));
  }
  assert.deepEqual(repo.getSearchLimits().savePerCountry, 10);
});

test('a malformed stored search limit falls back to its default', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO settings (key, value) VALUES ('search_limits', ?)").run(JSON.stringify({ savePerCountry: 999, openPerRun: 60 }));
  const repo = createJobsRepo(db);
  assert.equal(repo.getSearchLimits().savePerCountry, 10);
  assert.equal(repo.getSearchLimits().openPerRun, 60);
});

test('getSiteCountriesOff starts with every site on', () => {
  const { repo } = setup();
  assert.deepEqual(repo.getSiteCountriesOff(), { linkedin: [], google: [], arbeitnow: [], 'relocate.me': [], hn: [], workable: [], arbeitsagentur: [], mycareersfuture: [], 'sponsoredjobs.uk': [], 'landing.jobs': [], dice: [], indeed: [], glassdoor: [], ziprecruiter: [], bayt: [], google_jobs: [], hellowork: [], seek: [] });
});

test('getSiteCountries splits targets by coverage and choice', () => {
  const { repo } = setup();
  repo.setTargetCountries(['NL', 'DE', 'EE']);
  repo.setSiteCountriesOff({ google: ['EE'] });
  const byId = Object.fromEntries(repo.getSiteCountries().map((s) => [s.id, s]));
  assert.deepEqual(byId.linkedin, { id: 'linkedin', name: 'LinkedIn', countries: ['NL', 'DE', 'EE'], notCovered: [], off: [] });
  assert.deepEqual(byId.google, { id: 'google', name: 'Google Careers', countries: ['NL', 'DE'], notCovered: [], off: ['EE'] });
  assert.deepEqual(byId.arbeitnow, { id: 'arbeitnow', name: 'Arbeitnow', countries: ['DE'], notCovered: ['NL', 'EE'], off: [] });
});

test('setSiteCountriesOff rejects bad input and changes nothing', () => {
  const { repo } = setup();
  repo.setSiteCountriesOff({ google: ['DE'] });
  for (const bad of ['x', null, [], { nosuch: [] }, { google: 'DE' }, { google: ['XX'] }]) {
    assert.throws(() => repo.setSiteCountriesOff(bad), ValidationError, JSON.stringify(bad));
  }
  assert.deepEqual(repo.getSiteCountriesOff().google, ['DE']);
});

test('an off country stays off when it leaves and rejoins the targets', () => {
  const { repo } = setup();
  repo.setTargetCountries(['NL', 'DE']);
  repo.setSiteCountriesOff({ linkedin: ['DE'] });
  repo.setTargetCountries(['NL']);
  repo.setTargetCountries(['NL', 'DE']);
  const linkedin = repo.getSiteCountries().find((s) => s.id === 'linkedin');
  assert.deepEqual(linkedin?.off, ['DE']);
  assert.deepEqual(linkedin?.countries, ['NL']);
});

test('stored off-lists drop unknown sites and codes', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO settings (key, value) VALUES ('site_countries_off', ?)").run(JSON.stringify({ linkedin: ['DE', 'XX', 7], indeed: ['NL'], nosuch: ['DE'] }));
  const repo = createJobsRepo(db);
  assert.deepEqual(repo.getSiteCountriesOff(), { linkedin: ['DE'], google: [], arbeitnow: [], 'relocate.me': [], hn: [], workable: [], arbeitsagentur: [], mycareersfuture: [], 'sponsoredjobs.uk': [], 'landing.jobs': [], dice: [], indeed: ['NL'], glassdoor: [], ziprecruiter: [], bayt: [], google_jobs: [], hellowork: [], seek: [] });
});

test('the new job sites cover the countries they have jobs in', () => {
  const { repo } = setup();
  repo.setTargetCountries(['NL', 'DE', 'GB', 'SG', 'PT']);
  const byId = Object.fromEntries(repo.getSiteCountries().map((s) => [s.id, s.countries]));
  assert.deepEqual(byId.hn, ['NL', 'DE', 'GB', 'PT', 'SG']);
  assert.deepEqual(byId.workable, ['NL', 'DE', 'GB', 'PT', 'SG']);
  assert.deepEqual(byId.arbeitsagentur, ['DE']);
  assert.deepEqual(byId.mycareersfuture, ['SG']);
  assert.deepEqual(byId['sponsoredjobs.uk'], ['GB']);
  assert.deepEqual(byId['landing.jobs'], ['PT']);
  assert.deepEqual(byId.dice, []);
});

test('the JobSpy boards cover the countries they have jobs in', () => {
  const { repo } = setup();
  repo.setTargetCountries(['NL', 'EE', 'US', 'AE', 'FR', 'SG', 'JP']);
  const byId = Object.fromEntries(repo.getSiteCountries().map((s) => [s.id, s.countries]));
  assert.deepEqual(byId.indeed, ['NL', 'FR', 'AE', 'US', 'SG', 'JP']);
  assert.deepEqual(byId.glassdoor, ['NL', 'FR', 'US', 'SG']);
  assert.deepEqual(byId.ziprecruiter, ['US']);
  assert.deepEqual(byId.bayt, ['AE']);
  assert.deepEqual(byId.google_jobs, ['NL', 'FR', 'EE', 'AE', 'US', 'SG', 'JP']);
  assert.deepEqual(byId.hellowork, ['FR']);
  assert.deepEqual(byId.seek, ['SG']);
});

test('the JobSpy boards cover the countries added from JobSpy', () => {
  const { repo } = setup();
  repo.setTargetCountries(['EG', 'IN', 'MY', 'BR', 'KW']);
  const byId = Object.fromEntries(repo.getSiteCountries().map((s) => [s.id, s.countries]));
  assert.deepEqual(byId.indeed, ['KW', 'EG', 'IN', 'MY', 'BR']);
  assert.deepEqual(byId.glassdoor, ['IN', 'BR']);
  assert.deepEqual(byId.bayt, ['KW', 'EG']);
  assert.deepEqual(byId.seek, ['MY']);
  assert.deepEqual(byId.linkedin, ['KW', 'EG', 'IN', 'MY', 'BR']);
  assert.deepEqual(byId.arbeitnow, []);
});

test('Dice searches only the United States', () => {
  const { repo } = setup();
  repo.setTargetCountries(['CA', 'US']);
  const dice = repo.getSiteCountries().find((s) => s.id === 'dice');
  assert.deepEqual(dice?.countries, ['US']);
  assert.deepEqual(dice?.notCovered, ['CA']);
});

test('saving a CV or cover letter is not activity: it keeps the ghosted clock and last update', () => {
  const { repo, advance } = setup();
  const { job } = repo.upsert(acme); // applied now
  advance(1);
  const note = repo.addEvent(job.id, 'note', 'Recruiter call booked');
  advance(25);
  repo.addEvent(job.id, 'cv', '1-acme-backend-engineer-20261227-100000.pdf');
  repo.addEvent(job.id, 'cover_letter', '1-acme-backend-engineer-20261227-100000.pdf');
  let j = repo.get(job.id)!;
  assert.equal(j.lastActivityAt, note.at);
  assert.equal(j.lastEvent?.type, 'note');
  assert.equal(j.displayStatus, 'ghosted');
  assert.equal(j.events.length, 3); // still in the timeline
  advance(1);
  const later = repo.addEvent(job.id, 'note', 'Followed up');
  j = repo.get(job.id)!;
  assert.equal(j.lastActivityAt, later.at);
  assert.equal(j.displayStatus, 'applied');
});
