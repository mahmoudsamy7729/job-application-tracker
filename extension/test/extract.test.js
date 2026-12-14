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

// LinkedIn's 2026 layout: scrambled class names, no h1, no JSON-LD (structure copied from a live page).
const NEW_TOP_CARD = (company, title, meta) => `
  <div class="a1b2"><div class="c3d4"><a href="/company/x"><p class="e5f6">${company}</p></a></div>
    <div class="g7h8" data-display-contents="true"><p class="i9j0">${title}</p></div>
    <p class="k1l2"><span>${meta[0]}</span> · <span>${meta[1]}</span> · <span>${meta[2]}</span></p>
    <p class="m3n4"><span>Promoted by hirer</span> · <span>No response insights available yet</span></p>
    <div><button>Remote</button><button>Full-time</button><button>Easy Apply</button><button>Save</button></div>
  </div>`;
const NEW_ABOUT = `
  <div class="o5p6"><div class="q7r8"><h2 class="s9t0">About the job</h2></div>
    <div class="u1v2"><p>We build AI agents for banks.</p><ul><li>5+ years of Python</li><li>LLM experience</li></ul>
    <button>… more</button></div></div>`;

test('LinkedIn job view page (new layout)', () => {
  const html = `<html><head><title>(3) Forward Deployed AI Engineer | SaxeCap | LinkedIn</title></head><body>
    <h2>0 notifications</h2>
    <main><div class="w3x4">${NEW_TOP_CARD('SaxeCap', 'Forward Deployed AI Engineer', ['United States', '3 months ago', 'Over 100 applicants'])}
    <div class="y5z6"><h2>Use AI to assess how you fit</h2><p>Premium</p></div>${NEW_ABOUT}
    <div><h2>About the company</h2><p>SaxeCap is a fund.</p></div></div></main></body></html>`;
  const job = page(html, 'https://www.linkedin.com/jobs/view/4467296511/');
  assert.equal(job.title, 'Forward Deployed AI Engineer');
  assert.equal(job.company, 'SaxeCap');
  assert.equal(job.location, 'United States');
  assert.match(job.description, /^We build AI agents for banks\./);
  assert.match(job.description, /• 5\+ years of Python/);
  assert.doesNotMatch(job.description, /About the job|… more|About the company/);
  assert.equal(job.source, 'linkedin');
});

test('LinkedIn split view before the tab title updates (new layout)', () => {
  const html = `<html><head><title>Jobs | LinkedIn</title></head><body><main>
    <div class="list"><ul><li><a><p>Generative AI Engineer</p></a><p>Systems Limited - Egypt</p><p>Giza (Hybrid)</p></li></ul></div>
    <div class="pane">${NEW_TOP_CARD('Kake', 'Senior AI/LLM Engineer (Python) - Remote', ['Cairo, Egypt', 'Reposted 1 week ago', 'Over 100 applicants'])}
    <div><h2>Determine your fit and how to stand out</h2></div>${NEW_ABOUT}</div></main></body></html>`;
  const job = page(html, 'https://www.linkedin.com/jobs/search-results/?currentJobId=4486239988&keywords=Backend');
  assert.equal(job.title, 'Senior AI/LLM Engineer (Python) - Remote');
  assert.equal(job.company, 'Kake');
  assert.equal(job.location, 'Cairo, Egypt');
  assert.match(job.description, /^We build AI agents for banks\./);
});

