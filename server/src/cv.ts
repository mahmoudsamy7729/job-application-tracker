import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Marked } from 'marked';
import type { Job, JobsRepo } from './jobs.ts';
import { NotFoundError } from './jobs.ts';
import { htmlToPdf } from './pdf.ts';

const MAX_BASE = 77; // + ".md" = 80

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, '-').replace(/^-+|-+$/g, '');
}

export function tailoredCvPath(cvDir: string, job: Pick<Job, 'id' | 'company' | 'title'>): string {
  const base = [String(job.id), slug(job.company), slug(job.title)].filter(Boolean).join('-');
  return join(cvDir, `${base.slice(0, MAX_BASE).replace(/-+$/, '')}.md`);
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
  repo: JobsRepo, cvDir: string, jobId: number, markdown: string,
): Promise<{ mdPath: string; pdfPath: string }> {
  const job = repo.get(jobId);
  if (!job) throw new NotFoundError(`job ${jobId} not found`);
  mkdirSync(cvDir, { recursive: true });
  const mdPath = tailoredCvPath(cvDir, job);
  const pdfPath = mdPath.replace(/\.md$/, '.pdf');
  writeFileSync(mdPath, markdown, 'utf8');
  await htmlToPdf(renderCvHtml(markdown), pdfPath);
  repo.addEvent(jobId, 'cv', basename(pdfPath));
  return { mdPath, pdfPath };
}
