import { existsSync, mkdirSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Marked, type Token, type Tokens } from 'marked';
import type { Job, JobsRepo } from './jobs.ts';
import { NotFoundError, ValidationError } from './jobs.ts';
import { htmlToPdf } from './pdf.ts';

/** The user's uploaded CV, inside dataDir. */
export const CV_PDF_NAME = 'base-cv.pdf';
export const CV_PDF_MAX = 5 * 1024 * 1024;

/** Save the user's CV PDF as dataDir/base-cv.pdf (atomically) and record when; throws ValidationError for a non-PDF or a file over 5 MB. */
export function storeBaseCvPdf(repo: JobsRepo, dataDir: string, body: Buffer): void {
  if (!body.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new ValidationError('the CV must be a PDF file');
  if (body.length > CV_PDF_MAX) throw new ValidationError('the CV PDF must be 5 MB or smaller');
  mkdirSync(dataDir, { recursive: true });
  const tmp = join(dataDir, `${CV_PDF_NAME}.tmp`);
  writeFileSync(tmp, body);
  renameSync(tmp, join(dataDir, CV_PDF_NAME));
  repo.recordCvPdfUpload();
}

const MAX_BASE = 61; // + "-yyyymmdd-hhmmss" (16) + ".md" = 80

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, '-').replace(/^-+|-+$/g, '');
}

/** `yyyymmdd-hhmmss` in UTC. */
const stamp = (at: Date) => at.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

/**
 * Where a tailored CV made at `at` goes: `<id>-<company>-<title>-<yyyymmdd-hhmmss>.md` (the PDF sits next to it),
 * so a new CV for the same job never replaces an older one.
 */
export function tailoredCvPath(cvDir: string, job: Pick<Job, 'id' | 'company' | 'title'>, at: Date = new Date()): string {
  const base = [String(job.id), slug(job.company), slug(job.title)].filter(Boolean).join('-');
  return join(cvDir, `${base.slice(0, MAX_BASE).replace(/-+$/, '')}-${stamp(at)}.md`);
}

export type TailoredCv = { jobId: number; file: string; at: string };

/** Tailored CV PDFs are named `<job id>-….pdf`; the job id is the only part that stays true (titles change). */
const CV_PDF = /^([1-9]\d*)(?:-[^/\\]*)?\.pdf$/;
const STAMP = /-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-\d+)?\.pdf$/;

/**
 * Every tailored CV PDF in `cvDir`, newest first. When it was made comes from the time in its name, or from the
 * file's time for CVs saved before names had one.
 */
export function listTailoredCvs(cvDir: string): TailoredCv[] {
  let names: string[];
  try {
    names = readdirSync(cvDir);
  } catch {
    return [];
  }
  const out: TailoredCv[] = [];
  for (const file of names) {
    const m = CV_PDF.exec(file);
    if (!m) continue;
    const s = STAMP.exec(file);
    let at: string;
    if (s) at = new Date(Date.UTC(+s[1], +s[2] - 1, +s[3], +s[4], +s[5], +s[6])).toISOString();
    else {
      try {
        at = statSync(join(cvDir, file)).mtime.toISOString();
      } catch {
        continue;
      }
    }
    out.push({ jobId: Number(m[1]), file, at });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at) || b.file.localeCompare(a.file));
}

// Raw HTML in the markdown is dropped: the CV is text only.
export const marked = new Marked({ gfm: true, renderer: { html: () => '' } });

// The layout of the user's own CV: Calibri, a centred header, ruled section titles, dates on the right.
const STYLE = `
@page { size: A4; margin: 1.35cm 1.5cm 1.3cm; }
* { box-sizing: border-box; }
body { font-family: Carlito, Calibri, "Segoe UI", Arial, sans-serif; font-size: 10.5pt; line-height: 1.25; color: #000; margin: 0; }
a { color: #1f5c99; text-decoration: underline; }
header { text-align: center; margin-bottom: 4pt; }
header p { margin: 0; }
header h1 + p { font-size: 12pt; margin-bottom: 2pt; }
h1 { font-size: 18pt; font-weight: bold; margin: 0 0 1pt; }
h2 { font-size: 12pt; font-weight: bold; text-transform: uppercase; margin: 12pt 0 5pt; padding-bottom: 1.5pt;
     border-bottom: 1.2px solid #000; }
h3 { font-size: 10.5pt; margin: 6pt 0 0; }
p { margin: 0 0 3pt; }
ul { margin: 2pt 0 0; padding-left: 17pt; }
li { margin: 0 0 1.5pt; padding-left: 1pt; }
.entry { margin-top: 6pt; }
h2 + .entry { margin-top: 0; }
.row { display: flex; justify-content: space-between; align-items: baseline; gap: 12pt; font-weight: bold; }
.row .when { white-space: nowrap; }
.row .plain { font-weight: normal; }
.sub { font-style: italic; margin: 0; }
.skills p { margin: 0 0 2.5pt; }
.dated .row { font-weight: normal; margin: 0 0 2.5pt; }
h1, h2, h3, .row { page-break-after: avoid; }
/* each line takes its direction from its own text, so Arabic lines read right-to-left */
h1, h2, h3, p, li, .row span { unicode-bidi: plaintext; }
h2, h3, p, li { text-align: start; }
header p, header h1 { text-align: center; }
`;

