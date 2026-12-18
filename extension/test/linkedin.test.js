const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { JSDOM } = require('jsdom');
const { readCards, readJobPane, isBlocked } = require('../linkedin.js');

const fixture = (name, url = 'https://www.linkedin.com/jobs/search-results/?keywords=AI') =>
  new JSDOM(readFileSync(join(__dirname, 'fixtures', name), 'utf8'), { url }).window;

test('readCards reads every card and drops the hidden label line', () => {
  const cards = readCards(fixture('linkedin-results.html').document);
  assert.deepEqual(cards[0], {
    id: '4101001', title: 'AI Engineer', company: 'Acme & Co', location: 'Berlin, Germany (Hybrid)', posted: '2 days ago', notes: 'Easy Apply',
  });
  assert.equal(cards.length, 2, 'a card with fewer than 3 lines is left out');
});

test('readCards keeps Viewed and Promoted in notes, and posted is blank on viewed cards', () => {
  const card = readCards(fixture('linkedin-results.html').document)[1];
  assert.equal(card.notes, 'Viewed, Promoted');
  assert.equal(card.posted, '');
});

test('readJobPane returns header lines and the whole description', () => {
  const r = readJobPane(fixture('linkedin-job.html').document, '4101001', 'AI Engineer');
  assert.equal(r.id, '4101001');
  assert.deepEqual(r.header, ['AI Engineer', 'Acme & Co', 'Berlin, Germany · 2 days ago · 40 applicants', 'Hybrid', 'Full-time']);
  assert.match(r.description, /^We build LLM agents/);
  assert.match(r.description, /visa sponsorship and relocation support for the right candidate\.$/);
  assert.doesNotMatch(r.description, /About the job|more$|Benefits found/);
});

test('readJobPane reports the wrong job or a missing pane', () => {
  assert.deepEqual(readJobPane(fixture('linkedin-job.html').document, '4101002', 'ML Engineer'),
    { id: '4101002', missing: 'job pane shows another job' });
  assert.deepEqual(readJobPane(fixture('linkedin-results.html').document, '4101001', 'AI Engineer'),
    { id: '4101001', missing: 'job pane did not load' });
});

test('isBlocked catches checkpoint paths and the security-check text', () => {
  const checkpoint = new JSDOM('<p>hi</p>', { url: 'https://www.linkedin.com/checkpoint/challenge/x' }).window;
  assert.equal(isBlocked(checkpoint.document, checkpoint.location), '/checkpoint/challenge/x');
  const check = new JSDOM("<p>Let's do a quick security check</p>", { url: 'https://www.linkedin.com/jobs/search-results/' }).window;
  assert.match(isBlocked(check.document, check.location), /security check/i);
  const fine = fixture('linkedin-results.html');
  assert.equal(isBlocked(fine.document, fine.location), null);
});
