import express, { type NextFunction, type Request, type Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Job, type JobsRepo, NotFoundError, ValidationError } from './jobs.ts';
import { isStatus } from './status.ts';
import { tailoredCvPath } from './cv.ts';
import { createMcpServer } from './mcp.ts';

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
  const cvPdfPath = (job: Pick<Job, 'id' | 'company' | 'title'>) => tailoredCvPath(deps.cvDir, job).replace(/\.md$/, '.pdf');
  const withCv = <T extends Job>(job: T) => ({ ...job, hasCv: existsSync(cvPdfPath(job)) });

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
    res.json(deps.repo.list({
      status: status && (isStatus(status) || status === 'ghosted') ? status : undefined,
      company: q('company'),
      search: q('search'),
    }).map(withCv));
  });

  app.get('/api/jobs/:id', (req, res) => {
    const id = parseId(req.params.id);
    const job = id === undefined ? undefined : deps.repo.get(id);
    if (!job) return notFound(res);
    res.json(withCv(job));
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
    const pdf = cvPdfPath(job);
    if (!existsSync(pdf)) {
      res.status(404).json({ error: 'no tailored CV for this job yet' });
      return;
    }
    res.sendFile(pdf, { headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store' } }, (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: 'no tailored CV for this job yet' });
    });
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

  return app;
}
