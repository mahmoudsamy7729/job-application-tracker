import type { DatabaseSync } from 'node:sqlite';
import { displayStatus, type DisplayStatus, type Status } from './status.ts';
import { normalizeUrl } from './url.ts';
import { COUNTRIES, DEFAULT_COUNTRIES, countryCodeOf, knownCodes } from './countries.ts';
import { SITES, siteCovers } from './sites.ts';

/** Per job site, over the target countries: the ones it searches, the ones it has no jobs in, the ones the user turned off. */
export type SiteCountries = { id: string; name: string; countries: string[]; notCovered: string[]; off: string[] };

export type JobInput = {
  title: string;
  company: string;
  url: string;
  description?: string;
  source?: string;
  location?: string;
  /** default true; false = "apply later" (status `saved`) */
  applied?: boolean;
};

export type Job = {
  id: number;
  title: string;
  company: string;
  url: string;
  description: string;
  source: string | null;
  location: string | null;
  status: Status;
  displayStatus: DisplayStatus;
  createdAt: string;
  appliedAt: string | null;
  updatedAt: string;
  lastActivityAt: string;
  /** the most recent timeline event, or null when there is none */
  lastEvent: { at: string; type: EventType; text: string } | null;
  /** Claude's match rating against the CV, or null when not rated yet */
  rating: Rating | null;
};

export const DECISIONS = ['apply', 'tailor', 'skip'] as const;
/** apply = apply with the CV as it is; tailor = tailor the CV first, then apply; skip = not worth applying */
export type Decision = (typeof DECISIONS)[number];
export type Rating = {
  score: number; decision: Decision; summary: string; strengths: string[]; gaps: string[];
  /** what to change in the CV for this job; required when decision is 'tailor' */
  cvTips: string;
  ratedAt: string;
};
export type RatingInput = Omit<Rating, 'ratedAt' | 'cvTips'> & { cvTips?: string };

export type EventType = 'status_change' | 'note' | 'email' | 'cv' | 'cover_letter';
export type JobEvent = { id: number; jobId: number; at: string; type: EventType; text: string };
export type JobFilter = { status?: DisplayStatus; company?: string; search?: string };

export class NotFoundError extends Error {}
export class ValidationError extends Error {}

/** What the job search needs to know about the user. Claude fills most of it from the CV once. */
export type Profile = {
  titles: string[];
  yearsExperience: number | null;
  languages: string[];
  skills: string[];
  livesIn: string;
  filledBy: 'claude' | 'user' | null;
  filledAt: string | null;
};
/** How much one job-search run reads and keeps; the user sets these in Settings. */
export type SearchLimits = {
  savePerCountry: number;
  openPerCountry: number;
  openPerRun: number;
  pagesPerTitle: number;
  postedWithin: PostedWithin;
};
export const POSTED_WITHIN = ['day', 'week', 'month'] as const;
export type PostedWithin = (typeof POSTED_WITHIN)[number];
export const DEFAULT_SEARCH_LIMITS: SearchLimits = { savePerCountry: 10, openPerCountry: 25, openPerRun: 80, pagesPerTitle: 2, postedWithin: 'week' };
/** Allowed range of each number. The top ends keep a run close to how a person browses LinkedIn. */
export const SEARCH_LIMIT_RANGES = {
  savePerCountry: { min: 1, max: 30 },
  openPerCountry: { min: 1, max: 50 },
  openPerRun: { min: 1, max: 150 },
  pagesPerTitle: { min: 1, max: 4 },
} as const;
type NumericLimit = keyof typeof SEARCH_LIMIT_RANGES;
const isLimitValue = (key: NumericLimit, v: unknown): v is number =>
  Number.isInteger(v) && (v as number) >= SEARCH_LIMIT_RANGES[key].min && (v as number) <= SEARCH_LIMIT_RANGES[key].max;

