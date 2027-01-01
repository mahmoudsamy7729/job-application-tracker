import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { renderLetterHtml, saveCoverLetter, listCoverLetters } from '../src/letter.ts';
import { listTailoredCvs } from '../src/cv.ts';
import { edgePath } from '../src/pdf.ts';
import { openDb } from '../src/db.ts';
import { createJobsRepo, NotFoundError, ValidationError } from '../src/jobs.ts';

const edgeMissing = (() => { try { edgePath(); return false; } catch { return true; } })();
const AT = new Date('2026-12-21T10:30:05Z');

const LETTER = `**Mahmoud Samy**
New Cairo, Egypt | mahmoud@example.com

21 December 2026

Dear Hiring Team,

I built a contract analysis pipeline — FastAPI, Celery — that cut review effort by roughly 70%.

Kind regards,
Mahmoud Samy`;

function setup() {
  const repo = createJobsRepo(openDb(':memory:'));
  const { job } = repo.upsert({ title: 'AI Engineer', company: 'Acme', url: 'https://example.com/j/1' });
  return { repo, job };
}

test('renderLetterHtml keeps line breaks, separates paragraphs, and reads Arabic right-to-left', () => {
  const html = renderLetterHtml(LETTER);
  assert.match(html, /<strong>Mahmoud Samy<\/strong><br>/);
  assert.equal((html.match(/<p>/g) ?? []).length, 5);
  assert.match(html, /unicode-bidi: plaintext/);
  assert.doesNotMatch(html, /<header>|class="row"/); // not laid out as a CV
  assert.doesNotMatch(renderLetterHtml('Hi <script>x</script> there'), /<script>/);
});

test('saveCoverLetter writes md + pdf and logs a cover_letter event', { skip: edgeMissing && 'Microsoft Edge not found' }, async () => {
  const { repo, job } = setup();
  const dir = join(mkdtempSync(join(tmpdir(), 'my letters ')), 'letters');
  const { mdPath, pdfPath } = await saveCoverLetter(repo, dir, job.id, LETTER, AT);
  assert.equal(basename(mdPath), `${job.id}-acme-ai-engineer-20261221-103005.md`);
  assert.equal(readFileSync(mdPath, 'utf8'), LETTER);
  assert.equal(readFileSync(pdfPath).subarray(0, 4).toString(), '%PDF');
  const last = repo.get(job.id)!.events.at(-1)!;
  assert.equal(last.type, 'cover_letter');
  assert.equal(last.text, basename(pdfPath));
  assert.deepEqual(listCoverLetters(dir).map((l) => l.file), [basename(pdfPath)]);
});

test('saveCoverLetter keeps every version', { skip: edgeMissing && 'Microsoft Edge not found' }, async () => {
  const { repo, job } = setup();
  const dir = mkdtempSync(join(tmpdir(), 'my-tracker-letters-'));
  const a = await saveCoverLetter(repo, dir, job.id, 'One', AT);
  const b = await saveCoverLetter(repo, dir, job.id, 'Two', AT); // same second: a new file, not a replacement
  assert.notEqual(a.pdfPath, b.pdfPath);
  assert.ok(b.mdPath.endsWith('-2.md'));
  assert.equal(readFileSync(a.mdPath, 'utf8'), 'One');
  assert.equal(listCoverLetters(dir).length, 2);
});

test('saveCoverLetter refuses a missing job and a letter with [ ] placeholders left in it', async () => {
  const { repo, job } = setup();
  const dir = mkdtempSync(join(tmpdir(), 'my-tracker-letters-'));
  await assert.rejects(saveCoverLetter(repo, dir, 42, LETTER), NotFoundError);
  await assert.rejects(saveCoverLetter(repo, dir, job.id, 'Dear [ ],\n\nHello'), ValidationError);
  await assert.rejects(saveCoverLetter(repo, dir, job.id, 'Dear [],'), ValidationError);
  await assert.rejects(saveCoverLetter(repo, dir, job.id, '   '), ValidationError);
  assert.equal(existsSync(dir) ? listCoverLetters(dir).length : 0, 0);
  assert.equal(repo.get(job.id)!.events.length, 0);
});

test('a cover letter never shows up as a tailored CV', { skip: edgeMissing && 'Microsoft Edge not found' }, async () => {
  const { repo, job } = setup();
  const root = mkdtempSync(join(tmpdir(), 'my-tracker-root-'));
  await saveCoverLetter(repo, join(root, 'letters'), job.id, LETTER, AT);
  assert.deepEqual(listTailoredCvs(join(root, 'cvs')), []);
});
