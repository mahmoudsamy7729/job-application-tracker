// LinkedIn jobs collected by the browser extension: it walks the results pages, this decides with plain rules which
// cards are worth opening, and the job search judges the opened ones (no model while browsing).
import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { COUNTRIES } from './countries.ts';
import { type JobsRepo, NotFoundError, type PostedWithin, ValidationError } from './jobs.ts';
import { signals, trimPosting } from './posting.ts';
import { roleIndex, sameRole } from './roles.ts';

/** LinkedIn's f_TPR value for each "posted within" choice. */
export const POSTED_WITHIN_PARAM: Record<PostedWithin, string> = { day: 'r86400', week: 'r604800', month: 'r2592000' };

export type LinkedinCard = { id: string; title: string; company: string; location: string; posted: string; notes: string };
export type RunPlan = {
  runId: string; postedParam: string; pagesPerTitle: number;
  searches: { country: string; name: string; geoId: number; title: string }[];
};
export type PickContext = {
  keyword: string; yearsExperience: number | null; isTracked: (c: LinkedinCard) => boolean; seen: Set<string>; requested: Set<string>; budget: number;
};
export type SkipReason = 'tracked' | 'seen' | 'applied' | 'level' | 'aggregator' | 'off-title' | 'budget';

/** Re-posters whose cards hide the employer. */
const AGGREGATORS = ['jobgether'];
const ABOVE_8 = /\b(staff|principal|director|head|vp|vice president)\b/i;
const ABOVE_5 = /\blead\b/i;
const KEEP_DAYS = 14;
/** At most this many unopened cards per country go to the assistant. */
const UNOPENED_PER_COUNTRY = 40;
/** Skip reasons that belong to one search, not to the job: such a card is judged again under the next title or run. */
const RETRY = new Set(['off-title', 'budget', 'level']);
export const viewUrl = (id: string) => `https://www.linkedin.com/jobs/view/${id}/`;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Which cards of one results page to open, best first, within `budget`; the reason for every other card.
 * Cards the assistant asked for (`requested`) come first. Then the rest by how many keyword words their title has;
 * a title above the user's level comes after all others (a senior role can still fit), and one sharing no keyword
 * word isn't opened unless requested. Tracked, applied and already judged cards are never opened.
 */
export function pickToOpen(cards: LinkedinCard[], ctx: PickContext) {
  const skipped: Record<string, SkipReason> = {};
  const words = ctx.keyword.toLowerCase().split(/\s+/).filter(Boolean);
  const score = (title: string) => words.filter(w => new RegExp(String.raw`\b${escape(w)}\b`, 'i').test(title)).length;
  const years = ctx.yearsExperience;
  const senior = (title: string) => years !== null && ((years < 8 && ABOVE_8.test(title)) || (years < 5 && ABOVE_5.test(title)));
  const kept: { id: string; rank: number; senior: boolean }[] = [];
  for (const c of cards) {
    const asked = ctx.requested.has(c.id);
    const reason: SkipReason | null = ctx.seen.has(c.id) ? 'seen'
      : ctx.isTracked(c) ? 'tracked'
      : /\bapplied\b/i.test(c.notes) ? 'applied'
      : asked ? null
      : AGGREGATORS.includes(c.company.trim().toLowerCase()) ? 'aggregator'
      : score(c.title) === 0 ? 'off-title'
      : null;
    if (reason) skipped[c.id] = reason;
    else if (asked) kept.push({ id: c.id, rank: 1000, senior: false });
    else kept.push({ id: c.id, rank: senior(c.title) ? score(c.title) - 100 : score(c.title), senior: senior(c.title) });
  }
  kept.sort((a, b) => b.rank - a.rank);
  const open = kept.slice(0, Math.max(0, ctx.budget)).map(k => k.id);
  for (const k of kept.slice(open.length)) skipped[k.id] = k.senior ? 'level' : 'budget';
  return { open, skipped };
}