/** Validate a search-limits patch; throws ValidationError. Unknown keys are ignored. */
function parseSearchLimitsPatch(patch: unknown): Partial<SearchLimits> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new ValidationError('limits must be an object');
  const p = patch as Record<string, unknown>;
  const out: Partial<SearchLimits> = {};
  for (const key of Object.keys(SEARCH_LIMIT_RANGES) as NumericLimit[]) {
    if (p[key] === undefined) continue;
    if (!isLimitValue(key, p[key])) {
      const { min, max } = SEARCH_LIMIT_RANGES[key];
      throw new ValidationError(`${key} must be a whole number from ${min} to ${max}`);
    }
    out[key] = p[key];
  }
  if (p.postedWithin !== undefined) {
    if (!POSTED_WITHIN.includes(p.postedWithin as PostedWithin)) throw new ValidationError(`postedWithin must be one of: ${POSTED_WITHIN.join(', ')}`);
    out.postedWithin = p.postedWithin as PostedWithin;
  }
  return out;
}

/** Read stored search limits field by field; a missing or malformed field gets its default. */
function readSearchLimits(stored: unknown): SearchLimits {
  const s = (stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}) as Record<string, unknown>;
  const out: SearchLimits = { ...DEFAULT_SEARCH_LIMITS };
  for (const key of Object.keys(SEARCH_LIMIT_RANGES) as NumericLimit[]) if (isLimitValue(key, s[key])) out[key] = s[key];
  if (POSTED_WITHIN.includes(s.postedWithin as PostedWithin)) out.postedWithin = s.postedWithin as PostedWithin;
  return out;
}

export type Seen = { claude: string | null; extension: string | null; gmail: string | null; gmailConfirmed: boolean };
export type SetupState = { setupDone: boolean; cvTextAt: string | null; cvPdfAt: string | null; seen: Seen };

const emptyProfile = (): Profile => ({
  titles: [], yearsExperience: null, languages: [], skills: [], livesIn: '', filledBy: null, filledAt: null,
});
/** Titles and skills have no upper limit: the user decides how many. */
const LISTS = { titles: { min: 1, max: Infinity }, languages: { min: 0, max: 10 }, skills: { min: 0, max: Infinity } } as const;
const ITEM_MAX = 60;
const SEEN_EVERY_MS = 60_000;

/** Trimmed, non-empty, case-insensitively unique strings; undefined when `x` isn't a list of strings. */
function cleanList(x: unknown): string[] | undefined {
  if (!Array.isArray(x) || !x.every((v) => typeof v === 'string')) return undefined;
  const out: string[] = [];
  for (const v of x as string[]) {
    const t = v.trim();
    if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out;
}

/** Validate the fields of a profile patch; throws ValidationError. Unknown keys are ignored. */
function parseProfilePatch(patch: unknown): Partial<Profile> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new ValidationError('profile must be an object');
  const p = patch as Record<string, unknown>;
  const out: Partial<Profile> = {};
  for (const key of Object.keys(LISTS) as (keyof typeof LISTS)[]) {
    if (p[key] === undefined) continue;
    const list = cleanList(p[key]);
    if (!list) throw new ValidationError(`${key} must be a list of text`);
    const { min, max } = LISTS[key];
    if (list.length < min) throw new ValidationError(`${key} needs at least ${min} item`);
    if (list.length > max) throw new ValidationError(`${key} can have at most ${max} items`);
    if (list.some((v) => v.length > ITEM_MAX)) throw new ValidationError(`${key} items must be ${ITEM_MAX} characters or fewer`);
    out[key] = list;
  }
  if (p.yearsExperience !== undefined) {
    const y = p.yearsExperience;
    if (y !== null && !(Number.isInteger(y) && (y as number) >= 0 && (y as number) <= 50)) {
      throw new ValidationError('yearsExperience must be a whole number from 0 to 50');
    }
    out.yearsExperience = y as number | null;
  }
  if (p.livesIn !== undefined) {
    if (typeof p.livesIn !== 'string' || p.livesIn.trim().length > ITEM_MAX) throw new ValidationError(`livesIn must be text of ${ITEM_MAX} characters or fewer`);
    out.livesIn = p.livesIn.trim();
  }
  return out;
}