const inline = (text: string) => marked.parseInline(text, { async: false }) as string;

/** Lines of a paragraph, each on its own line (a CV's header and entries are written one fact per line). */
const lines = (text: string) => text.split('\n').map((l) => inline(l.trim())).join('<br>');

/** A title and its dates on one line, the place under it in italics, then any other lines. */
function entry(title: string, dates?: string, where?: string, rest: string[] = []): string {
  const [name, ...more] = title.split(' | ');
  const what = inline(name) + (more.length ? `<span class="plain"> | ${inline(more.join(' | '))}</span>` : '');
  let html = `<div class="row"><span class="what">${what}</span>${dates ? `<span class="when">${inline(dates)}</span>` : ''}</div>`;
  if (where) html += `<p class="sub">${inline(where)}</p>`;
  if (rest.length) html += `<p>${lines(rest.join('\n'))}</p>`;
  return `<div class="entry">${html}</div>`;
}

const DATE_LINE = /^\*([^*]+)\*\s*(?:·\s*(.+))?$/; // *02/2026 – Present* · Remote, China
const TITLED = /^\*\*(.+?)\*\*\s*[—–]\s*\*(.+?)\*\s*$/; // **B.Sc. …** — *2019 – 2023*
const SKILL = /^\*\*[^*\n]+:\*\*/; // **Languages:** …
const DATED = /^(.+)\s—\s([^—\n]{1,30})$/; // AWS Certified … — 07/2026

/**
 * Links a bare address with a path (github.com/me), not one without (lvxlaw.com), a technology name
 * (Next.js/TypeScript, ASP.NET/C#), or anything already in a tag.
 */
export function linkify(html: string): string {
  return html.split(/(<a\b[\s\S]*?<\/a>|<[^>]+>)/).map((part, i) => i % 2 ? part
    : part.replace(/\b(?!asp\.net\/)((?:[a-z0-9-]+\.)+(?!js\/)[a-z]{2,}\/[^\s<|,;()]*[^\s<|,;().])/gi, '<a href="https://$1">$1</a>')).join('');
}

function renderBody(markdown: string): string {
  const tokens = marked.lexer(markdown);
  const block = (t: Token) => marked.parser(Object.assign([t], { links: tokens.links }));
  const out: string[] = [];
  let i = 0;

  const header: string[] = [];
  for (; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'heading' && t.depth === 2) break;
    header.push(t.type === 'paragraph' ? `<p>${lines(t.text)}</p>` : block(t));
  }
  if (header.join('').trim()) out.push(`<header>${header.join('')}</header>`);

  for (; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'heading' && t.depth === 3) {
      const next = tokens[i + 1];
      const [first, ...rest] = next?.type === 'paragraph' ? next.text.split('\n') : [];
      const m = first !== undefined ? DATE_LINE.exec(first.trim()) : null;
      out.push(m ? entry(t.text, m[1], m[2], rest) : entry(t.text));
      if (m) i++;
      continue;
    }
    if (t.type === 'paragraph') {
      const [first, where, ...rest] = t.text.split('\n');
      const m = TITLED.exec(first.trim());
      if (m) { out.push(entry(m[1], m[2], where?.trim(), rest)); continue; }
    }
    if (t.type === 'list' && !t.ordered) {
      const items: string[] = t.items.map((it: Tokens.ListItem) => it.text.trim());
      if (items.every((s) => SKILL.test(s))) {
        out.push(`<div class="skills">${items.map((s) => `<p>${inline(s)}</p>`).join('')}</div>`);
        continue;
      }
      const dated = items.map((s) => DATED.exec(s));
      if (dated.every(Boolean)) {
        out.push(`<div class="dated">${dated.map((m) =>
          `<div class="row"><span class="what">${inline(m![1])}</span><span class="when">${inline(m![2])}</span></div>`).join('')}</div>`);
        continue;
      }
    }
    out.push(block(t));
  }
  return linkify(out.join('\n'));
}

export function renderCvHtml(markdown: string): string {
  const body = renderBody(markdown);
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>CV</title><style>${STYLE}</style></head>
<body>
${body}
</body>
</html>
`;
}

/** `first`, or `-2`, `-3`… before `.md` when it or its PDF already exists, so a new version never replaces another. */
export function freshPath(first: string): string {
  let mdPath = first;
  for (let n = 2; existsSync(mdPath) || existsSync(mdPath.replace(/\.md$/, '.pdf')); n++) mdPath = first.replace(/\.md$/, `-${n}.md`);
  return mdPath;
}

export async function saveTailoredCv(
  repo: JobsRepo, cvDir: string, jobId: number, markdown: string, at: Date = new Date(),
): Promise<{ mdPath: string; pdfPath: string }> {
  const job = repo.get(jobId);
  if (!job) throw new NotFoundError(`job ${jobId} not found`);
  mkdirSync(cvDir, { recursive: true });
  const mdPath = freshPath(tailoredCvPath(cvDir, job, at));
  const pdfPath = mdPath.replace(/\.md$/, '.pdf');
  writeFileSync(mdPath, markdown, 'utf8');
  await htmlToPdf(renderCvHtml(markdown), pdfPath);
  repo.addEvent(jobId, 'cv', basename(pdfPath));
  return { mdPath, pdfPath };
}
