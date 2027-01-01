// Page logic with no DOM: filtering, sorting, counting and wording. Unit-tested in test/view.test.ts.

/** @typedef {'saved'|'applied'|'assessment'|'interview'|'offer'|'rejected'|'withdrawn'} Status */
/** @typedef {Status | 'ghosted'} DisplayStatus */
/** @typedef {'status_change'|'note'|'email'|'cv'|'cover_letter'} EventType */
/** @typedef {{ at: string, type: EventType, text: string }} EventLike */
/** @typedef {{ id: number, jobId: number } & EventLike} JobEvent */
/**
 * @typedef {{
 *   id: number, title: string, company: string, url: string, description: string,
 *   source: string | null, location: string | null, status: Status, displayStatus: DisplayStatus,
 *   createdAt: string, appliedAt: string | null, updatedAt: string, lastActivityAt: string,
 *   lastEvent: EventLike | null, hasCv: boolean, rating: Rating | null
 * }} Job
 */
/** @typedef {'apply'|'tailor'|'skip'} Decision */
/**
 * @typedef {{
 *   score: number, decision: Decision, summary: string, strengths: string[], gaps: string[], cvTips: string, ratedAt: string
 * }} Rating
 */
/** @typedef {{ title: string, detail: string, tone: string }} Summary */

/** @type {DisplayStatus[]} */
export const STATUS_ORDER = ['saved', 'applied', 'assessment', 'interview', 'offer', 'rejected', 'withdrawn', 'ghosted'];

/** Statuses a person can pick (ghosted is computed, never chosen). */
/** @type {Status[]} */
export const PICKABLE = ['saved', 'applied', 'assessment', 'interview', 'offer', 'rejected', 'withdrawn'];

/** @param {string} s */
export function statusLabel(s) {
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}

/**
 * @param {Job[]} jobs
 * @returns {Record<DisplayStatus | 'all', number>}
 */
export function countByStatus(jobs) {
  /** @type {Record<string, number>} */
  const counts = { all: jobs.length };
  for (const s of STATUS_ORDER) counts[s] = 0;
  for (const j of jobs) counts[j.displayStatus] = (counts[j.displayStatus] ?? 0) + 1;
  return /** @type {Record<DisplayStatus | 'all', number>} */ (counts);
}

/**
 * @template {Job} T
 * @param {T[]} jobs
 * @param {{ status: DisplayStatus | 'all', search: string }} f
 * @returns {T[]}
 */
export function filterJobs(jobs, f) {
  const q = f.search.trim().toLowerCase();
  return jobs.filter((j) =>
    (f.status === 'all' || j.displayStatus === f.status) &&
    (!q || [j.title, j.company, j.location ?? '', j.description].join('\n').toLowerCase().includes(q)));
}

/**
 * @template {Job} T
 * @param {T[]} jobs
 * @param {'newest' | 'oldest' | 'updated' | 'match'} mode
 * @returns {T[]}
 */
export function sortJobs(jobs, mode) {
  /** @type {(j: Job) => string} */
  const key = mode === 'updated' ? (j) => j.lastActivityAt : (j) => j.createdAt;
  const dir = mode === 'oldest' ? 1 : -1;
  /** @param {Job} a @param {Job} b */
  const byDate = (a, b) => (key(a) < key(b) ? -dir : key(a) > key(b) ? dir : b.id - a.id);
  // Best match: highest score first, unrated jobs last, newest first within the same score.
  /** @param {Job} a @param {Job} b */
  const byMatch = (a, b) => (b.rating?.score ?? -1) - (a.rating?.score ?? -1) || byDate(a, b);
  return [...jobs].sort(mode === 'match' ? byMatch : byDate);
}

/**
 * Colour band of a match score: 75+ good, 50–74 fair, under 50 poor.
 * @param {number} score
 * @returns {'good' | 'fair' | 'poor'}
 */
export function matchBand(score) {
  return score >= 75 ? 'good' : score >= 50 ? 'fair' : 'poor';
}

/** @type {Record<Decision, string>} */
const DECISION_LABELS = { apply: 'Apply', tailor: 'Tailor CV, then apply', skip: 'Skip' };

