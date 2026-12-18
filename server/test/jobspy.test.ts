import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.ts';
import { createJobsRepo } from '../src/jobs.ts';
import { searchJobspy, readJobspyCandidate, saveJobspyCandidate, jobspyFailure, maxPerCall, CARD_COLUMNS } from '../src/jobspy.ts';

type Card = Record<(typeof CARD_COLUMNS)[number], string>;
/** search_jobspy's answer with its rows turned back into cards. */
const parse = async (answer: Promise<string>) => {
  const body = JSON.parse(await answer);
  const results: Card[] = body.rows.map((row: string[]) => Object.fromEntries(body.columns.map((c: string, i: number) => [c, row[i]])));
  return { ...body, results } as { results: Card[]; counts: Record<string, number>; warning?: string; cached?: boolean };
};

const query = { country: 'DE', site: 'indeed', title: 'Engineer' } as const;
test('JobSpy keeps regional boards and Google Jobs distinct', async () => {
  const repo = createJobsRepo(openDb(':memory:'));
  repo.setTargetCountries(['DE', 'FR', 'AU', 'NZ', 'SG']);
  let asked = '';
  const fetchRows = async (input: { site: string }) => { asked = input.site; return { jobs: [listing] }; };
  await assert.rejects(searchJobspy(repo, { ...query, site: 'hellowork' }, fetchRows), /HelloWork has no jobs in Germany/);
  await assert.rejects(searchJobspy(repo, { ...query, site: 'seek' }, fetchRows), /SEEK has no jobs in Germany/);
  repo.setSiteCountriesOff({ seek: ['AU'] });
  await assert.rejects(searchJobspy(repo, { ...query, site: 'seek', country: 'AU' }, fetchRows), /disabled/);
  repo.setSiteCountriesOff({});
  for (const [site, country] of [['google_jobs', 'DE'], ['hellowork', 'FR'],
    ['seek', 'AU'], ['seek', 'NZ'], ['seek', 'SG']] as const) {
    const response = await parse(searchJobspy(repo, { ...query, site, country }, fetchRows));
    assert.equal(asked, site);
    assert.equal(response.results.length, 1);
  }
});
test('LinkedIn caps a call to fit the timeout, refreshes short pages, keeps refs and reports filtering separately', async () => {
  const repo = createJobsRepo(openDb(':memory:'));
  repo.setTargetCountries(['DE']);
  repo.setSearchLimits({ pagesPerTitle: 2 });
  const q = { ...query, site: 'linkedin', limit: 50, postedWithin: 'day' } as const;
  const jobs = Array.from({ length: 40 }, (_, i) => ({
    ...listing, company: 'Company ' + i, url: 'https://example.com/' + i,
  }));
  let calls = 0;
  const run = async () => parse(searchJobspy(repo, q, async input => {
    assert.deepEqual(input, { site: 'linkedin', title: 'Engineer', country: 'Germany',
      hours: 24, limit: 40, fetchDescription: false });
    return { jobs: ++calls === 1 ? jobs.slice(0, 10) : jobs };
  }));
  const partial = await run();
  assert.match(partial.warning ?? '', /10 of 40/);
  jobs[39].company = jobs[0].company;
  const full = await run();
  assert.equal(full.cached, undefined);
  assert.deepEqual(full.counts, { limit: 40, fetched: 40, invalid: 0, outdated: 0,
    tracked: 0, duplicates: 1, returned: 39 });
  assert.equal(full.results.length, 39);
  assert.equal((await run()).cached, true);
  assert.equal(calls, 2);
  assert.ok(readJobspyCandidate(repo, partial.results[0].ref));
});
const listing = { title: 'Engineer', company: 'ABC', location: 'Berlin', date: '',
  url: 'https://example.com/1?utm_source=test', description: 'Complete description' };

test('JobSpy filters locally, caches across calls and saves full text only once', async () => {
  const repo = createJobsRepo(openDb(':memory:'));
  repo.setTargetCountries(['DE']);
  let calls = 0;
  const search = async () => parse(searchJobspy(repo, query, async () => {
    calls++;
    return { jobs: [listing, { ...listing, url: 'https://example.com/2', company: 'abc' },
      { ...listing, company: 'Old', date: '2000-01-01', url: 'https://example.com/3' }] };
  }));
  const { results } = await search();
  assert.equal(results.length, 1);
  const [card] = results;
  assert.match(card.ref, /^[a-z]{2}\d+$/);
  assert.deepEqual(Object.keys(card), [...CARD_COLUMNS]);
  assert.deepEqual((await search()).results, results);
  const read = readJobspyCandidate(repo, card.ref);
  assert.equal(read.description, listing.description);
  assert.equal(read.url, 'https://example.com/1');
  assert.equal(repo.list().length, 0);
  assert.deepEqual(saveJobspyCandidate(repo, card.ref, 'Why it fits: Python.'), { created: true, id: 1 });
  assert.deepEqual(saveJobspyCandidate(repo, card.ref, 'Why it fits: Python.'), { created: false, id: 1 });
  assert.equal(repo.list()[0].description, listing.description);
  assert.deepEqual(repo.get(1)!.events.filter(e => e.type === 'note').map(e => e.text), ['Why it fits: Python.']);
  assert.equal(repo.list()[0].status, 'saved');
  assert.deepEqual((await search()).results, []);
  assert.equal(calls, 1);
});