/** Read a stored profile field by field, dropping anything malformed. */
function readProfile(stored: unknown): Profile {
  const p = emptyProfile();
  if (!stored || typeof stored !== 'object') return p;
  const s = stored as Record<string, unknown>;
  for (const key of Object.keys(LISTS) as (keyof typeof LISTS)[]) {
    if (Array.isArray(s[key])) p[key] = cleanList((s[key] as unknown[]).filter((v) => typeof v === 'string')) ?? [];
  }
  if (Number.isInteger(s.yearsExperience)) p.yearsExperience = s.yearsExperience as number;
  if (typeof s.livesIn === 'string') p.livesIn = s.livesIn;
  if (s.filledBy === 'claude' || s.filledBy === 'user') p.filledBy = s.filledBy;
  if (typeof s.filledAt === 'string') p.filledAt = s.filledAt;
  return p;
}

const RATING_LIMITS = { summary: 300, item: 200, items: 6, cvTips: 600 } as const;

/** Validate and trim a rating; throws ValidationError. */
function parseRating(input: unknown): Omit<Rating, 'ratedAt'> {
  if (!input || typeof input !== 'object') throw new ValidationError('rating must be an object');
  const r = input as Record<string, unknown>;
  const score = r.score;
  if (!Number.isInteger(score) || (score as number) < 0 || (score as number) > 100) {
    throw new ValidationError('score must be a whole number from 0 to 100');
  }
  if (!DECISIONS.includes(r.decision as Decision)) throw new ValidationError(`decision must be one of ${DECISIONS.join(', ')}`);
  const summary = typeof r.summary === 'string' ? r.summary.trim() : '';
  if (!summary || summary.length > RATING_LIMITS.summary) {
    throw new ValidationError(`summary is required, ${RATING_LIMITS.summary} characters or fewer`);
  }
  const list = (key: 'strengths' | 'gaps') => {
    const l = r[key] === undefined ? [] : cleanList(r[key]);
    if (!l) throw new ValidationError(`${key} must be a list of text`);
    if (l.length > RATING_LIMITS.items || l.some((v) => v.length > RATING_LIMITS.item)) {
      throw new ValidationError(`${key} can have at most ${RATING_LIMITS.items} items of ${RATING_LIMITS.item} characters`);
    }
    return l;
  };
  if (r.cvTips !== undefined && typeof r.cvTips !== 'string') throw new ValidationError('cvTips must be text');
  const cvTips = ((r.cvTips as string | undefined) ?? '').trim();
  if (cvTips.length > RATING_LIMITS.cvTips) throw new ValidationError(`cvTips must be ${RATING_LIMITS.cvTips} characters or fewer`);
  if (r.decision === 'tailor' && !cvTips) throw new ValidationError('cvTips is required when the decision is tailor');
  return { score: score as number, decision: r.decision as Decision, summary, strengths: list('strengths'), gaps: list('gaps'), cvTips };
}

/** Read a stored rating; null when it is missing or malformed. */
function readRating(stored: string | null): Rating | null {
  if (!stored) return null;
  try {
    const r = JSON.parse(stored) as Record<string, unknown>;
    if (typeof r?.ratedAt !== 'string') return null;
    return { ...parseRating(r), ratedAt: r.ratedAt };
  } catch {
    return null;
  }
}

