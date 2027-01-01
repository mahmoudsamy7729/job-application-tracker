import express, { type NextFunction, type Request, type Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type JobsRepo, NotFoundError, ValidationError } from './jobs.ts';
import { isStatus } from './status.ts';
import { createMcpServer } from './mcp.ts';
import { COUNTRIES } from './countries.ts';
import { SITES } from './sites.ts';
import { CV_PDF_MAX, CV_PDF_NAME, listTailoredCvs, storeBaseCvPdf } from './cv.ts';
import type { LinkedinStore } from './linkedin.ts';
import { listCoverLetters } from './letter.ts';

export type AppDeps = { repo: JobsRepo; cvDir: string; dataDir: string; lettersDir: string; linkedin: LinkedinStore };

export { CV_PDF_NAME };

/**
 * Where first-run setup stands (the dashboard wizard and Claude's /setup), with `left`: the steps still open,
 * in plain words.
 */
export function setupStatus({ repo, dataDir }: Pick<AppDeps, 'repo' | 'dataDir'>) {
  const s = repo.getSetupState();
  const pdf = existsSync(join(dataDir, CV_PDF_NAME));
  const text = repo.getBaseCv() !== null;
  const profile = repo.getProfile();
  const countries = repo.getTargetCountries();
  const left = [
    ...(!pdf && !text ? ['Upload your CV (PDF)'] : []),
    ...(pdf && (!text || (s.cvPdfAt !== null && (s.cvTextAt === null || s.cvPdfAt > s.cvTextAt)))
      ? ['Turn the uploaded CV into text (get_base_cv)'] : []),
    ...(profile.titles.length ? [] : ['Fill the job-search profile from the CV']),
    ...(countries.length ? [] : ['Pick the target countries and whether a visa is needed in each']),
    ...(s.seen.extension ? [] : ['Load the browser extension (README, step 3) and save one job with it']),
    ...(s.seen.gmail || s.seen.gmailConfirmed ? [] : ['Connect Gmail in Codex or Claude']),
    ...(s.setupDone ? [] : ['Finish setup']),
  ];
  return {
    setupDone: s.setupDone,
    cv: { pdf, pdfAt: pdf ? s.cvPdfAt : null, text, textAt: text ? s.cvTextAt : null },
    profile,
    countries,
    seen: s.seen,
    left,
  };
}

/**
 * Only the extension (chrome-extension://), the dashboard served by this same server, and clients
 * that send no Origin (Claude, curl) may call us. The Host guard runs first, so `http://<Host>` is local.
 */
function originGuard(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  if (origin && !origin.startsWith('chrome-extension://') && origin !== `http://${req.headers.host}`) {
    res.status(403).json({ error: 'forbidden origin' });
    return;
  }
  next();
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Blocks DNS rebinding: a page on evil.example resolved to 127.0.0.1 still sends Host: evil.example. */
function hostGuard(req: Request, res: Response, next: NextFunction) {
  const host = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '');
  if (!LOCAL_HOSTS.has(host)) {
    res.status(403).json({ error: 'forbidden host' });
    return;
  }
  next();
}

const MAX_NOTE = 5000;
const PUBLIC_DIR = resolve(import.meta.dirname, '..', 'public');
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; " +
  "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/** Positive integer ids only; anything else is treated as not found. */
function parseId(raw: unknown): number | undefined {
  return typeof raw === 'string' && /^[1-9]\d{0,15}$/.test(raw) ? Number(raw) : undefined;
}

function notFound(res: Response) {
  res.status(404).json({ error: 'job not found' });
}

