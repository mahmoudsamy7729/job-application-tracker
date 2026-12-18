// LinkedIn jobs collected by the browser extension: it walks the results pages, this decides with plain rules which
// cards are worth opening, and the job search judges the opened ones (no model while browsing).
import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { COUNTRIES } from './countries.ts';
import { type JobsRepo, NotFoundError, type PostedWithin, ValidationError } from './jobs.ts';
import { signals } from './posting.ts';
import { roleIndex } from './roles.ts';

/** LinkedIn's f_TPR value for each "posted within" choice. */
export const POSTED_WITHIN_PARAM: Record<PostedWithin, string> = { day: 'r86400', week: 'r604800', month: 'r2592000' };

export type LinkedinCard = { id: string; title: string; company: string; location: string; posted: string; notes: string };
export type RunPlan = {
  runId: string; postedParam: string; pagesPerTitle: number;
  searches: { country: string; name: string; geoId: number; title: string }[];
};
export type PickContext = {
  keyword: string; yearsExperience: number | null; isTracked: (c: LinkedinCard) => boolean; seen: Set<string>; budget: number;
};
export type SkipReason = 'tracked' | 'seen' | 'applied' | 'level' | 'aggregator' | 'off-title' | 'budget';

/** Re-posters whose cards hide the employer. */
const AGGREGATORS = ['jobgether'];
const ABOVE_8 = /\b(staff|principal|director|head|vp|vice president)\b/i;
const ABOVE_5 = /\blead\b/i;
const KEEP_DAYS = 14;
export const viewUrl = (id: string) => `https://www.linkedin.com/jobs/view/${id}/`;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Which cards of one results page to open, best first, within `budget`; the reason for every other card. */
export function pickToOpen(cards: LinkedinCard[], ctx: PickContext) {
  const skipped: Record<string, SkipReason> = {};
  const words = ctx.keyword.toLowerCase().split(/\s+/).filter(Boolean);
  const score = (title: string) => words.filter(w => new RegExp(String.raw`\b${escape(w)}\b`, 'i').test(title)).length;
  const years = ctx.yearsExperience;
  const kept: { id: string; score: number }[] = [];
  for (const c of cards) {
    const reason: SkipReason | null = ctx.seen.has(c.id) ? 'seen'
      : ctx.isTracked(c) ? 'tracked'
      : /\bapplied\b/i.test(c.notes) ? 'applied'
      : years !== null && ((years < 8 && ABOVE_8.test(c.title)) || (years < 5 && ABOVE_5.test(c.title))) ? 'level'
      : AGGREGATORS.includes(c.company.trim().toLowerCase()) ? 'aggregator'
      : score(c.title) === 0 ? 'off-title'
      : null;
    if (reason) skipped[c.id] = reason;
    else kept.push({ id: c.id, score: score(c.title) });
  }
  kept.sort((a, b) => b.score - a.score);
  const open = kept.slice(0, Math.max(0, ctx.budget)).map(k => k.id);
  for (const k of kept.slice(open.length)) skipped[k.id] = 'budget';
  return { open, skipped };
}

type RunRow = { id: string; started_at: string; finished_at: string | null; state: string; stopped: string | null; opened: string };