export type JobsRepo = {
  upsert(input: JobInput): { job: Job; created: boolean };
  list(filter?: JobFilter): Job[];
  get(id: number): (Job & { events: JobEvent[] }) | undefined;
  /** The tracked job with this posting link (same normalisation as upsert); throws ValidationError for a bad link. */
  findByUrl(url: string): Job | undefined;
  updateStatus(id: number, status: Status, note?: string): Job;
  addEvent(id: number, type: EventType, text: string): JobEvent;
  /** Store Claude's rating, replacing any earlier one; status and updatedAt stay. Throws NotFoundError / ValidationError. */
  setRating(id: number, input: RatingInput): Job;
  getBaseCv(): string | null;
  setBaseCv(markdown: string): void;
  /** Codes of the countries the job search targets (see countries.ts), in list order. */
  getTargetCountries(): string[];
  /**
   * Replace the target countries, and save any visa answers given ({ code: needs a visa there }); throws
   * ValidationError unless given an array of known codes and, if any, a map of known codes to true/false.
   */
  setTargetCountries(codes: unknown, needsVisa?: unknown): string[];
  /**
   * Whether the user needs a visa (sponsorship) to work in each supported country: their saved answer, else
   * no for the country they live in and yes everywhere else.
   */
  getVisaNeeds(): Record<string, boolean>;
  getProfile(): Profile;
  /** Merge the given fields onto the profile and record who filled it; throws ValidationError. */
  setProfile(patch: unknown, by: 'claude' | 'user'): Profile;
  /** Clear what was inferred from the CV, so Claude fills it again (the visa answers stay with the countries). */
  clearInferredProfile(): Profile;
  getSearchLimits(): SearchLimits;
  /** Merge the given fields onto the search limits; throws ValidationError for a value out of range. */
  setSearchLimits(patch: unknown): SearchLimits;
  /** Per job site (sites.ts), the country codes the user turned off; every site is listed, new things are on. */
  getSiteCountriesOff(): Record<string, string[]>;
  /**
   * Replace the turned-off countries of every site ({ siteId: codes }; a site left out has none off); throws
   * ValidationError for anything but known site ids mapped to lists of known country codes.
   */
  setSiteCountriesOff(off: unknown): Record<string, string[]>;
  /** Per job site, in sites.ts order, how the target countries split (see SiteCountries), in target order. */
  getSiteCountries(): SiteCountries[];
  getSetupState(): SetupState;
  setSetupDone(): void;
  /** Record that Claude, the extension or Gmail (through Claude) was used; written at most once a minute. */
  markSeen(what: 'claude' | 'extension' | 'gmail'): void;
  setGmailConfirmed(value: boolean): void;
  recordCvPdfUpload(): void;
};

type JobRow = {
  id: number; title: string; company: string; url: string; description: string; source: string | null;
  location: string | null; status: Status; created_at: string; applied_at: string | null; updated_at: string;
  rating: string | null;
  last_event_at: string | null; last_event_type: EventType | null; last_event_text: string | null;
};
type EventRow = { id: number; job_id: number; at: string; type: EventType; text: string };

// The last event is the last real activity: saving the user's own CV or cover letter doesn't count, so it
// never moves the ghosted / follow-up clock or the list's "last update".
const SELECT_JOB = `
  SELECT j.*, le.at AS last_event_at, le.type AS last_event_type, le.text AS last_event_text
  FROM jobs j
  LEFT JOIN events le ON le.id = (SELECT e.id FROM events e WHERE e.job_id = j.id AND e.type NOT IN ('cv', 'cover_letter')
    ORDER BY e.at DESC, e.id DESC LIMIT 1)`;

