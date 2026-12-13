import express, { type NextFunction, type Request, type Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { type JobsRepo, NotFoundError, ValidationError } from './jobs.ts';
import { isStatus } from './status.ts';
import { createMcpServer } from './mcp.ts';
import { COUNTRIES } from './countries.ts';

export type AppDeps = { repo: JobsRepo; cvDir: string };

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
  /**
   * Tailored PDFs by job id. Files are named `<id>-<company>-<title>.pdf` (cv.ts), but title and company can
   * change on a later save, so match on the id only and keep the newest file.
   */
  function cvFiles(): Map<number, string> {
    const byId = new Map<number, { name: string; mtime: number }>();
    let names: string[];
    try {
      names = readdirSync(deps.cvDir);
    } catch {
      return new Map();
    }
    for (const name of names) {
      const m = /^([1-9]\d*)(?:-[^/\\]*)?\.pdf$/.exec(name);
      if (!m) continue;
      const id = Number(m[1]);
      let mtime: number;
      try {
        mtime = statSync(resolve(deps.cvDir, name)).mtimeMs;
      } catch {
        continue;
      }
      const prev = byId.get(id);
      if (!prev || mtime > prev.mtime) byId.set(id, { name, mtime });
    }
    return new Map([...byId].map(([id, f]) => [id, f.name]));
  }

  const app = express();
  app.disable('x-powered-by');
  app.use(hostGuard);
  app.use(originGuard);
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
    const cvs = cvFiles();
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
    res.json({ ...job, hasCv: cvFiles().has(job.id) });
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

  // The path comes from the stored job, never from the request.
  app.get('/api/jobs/:id/cv', (req, res) => {
    const id = parseId(req.params.id);
    const job = id === undefined ? undefined : deps.repo.get(id);
    if (!job) return notFound(res);
    const name = cvFiles().get(job.id);
    if (!name) {
      res.status(404).json({ error: 'no tailored CV for this job yet' });
      return;
    }
    // `root` keeps the dot-file check to the file name, so a dot folder above cvs/ does not hide it.
    res.sendFile(name, { root: deps.cvDir, headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store' } }, (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: 'no tailored CV for this job yet' });
    });
  });

  // Search settings: which countries the job-search skill looks in.
  const settingsBody = () => {
    const selected = new Set(deps.repo.getTargetCountries());
    return { countries: COUNTRIES.map((c) => ({ ...c, selected: selected.has(c.code) })) };
  };
  app.get('/api/settings', (_req, res) => {
    res.json(settingsBody());
  });
  app.put('/api/settings', (req, res) => {
    try {
      deps.repo.setTargetCountries(req.body?.countries);
    } catch (e) {
      if (e instanceof ValidationError) {
        res.status(400).json({ error: e.message });
        return;
      }
      throw e;
    }
    res.json(settingsBody());
  });

  // MCP, stateless: a fresh server + transport per request.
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
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const e = err as { type?: string; status?: number };
    if (e?.type === 'entity.parse.failed' && !res.headersSent) {
      res.status(400).json({ error: 'request body must be valid JSON' });
      return;
    }
    next(err);
  });

  return app;
}