test('JobSpy respects disabled sources and refuses incomplete saves', async () => {
  const repo = createJobsRepo(openDb(':memory:'));
  repo.setTargetCountries(['DE']);
  repo.setSiteCountriesOff({ linkedin: ['DE'] });
  const fetchRows = async () => ({ jobs: [{ ...listing, description: '' }] });
  await assert.rejects(searchJobspy(repo, { ...query, site: 'linkedin' }, fetchRows), /disabled/);
  await assert.rejects(searchJobspy(repo, { ...query, country: 'US' }, fetchRows), /target/);
  const { results } = await parse(searchJobspy(repo, query, fetchRows));
  assert.equal(results[0].signals, 'no text');
  assert.throws(() => saveJobspyCandidate(repo, results[0].ref), /Missing/);
  assert.throws(() => readJobspyCandidate(repo, 'zz999999'), /expired/);
  assert.equal(repo.list().length, 0);
});

test('slow paged boards ask for no more than the timeout allows', () => {
  assert.equal(maxPerCall('linkedin'), 40);
  assert.equal(maxPerCall('ziprecruiter'), 80);
  assert.equal(maxPerCall('bayt'), 100);
  assert.equal(maxPerCall('indeed'), 100);
});

test('JobSpy failures say why', () => {
  assert.match(jobspyFailure(Object.assign(Error('spawn'), { code: 'ENOENT' })).message, /Install JobSpy/);
  assert.match(jobspyFailure(Object.assign(Error('x'), { killed: true, signal: 'SIGTERM' })).message, /timed out after 50 s/);
  assert.match(jobspyFailure(new SyntaxError('Unexpected token')).message, /unreadable/);
  const crash = Object.assign(Error('Command failed'), { code: 1,
    stderr: "Traceback (most recent call last):\n  File x\nValueError: Invalid country_indeed: 'Estonia'\n" });
  assert.equal(jobspyFailure(crash).message, "JobSpy failed: ValueError: Invalid country_indeed: 'Estonia'");
  assert.ok(jobspyFailure(Object.assign(Error('x'), { code: 1, stderr: 'E'.repeat(500) })).message.length < 330);
  assert.match(jobspyFailure(Object.assign(Error('x'), { code: 1, stderr: '' })).message, /Python environment/);
});

test('the same title in another city is a different job', async () => {
  const repo = createJobsRepo(openDb(':memory:'));
  repo.setTargetCountries(['DE']);
  repo.upsert({ title: 'Engineer', company: 'ABC', url: 'https://example.com/tracked', location: 'Berlin, Germany', applied: false });
  const at = (location: string, n: number) => ({ ...listing, location, url: 'https://example.com/city/' + n });
  const { counts, results } = await parse(searchJobspy(repo, query, async () => ({ jobs: [
    at('Berlin, BE, DE', 1), at('Germany', 2), at('Munich, Bavaria', 3), at('München', 4), at('Munich', 5),
  ] })));
  assert.deepEqual(results.map(r => r.location), ['Munich, Bavaria', 'München']);
  assert.equal(counts.tracked, 2);
  assert.equal(counts.duplicates, 1);
  assert.deepEqual(saveJobspyCandidate(repo, results[0].ref), { created: true, id: 2 });
});

test('cards are small: 15 by default, the searched country left out of the place, signals instead of text', async () => {
  const repo = createJobsRepo(openDb(':memory:'));
  repo.setTargetCountries(['DE']);
  let limit = 0;
  const long = 'We build AI products.\n' + 'You bring 5+ years of experience with Python.\n'.repeat(1)
    + 'Fluent German is required.\nWe are an equal opportunity employer.\n' + 'x'.repeat(7000);
  const body = await parse(searchJobspy(repo, query, async input => {
    limit = input.limit;
    return { jobs: [{ ...listing, location: 'Berlin, BE, Germany', description: long }] };
  }));
  assert.equal(limit, 15);
  const [card] = body.results;
  assert.equal(card.location, 'Berlin, BE');
  assert.equal(card.signals, 'German; 5y');
  const read = readJobspyCandidate(repo, card.ref);
  assert.doesNotMatch(read.description, /equal opportunity/);
  assert.match(read.cut!, /more characters/);
  assert.equal(readJobspyCandidate(repo, card.ref, true).description, long);
});
test('a job posted through a hiring platform keeps the employer, not the platform, as its company', async () => {
  const repo = createJobsRepo(openDb(':memory:'));
  repo.setTargetCountries(['DE']);
  const jobs = [
    { ...listing, company: 'Avature', url: 'https://example.com/a',
      directUrl: 'https://kyndryl.avature.net/careersmarketplace/JobDetail?jobId=15836&source=Indeed',
      description: 'Who We Are At Kyndryl, we run mission-critical systems.' },
    { ...listing, company: 'Workday', title: 'Backend Engineer', url: 'https://example.com/b',
      directUrl: 'https://acme-corp.wd3.myworkdayjobs.com/en-US/Careers/job/Berlin/Engineer_R1' },
    { ...listing, company: 'Greenhouse', title: 'Data Engineer', url: 'https://example.com/c',
      directUrl: 'https://job-boards.greenhouse.io/northline/jobs/123', description: 'Join NorthLine today.' },
    // A platform hiring for itself stays as it is.
    { ...listing, company: 'Avature', title: 'Platform Engineer', url: 'https://example.com/d',
      directUrl: 'https://www.avature.net/careers/123' },
    { ...listing, company: 'Veeam Software', title: 'Sales Engineer', url: 'https://example.com/e',
      directUrl: 'https://careers.veeam.com/job/1' },
  ];
  const { results } = await parse(searchJobspy(repo, query, async () => ({ jobs })));
  assert.deepEqual(Object.fromEntries(results.map(r => [r.title, r.company])), {
    Engineer: 'Kyndryl', 'Backend Engineer': 'Acme Corp', 'Data Engineer': 'NorthLine',
    'Platform Engineer': 'Avature', 'Sales Engineer': 'Veeam Software',
  });
});
