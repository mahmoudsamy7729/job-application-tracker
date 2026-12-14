import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchJobsForEmail } from '../src/match.ts';
import type { Job } from '../src/jobs.ts';

let nextId = 1;
function job(company: string, updatedAt = '2026-12-01T00:00:00.000Z'): Job {
  const id = nextId++;
  return {
    id, title: 'Engineer', company, url: `https://example.com/${id}`, description: '', source: null, location: null,
    status: 'applied', displayStatus: 'applied', createdAt: updatedAt, appliedAt: updatedAt, updatedAt, lastActivityAt: updatedAt, lastEvent: null, rating: null,
  };
}

const ids = (jobs: Job[]) => jobs.map((j) => j.id);

test('matches by sender domain', () => {
  const acme = job('Acme Inc.');
  const other = job('Globex');
  assert.deepEqual(ids(matchJobsForEmail([acme, other], 'jobs@acme.com', 'Hello')), [acme.id]);
  assert.deepEqual(ids(matchJobsForEmail([acme, other], 'HR <hr@mail.acme.co.uk>', 'Hello')), [acme.id]);
});

test('matches ATS sender by display name or subject', () => {
  const acme = job('Acme Inc.');
  assert.deepEqual(ids(matchJobsForEmail([acme], '"Acme Recruiting" <no-reply@greenhouse.io>', 'Update on your application')), [acme.id]);
  assert.deepEqual(ids(matchJobsForEmail([acme], 'no-reply@myworkdayjobs.com', 'Your application to Acme')), [acme.id]);
});

test('ATS domain alone never matches', () => {
  const lever = job('Lever');
  assert.deepEqual(matchJobsForEmail([lever], 'no-reply@lever.co', 'Hello'), []);
});

test('no false match on substrings', () => {
  const ai = job('AI');
  assert.deepEqual(matchJobsForEmail([ai], 'no-reply@greenhouse.io', 'Your application to Maintain Corp'), []);
});

test('multi-word companies match by domain without spaces', () => {
  const ds = job('Data Solutions LLC');
  assert.deepEqual(ids(matchJobsForEmail([ds], 'careers@datasolutions.com', 'Interview')), [ds.id]);
});

test('results are most recently updated first', () => {
  const older = job('Acme', '2026-11-01T00:00:00.000Z');
  const newer = job('Acme', '2026-12-05T00:00:00.000Z');
  assert.deepEqual(ids(matchJobsForEmail([older, newer], 'jobs@acme.com', '')), [newer.id, older.id]);
});
