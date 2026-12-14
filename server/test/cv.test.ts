import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, writeFileSync, utimesSync } from 'node:fs';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { tailoredCvPath, renderCvHtml, saveTailoredCv, listTailoredCvs } from '../src/cv.ts';
import { edgePath } from '../src/pdf.ts';
import { openDb } from '../src/db.ts';
import { createJobsRepo, NotFoundError } from '../src/jobs.ts';

const edgeMissing = (() => { try { edgePath(); return false; } catch { return true; } })();

const AT = new Date('2026-12-14T10:30:05Z');

test('tailoredCvPath strips unsafe characters and ends with the time it was made', () => {
  const p = tailoredCvPath('C:/cvs', { id: 7, company: 'Acme/Labs: "R&D"', title: 'Backend Engineer *Senior*' }, AT);
  assert.equal(p, join('C:/cvs', '7-acme-labs-r-d-backend-engineer-senior-20261214-103005.md'));
});

test('tailoredCvPath keeps Arabic and stays short', () => {
  const p = tailoredCvPath('C:/cvs', { id: 7, company: 'شركة النور', title: 'مهندس ' + 'x'.repeat(200) }, AT);
  const name = basename(p);
  assert.ok(name.endsWith('-20261214-103005.md'), name);
  assert.ok(name.startsWith('7-'));
  assert.ok(name.includes('شركة-النور'));
  assert.ok(!/[\\/:*?"<>|]/.test(name));
  assert.ok(name.length <= 80, `length ${name.length}`);
  assert.ok(name.endsWith('.md'));
});

test('renderCvHtml builds a printable document', () => {
  const html = renderCvHtml('# Mahmoud\n\n- Go\n- SQL');
  assert.match(html, /<html/);
  assert.match(html, /@page/);
  assert.match(html, /<h1>Mahmoud<\/h1>/);
  assert.match(html, /<li>Go<\/li>/);
  assert.doesNotMatch(html, /<script/);
});

test('renderCvHtml drops raw html from markdown', () => {
  const html = renderCvHtml('# Me\n\n<script>alert(1)</script>\n<img src=x onerror=alert(1)>');
  assert.doesNotMatch(html, /<script|onerror|<img/i);
});

test('saveTailoredCv writes md + pdf and logs event', { skip: edgeMissing && 'Microsoft Edge not found' }, async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'my cvs ')), 'سيرة');
  const repo = createJobsRepo(openDb(':memory:'));
  const { job } = repo.upsert({ title: 'Backend Engineer', company: 'شركة النور', url: 'https://example.com/j/1' });
  const { mdPath, pdfPath } = await saveTailoredCv(repo, dir, job.id, '# Mahmoud\n\nGo developer');
  assert.equal(readFileSync(mdPath, 'utf8'), '# Mahmoud\n\nGo developer');
  assert.ok(existsSync(pdfPath));
  assert.equal(readFileSync(pdfPath).subarray(0, 4).toString(), '%PDF');
  const events = repo.get(job.id)!.events;
  assert.equal(events.at(-1)!.type, 'cv');
  assert.equal(events.at(-1)!.text, basename(pdfPath));
});

test('listTailoredCvs lists the PDFs by job, newest first', () => {
  const dir = mkdtempSync(join(tmpdir(), 'my-tracker-cvs-'));
  for (const name of ['1-acme-dev-20261201-090000.pdf', '1-acme-dev-20261203-090000.pdf', '2-beta-qa-20261202-120000.pdf',
    '1-acme-dev-20261201-090000.md', 'notes.txt', '0-zero.pdf', 'x-1.pdf']) writeFileSync(join(dir, name), '%PDF');
  // A CV saved before versions had a time in its name: its file time is used.
  writeFileSync(join(dir, '3-old.pdf'), '%PDF');
  utimesSync(join(dir, '3-old.pdf'), new Date('2026-11-30T08:00:00Z'), new Date('2026-11-30T08:00:00Z'));
  assert.deepEqual(listTailoredCvs(dir), [
    { jobId: 1, file: '1-acme-dev-20261203-090000.pdf', at: '2026-12-03T09:00:00.000Z' },
    { jobId: 2, file: '2-beta-qa-20261202-120000.pdf', at: '2026-12-02T12:00:00.000Z' },
    { jobId: 1, file: '1-acme-dev-20261201-090000.pdf', at: '2026-12-01T09:00:00.000Z' },
    { jobId: 3, file: '3-old.pdf', at: '2026-11-30T08:00:00.000Z' },
  ]);
  assert.deepEqual(listTailoredCvs(join(dir, 'missing')), []);
});

test('saveTailoredCv keeps every version', { skip: edgeMissing && 'Microsoft Edge not found' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'my-tracker-cvs-'));
  const repo = createJobsRepo(openDb(':memory:'));
  const { job } = repo.upsert({ title: 'Dev', company: 'Acme', url: 'https://example.com/j/2' });
  const a = await saveTailoredCv(repo, dir, job.id, '# One', AT);
  const b = await saveTailoredCv(repo, dir, job.id, '# Two', AT); // same second: still a new file
  const c = await saveTailoredCv(repo, dir, job.id, '# Three', new Date('2026-12-15T08:00:00Z'));
  assert.equal(new Set([a.pdfPath, b.pdfPath, c.pdfPath]).size, 3);
  assert.equal(readFileSync(a.mdPath, 'utf8'), '# One');
  assert.equal(listTailoredCvs(dir).length, 3);
  assert.equal(listTailoredCvs(dir)[0].file, basename(c.pdfPath));
});

test('saveTailoredCv on missing job throws NotFoundError', async () => {
  const repo = createJobsRepo(openDb(':memory:'));
  await assert.rejects(saveTailoredCv(repo, tmpdir(), 42, '# x'), NotFoundError);
});
