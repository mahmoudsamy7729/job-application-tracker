import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.ts';
import { createJobsRepo } from '../src/jobs.ts';
import { searchJobspy, jobspyCandidate, jobspyFailure, maxPerCall } from '../src/jobspy.ts';

const query = { country: 'DE', site: 'indeed', title: 'Engineer' } as const;
test('JobSpy keeps regional boards and Google Jobs distinct', async () => {
  const repo = createJobsRepo(openDb(':memory:'));
  repo.setTargetCountries(['DE', 'FR', 'AU', 'NZ', 'SG']);
  const fetchRows = async () => ({ jobs: [listing] });
  await assert.rejects(searchJobspy(repo, { ...query, site: 'hellowork' }, fetchRows), /France/);
  await assert.rejects(searchJobspy(repo, { ...query, site: 'seek' }, fetchRows), /AU, NZ or SG/);
  for (const [site, country] of [['google_jobs', 'DE'], ['hellowork', 'FR'],
    ['seek', 'AU'], ['seek', 'NZ'], ['seek', 'SG']] as const) {
    const response = JSON.parse(await searchJobspy(repo, { ...query, site, country }, fetchRows));
    assert.equal(response.results[0].source, site);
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
  const run = async () => JSON.parse(await searchJobspy(repo, q, async input => {
    assert.deepEqual(input, { site: 'linkedin', title: 'Engineer', country: 'Germany',
      hours: 24, limit: 40, fetchDescription: false });
    return { jobs: ++calls === 1 ? jobs.slice(0, 10) : jobs };
  }));
  const partial = await run();
  assert.match(partial.warning, /10 of 40/);
  jobs[39].company = jobs[0].company;
  const full = await run();
  assert.equal(full.cached, false);
  assert.deepEqual(full.counts, { limit: 40, fetched: 40, invalid: 0, outdated: 0,
    tracked: 0, duplicates: 1, returned: 39 });
  assert.equal(full.results.length, 39);
  assert.equal((await run()).cached, true);
  assert.equal(calls, 2);
  assert.ok(jobspyCandidate(repo, partial.results[0].ref, false));
});
const listing = { title: 'Engineer', company: 'ABC', location: 'Berlin', date: '',
  url: 'https://example.com/1?utm_source=test', description: 'Complete description' };

test('JobSpy filters locally, caches across calls and saves full text only once', async () => {
  const repo = createJobsRepo(openDb(':memory:'));
  repo.setTargetCountries(['DE']);
  let calls = 0;
  const search = async () => JSON.parse(await searchJobspy(repo, query, async () => {
    calls++;
    return { jobs: [listing, { ...listing, url: 'https://example.com/2', company: 'abc' },
      { ...listing, company: 'Old', date: '2000-01-01', url: 'https://example.com/3' }] };
  }));
  const { results } = await search();
  assert.equal(results.length, 1);
  const [card] = results;
  assert.equal(card.description, undefined);
  assert.equal(card.url, 'https://example.com/1');
  assert.deepEqual((await search()).results, results);
  assert.equal((jobspyCandidate(repo, card.ref, false) as typeof listing).description, listing.description);
  assert.equal(repo.list().length, 0);
  assert.deepEqual(jobspyCandidate(repo, card.ref, true), { created: true, id: 1 });
  assert.deepEqual(jobspyCandidate(repo, card.ref, true), { created: false, id: 1 });
  assert.equal(repo.list()[0].description, listing.description);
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
  const { results } = JSON.parse(await searchJobspy(repo, query, fetchRows));
  assert.throws(() => jobspyCandidate(repo, results[0].ref, true), /Missing/);
  assert.throws(() => jobspyCandidate(repo, 'expired', false), /expired/);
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
  const { counts, results } = JSON.parse(await searchJobspy(repo, query, async () => ({ jobs: [
    at('Berlin, BE, DE', 1), at('Germany', 2), at('Munich, Bavaria', 3), at('München', 4), at('Munich', 5),
  ] })));
  assert.deepEqual(results.map((r: { location: string }) => r.location), ['Munich, Bavaria', 'München']);
  assert.equal(counts.tracked, 2);
  assert.equal(counts.duplicates, 1);
  assert.deepEqual(jobspyCandidate(repo, results[0].ref, true), { created: true, id: 2 });
});
