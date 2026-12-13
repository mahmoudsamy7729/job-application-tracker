const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { extractJob } = require('../extract.js');

function page(html, href) {
  const dom = new JSDOM(html, { url: href });
  return extractJob(dom.window.document, dom.window.location);
}

test('JSON-LD JobPosting fills every field', () => {
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: 'Backend Engineer',
    hiringOrganization: { '@type': 'Organization', name: 'Acme' },
    jobLocation: { '@type': 'Place', address: { addressLocality: 'Berlin', addressCountry: 'DE' } },
    description: '<p>Build <b>APIs</b> in Go.</p><ul><li>5 years</li></ul>',
  };
  const job = page(`<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body></body></html>`,
    'https://boards.greenhouse.io/acme/jobs/9');
  assert.equal(job.title, 'Backend Engineer');
  assert.equal(job.company, 'Acme');
  assert.equal(job.location, 'Berlin, DE');
  assert.match(job.description, /Build APIs in Go\./);
  assert.match(job.description, /5 years/);
  assert.doesNotMatch(job.description, /</);
  assert.equal(job.url, 'https://boards.greenhouse.io/acme/jobs/9');
  assert.equal(job.source, 'boards.greenhouse.io');
});

test('JSON-LD inside @graph or an array is found', () => {
  const ld = { '@graph': [{ '@type': 'WebPage' }, { '@type': ['JobPosting'], title: 'Analyst', hiringOrganization: 'Globex' }] };
  const job = page(`<script type="application/ld+json">${JSON.stringify(ld)}</script>`, 'https://globex.com/j/1');
  assert.equal(job.title, 'Analyst');
  assert.equal(job.company, 'Globex');
});

test('LinkedIn job page', () => {
  const html = `
    <div class="job-details-jobs-unified-top-card__job-title"><h1> Senior Backend Engineer </h1></div>
    <div class="job-details-jobs-unified-top-card__company-name"><a>Acme Corp</a></div>
    <div class="job-details-jobs-unified-top-card__primary-description-container"><span>Cairo, Egypt · 2 days ago</span></div>
    <div id="job-details"><h2>About the job</h2><p>We build things.</p></div>`;
  const job = page(html, 'https://www.linkedin.com/jobs/view/123/');
  assert.equal(job.title, 'Senior Backend Engineer');
  assert.equal(job.company, 'Acme Corp');
  assert.equal(job.location, 'Cairo, Egypt');
  assert.match(job.description, /We build things\./);
  assert.equal(job.source, 'linkedin');
});

test('falls back to h1 for the title', () => {
  const job = page('<head><meta property="og:title" content="Careers | Acme"></head><body><h1>QA Engineer</h1></body>', 'https://acme.com/careers/qa');
  assert.equal(job.title, 'QA Engineer');
  assert.equal(job.company, '');
});

test('empty page never throws', () => {
  const job = page('', 'https://example.com/x');
  assert.deepEqual(job, { title: '', company: '', location: '', description: '', url: 'https://example.com/x', source: 'example.com' });
});

test('broken JSON-LD is ignored', () => {
  const job = page('<script type="application/ld+json">{not json</script><h1>Dev</h1>', 'https://example.com/x');
  assert.equal(job.title, 'Dev');
});

test('long descriptions are trimmed to 20000 characters', () => {
  const job = page(`<div id="job-details">${'a'.repeat(30000)}</div>`, 'https://www.linkedin.com/jobs/view/1/');
  assert.equal(job.description.length, 20000);
});