/** @param {Decision} d */
export function decisionLabel(d) {
  return DECISION_LABELS[d] ?? d;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** @param {string} iso */
export function formatDate(iso) {
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/**
 * @param {string} iso
 * @param {Date} [now]
 */
export function relativeTime(iso, now = new Date()) {
  const diff = now.getTime() - new Date(iso).getTime();
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  if (hours < 48) return 'yesterday';
  const days = Math.floor(hours / 24);
  if (days <= 30) return `${days} days ago`;
  return formatDate(iso);
}

/**
 * @param {EventLike} e
 * @returns {Summary}
 */
export function eventSummary(e) {
  switch (e.type) {
    case 'status_change': {
      const m = /^(\w+) → (\w+)(?:: ([\s\S]*))?$/.exec(e.text);
      if (!m) return { title: 'Status changed', detail: e.text, tone: 'status' };
      const [, from, to, note] = m;
      return { title: `Moved to ${statusLabel(to)}`, detail: note || `${statusLabel(from)} → ${statusLabel(to)}`, tone: to };
    }
    case 'note':
      return { title: 'Note', detail: e.text, tone: 'note' };
    case 'email':
      return { title: e.text, detail: 'From email', tone: 'email' };
    case 'cv':
      return { title: 'Tailored CV saved', detail: e.text, tone: 'cv' };
    case 'cover_letter':
      return { title: 'Cover letter saved', detail: e.text, tone: 'cv' };
    default:
      return { title: e.text, detail: '', tone: 'note' };
  }
}

/**
 * The "Last update" column.
 * @param {Job} j
 * @returns {{ text: string, at: string }}
 */
export function lastUpdate(j) {
  if (j.lastEvent) {
    const s = eventSummary(j.lastEvent);
    return { text: j.lastEvent.type === 'note' ? `Note: ${s.detail}` : s.title, at: j.lastEvent.at };
  }
  return { text: j.status === 'saved' ? 'Saved for later' : 'Applied', at: j.lastActivityAt };
}

/**
 * Newest first, ending with how the job was added (that is not stored as an event).
 * @param {Job & { events: JobEvent[] }} j
 * @returns {(Summary & { at: string })[]}
 */
export function timeline(j) {
  const items = [...j.events]
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.id - a.id))
    .map((e) => ({ ...eventSummary(e), at: e.at }));
  const addedApplied = j.appliedAt !== null && j.appliedAt === j.createdAt;
  items.push({
    title: addedApplied ? 'Added as applied' : 'Saved for later',
    detail: j.source ? `From ${j.source}` : '',
    tone: addedApplied ? 'applied' : 'saved',
    at: j.createdAt,
  });
  return items;
}

/** @typedef {{ claude: string | null, extension: string | null, gmail: string | null, gmailConfirmed: boolean }} Seen */

/**
 * How a connection looks on the setup checklist.
 * @param {'claude'|'extension'|'gmail'} kind
 * @param {Seen} seen
 * @param {Date} [now]
 * @returns {{ tone: 'ok'|'wait', label: string }}
 */
export function connectionStatus(kind, seen, now = new Date()) {
  const at = seen[kind];
  if (at) return { tone: 'ok', label: kind === 'gmail' ? `Used by your assistant ${relativeTime(at, now)}` : `Connected · used ${relativeTime(at, now)}` };
  if (kind === 'gmail' && seen.gmailConfirmed) return { tone: 'ok', label: 'You connected it' };
  return { tone: 'wait', label: 'Not yet' };
}

/**
 * Trimmed, non-empty, case-insensitively unique items, at most `max` (no limit when it is left out).
 * @param {string[]} items @param {number} [max]
 */
export function cleanList(items, max) {
  /** @type {string[]} */
  const out = [];
  for (const raw of items) {
    const t = raw.trim();
    if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out.slice(0, max);
}

/** Other names people search for, lower case. */
const COUNTRY_ALIASES = /** @type {Record<string, string[]>} */ ({
  NL: ['holland'], GB: ['uk', 'great britain', 'britain', 'england'], AE: ['uae', 'emirates'], US: ['usa', 'us', 'america'], SA: ['ksa'],
});

/**
 * The countries that match a search, best first: the code or a short name, then names that start with it,
 * then names with a word that starts with it, then names that contain it. An empty search keeps the list.
 * @template {{ code: string, name: string }} C
 * @param {C[]} countries @param {string} query @returns {C[]}
 */
export function searchCountries(countries, query) {
  const q = query.trim().toLowerCase();
  if (!q) return [...countries];
  /** @param {C} c */
  const rank = (c) => {
    const name = c.name.toLowerCase();
    if (c.code.toLowerCase() === q || (COUNTRY_ALIASES[c.code] ?? []).includes(q)) return 0;
    if (name.startsWith(q)) return 1;
    if (name.split(/\s+/).some((w) => w.startsWith(q)) || (COUNTRY_ALIASES[c.code] ?? []).some((a) => a.startsWith(q))) return 2;
    return name.includes(q) ? 3 : -1;
  };
  return countries.map((c, i) => ({ c, i, r: rank(c) })).filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.c);
}

/**
 * The Countries per site grid: one column per target country, one row per job site; a cell is covered when the
 * site has jobs there, and on when it is covered and not turned off. `via` (browser or jobspy) groups the rows.
 * @param {{ id: string, name: string, covers: 'all' | string[], via?: 'browser' | 'jobspy', off: string[] }[]} sites
 * @param {{ code: string, name: string, selected: boolean }[]} countries
 */
export function siteGrid(sites, countries) {
  const columns = countries.filter((c) => c.selected).map((c) => ({ code: c.code, name: c.name }));
  const rows = sites.map((s) => ({
    id: s.id,
    name: s.name,
    via: s.via ?? 'browser',
    cells: columns.map(({ code }) => {
      const covered = s.covers === 'all' || s.covers.includes(code);
      return { code, covered, on: covered && !s.off.includes(code) };
    }),
  }));
  return { columns, rows };
}

/**
 * The profile fields the person actually changed, so a save never overwrites what Claude filled with values
 * the form only happened to show.
 * @template {Record<string, unknown>} P
 * @param {P} loaded @param {P} edited
 * @returns {Partial<P>}
 */
export function profilePatch(loaded, edited) {
  /** @type {Partial<P>} */
  const out = {};
  for (const key of /** @type {(keyof P)[]} */ (Object.keys(edited))) {
    if (JSON.stringify(edited[key]) !== JSON.stringify(loaded[key])) out[key] = edited[key];
  }
  return out;
}
