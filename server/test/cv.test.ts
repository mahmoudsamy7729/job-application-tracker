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

test('renderCvHtml uses the CV layout: Calibri, centred header', () => {
  const html = renderCvHtml('# Me');
  assert.match(html, /font-family: Carlito, Calibri/);
  assert.match(html, /header \{[^}]*text-align: center/);
});

test('renderCvHtml puts everything before the first section in a centred header, one line each', () => {
  const html = renderCvHtml('# Name\n**Backend Engineer**\n\nCairo | me@example.com\nlinkedin.com/in/me | github.com/me\n\n## Summary\nHello');
  const header = /<header>([\s\S]*?)<\/header>/.exec(html)?.[1] ?? '';
  assert.match(header, /<h1>Name<\/h1>/);
  assert.match(header, /<strong>Backend Engineer<\/strong>/);
  assert.match(header, /Cairo \| <a href="mailto:me@example.com">me@example.com<\/a><br>/);
  assert.match(header, /<a href="https:\/\/linkedin.com\/in\/me">linkedin.com\/in\/me<\/a> \| <a href="https:\/\/github.com\/me">github.com\/me<\/a>/);
  assert.doesNotMatch(header, /Summary/);
});

test('renderCvHtml shows a job title with its dates on the right and the place in italics', () => {
  const html = renderCvHtml('## Experience\n\n### Dev – Acme\n*02/2026 – Present* · Remote, China | acme.com\n- Built X');
  assert.match(html, /<div class="row"><span class="what">Dev – Acme<\/span><span class="when">02\/2026 – Present<\/span><\/div>/);
  assert.match(html, /<p class="sub">Remote, China \| acme.com<\/p>/);
  assert.match(html, /<li>Built X<\/li>/);
});

test('renderCvHtml shows a job with dates and no place', () => {
  const html = renderCvHtml('## Experience\n\n### Dev – Celia\n*02/2024 – 03/2025*\n- Built Y');
  assert.match(html, /<span class="when">02\/2024 – 03\/2025<\/span>/);
  assert.doesNotMatch(html, /class="sub"/);
});

test('renderCvHtml keeps a title link in normal weight and links it', () => {
  const html = renderCvHtml('## Projects\n\n### RAG Platform | github.com/me/rag\n- Built Z');
  assert.match(html, /<span class="what">RAG Platform<span class="plain"> \| <a href="https:\/\/github.com\/me\/rag">github.com\/me\/rag<\/a><\/span><\/span>/);
  assert.doesNotMatch(html, /class="when"/);
});

test('renderCvHtml lays out a degree like a job: dates right, school in italics', () => {
  const html = renderCvHtml('## Education\n**B.Sc. CS** — *2019 – 2023*\nHelwan University | GPA: 3.3/4\nGraduation Project: ERP');
  assert.match(html, /<span class="what">B.Sc. CS<\/span><span class="when">2019 – 2023<\/span>/);
  assert.match(html, /<p class="sub">Helwan University \| GPA: 3.3\/4<\/p>/);
  assert.match(html, /<p>Graduation Project: ERP<\/p>/);
});

test('renderCvHtml shows skill lines without bullets', () => {
  const html = renderCvHtml('## Skills\n- **Languages:** Python, SQL\n- **Backend:** FastAPI');
  assert.match(html, /<div class="skills"><p><strong>Languages:<\/strong> Python, SQL<\/p><p><strong>Backend:<\/strong> FastAPI<\/p><\/div>/);
  assert.doesNotMatch(html, /<li>/);
});

test('renderCvHtml shows a list of dated items with the dates on the right', () => {
  const html = renderCvHtml('## Certifications\n- AWS Cloud Practitioner – Amazon — 07/2026\n- Agentic AI Course – Udemy — In Progress');
  assert.match(html, /<div class="dated"><div class="row"><span class="what">AWS Cloud Practitioner – Amazon<\/span><span class="when">07\/2026<\/span><\/div>/);
  assert.match(html, /<span class="what">Agentic AI Course – Udemy<\/span><span class="when">In Progress<\/span>/);
  assert.doesNotMatch(html, /<li>/);
});

test('renderCvHtml leaves a bare domain without a path unlinked', () => {
  const html = renderCvHtml('## About\nWorked at lvxlaw.com, see github.com/me.');
  assert.match(html, /at lvxlaw.com, see <a href="https:\/\/github.com\/me">github.com\/me<\/a>\./);
});

test('renderCvHtml does not take a technology name before a slash for a link', () => {
  const html = renderCvHtml('## About\nNext.js/TypeScript, (Next.js/React), node.js/Express and ASP.NET/C#, see github.com/me/next.js and docs.js.org/a.');
  assert.deepEqual([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ['https://github.com/me/next.js', 'https://docs.js.org/a']);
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