export function createJobsRepo(db: DatabaseSync, clock: () => Date = () => new Date()): JobsRepo {
  const nowIso = () => clock().toISOString();
  /** A stored setting, parsed; undefined when it is missing or not valid JSON. */
  const readSetting = (key: string): unknown => {
    const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    if (!r) return undefined;
    try {
      return JSON.parse(r.value);
    } catch {
      return undefined;
    }
  };
  const writeSetting = (key: string, value: unknown) => {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  };

  function toJob(row: JobRow): Job {
    const base = row.applied_at ?? row.created_at;
    const last = row.last_event_at && row.last_event_at > base ? row.last_event_at : base;
    return {
      id: row.id,
      title: row.title,
      company: row.company,
      url: row.url,
      description: row.description,
      source: row.source,
      location: row.location,
      status: row.status,
      displayStatus: displayStatus(row.status, new Date(last), clock()),
      createdAt: row.created_at,
      appliedAt: row.applied_at,
      updatedAt: row.updated_at,
      lastActivityAt: last,
      lastEvent: row.last_event_at
        ? { at: row.last_event_at, type: row.last_event_type!, text: row.last_event_text! }
        : null,
      rating: readRating(row.rating),
    };
  }

  function row(id: number): JobRow | undefined {
    return db.prepare(`${SELECT_JOB} WHERE j.id = ?`).get(id) as JobRow | undefined;
  }

  function mustGet(id: number): Job {
    const r = row(id);
    if (!r) throw new NotFoundError(`job ${id} not found`);
    return toJob(r);
  }

  function insertEvent(jobId: number, type: EventType, text: string, at: string): JobEvent {
    const res = db.prepare('INSERT INTO events (job_id, at, type, text) VALUES (?, ?, ?, ?)').run(jobId, at, type, text);
    return { id: Number(res.lastInsertRowid), jobId, at, type, text };
  }

  function changeStatus(job: Job, status: Status, note: string | undefined, at: string): void {
    const appliedAt = job.appliedAt ?? (status === 'applied' ? at : null);
    db.prepare('UPDATE jobs SET status = ?, applied_at = ?, updated_at = ? WHERE id = ?').run(status, appliedAt, at, job.id);
    insertEvent(job.id, 'status_change', `${job.status} → ${status}${note ? `: ${note}` : ''}`, at);
  }

  function transaction<T>(fn: () => T): T {
    db.exec('BEGIN');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  /** The saved per-country visa answers. */
  const readVisa = (): Record<string, boolean> => {
    const v = readSetting('country_visa');
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter(([k, x]) => typeof x === 'boolean' && COUNTRIES.some((c) => c.code === k)));
  };

  // The visa question used to be one answer for every country. Give that answer to each country selected
  // then, and drop it from the profile.
  const legacy = readSetting('profile') as Record<string, unknown> | undefined;
  if (legacy && typeof legacy === 'object' && 'needsSponsorship' in legacy) {
    transaction(() => {
      const { needsSponsorship, ...rest } = legacy;
      if (typeof needsSponsorship === 'boolean') {
        const visa = readVisa();
        const selected = readSetting('target_countries');
        for (const code of Array.isArray(selected) ? selected : []) {
          if (typeof code === 'string' && COUNTRIES.some((c) => c.code === code) && visa[code] === undefined) visa[code] = needsSponsorship;
        }
        if (Object.keys(visa).length) writeSetting('country_visa', visa);
      }
      writeSetting('profile', rest);
    });
  }

  // Decide once, when this version first opens the database, whether it is a new install. A later job or CV
  // (e.g. saved with the extension before finishing setup) must not skip the setup wizard.
  if (readSetting('setup_done') === undefined) {
    const old = db.prepare('SELECT 1 FROM base_cv').get() !== undefined || db.prepare('SELECT 1 FROM jobs LIMIT 1').get() !== undefined;
    writeSetting('setup_done', old);
  }

  return {
    upsert(input) {
      const title = input.title?.trim() ?? '';
      const company = input.company?.trim() ?? '';
      if (!title) throw new ValidationError('title is required');
      if (!company) throw new ValidationError('company is required');
      let url: string;
      try {
        url = normalizeUrl(input.url ?? '');
      } catch {
        throw new ValidationError('url must be an http(s) link');
      }
      const applied = input.applied !== false;
      const description = input.description?.trim() ?? '';
      const source = input.source?.trim() || null;
      const location = input.location?.trim() || null;
      const at = nowIso();

      return transaction(() => {
        const existing = db.prepare('SELECT id FROM jobs WHERE url = ?').get(url) as { id: number } | undefined;
        if (!existing) {
          const res = db
            .prepare(`INSERT INTO jobs (title, company, url, description, source, location, status, created_at, applied_at, updated_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(title, company, url, description, source, location, applied ? 'applied' : 'saved', at, applied ? at : null, at);
          return { job: mustGet(Number(res.lastInsertRowid)), created: true };
        }
        db.prepare(`UPDATE jobs SET title = ?, company = ?, description = CASE WHEN ? = '' THEN description ELSE ? END,
                    source = COALESCE(?, source), location = COALESCE(?, location), updated_at = ? WHERE id = ?`)
          .run(title, company, description, description, source, location, at, existing.id);
        const job = mustGet(existing.id);
        if (applied && job.status === 'saved') changeStatus(job, 'applied', undefined, at);
        return { job: mustGet(existing.id), created: false };
      });
    },

    list(filter = {}) {
      const rows = db.prepare(`${SELECT_JOB} ORDER BY j.created_at DESC, j.id DESC`).all() as JobRow[];
      const company = filter.company?.toLowerCase();
      const search = filter.search?.toLowerCase();
      return rows.map(toJob).filter((j) =>
        (!filter.status || j.displayStatus === filter.status) &&
        (!company || j.company.toLowerCase().includes(company)) &&
        (!search || `${j.title}\n${j.company}\n${j.description}`.toLowerCase().includes(search)));
    },

    get(id) {
      const r = row(id);
      if (!r) return undefined;
      const events = (db.prepare('SELECT * FROM events WHERE job_id = ? ORDER BY at, id').all(id) as EventRow[])
        .map((e) => ({ id: e.id, jobId: e.job_id, at: e.at, type: e.type, text: e.text }));
      return { ...toJob(r), events };
    },

    findByUrl(raw) {
      let url: string;
      try {
        url = normalizeUrl(raw ?? '');
      } catch {
        throw new ValidationError('url must be an http(s) link');
      }
      const r = db.prepare(`${SELECT_JOB} WHERE j.url = ?`).get(url) as JobRow | undefined;
      return r ? toJob(r) : undefined;
    },

    updateStatus(id, status, note) {
      return transaction(() => {
        changeStatus(mustGet(id), status, note?.trim() || undefined, nowIso());
        return mustGet(id);
      });
    },

    addEvent(id, type, text) {
      mustGet(id);
      return insertEvent(id, type, text, nowIso());
    },

    setRating(id, input) {
      mustGet(id);
      const rating: Rating = { ...parseRating(input), ratedAt: nowIso() };
      db.prepare('UPDATE jobs SET rating = ? WHERE id = ?').run(JSON.stringify(rating), id);
      return mustGet(id);
    },

    getProfile() {
      return readProfile(readSetting('profile'));
    },

    setProfile(patch, by) {
      const fields = parseProfilePatch(patch);
      const current = readProfile(readSetting('profile'));
      const next: Profile = { ...current, ...fields, filledBy: by, filledAt: nowIso() };
      writeSetting('profile', next);
      return next;
    },

    clearInferredProfile() {
      const next: Profile = emptyProfile();
      writeSetting('profile', next);
      return next;
    },

    getSearchLimits() {
      return readSearchLimits(readSetting('search_limits'));
    },

    setSearchLimits(patch) {
      const next = { ...readSearchLimits(readSetting('search_limits')), ...parseSearchLimitsPatch(patch) };
      writeSetting('search_limits', next);
      return next;
    },

    getSiteCountriesOff() {
      const stored = readSetting('site_countries_off');
      const map = (stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}) as Record<string, unknown>;
      return Object.fromEntries(SITES.map((s) => {
        const v = map[s.id];
        return [s.id, Array.isArray(v) ? knownCodes(v.filter((c): c is string => typeof c === 'string')) : []];
      }));
    },

    setSiteCountriesOff(off) {
      if (!off || typeof off !== 'object' || Array.isArray(off)) throw new ValidationError('off must map site ids to lists of country codes');
      const known = (c: unknown) => typeof c === 'string' && COUNTRIES.some((k) => k.code === c);
      for (const [id, codes] of Object.entries(off)) {
        if (!SITES.some((s) => s.id === id)) throw new ValidationError(`unknown job site: ${id}`);
        if (!Array.isArray(codes) || !codes.every(known)) throw new ValidationError(`${id} must be a list of known country codes`);
      }
      const next = Object.fromEntries(SITES.map((s) => [s.id, knownCodes((off as Record<string, string[]>)[s.id] ?? [])]));
      writeSetting('site_countries_off', next);
      return next;
    },

    getSiteCountries() {
      const targets = this.getTargetCountries();
      const off = this.getSiteCountriesOff();
      return SITES.map((s) => ({
        id: s.id,
        name: s.name,
        countries: targets.filter((c) => siteCovers(s, c) && !off[s.id].includes(c)),
        notCovered: targets.filter((c) => !siteCovers(s, c)),
        off: targets.filter((c) => siteCovers(s, c) && off[s.id].includes(c)),
      }));
    },

    getSetupState() {
      const str = (v: unknown) => (typeof v === 'string' ? v : null);
      const seen = readSetting('seen');
      const s = (seen && typeof seen === 'object' ? seen : {}) as Record<string, unknown>;
      return {
        setupDone: readSetting('setup_done') === true,
        cvTextAt: str(readSetting('base_cv_text_at')),
        cvPdfAt: str(readSetting('base_cv_pdf_at')),
        seen: { claude: str(s.claude), extension: str(s.extension), gmail: str(s.gmail), gmailConfirmed: s.gmailConfirmed === true },
      };
    },

    setSetupDone() {
      writeSetting('setup_done', true);
    },

    markSeen(what) {
      const seen = this.getSetupState().seen;
      const last = seen[what];
      if (last && clock().getTime() - new Date(last).getTime() < SEEN_EVERY_MS) return;
      writeSetting('seen', { ...seen, [what]: nowIso() });
    },

    setGmailConfirmed(value) {
      writeSetting('seen', { ...this.getSetupState().seen, gmailConfirmed: value });
    },

    recordCvPdfUpload() {
      writeSetting('base_cv_pdf_at', nowIso());
    },

    getBaseCv() {
      const r = db.prepare('SELECT markdown FROM base_cv WHERE id = 1').get() as { markdown: string } | undefined;
      return r?.markdown ?? null;
    },

    setBaseCv(markdown) {
      db.prepare('INSERT INTO base_cv (id, markdown) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET markdown = excluded.markdown').run(markdown);
      writeSetting('base_cv_text_at', nowIso());
    },

    getTargetCountries() {
      const r = db.prepare("SELECT value FROM settings WHERE key = 'target_countries'").get() as { value: string } | undefined;
      if (!r) return [...DEFAULT_COUNTRIES];
      let stored: unknown;
      try {
        stored = JSON.parse(r.value);
      } catch {
        return [...DEFAULT_COUNTRIES];
      }
      return Array.isArray(stored) ? knownCodes(stored.filter((c): c is string => typeof c === 'string')) : [...DEFAULT_COUNTRIES];
    },

    setTargetCountries(codes, needsVisa) {
      if (!Array.isArray(codes) || !codes.every((c) => typeof c === 'string')) {
        throw new ValidationError('countries must be a list of country codes');
      }
      const known = (c: string) => COUNTRIES.some((k) => k.code === c);
      const unknown = codes.filter((c) => !known(c));
      if (unknown.length) throw new ValidationError(`unknown country code: ${unknown.join(', ')}`);
      if (needsVisa !== undefined) {
        if (!needsVisa || typeof needsVisa !== 'object' || Array.isArray(needsVisa)) {
          throw new ValidationError('needsVisa must map country codes to true or false');
        }
        const entries = Object.entries(needsVisa);
        const bad = entries.filter(([k, v]) => !known(k) || typeof v !== 'boolean').map(([k]) => k);
        if (bad.length) throw new ValidationError(`needsVisa must map country codes to true or false: ${bad.join(', ')}`);
      }
      const clean = knownCodes(codes);
      transaction(() => {
        writeSetting('target_countries', clean);
        if (needsVisa !== undefined) writeSetting('country_visa', { ...readVisa(), ...(needsVisa as Record<string, boolean>) });
      });
      return clean;
    },

    getVisaNeeds() {
      const saved = readVisa();
      const home = countryCodeOf(readProfile(readSetting('profile')).livesIn);
      return Object.fromEntries(COUNTRIES.map((c) => [c.code, saved[c.code] ?? c.code !== home]));
    },
  };
}
