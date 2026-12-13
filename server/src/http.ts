import express, { type NextFunction, type Request, type Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { type JobsRepo, ValidationError } from './jobs.ts';
import { isStatus } from './status.ts';
import { createMcpServer } from './mcp.ts';

export type AppDeps = { repo: JobsRepo; cvDir: string };

/** Only the extension (chrome-extension://) and clients that send no Origin (Claude, curl) may call us. */
function originGuard(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  if (origin && !origin.startsWith('chrome-extension://')) {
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

export function createApp(deps: AppDeps): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(hostGuard);
  app.use(originGuard);
  app.use(express.json({ limit: '2mb' }));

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
    }));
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