export function createLinkedinStore(db: DatabaseSync, repo: JobsRepo, clock: () => Date = () => new Date()) {
  const now = () => clock().toISOString();
  const getRun = (runId: string) => {
    const run = db.prepare('SELECT * FROM linkedin_runs WHERE id = ?').get(runId) as RunRow | undefined;
    if (!run) throw new NotFoundError('unknown LinkedIn collection run');
    return run;
  };
  const tracked = () => {
    const roles = roleIndex(repo.list());
    return (c: LinkedinCard) => !!repo.findByUrl(viewUrl(c.id)) || roles.has(c);
  };
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

  return {
    /** A new collection run: every target country LinkedIn searches × every profile title. Prunes old data. */
    startRun(): RunPlan {
      const titles = repo.getProfile().titles;
      const countries = repo.getSiteCountries().find(s => s.id === 'linkedin')?.countries ?? [];
      if (!titles.length) throw new ValidationError('Fill the job titles in Settings first.');
      if (!countries.length) throw new ValidationError('No target country is on for LinkedIn in Settings.');
      const cutoff = new Date(clock().getTime() - KEEP_DAYS * 86_400_000).toISOString();
      db.prepare('DELETE FROM linkedin_candidates WHERE collected_at < ?').run(cutoff);
      db.prepare('DELETE FROM linkedin_runs WHERE started_at < ?').run(cutoff);
      const runId = randomUUID();
      db.prepare("INSERT INTO linkedin_runs (id, started_at, state) VALUES (?, ?, 'running')").run(runId, now());
      const limits = repo.getSearchLimits();
      const searches = countries.flatMap((code) => {
        const c = COUNTRIES.find(x => x.code === code)!;
        return titles.map(title => ({ country: c.code, name: c.name, geoId: c.geoId, title }));
      });
      return { runId, postedParam: POSTED_WITHIN_PARAM[limits.postedWithin], pagesPerTitle: limits.pagesPerTitle, searches };
    },

    /** Stores one results page's cards and grants the ones to open, within the run's limits. */
    storeCards(input: { runId: string; country: string; title: string; cards: LinkedinCard[] }) {
      const run = getRun(input.runId);
      if (!Array.isArray(input.cards)) throw new ValidationError('cards must be a list');
      const cards = input.cards.map(c => ({
        id: text(c?.id, 20), title: text(c?.title, 300), company: text(c?.company, 200),
        location: text(c?.location, 200), posted: text(c?.posted, 50), notes: text(c?.notes, 300),
      })).filter(c => /^\d{6,12}$/.test(c.id) && c.title && c.company);
      const known = db.prepare('SELECT id FROM linkedin_candidates').all() as { id: string }[];
      const seen = new Set(known.map(k => k.id));
      const opened = JSON.parse(run.opened) as Record<string, number>;
      const limits = repo.getSearchLimits();
      const all = Object.values(opened).reduce((a, b) => a + b, 0);
      const budget = Math.min(limits.openPerCountry - (opened[input.country] ?? 0), limits.openPerRun - all);
      const { open, skipped } = pickToOpen(cards, {
        keyword: String(input.title ?? ''), yearsExperience: repo.getProfile().yearsExperience, isTracked: tracked(), seen, budget,
      });
      const insert = db.prepare(`INSERT OR IGNORE INTO linkedin_candidates
        (id, run_id, country, keyword, title, company, location, posted, notes, skip, collected_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      let stored = 0;
      for (const c of cards) {
        if (seen.has(c.id)) continue;
        seen.add(c.id); // the same card twice on one page
        insert.run(c.id, run.id, String(input.country), String(input.title), c.title, c.company, c.location, c.posted, c.notes,
          skipped[c.id] ?? '', now());
        stored++;
      }
      opened[input.country] = (opened[input.country] ?? 0) + open.length;
      db.prepare('UPDATE linkedin_runs SET opened = ? WHERE id = ?').run(JSON.stringify(opened), run.id);
      return { stored, open };
    },

    /** Stores the job pane of a card this run granted: its header place, whole description and signals. */
    storeDetails(input: { runId: string; id: string; header: string[]; description: string }) {
      getRun(input.runId);
      const row = db.prepare("SELECT id, location FROM linkedin_candidates WHERE id = ? AND run_id = ? AND skip = ''")
        .get(String(input.id), input.runId) as { id: string; location: string } | undefined;
      if (!row) throw new NotFoundError('this job was not granted in this run');
      const description = typeof input.description === 'string' ? input.description.trim() : '';
      if (!description) throw new ValidationError('description is empty');
      const header = Array.isArray(input.header) ? input.header.filter((l): l is string => typeof l === 'string').slice(0, 10) : [];
      const place = header[0]?.split('·')[0]?.trim() || row.location;
      const found = signals(description);
      db.prepare('UPDATE linkedin_candidates SET header = ?, description = ?, signals = ?, location = ?, opened_at = ? WHERE id = ?')
        .run(JSON.stringify(header), description, found, place, now(), row.id);
      return { signals: found };
    },

    /** Marks the run done, or stopped with where and why. */
    finishRun(input: { runId: string; state: 'done' | 'stopped'; stopped?: string }) {
      getRun(input.runId);
      if (input.state !== 'done' && input.state !== 'stopped') throw new ValidationError('state must be done or stopped');
      db.prepare('UPDATE linkedin_runs SET state = ?, stopped = ?, finished_at = ? WHERE id = ?')
        .run(input.state, input.state === 'stopped' ? text(input.stopped, 300) || 'stopped' : null, now(), input.runId);
    },
  };
}

export type LinkedinStore = ReturnType<typeof createLinkedinStore>;
