import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { COUNTRIES } from './countries.ts';
import { normalizeUrl } from './url.ts';
import type { JobsRepo } from './jobs.ts';
import { signals, trimPosting } from './posting.ts';
import { SITES, siteCovers } from './sites.ts';

export const querySchema = {
  site: z.enum(['linkedin', 'indeed', 'glassdoor', 'bayt', 'ziprecruiter', 'google_jobs', 'hellowork', 'seek'])
    .describe('Google Jobs uses google_jobs. Search each board only in its get_search_settings `sites[].countries`.'),
  country: z.string().trim().length(2).toUpperCase(),
  title: z.string().trim().min(1).max(150),
  limit: z.number().int().min(1).max(100).optional().describe('Default 15.'),
  fetchDescription: z.boolean().optional().describe('Request full postings for a small batch within remaining review limits. Extra requests per result.'),
  postedWithin: z.enum(['day', 'week', 'month']).optional(),
};
type Query = z.infer<z.ZodObject<typeof querySchema>>;
/** What the Python script gets: one board, one country by name, one title. */
export type JobspyInput = { site: Query['site']; country: string; title: string; hours: number; limit: number; fetchDescription: boolean };
const row = z.object({
  title: z.string().trim().min(1), company: z.string().trim().min(1), url: z.string(),
  location: z.string(), description: z.string(), date: z.string(),
  // The employer's own apply link, when the board knows it.
  directUrl: z.string().default(''),
});

// Hiring platforms that boards (Indeed) sometimes list as the company, and where their links name the employer:
// in the subdomain (kyndryl.avature.net) or in the first path segment (jobs.lever.co/acme).
const PLATFORMS: { names: string[]; host: RegExp; from: 'host' | 'path' }[] = [
  { names: ['avature'], host: /^([\w-]+)\.avature\.net$/, from: 'host' },
  { names: ['workday'], host: /^([\w-]+)\.wd\d+\.myworkday(?:jobs|site)\.com$/, from: 'host' },
  { names: ['teamtailor'], host: /^([\w-]+)\.teamtailor\.com$/, from: 'host' },
  { names: ['recruitee'], host: /^([\w-]+)\.recruitee\.com$/, from: 'host' },
  { names: ['bamboohr'], host: /^([\w-]+)\.bamboohr\.com$/, from: 'host' },
  { names: ['personio'], host: /^([\w-]+)\.jobs\.personio\.(?:de|com)$/, from: 'host' },
  { names: ['icims'], host: /^(?:careers-)?([\w-]+)\.icims\.com$/, from: 'host' },
  { names: ['greenhouse'], host: /^(?:job-)?boards(?:\.eu)?\.greenhouse\.io$/, from: 'path' },
  { names: ['lever'], host: /^jobs(?:\.eu)?\.lever\.co$/, from: 'path' },
  { names: ['ashby'], host: /^jobs\.ashbyhq\.com$/, from: 'path' },
  { names: ['smartrecruiters'], host: /^jobs\.smartrecruiters\.com$/, from: 'path' },
  { names: ['workable'], host: /^apply\.workable\.com$/, from: 'path' },
];
const GENERIC_LABELS = new Set(['www', 'jobs', 'careers', 'apply']);

/** The employer, when the board gave the hiring platform's name instead: from the platform link's subdomain or
 * path, spelled as the description spells it ("Kyndryl"), else in title case ("acme-corp" → "Acme Corp"). */
export function employerName(company: string, directUrl: string, description: string) {
  const name = company.trim().toLowerCase().replace(/[\s,.]+(inc|ltd|llc|gmbh)?\.?$/, '');
  let url: URL;
  try { url = new URL(directUrl); } catch { return company; }
  const host = url.hostname.toLowerCase();
  for (const p of PLATFORMS) {
    if (!p.names.includes(name)) continue;
    const match = p.host.exec(host);
    if (!match) continue;
    const slug = decodeURIComponent((p.from === 'host' ? match[1] : url.pathname.split('/')[1]) ?? '').toLowerCase();
    const words = slug.split(/[-_]+/).filter(Boolean);
    if (!words.length || GENERIC_LABELS.has(slug)) return company;
    const escaped = words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const spelled = new RegExp(String.raw`\b${escaped.join(String.raw`[\s-]?`)}\b`, 'i').exec(description)?.[0];
    return spelled ?? words.map(w => w[0]!.toUpperCase() + w.slice(1)).join(' ');
  }
  return company;
}
type Candidate = z.infer<typeof row> & { source: string; ref: string; signals: string; country: string };
// Short refs keep cards small. The prefix changes on each server start, so a ref from before a restart is unknown, never another job.
const REF_TAG = String.fromCharCode(97 + randomInt(26), 97 + randomInt(26));
let nextRef = 1;
export const REF = /^[a-z]{2}\d+$/;
export const CARD_COLUMNS = ['ref', 'title', 'company', 'location', 'date', 'signals'] as const;
type Batch = { expires: number; jobs: Candidate[]; warning: string; fetched: number };
// MCP creates a fresh transport per request, but shares the repository.
const caches = new WeakMap<JobsRepo, Map<string, Batch>>();
const root = resolve(import.meta.dirname, '../..');
// Below the 60 s tool timeout some MCP clients (Codex) use, so the client never gives up first.
const TIMEOUT_MS = 50_000;
// Paged boards wait between result pages: [jobs per page, longest wait in seconds] in JobSpy 1.5.
const PAGED: Partial<Record<Query['site'], [number, number]>> = {
  linkedin: [10, 7], ziprecruiter: [20, 7], bayt: [30, 5], hellowork: [30, 5],
};
/** The most results one call may ask for, so the waits between pages take at most 25 s of the timeout. */
export function maxPerCall(site: Query['site']) {
  const paged = PAGED[site];
  return paged ? Math.min(100, paged[0] * (1 + Math.floor(25 / paged[1]))) : 100;
}

