import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

export function edgePath(): string {
  const p = process.env.EDGE_PATH || DEFAULT_EDGE;
  if (!existsSync(p)) throw new Error('Microsoft Edge not found');
  return p;
}

/** Prints an HTML document to PDF with headless Edge. */
export async function htmlToPdf(html: string, pdfPath: string): Promise<void> {
  const exe = edgePath();
  const work = mkdtempSync(join(tmpdir(), 'my-tracker-pdf-'));
  const htmlFile = join(work, 'cv.html');
  writeFileSync(htmlFile, html, 'utf8');
  rmSync(pdfPath, { force: true });
  try {
    await new Promise<void>((resolve, reject) => {
      execFile(
        exe,
        [
          '--headless=new',
          '--disable-gpu',
          '--no-first-run',
          '--no-pdf-header-footer',
          `--user-data-dir=${join(work, 'profile')}`,
          `--print-to-pdf=${pdfPath}`,
          pathToFileURL(htmlFile).href,
        ],
        { timeout: 60_000, windowsHide: true },
        (err) => (err ? reject(err) : resolve()),
      );
    });
    if (!existsSync(pdfPath)) throw new Error('PDF was not created');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
