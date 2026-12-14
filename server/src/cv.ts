import { existsSync, mkdirSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Marked } from 'marked';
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
const marked = new Marked({ gfm: true, renderer: { html: () => '' } });

const STYLE = `
@page { size: A4; margin: 1.5cm; }
* { box-sizing: border-box; }
body { font-family: "Segoe UI", Arial, sans-serif; font-size: 10.5pt; line-height: 1.4; color: #111; margin: 0; }
h1 { font-size: 20pt; margin: 0 0 4pt; }
h2 { font-size: 12pt; text-transform: uppercase; letter-spacing: .04em; border-bottom: 1px solid #999;
     padding-bottom: 2pt; margin: 14pt 0 6pt; }
h3 { font-size: 11pt; margin: 8pt 0 2pt; }
p { margin: 0 0 6pt; }
ul { margin: 0 0 6pt; padding-inline-start: 16pt; }
li { margin: 0 0 2pt; }
a { color: #111; text-decoration: none; }
h1, h2, h3 { page-break-after: avoid; }
/* each line takes its direction from its own text, so Arabic lines read right-to-left */
h1, h2, h3, p, li { unicode-bidi: plaintext; text-align: start; }
`;

export function renderCvHtml(markdown: string): string {
  const body = marked.parse(markdown, { async: false }) as string;
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>CV</title><style>${STYLE}</style></head>
<body>
${body}
</body>
</html>
`;
}

export async function saveTailoredCv(
  repo: JobsRepo, cvDir: string, jobId: number, markdown: string, at: Date = new Date(),
): Promise<{ mdPath: string; pdfPath: string }> {
  const job = repo.get(jobId);
  if (!job) throw new NotFoundError(`job ${jobId} not found`);
  mkdirSync(cvDir, { recursive: true });
  // Two CVs in the same second get -2, -3… so neither replaces the other.
  const first = tailoredCvPath(cvDir, job, at);
  let mdPath = first;
  for (let n = 2; existsSync(mdPath) || existsSync(mdPath.replace(/\.md$/, '.pdf')); n++) mdPath = first.replace(/\.md$/, `-${n}.md`);
  const pdfPath = mdPath.replace(/\.md$/, '.pdf');
  writeFileSync(mdPath, markdown, 'utf8');
  await htmlToPdf(renderCvHtml(markdown), pdfPath);
  repo.addEvent(jobId, 'cv', basename(pdfPath));
  return { mdPath, pdfPath };
}