/** Why the JobSpy process failed, in words the assistant can pass on. */
export function jobspyFailure(error: unknown) {
  const e = error as NodeJS.ErrnoException & { killed?: boolean; stderr?: string };
  if (e.code === 'ENOENT') return Error('Install JobSpy first (see README).');
  if (e.killed) return Error(`JobSpy timed out after ${TIMEOUT_MS / 1000} s. Ask for fewer results or try again later.`);
  if (error instanceof SyntaxError) return Error('JobSpy returned unreadable output.');
  const last = String(e.stderr ?? '').trim().split(/\r?\n/).at(-1)?.trim();
  return Error(last ? `JobSpy failed: ${last.length > 300 ? last.slice(0, 300) + '…' : last}` : 'JobSpy failed. Check the Python environment.');
}

async function run(input: JobspyInput): Promise<unknown> {
  const python = resolve(root, '.venv-jobspy', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  try {
    const { stdout } = await promisify(execFile)(python,
      ['-I', '-X', 'utf8', resolve(root, 'scripts/jobspy_search.py'), JSON.stringify(input)],
      { windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 });
    return JSON.parse(stdout);
  } catch (error) {
    throw jobspyFailure(error);
  }
}

function cacheFor(repo: JobsRepo) {
  const cache = caches.get(repo) ?? new Map<string, Batch>();
  caches.set(repo, cache);
  for (const [key, batch] of cache) if (batch.expires <= Date.now()) cache.delete(key);
  return cache;
}
type Role = { company: string; title: string; location?: string | null };
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const pair = (j: Role) => JSON.stringify([norm(j.company), norm(j.title)]);
// A country or "remote" alone says nothing about which office, so it matches any place.
const VAGUE = new Set(['', 'remote', 'hybrid', ...COUNTRIES.map(c => norm(c.name))]);
/** The first part of a location ("berlin" in "Berlin, BE, DE"), or '' when it names no place. */
const place = (j: Role) => {
  const first = norm((j.location ?? '').split(',')[0]!);
  return VAGUE.has(first) ? '' : first;
};
/** Same company and title in the same place. A big company posts the same title in several cities. */
const sameRole = (a: Role, b: Role) => pair(a) === pair(b) && (!place(a) || !place(b) || place(a) === place(b));
/** Roles grouped by company and title, to look up with sameRole. */
function roleIndex(roles: Role[] = []) {
  const index = new Map<string, Role[]>();
  const has = (job: Role) => !!index.get(pair(job))?.some(r => sameRole(r, job));
  const add = (job: Role) => { index.set(pair(job), [...(index.get(pair(job)) ?? []), job]); };
  roles.forEach(add);
  return { has, add };
}

export async function searchJobspy(repo: JobsRepo, q: Query, fetchRows: (input: JobspyInput) => Promise<unknown> = run) {
  const country = COUNTRIES.find(c => c.code === q.country);
  if (!country || !repo.getTargetCountries().includes(q.country)) throw Error('Select this target country first.');
  if (repo.getSiteCountriesOff()[q.site]?.includes(q.country)) throw Error('Source disabled for this country.');
  const board = SITES.find(s => s.id === q.site)!;
  if (!siteCovers(board, q.country)) throw Error(`${board.name} has no jobs in ${country.name} through JobSpy.`);
  const limits = repo.getSearchLimits();
  const hours = { day: 24, week: 168, month: 720 }[q.postedWithin ?? limits.postedWithin];
  const fetchDescription = q.fetchDescription ?? false;
  const limit = Math.min(q.limit ?? 15, limits.pagesPerTitle * 25,
    fetchDescription ? Math.min(10, limits.openPerCountry, limits.openPerRun) : maxPerCall(q.site));
  const input: JobspyInput = { site: q.site, country: country.name, title: q.title, hours, limit, fetchDescription };
  const key = JSON.stringify(input);
  const cache = cacheFor(repo);
  let batch = cache.get(key);
  const cached = !!batch;
  if (!batch) {
    const response = z.object({ jobs: z.array(z.unknown()), warning: z.string().default('') }).parse(await fetchRows(input));
    const jobs: Candidate[] = [];
    for (const raw of response.jobs) {
      const parsed = row.safeParse(raw);
      if (!parsed.success) continue;
      let url: string;
      try { url = normalizeUrl(parsed.data.url); } catch { continue; }
      const company = employerName(parsed.data.company, parsed.data.directUrl, parsed.data.description);
      jobs.push({ ...parsed.data, company, url, source: q.site, ref: REF_TAG + nextRef++, signals: signals(parsed.data.description), country: country.name });
      if (jobs.length >= limit) break;
    }
    const fetched = response.jobs.length;
    const short = q.site === 'linkedin' && fetched < limit;
    const warning = [response.warning, short ? `LinkedIn returned ${fetched} of ${limit} requested before filtering. Results may be incomplete.` : ''].filter(Boolean).join(' ');
    batch = { jobs, fetched, warning, expires: Date.now() + 15 * 60_000 };
    if (jobs.length) {
      if (cache.size >= 40) cache.delete(cache.keys().next().value!);
      // Keep references usable, but don't replay partial results on the next search.
      cache.set(warning ? randomUUID() : key, batch);
    }
  }
  const tracked = repo.list();
  const urls = new Set(tracked.map(j => j.url));
  const trackedRoles = roleIndex(tracked);
  const cutoff = new Date(Date.now() - hours * 3600000).toISOString().slice(0, 10);
  const results: Candidate[] = [];
  const counts = { limit, fetched: batch.fetched, invalid: batch.fetched - batch.jobs.length,
    outdated: 0, tracked: 0, duplicates: 0, returned: 0 };
  const seenUrls = new Set<string>();
  const seenRoles = roleIndex();
  for (const job of batch.jobs) {
    if (job.date && job.date < cutoff) { counts.outdated++; continue; }
    if (urls.has(job.url) || trackedRoles.has(job)) { counts.tracked++; continue; }
    if (seenUrls.has(job.url) || seenRoles.has(job)) { counts.duplicates++; continue; }
    seenUrls.add(job.url);
    seenRoles.add(job);
    results.push(job);
  }
  // Some boards return sponsored and loosely related titles. Keep synonyms visible.
  const words = q.title.toLowerCase().split(/\s+/);
  const score = (title: string) => words.filter(w => title.toLowerCase().includes(w)).length;
  results.sort((a, b) => score(b.title) - score(a.title));
  counts.returned = results.length;
  // One row per card under `columns`: repeating the keys on every card would double its size.
  const rows = results.map(j => [j.ref, j.title, j.company, shortPlace(j), j.date, j.signals]);
  return JSON.stringify({ ...(cached ? { cached } : {}), ...(batch.warning ? { warning: batch.warning } : {}), counts, columns: CARD_COLUMNS, rows });
}

/** The card's location without the country the search was for: "Berlin, BE" instead of "Berlin, BE, Germany". */
function shortPlace(j: Candidate) {
  return j.location.replace(new RegExp(String.raw`,\s*${j.country.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), '');
}

function findCandidate(repo: JobsRepo, ref: string) {
  for (const batch of cacheFor(repo).values()) {
    const job = batch.jobs.find(j => j.ref === ref);
    if (job) return job;
  }
  throw Error('Unknown or expired JobSpy reference. Search again.');
}

/** A cached posting to judge: its text trimmed for reading (`full` keeps every line), with the card's signals. */
export function readJobspyCandidate(repo: JobsRepo, ref: string, full = false) {
  const { title, company, location, date, url, signals, description } = findCandidate(repo, ref);
  const read = full ? { text: description, cut: 0 } : trimPosting(description);
  return { title, company, location, date, url, signals, description: read.text,
    ...(read.cut ? { cut: `${read.cut} more characters not shown (full: true shows them); saving keeps the whole text` } : {}) };
}

/** Saves a cached posting as unapplied with its whole description, and the note when the job is new. */
export function saveJobspyCandidate(repo: JobsRepo, ref: string, note?: string) {
  const job = findCandidate(repo, ref);
  if (!job.description.trim()) throw Error('Missing description. Verify the full posting and use save_job.');
  const existing = repo.findByUrl(job.url) ?? repo.list().find(j => sameRole(j, job));
  if (existing) return { created: false, id: existing.id };
  const { title, company, url, location, description, source } = job;
  const result = repo.upsert({ title, company, url, location, description, source, applied: false });
  if (result.created && note?.trim()) repo.addEvent(result.job.id, 'note', note.trim());
  return { created: result.created, id: result.job.id };
}