test('LinkedIn tab title with a pipe inside the job title', () => {
  const html = `<html><head><title>Engineer | Platform | Acme | LinkedIn</title></head><body></body></html>`;
  const job = page(html, 'https://www.linkedin.com/jobs/view/1/');
  assert.equal(job.title, 'Engineer | Platform');
  assert.equal(job.company, 'Acme');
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

// Google Careers: no JSON-LD, Material icon names as text ("corporate_fare", "place") mark company and location.
const GOOGLE = 'https://www.google.com/about/careers/applications/';
const googleHeader = (title) => `
  <div><h2>${title}</h2>
    <button aria-label="Share ${title}"><i>share</i></button>
    <div><span><i>corporate_fare</i><span>YouTube</span></span>
      <span><i>place</i><span>San Bruno, CA, USA</span><span>; Mountain View, CA, USA</span></span>
      <button><i>bar_chart</i><span>Mid</span></button></div></div>`;
const googleJobPage = (title) => `<html><head><base href="${GOOGLE}">
  <title>${title} — Google Careers</title><meta property="og:title" content="${title}"></head><body>
  <h1>job details</h1>
  <ul><li><h3>Some other job</h3><span><i>place</i><span>London, UK</span></span></li></ul>
  <div>${googleHeader(title)}
    <div><a href="https://example.com/apply">Apply</a></div>
    <div><i>info_outline</i> Note: By applying you can share a preferred location.
      <h3>Minimum qualifications:</h3><ul><li>Bachelor's degree.</li><li>5 years of SQL.</li></ul>
      <h3>Preferred qualifications:</h3><ul><li>Master's degree.</li></ul></div>
    <div><h3>About the job</h3><p>Fast-paced team.</p></div>
    <div><h3>Responsibilities</h3><ul><li>Analyse trends.</li></ul></div>
    <div><p>Information collected and processed as part of your Google Careers profile is private.</p></div>
  </div></body></html>`;

test('Google Careers job page', () => {
  const job = page(googleJobPage('Senior Analyst, YouTube'),
    `${GOOGLE}jobs/results/127551845663941318-senior-analyst-youtube?q=analyst&location=Berlin`);
  assert.equal(job.title, 'Senior Analyst, YouTube');
  assert.equal(job.company, 'YouTube');
  assert.equal(job.location, 'San Bruno, CA, USA; Mountain View, CA, USA');
  assert.equal(job.source, 'google');
  assert.equal(job.url, `${GOOGLE}jobs/results/127551845663941318-senior-analyst-youtube`, 'search filters are dropped');
  assert.match(job.description, /^Minimum qualifications:/);
  assert.match(job.description, /• 5 years of SQL\./);
  assert.match(job.description, /About the job\n+Fast-paced team\./);
  assert.match(job.description, /Analyse trends\.$/);
  assert.doesNotMatch(job.description, /Note: By applying|Information collected|share/);
});

const { listJobs } = require('../extract.js');
function list(html, href) {
  const dom = new JSDOM(html, { url: href });
  return listJobs(dom.window.document, dom.window.location);
}
const googleCard = (id, title, company, place) => `<li><div><h3>${title}</h3>
  <span><i>corporate_fare</i><span>${company}</span></span><span><i>place</i><span>${place}</span></span>
  <a href="jobs/results/${id}-${title.toLowerCase().replace(/\W+/g, '-')}?q=x" aria-label="Learn more about ${title}"></a></div></li>`;

test('Google Careers results page lists every job card', () => {
  const html = `<html><head><base href="${GOOGLE}"></head><body><ul>
    ${googleCard('111', 'Data Analyst', 'Google', 'Dublin, Ireland')}
    ${googleCard('222', 'SRE Manager', 'Google Cloud', 'Zürich, Switzerland')}
    ${googleCard('111', 'Data Analyst', 'Google', 'Dublin, Ireland')}
  </ul><a href="jobs/results?page=2" aria-label="Go to next page">next</a></body></html>`;
  const jobs = list(html, `${GOOGLE}jobs/results?q=analyst`);
  assert.deepEqual(jobs, [
    { title: 'Data Analyst', company: 'Google', location: 'Dublin, Ireland', url: `${GOOGLE}jobs/results/111-data-analyst`, source: 'google' },
    { title: 'SRE Manager', company: 'Google Cloud', location: 'Zürich, Switzerland', url: `${GOOGLE}jobs/results/222-sre-manager`, source: 'google' },
  ]);
});

test('no job list on a single Google job page or on other sites', () => {
  assert.deepEqual(list(googleJobPage('X'), `${GOOGLE}jobs/results/1-x`), []);
  assert.deepEqual(list(googleCard('1', 'X', 'Y', 'Z'), 'https://example.com/jobs/results'), []);
});
