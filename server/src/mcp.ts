import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AppDeps } from './http.ts';
import type { Job } from './jobs.ts';
import { matchJobsForEmail } from './match.ts';
import { saveTailoredCv } from './cv.ts';
import { STATUSES } from './status.ts';
import { COUNTRIES } from './countries.ts';

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

const ok = (value: unknown): ToolResult => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
});
const fail = (e: unknown): ToolResult => ({
  content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }],
  isError: true,
});
const guard = <A>(fn: (args: A) => unknown | Promise<unknown>) => async (args: A): Promise<ToolResult> => {
  try {
    return ok(await fn(args));
  } catch (e) {
    return fail(e);
  }
};
const summary = ({ description: _d, ...rest }: Job) => rest;

export function createMcpServer({ repo, cvDir }: AppDeps): McpServer {
  const server = new McpServer({ name: 'my-tracker', version: '0.1.0' });
  const id = z.number().int().positive().describe('Job id from list_jobs');

  server.registerTool('list_jobs', {
    description: 'List tracked job applications (without descriptions). Filter by status (saved, applied, assessment, interview, offer, rejected, withdrawn, or ghosted = applied with no news for 21+ days), company, or free-text search.',
    inputSchema: {
      status: z.enum([...STATUSES, 'ghosted']).optional(),
      company: z.string().optional(),
      search: z.string().optional(),
    },
  }, guard((args) => repo.list(args).map(summary)));

  server.registerTool('get_job', {
    description: 'Get one job with its full description and its history of status changes, notes, emails and CVs.',
    inputSchema: { id },
  }, guard(({ id }) => {
    const job = repo.get(id);
    if (!job) throw new Error(`job ${id} not found`);
    return job;
  }));

  server.registerTool('update_status', {
    description: "Change a job's status, e.g. after reading an email about it. Put the email subject and date in note. Use 'applied' when the user says they applied to a saved job.",
    inputSchema: { id, status: z.enum(STATUSES), note: z.string().optional() },
  }, guard(({ id, status, note }) => repo.updateStatus(id, status, note)));

  server.registerTool('add_note', {
    description: 'Add a note to a job history, e.g. an interview date, a contact person, or an email that does not change the status.',
    inputSchema: { id, text: z.string().min(1) },
  }, guard(({ id, text }) => repo.addEvent(id, 'note', text)));

  server.registerTool('find_jobs_for_email', {
    description: 'Find which tracked jobs an email is about, from its sender (e.g. "Acme Recruiting <no-reply@greenhouse.io>") and subject. Returns candidates, most recently updated first.',
    inputSchema: { sender: z.string(), subject: z.string() },
  }, guard(({ sender, subject }) => matchJobsForEmail(repo.list(), sender, subject).map(summary)));

  server.registerTool('save_job', {
    description: "Save a job posting the user has not applied to yet, as status 'saved' (apply later). Use it for jobs you found for the user, e.g. in a job search. Give the full description text. If the link is already tracked, nothing is changed and created is false. Returns whether it was new and the job (without description).",
    inputSchema: {
      title: z.string().min(1),
      company: z.string().min(1),
      url: z.string().min(1).describe('Link to the posting, e.g. https://www.linkedin.com/jobs/view/<id>/'),
      description: z.string().optional(),
      location: z.string().optional(),
      source: z.string().optional().describe("Where it was found, e.g. 'linkedin'"),
      applied: z.boolean().optional().describe('true only if the user already applied; default false'),
    },
  }, guard((args) => {
    // A tracked job keeps what it has: its posting may be gone from the web, and CVs are written from it.
    const existing = repo.findByUrl(args.url);
    if (existing) return { created: false, job: summary(existing) };
    const { job, created } = repo.upsert({ ...args, applied: args.applied ?? false });
    return { created, job: summary(job) };
  }));

  server.registerTool('get_search_settings', {
    description: "Get the countries the user wants to find jobs in (chosen in the dashboard's Search settings), each with its LinkedIn geoId for search links like https://www.linkedin.com/jobs/search/?keywords=AI%20Engineer&geoId=<geoId>&f_TPR=r604800&sortBy=DD. `available` lists every supported country with its geoId, for when the user names other countries for one search.",
    inputSchema: {},
  }, guard(() => {
    const selected = new Set(repo.getTargetCountries());
    const countries = COUNTRIES.filter((c) => selected.has(c.code));
    const available = [...COUNTRIES];
    return countries.length
      ? { countries, available }
      : { countries, available, note: 'No target countries are selected. Ask the user to pick them in the dashboard: Settings → Search settings (http://127.0.0.1:4177/#/settings).' };
  }));

  server.registerTool('get_base_cv', {
    description: "Get the user's base CV (markdown) that tailored CVs are made from.",
    inputSchema: {},
  }, guard(() => repo.getBaseCv() ?? 'No base CV saved yet. Ask the user for it and call set_base_cv.'));

  server.registerTool('set_base_cv', {
    description: "Save the user's base CV as markdown (replaces the previous one).",
    inputSchema: { markdown: z.string().min(1) },
  }, guard(({ markdown }) => {
    repo.setBaseCv(markdown);
    return 'saved';
  }));

  server.registerTool('save_tailored_cv', {
    description: 'Save a CV tailored to this job: the full CV in markdown, based on get_base_cv. Keep every fact true; reorder, reword and emphasise to match the job description. Produces a PDF; returns its path to give the user.',
    inputSchema: { id, markdown: z.string().min(1) },
  }, guard(({ id, markdown }) => saveTailoredCv(repo, cvDir, id, markdown)));

  return server;
}