type CandidateRow = {
  id: string; run_id: string; country: string; keyword: string; title: string; company: string; location: string; posted: string;
  notes: string; header: string; description: string; signals: string; skip: string; state: string; collected_at: string; opened_at: string | null;
  requested: number;
};
type RunRow = { id: string; started_at: string; finished_at: string | null; state: string; stopped: string | null; opened: string; countries: number };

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
  const opened = (ref: string) => {
    const c = db.prepare('SELECT * FROM linkedin_candidates WHERE id = ?').get(String(ref)) as CandidateRow | undefined;
    if (!c) throw new NotFoundError('unknown LinkedIn candidate; collect again');
    if (!c.description) throw new ValidationError('this candidate was not opened, so it has no description');
    return c;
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
      db.prepare("INSERT INTO linkedin_runs (id, started_at, state, countries) VALUES (?, ?, 'running', ?)").run(runId, now(), countries.length);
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
      const ids = cards.map(c => c.id);
      const known = new Map((db.prepare(`SELECT * FROM linkedin_candidates WHERE id IN (${ids.map(() => '?').join(',') || "''"})`)
        .all(...ids) as CandidateRow[]).map(r => [r.id, r]));
      // Granted in this run but not read yet (the page was reloaded after a restart): grant again, at no extra cost.
      const again = cards.filter(c => {
        const r = known.get(c.id);
        return r && r.run_id === run.id && r.skip === '' && r.description === '' && r.state === 'new'
          && r.country === String(input.country) && r.keyword === String(input.title);
      }).map(c => c.id);
      // Judged, opened, tracked, applied and aggregator cards are settled, and so is a card this run already picked
      // under another search. Cards left for this search's title, budget or level, and cards an earlier run picked
      // but never read, are judged again.
      const settled = (r: CandidateRow) => r.description !== '' || r.state !== 'new'
        || (r.skip === '' ? r.run_id === run.id : !RETRY.has(r.skip));
      const seen = new Set([...known.values()].filter(settled).map(r => r.id));
      const requested = new Set([...known.values()].filter(r => r.requested === 1).map(r => r.id));
      const opened = JSON.parse(run.opened) as Record<string, number>;
      const limits = repo.getSearchLimits();
      const all = Object.values(opened).reduce((a, b) => a + b, 0);
      // Every country gets its share of openPerRun, so the last ones in the list aren't starved.
      const perCountry = Math.min(limits.openPerCountry, Math.max(1, Math.floor(limits.openPerRun / Math.max(1, run.countries))));
      const budget = Math.min(perCountry - (opened[input.country] ?? 0), limits.openPerRun - all);
      const { open, skipped } = pickToOpen(cards, {
        keyword: String(input.title ?? ''), yearsExperience: repo.getProfile().yearsExperience, isTracked: tracked(), seen, requested, budget,
      });
      const insert = db.prepare(`INSERT INTO linkedin_candidates
        (id, run_id, country, keyword, title, company, location, posted, notes, skip, collected_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      const update = db.prepare('UPDATE linkedin_candidates SET run_id = ?, country = ?, keyword = ?, skip = ?, collected_at = ? WHERE id = ?');
      const at = now(); // one time for the whole page, so its cards keep their order
      let stored = 0;
      const done = new Set<string>(); // the same card twice on one page
      for (const c of cards) {
        if (seen.has(c.id) || done.has(c.id)) continue;
        done.add(c.id);
        const skip = skipped[c.id] ?? '';
        if (known.has(c.id)) update.run(run.id, String(input.country), String(input.title), skip, at, c.id);
        else {
          insert.run(c.id, run.id, String(input.country), String(input.title), c.title, c.company, c.location, c.posted, c.notes, skip, at);
          stored++;
        }
      }
      opened[input.country] = (opened[input.country] ?? 0) + open.length;
      db.prepare('UPDATE linkedin_runs SET opened = ? WHERE id = ?').run(JSON.stringify(opened), run.id);
      return { stored, open: [...again.filter(id => !open.includes(id)), ...open] };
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
      // The pane's "<place> · <n> days ago · <applicants>" line; its position in the header varies.
      const placeLine = header.find(l => /·\s*(Reposted\s+)?\d+\s+\w+\s+ago\b/i.test(l));
      const place = placeLine?.split('·')[0]?.trim() || row.location;
      const found = signals(description);
      db.prepare('UPDATE linkedin_candidates SET header = ?, description = ?, signals = ?, location = ?, opened_at = ?, requested = 0 WHERE id = ?')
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

    /** The opened, undecided candidates not tracked meanwhile, as compact rows, with the last run and why cards weren't opened. */
    list() {
      const last = db.prepare('SELECT * FROM linkedin_runs ORDER BY started_at DESC LIMIT 1').get() as RunRow | undefined;
      const isTracked = tracked();
      const rows = (db.prepare(`SELECT c.* FROM linkedin_candidates c LEFT JOIN linkedin_runs r ON r.id = c.run_id
        WHERE c.state = 'new' AND c.description != '' ORDER BY r.started_at DESC, c.rowid`).all() as CandidateRow[])
        .filter(c => !isTracked(c))
        .map(c => [c.id, c.country, c.title, c.company, c.location, c.posted, c.signals]);
      const notOpened: Record<string, Record<string, number>> = {};
      if (last) {
        const skipped = db.prepare(`SELECT country, CASE WHEN skip = '' THEN 'unread' ELSE skip END AS reason, COUNT(*) AS n
          FROM linkedin_candidates WHERE run_id = ? AND description = '' GROUP BY 1, 2`).all(last.id) as { country: string; reason: string; n: number }[];
        for (const { country, reason, n } of skipped) (notOpened[country] ??= {})[reason] = n;
      }
      // Per country, the newest cards not opened for a reason that may not hold (title, budget, level, never read),
      // for the assistant to request; cards already requested are only counted.
      const unopened: Record<string, { columns: readonly string[]; rows: string[][] }> = {};
      const requested: Record<string, number> = {};
      const waiting = (db.prepare(`SELECT * FROM linkedin_candidates WHERE state = 'new' AND description = ''
        AND skip IN ('', 'off-title', 'budget', 'level') ORDER BY collected_at DESC, rowid`).all() as CandidateRow[])
        .filter(c => !isTracked(c));
      for (const c of waiting) {
        if (c.requested) {
          requested[c.country] = (requested[c.country] ?? 0) + 1;
          continue;
        }
        const box = unopened[c.country] ??= { columns: ['ref', 'title', 'company', 'location', 'why'] as const, rows: [] };
        if (box.rows.length < UNOPENED_PER_COUNTRY) box.rows.push([c.id, c.title, c.company, c.location, c.skip || 'unread']);
      }
      return {
        run: last ? { startedAt: last.started_at, finishedAt: last.finished_at, state: last.state, stopped: last.stopped } : null,
        columns: ['ref', 'country', 'title', 'company', 'location', 'posted', 'signals'] as const,
        rows,
        notOpened,
        unopened,
        requested,
      };
    },

    /** Asks the next collection to open these unopened candidates first (each within its country's share). */
    request(refs: string[]) {
      const update = db.prepare("UPDATE linkedin_candidates SET requested = 1 WHERE id = ? AND state = 'new' AND description = ''");
      let requested = 0;
      for (const ref of refs) requested += Number(update.run(String(ref)).changes);
      return { requested };
    },

    /** An opened candidate to judge: its text trimmed for reading (`full` keeps every line). */
    read(ref: string, full = false) {
      const c = opened(ref);
      const read = full ? { text: c.description, cut: 0 } : trimPosting(c.description);
      return { title: c.title, company: c.company, location: c.location, posted: c.posted, url: viewUrl(c.id), signals: c.signals,
        header: JSON.parse(c.header) as string[], description: read.text,
        ...(read.cut ? { cut: `${read.cut} more characters not shown (full: true shows them); saving keeps the whole text` } : {}) };
    },

    /** Saves an opened candidate as unapplied with its whole description, and the note when the job is new. */
    save(ref: string, note?: string) {
      const c = opened(ref);
      const url = viewUrl(c.id);
      const existing = repo.findByUrl(url) ?? repo.list().find(j => sameRole(j, c));
      db.prepare("UPDATE linkedin_candidates SET state = 'saved' WHERE id = ?").run(c.id);
      if (existing) return { created: false, id: existing.id };
      const result = repo.upsert({ title: c.title, company: c.company, url, location: c.location, description: c.description,
        source: 'linkedin', applied: false });
      if (result.created && note?.trim()) repo.addEvent(result.job.id, 'note', note.trim());
      return { created: result.created, id: result.job.id };
    },

    /** Hides candidates that don't fit, so later runs neither list nor open them again. */
    dismiss(refs: string[]) {
      const update = db.prepare("UPDATE linkedin_candidates SET state = 'dismissed' WHERE id = ? AND state = 'new'");
      let dismissed = 0;
      for (const ref of refs) dismissed += Number(update.run(String(ref)).changes);
      return { dismissed };
    },
  };
}

export type LinkedinStore = ReturnType<typeof createLinkedinStore>;
