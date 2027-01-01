import { mkdirSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { JobsRepo } from './jobs.ts';
import { NotFoundError, ValidationError } from './jobs.ts';
import { freshPath, linkify, listTailoredCvs, marked, tailoredCvPath, type TailoredCv } from './cv.ts';
import { htmlToPdf } from './pdf.ts';

// A letter page: plain paragraphs with room between them, not the CV's centred header and ruled sections.
const STYLE = `
@page { size: A4; margin: 2.2cm 2.3cm 2cm; }
* { box-sizing: border-box; }
body { font-family: Carlito, Calibri, "Segoe UI", Arial, sans-serif; font-size: 11pt; line-height: 1.45; color: #000; margin: 0; }
a { color: #1f5c99; text-decoration: underline; }
p { margin: 0 0 10pt; }
ul, ol { margin: 0 0 10pt; padding-left: 18pt; }
li { margin: 0 0 3pt; }
h1, h2, h3 { font-size: 11pt; margin: 0 0 6pt; }
/* each line takes its direction from its own text, so Arabic lines read right-to-left */
h1, h2, h3, p, li { unicode-bidi: plaintext; text-align: start; }
`;

/** A cover letter as a printable page. Single newlines stay line breaks (name and contact lines, sign-off). */
export function renderLetterHtml(markdown: string): string {
  const body = linkify(marked.parse(markdown, { async: false, breaks: true }) as string);
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>Cover letter</title><style>${STYLE}</style></head>
<body>
${body}
</body>
</html>
`;
}

/** Cover letter PDFs use the tailored-CV naming (`<job id>-…-<yyyymmdd-hhmmss>.pdf`), in their own folder. */
export const listCoverLetters = (lettersDir: string): TailoredCv[] => listTailoredCvs(lettersDir);

const PLACEHOLDER = /\[\s*\]/;

/**
 * Save a cover letter for a job as `<id>-<company>-<title>-<time>.md` and its PDF in `lettersDir`, and log a
 * `cover_letter` event. Every call keeps a new version. Refuses a letter that still holds a `[ ]` placeholder.
 */
export async function saveCoverLetter(
  repo: JobsRepo, lettersDir: string, jobId: number, markdown: string, at: Date = new Date(),
): Promise<{ mdPath: string; pdfPath: string }> {
  const job = repo.get(jobId);
  if (!job) throw new NotFoundError(`job ${jobId} not found`);
  if (!markdown.trim()) throw new ValidationError('the cover letter is empty');
  if (PLACEHOLDER.test(markdown)) throw new ValidationError('the cover letter still has a [ ] placeholder: fill it in or remove it first');
  mkdirSync(lettersDir, { recursive: true });
  const mdPath = freshPath(tailoredCvPath(lettersDir, job, at));
  const pdfPath = mdPath.replace(/\.md$/, '.pdf');
  writeFileSync(mdPath, markdown, 'utf8');
  await htmlToPdf(renderLetterHtml(markdown), pdfPath);
  repo.addEvent(jobId, 'cover_letter', basename(pdfPath));
  return { mdPath, pdfPath };
}
