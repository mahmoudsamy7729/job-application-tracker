import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signals, trimPosting, writtenIn } from '../src/posting.ts';

test('signals name visa wording, required languages, the text language and years', () => {
  assert.equal(signals(''), 'no text');
  assert.equal(signals('A friendly team building search.'), '');
  assert.equal(signals('Unfortunately we are not able to offer visa sponsorship for this role.'),
    'no-visa "not able to offer visa sponsorship"');
  assert.equal(signals('Candidates must have the right to work in Ireland.'), 'no-visa "must have the right to work"');
  assert.equal(signals('No sponsorship available.'), 'no-visa "No sponsorship"');
  assert.equal(signals('We offer visa sponsorship and a relocation package.'), 'visa+ "We offer visa sponsorship"');
  assert.equal(signals('Visa support is available for the right candidate.'), 'visa+ "Visa support is available"');
  assert.equal(signals('Visa sponsorship is not available for this role.'), 'no-visa "sponsorship is not"');
  assert.equal(signals('Business fluent German (C1) and English.'), 'German');
  assert.equal(signals('Dutch is a plus.'), '', 'a language only named as a plus is no requirement');
  assert.equal(signals('Good German skills are nice to have.'), 'German (plus)');
  assert.equal(signals('You have 3-5 years of experience in Python and 2+ years experience with LLMs.'), '3y');
  assert.equal(signals('Mindestens 5 Jahre Berufserfahrung.'), '5y');
});

test('writtenIn tells German and Dutch postings from English ones', () => {
  const de = 'Wir suchen für unser Team in Berlin eine Person, die mit uns und mit der Technik wächst. '.repeat(5);
  const nl = 'Wij zoeken voor ons team een collega die van data houdt en het verschil wil maken bij een bedrijf. '.repeat(5);
  const en = 'We are looking for an engineer to join our team and build the future with you and our customers. '.repeat(5);
  assert.equal(writtenIn(de), 'German');
  assert.equal(writtenIn(nl), 'Dutch');
  assert.equal(writtenIn(en), 'English');
  assert.equal(writtenIn('Too short.'), '');
  assert.match(signals(de), /written in German/);
});

test('trimPosting drops blank, repeated and boilerplate lines and cuts long text at a line', () => {
  const text = 'Role\r\n\r\n  Build   agents  \nRole\nWe are an Equal Opportunity Employer.\nRead our privacy notice.\nPython';
  assert.deepEqual(trimPosting(text), { text: 'Role\nBuild agents\nPython', cut: 0 });
  const long = Array.from({ length: 100 }, (_, i) => `Line ${i} ` + 'x'.repeat(90)).join('\n');
  const cut = trimPosting(long, 1000);
  assert.ok(cut.text.length <= 1000);
  assert.ok(cut.text.endsWith('x'));
  assert.equal(cut.text.length + cut.cut, long.length);
  assert.equal(trimPosting('y'.repeat(50), 20).text.length, 20);
  const oneLine = 'We build agents in Python. ' + 'You ship features. '.repeat(20) + 'We are an equal opportunity employer. Apply now.';
  assert.equal(trimPosting(oneLine).text, oneLine.replace(' We are an equal opportunity employer.', ''));
});
