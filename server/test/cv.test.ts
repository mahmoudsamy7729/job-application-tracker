import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { tailoredCvPath, renderCvHtml, saveTailoredCv } from '../src/cv.ts';
import { edgePath } from '../src/pdf.ts';
import { openDb } from '../src/db.ts';
import { createJobsRepo, NotFoundError } from '../src/jobs.ts';

const edgeMissing = (() => { try { edgePath(); return false; } catch { return true; } })();

test('tailoredCvPath strips unsafe characters', () => {
  const p = tailoredCvPath('C:/cvs', { id: 7, company: 'Acme/Labs: "R&D"', title: 'Backend Engineer *Senior*' });
  assert.equal(p, join('C:/cvs', '7-acme-labs-r-d-backend-engineer-senior.md'));
});

test('tailoredCvPath keeps Arabic and stays short', () => {
  const p = tailoredCvPath('C:/cvs', { id: 7, company: 'شركة النور', title: 'مهندس ' + 'x'.repeat(200) });
  const name = basename(p);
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

test('saveTailoredCv on missing job throws NotFoundError', async () => {
  const repo = createJobsRepo(openDb(':memory:'));
  await assert.rejects(saveTailoredCv(repo, tmpdir(), 42, '# x'), NotFoundError);
});