export function createApp(deps: AppDeps): express.Express {
  /** The dashboard link of a tailored CV file. */
  const cvUrl = (file: string) => `/api/cvs/${encodeURIComponent(file)}`;
  /** The newest tailored PDF of each job, by job id (the list is newest first). */
  function newestCvs(): Map<number, string> {
    const byId = new Map<number, string>();
    for (const c of listTailoredCvs(deps.cvDir)) if (!byId.has(c.jobId)) byId.set(c.jobId, c.file);
    return byId;
  }
  /** The dashboard links of a cover letter: its PDF and its text. */
  const letterUrl = (file: string) => `/api/letters/${encodeURIComponent(file)}`;
  /** Send one PDF from `root` (the CV or letters folder), or a JSON 404. `root` keeps the dot-file check to the file name. */
  const sendPdf = (res: Response, root: string, file: string | undefined, missing: string) => {
    if (!file) {
      res.status(404).json({ error: missing });
      return;
    }
    res.sendFile(file, { root, headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store' } }, (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: missing });
    });
  };

  const app = express();
  app.disable('x-powered-by');
  app.use(hostGuard);
  app.use(originGuard);
  // Remember when the extension and Claude last reached us, for the setup checklist.
  app.use((req, _res, next) => {
    if (req.headers.origin?.startsWith('chrome-extension://')) deps.repo.markSeen('extension');
    else if (req.method === 'POST' && req.path === '/mcp') deps.repo.markSeen('claude'); // Legacy key shared by all MCP clients.
    next();
  });
  // The CV upload is a raw PDF body with its own limit; everything else is JSON.
  app.put('/api/cv', express.raw({ type: () => true, limit: CV_PDF_MAX }), (req, res) => {
    const body = req.body as unknown;
    try {
      if (!req.is('application/pdf') || !Buffer.isBuffer(body)) throw new ValidationError('the CV must be a PDF file');
      storeBaseCvPdf(deps.repo, deps.dataDir, body);
    } catch (e) {
      if (!(e instanceof ValidationError)) throw e;
      res.status(400).json({ error: e.message });
      return;
    }
    res.json({ ok: true, pdfAt: deps.repo.getSetupState().cvPdfAt });
  });
  app.use(express.json({ limit: '2mb' }));

  // The dashboard page. Its job text comes from other websites, so scripts may only come from here.
  app.use(express.static(PUBLIC_DIR, {
    setHeaders(res) {
      res.setHeader('Content-Security-Policy', CSP);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-cache');
    },
  }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/jobs', (req, res) => {
    try {
      const { job, created } = deps.repo.upsert(req.body ?? {});
      res.status(created ? 201 : 200).json({ job, created });
    } catch (e) {
      if (e instanceof ValidationError) {
        res.status(400).json({ error: e.message });
        return;
      }
      throw e;
    }
  });

  app.get('/api/jobs', (req, res) => {
    const q = (k: string) => (typeof req.query[k] === 'string' && req.query[k] ? (req.query[k] as string) : undefined);
    const status = q('status');
    const cvs = newestCvs();
    res.json(deps.repo.list({
      status: status && (isStatus(status) || status === 'ghosted') ? status : undefined,
      company: q('company'),
      search: q('search'),
    }).map((j) => ({ ...j, hasCv: cvs.has(j.id) })));
  });

  app.get('/api/jobs/:id', (req, res) => {
    const id = parseId(req.params.id);
    const job = id === undefined ? undefined : deps.repo.get(id);
    if (!job) return notFound(res);
    const cvs = listTailoredCvs(deps.cvDir).filter((c) => c.jobId === job.id).map((c) => ({ file: c.file, at: c.at, url: cvUrl(c.file) }));
    const letters = listCoverLetters(deps.lettersDir).filter((l) => l.jobId === job.id)
      .map((l) => ({ file: l.file, at: l.at, url: letterUrl(l.file), textUrl: `${letterUrl(l.file)}/text` }));
    res.json({ ...job, hasCv: cvs.length > 0, cvs, letters });
  });

  app.post('/api/jobs/:id/status', (req, res) => {
    const id = parseId(req.params.id);
    if (id === undefined || !deps.repo.get(id)) return notFound(res);
    const { status, note } = req.body ?? {};
    if (!isStatus(status)) {
      res.status(400).json({ error: 'unknown status' });
      return;
    }
    if (note !== undefined && (typeof note !== 'string' || note.length > MAX_NOTE)) {
      res.status(400).json({ error: 'note must be text' });
      return;
    }
    try {
      res.json(deps.repo.updateStatus(id, status, note));
    } catch (e) {
      if (e instanceof NotFoundError) return notFound(res);
      throw e;
    }
  });

  app.post('/api/jobs/:id/notes', (req, res) => {
    const id = parseId(req.params.id);
    if (id === undefined || !deps.repo.get(id)) return notFound(res);
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text || text.length > MAX_NOTE) {
      res.status(400).json({ error: 'note must be 1–5000 characters' });
      return;
    }
    try {
      res.status(201).json(deps.repo.addEvent(id, 'note', text));
    } catch (e) {
      if (e instanceof NotFoundError) return notFound(res);
      throw e;
    }
  });

  // The newest tailored CV of a job. The path comes from the folder listing, never from the request.
  app.get('/api/jobs/:id/cv', (req, res) => {
    const id = parseId(req.params.id);
    const job = id === undefined ? undefined : deps.repo.get(id);
    if (!job) return notFound(res);
    sendPdf(res, deps.cvDir, newestCvs().get(job.id), 'no tailored CV for this job yet');
  });

  // One tailored CV by file name: only a name the folder listing has, so nothing outside cvDir can be asked for.
  app.get('/api/cvs/:file', (req, res) => {
    const known = listTailoredCvs(deps.cvDir).find((c) => c.file === req.params.file);
    sendPdf(res, deps.cvDir, known?.file, 'no such CV');
  });

  // Cover letters, like CVs: only names the letters folder listing has.
  const knownLetter = (file: string) => listCoverLetters(deps.lettersDir).find((l) => l.file === file)?.file;
  app.get('/api/letters/:file', (req, res) => {
    sendPdf(res, deps.lettersDir, knownLetter(req.params.file), 'no such cover letter');
  });

  // A cover letter's text (the markdown saved next to its PDF), for the dashboard's Copy text button.
  app.get('/api/letters/:file/text', (req, res) => {
    const file = knownLetter(req.params.file);
    let text: string | undefined;
    if (file) {
      try {
        text = readFileSync(join(deps.lettersDir, file.replace(/\.pdf$/, '.md')), 'utf8');
      } catch { /* the .md is gone: 404 below */ }
    }
    if (text === undefined) {
      res.status(404).json({ error: 'no text for this cover letter' });
      return;
    }
    res.set('Cache-Control', 'no-store').type('text/plain; charset=utf-8').send(text);
  });

  // Search settings: which countries the job-search skill looks in, and whether the user needs a visa in each.
  const settingsBody = () => {
    const selected = new Set(deps.repo.getTargetCountries());
    const visa = deps.repo.getVisaNeeds();
    const off = deps.repo.getSiteCountriesOff();
    return {
      countries: COUNTRIES.map((c) => ({ ...c, selected: selected.has(c.code), needsVisa: visa[c.code] ?? true })),
      limits: deps.repo.getSearchLimits(),
      sites: SITES.map((s) => ({ id: s.id, name: s.name, covers: s.covers, via: s.via, off: off[s.id] })),
    };
  };
  app.get('/api/settings', (_req, res) => {
    res.json(settingsBody());
  });
  app.put('/api/settings', (req, res) => {
    try {
      deps.repo.setTargetCountries(req.body?.countries, req.body?.needsVisa);
    } catch (e) {
      if (e instanceof ValidationError) {
        res.status(400).json({ error: e.message });
        return;
      }
      throw e;
    }
    res.json(settingsBody());
  });

  // How much one job-search run reads and keeps.
  app.put('/api/settings/limits', (req, res) => {
    try {
      deps.repo.setSearchLimits(req.body);
    } catch (e) {
      if (e instanceof ValidationError) {
        res.status(400).json({ error: e.message });
        return;
      }
      throw e;
    }
    res.json(settingsBody());
  });

  // Which of the target countries each job site searches: the boxes the user turned off.
  app.put('/api/settings/sites', (req, res) => {
    try {
      deps.repo.setSiteCountriesOff(req.body?.off);
    } catch (e) {
      if (e instanceof ValidationError) {
        res.status(400).json({ error: e.message });
        return;
      }
      throw e;
    }
    res.json(settingsBody());
  });

  // First-run setup: CV, profile, countries and which connections have been seen.
  const setupBody = () => setupStatus(deps);
  const badRequest = (res: Response, e: unknown) => {
    if (!(e instanceof ValidationError)) throw e;
    res.status(400).json({ error: e.message });
  };
  app.get('/api/setup', (_req, res) => {
    res.json(setupBody());
  });
  app.put('/api/setup', (req, res) => {
    const b = req.body as Record<string, unknown> | null;
    if (b?.done === true) deps.repo.setSetupDone();
    else if (typeof b?.gmailConfirmed === 'boolean') deps.repo.setGmailConfirmed(b.gmailConfirmed);
    else {
      res.status(400).json({ error: 'send { done: true } or { gmailConfirmed: true|false }' });
      return;
    }
    res.json(setupBody());
  });
  app.put('/api/profile', (req, res) => {
    try {
      res.json({ profile: deps.repo.setProfile(req.body, 'user') });
    } catch (e) {
      badRequest(res, e);
    }
  });
  app.delete('/api/profile/fill', (_req, res) => {
    res.json({ profile: deps.repo.clearInferredProfile() });
  });
  app.get('/api/cv', (_req, res) => {
    res.sendFile(CV_PDF_NAME, { root: deps.dataDir, headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store' } }, (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: 'no CV uploaded yet' });
    });
  });
  app.get('/api/cv/text', (_req, res) => {
    res.json({ markdown: deps.repo.getBaseCv() });
  });
  app.put('/api/cv/text', (req, res) => {
    const markdown = (req.body as { markdown?: unknown } | null)?.markdown;
    if (typeof markdown !== 'string' || !markdown.trim()) {
      res.status(400).json({ error: 'markdown must be non-empty text' });
      return;
    }
    deps.repo.setBaseCv(markdown);
    res.json({ ok: true });
  });

  // MCP, stateless: a fresh server + transport per request.
  // The extension's LinkedIn collector: a plan, each results page's cards (answered with the ids to open), each
  // opened job, and how the run ended.
  const linkedinRoute = (fn: (req: Request) => unknown, created = false) => (req: Request, res: Response) => {
    try {
      res.status(created ? 201 : 200).json(fn(req));
    } catch (e) {
      if (e instanceof NotFoundError) res.status(404).json({ error: e.message });
      else badRequest(res, e);
    }
  };
  app.post('/api/linkedin/runs', linkedinRoute(() => deps.linkedin.startRun(), true));
  app.post('/api/linkedin/cards', linkedinRoute((req) => deps.linkedin.storeCards(req.body ?? {})));
  app.post('/api/linkedin/details', linkedinRoute((req) => deps.linkedin.storeDetails(req.body ?? {})));
  app.put('/api/linkedin/runs/:runId', linkedinRoute((req) => {
    deps.linkedin.finishRun({ ...(req.body ?? {}), runId: String(req.params.runId) });
    return { ok: true };
  }));

  app.post('/mcp', async (req, res) => {
    const server = createMcpServer(deps);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  const methodNotAllowed = (_req: Request, res: Response) => {
    res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null });
  };
  app.get('/mcp', methodNotAllowed);
  app.delete('/mcp', methodNotAllowed);

  // A body that is not valid JSON gets a JSON error, not express's HTML page.
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    const e = err as { type?: string; status?: number };
    if (e?.type === 'entity.parse.failed' && !res.headersSent) {
      res.status(400).json({ error: 'request body must be valid JSON' });
      return;
    }
    if (e?.type === 'entity.too.large' && !res.headersSent) {
      res.status(413).json({ error: req.path === '/api/cv' ? 'the PDF must be 5 MB or smaller' : 'request body is too large' });
      return;
    }
    next(err);
  });

  return app;
}
