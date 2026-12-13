import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUrl } from '../src/url.ts';

const canon = 'https://www.linkedin.com/jobs/view/123/';

test('linkedin tracking params are dropped', () => {
  assert.equal(normalizeUrl('https://www.linkedin.com/jobs/view/123/?refId=x&trackingId=y'), canon);
  assert.equal(normalizeUrl('https://linkedin.com/jobs/view/123'), canon);
});

test('linkedin collections/search views map to the job view', () => {
  assert.equal(normalizeUrl('https://www.linkedin.com/jobs/collections/recommended/?currentJobId=123'), canon);
  assert.equal(normalizeUrl('https://www.linkedin.com/jobs/search/?currentJobId=123&keywords=go'), canon);
});

test('linkedin job view with slug in path', () => {
  assert.equal(normalizeUrl('https://eg.linkedin.com/jobs/view/backend-engineer-at-acme-123'), canon);
});

test('linkedin apply-flow url maps to the job view', () => {
  assert.equal(normalizeUrl('https://www.linkedin.com/jobs/view/123/apply/?openSDUIApplyFlow=true'), canon);
});

test('generic urls drop utm params and hash, keep others', () => {
  assert.equal(
    normalizeUrl('https://boards.greenhouse.io/acme/jobs/9?utm_source=x&gh_src=y#apply'),
    'https://boards.greenhouse.io/acme/jobs/9?gh_src=y',
  );
});

test('non-http urls are rejected', () => {
  assert.throws(() => normalizeUrl('chrome://extensions'), /invalid url/);
  assert.throws(() => normalizeUrl('not a url'), /invalid url/);
});
