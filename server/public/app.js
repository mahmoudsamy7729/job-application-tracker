// MY-Tracker dashboard. Job text comes from other websites, so it only ever reaches the page
// through text nodes and attribute setters (see `h`), never as HTML.
import {
  STATUS_ORDER, PICKABLE, statusLabel, countByStatus, filterJobs, sortJobs, relativeTime, formatDate,
  lastUpdate, timeline, connectionStatus, cleanList, profilePatch, searchCountries, matchBand, decisionLabel,
  siteGrid,
} from './view.js';

/** @typedef {import('./view.js').Job} Job */
/** @typedef {import('./view.js').JobEvent} JobEvent */
/** @typedef {{ file: string, at: string, url: string }} CvFile */

const app = /** @type {HTMLElement} */ (document.getElementById('app'));
const toastEl = /** @type {HTMLElement} */ (document.getElementById('toast'));
const serverEl = /** @type {HTMLElement} */ (document.getElementById('server-status'));
const settingsLink = /** @type {HTMLElement} */ (document.getElementById('settings-link'));
const cvLink = /** @type {HTMLElement} */ (document.getElementById('cv-link'));

/** Cards on the overview, in the Figma order (withdrawn stays in the filter menu only). */
const CARD_STATUSES = ['all', 'saved', 'applied', 'assessment', 'interview', 'offer', 'rejected', 'ghosted'];

const state = {
  /** @type {Job[]} */ jobs: [],
  /** @type {string} */ status: 'all',
  search: '',
  /** @type {'newest'|'oldest'|'updated'|'match'} */ sort: 'newest',
};

// ---------- DOM helpers ----------

/**
 * Create an element. Strings and numbers become text nodes; `on*` keys become listeners.
 * @param {string} tag
 * @param {Record<string, any> | null} [attrs]
 * @param {...(Node | string | number | null | undefined | false)} children
 */
function h(tag, attrs, ...children) {
  const el = tag === 'svg' || tag === 'path' || tag === 'circle'
    ? document.createElementNS('http://www.w3.org/2000/svg', tag)
    : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return el;
}

const ICONS = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm9 16-3.5-3.5',
  back: 'M19 12H5m6-6-6 6 6 6',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  pdf: 'M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm7 0v5h5M9 13h6m-6 3h6m-6 3h3',
};

/** @param {keyof typeof ICONS} name @param {string} [color] @param {number} [size] */
function icon(name, color = 'currentColor', size = 16) {
  return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
    h('path', { d: ICONS[name], stroke: color, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
}

/** @param {string} s */
function pill(s) {
  return h('span', { class: `pill s-${s}${s === 'ghosted' ? ' ghosted' : ''}` }, statusLabel(s));
}

/** Only http(s) links are ever put in an href. @param {string} url */
function safeHref(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

/** @param {string} msg */
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(/** @type {any} */ (toast).t);
  /** @type {any} */ (toast).t = setTimeout(() => { toastEl.hidden = true; }, 4000);
}

// ---------- API ----------

/** @param {string} path @param {RequestInit} [init] */
async function api(path, init) {
  const res = await fetch(path, {
    ...init,
    headers: init?.body ? { 'content-type': 'application/json' } : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || `Request failed (${res.status})`), { status: res.status });
  return body;
}

async function loadJobs() {
  state.jobs = await api('/api/jobs');
}

async function checkServer() {
  try {
    await api('/api/health');
    serverEl.className = 'server-status ok';
    serverEl.replaceChildren('Server running', h('span', { class: 'server-host' }, ` · ${location.host}`));
  } catch {
    serverEl.className = 'server-status down';
    serverEl.textContent = 'Server offline';
  }
}

// ---------- Overview ----------

/** @param {Setup | null} [setup] */
function renderOverview(setup = null) {
  const counts = countByStatus(state.jobs);
  const inProgress = counts.interview + counts.assessment;
  const newest = state.jobs.reduce((m, j) => (j.createdAt > m ? j.createdAt : m), '');

  const subtitle = state.jobs.length
    ? `${state.jobs.length} ${state.jobs.length === 1 ? 'job' : 'jobs'} tracked · ${inProgress} in progress · last saved ${relativeTime(newest)}`
    : 'Nothing tracked yet';

  const stats = h('div', { class: 'stats', role: 'group', 'aria-label': 'Filter by status' },
    ...CARD_STATUSES.map((s) => h('button', {
      class: `stat s-${s}`, type: 'button', 'aria-pressed': String(state.status === s),
      onclick: () => { state.status = state.status === s && s !== 'all' ? 'all' : s; renderOverview(); },
    }, h('span', { class: 'stat-label' }, s === 'all' ? 'All jobs' : statusLabel(s)),
      h('span', { class: 'stat-count' }, counts[/** @type {keyof typeof counts} */ (s)]))));

  const search = h('input', {
    type: 'search', placeholder: 'Search title, company or description…', 'aria-label': 'Search jobs', value: state.search,
  });
  search.addEventListener('input', () => { state.search = /** @type {HTMLInputElement} */ (search).value; renderRows(); });

  const statusSel = h('select', { 'aria-label': 'Status', onchange: (/** @type {Event} */ e) => {
    state.status = /** @type {HTMLSelectElement} */ (e.target).value; renderOverview();
  } }, h('option', { value: 'all' }, 'All statuses'),
  ...STATUS_ORDER.map((s) => h('option', { value: s, selected: state.status === s }, statusLabel(s))));

  const sortSel = h('select', { 'aria-label': 'Sort', onchange: (/** @type {Event} */ e) => {
    state.sort = /** @type {any} */ (/** @type {HTMLSelectElement} */ (e.target).value); renderRows();
  } }, h('option', { value: 'newest', selected: state.sort === 'newest' }, 'Newest first'),
  h('option', { value: 'oldest', selected: state.sort === 'oldest' }, 'Oldest first'),
  h('option', { value: 'updated', selected: state.sort === 'updated' }, 'Last update'),
  h('option', { value: 'match', selected: state.sort === 'match' }, 'Best match'));

  const rows = h('div', { role: 'rowgroup' });
  const foot = h('div', { class: 'table-foot' });

  function renderRows() {
    const shown = sortJobs(filterJobs(state.jobs, { status: /** @type {any} */ (state.status), search: state.search }), state.sort);
    rows.replaceChildren(...(shown.length ? shown.map(jobRow) : [h('div', { class: 'empty' },
      state.jobs.length ? 'No jobs match this filter.' : 'No jobs yet. Open a job on LinkedIn and press “Save job” in the extension.')]));
    foot.replaceChildren(h('span', null, `Showing ${shown.length} of ${state.jobs.length} jobs`),
      h('span', null, 'Click a row to open the job'));
  }

  const table = h('section', { class: 'card table', 'aria-label': 'Jobs' },
    h('div', { class: 'toolbar' }, h('label', { class: 'search' }, icon('search', '#667085'), search), statusSel, sortSel),
    h('div', { class: 'row head', role: 'row' },
      ...['Job', 'Location', 'Status', 'Match', 'Applied', 'Last update', 'CV'].map((t, i) =>
        h('span', { role: 'columnheader', class: ['c-job', 'c-location', 'c-status', 'c-match', 'c-applied', 'c-update', 'c-cv'][i] }, t))),
    rows, foot);

  app.replaceChildren(
    h('div', null, h('h1', null, 'Your applications'), h('p', { class: 'subtitle' }, subtitle)),
    ...[setup && setupNotice(setup)].filter((n) => n !== null && n !== undefined), stats, table);
  renderRows();
  document.title = 'MY-Tracker';
}

/** @param {Job} j */
function jobRow(j) {
  const upd = lastUpdate(j);
  const open = () => { location.hash = `#/job/${j.id}`; };
  return h('div', { class: 'row job', role: 'row', onclick: open },
    h('div', { class: 'cell c-job' },
      h('a', { class: 'job-title ellipsis', href: `#/job/${j.id}`, title: j.title }, j.title),
      h('div', { class: 'muted small ellipsis' }, j.company)),
    h('div', { class: 'cell c-location ellipsis', title: j.location ?? '' }, j.location || '—'),
    h('div', { class: 'cell c-status' }, pill(j.displayStatus)),
    h('div', { class: 'cell c-match' }, j.rating
      ? matchBadge(j.rating.score, `${j.rating.score}/100 · ${decisionLabel(j.rating.decision)}: ${j.rating.summary}`)
      : h('span', { class: 'muted' }, '—')),
    h('div', { class: 'cell c-applied' }, j.appliedAt ? formatDate(j.appliedAt) : '—'),
    h('div', { class: 'cell c-update' },
      h('div', { class: 'ellipsis', title: upd.text }, upd.text),
      h('div', { class: 'muted small' }, relativeTime(upd.at))),
    h('div', { class: 'cell c-cv' }, j.hasCv
      ? h('a', { class: 'cv-link', href: `#/job/${j.id}`, title: 'Open it from the job’s page' }, 'Ready')
      : h('span', { class: 'muted' }, '—')));
}

/** @param {number} score @param {string} title */
function matchBadge(score, title) {
  return h('span', { class: `match m-${matchBand(score)}`, title, 'aria-label': `Match ${score} out of 100` }, String(score));
}

// ---------- Job detail ----------

/** @param {number} id */
async function renderDetail(id) {
  /** @type {Job & { events: JobEvent[], cvs: CvFile[] }} */
  let job;
  try {
    job = await api(`/api/jobs/${id}`);
  } catch (e) {
    if (!onJobPage(id)) return;
    app.replaceChildren(backLink(), h('div', { class: 'card empty' },
      /** @type {any} */ (e).status === 404 ? 'This job does not exist any more.' : 'Could not load this job. Is the server running?'));
    return;
  }
  if (!onJobPage(id)) return; // the person moved on while this was loading
  document.title = `${job.title} · ${job.company} — MY-Tracker`;
  const posting = safeHref(job.url);

  // status picker
  const select = h('select', { 'aria-label': 'Change status' },
    ...PICKABLE.map((s) => h('option', { value: s, selected: job.status === s }, statusLabel(s))));
  const picker = h('label', { class: `status-select s-${job.status}` }, h('span', { class: 'muted small' }, 'Status'), select);
  select.addEventListener('change', async () => {
    const next = /** @type {HTMLSelectElement} */ (select).value;
    /** @type {HTMLSelectElement} */ (select).disabled = true;
    try {
      await api(`/api/jobs/${id}/status`, { method: 'POST', body: JSON.stringify({ status: next }) });
      await loadJobs().catch(() => {});
      await renderDetail(id);
      toast(`Moved to ${statusLabel(next)}`);
    } catch (e) {
      toast(`Could not change status: ${/** @type {Error} */ (e).message}`);
      /** @type {HTMLSelectElement} */ (select).value = job.status;
      /** @type {HTMLSelectElement} */ (select).disabled = false;
    }
  });

  const sub = [job.company, job.location, job.source && `saved from ${job.source}`].filter(Boolean).join(' · ');
  const titleBlock = h('div', { class: 'title-block' },
    h('div', null, h('h1', null, job.title), h('p', { class: 'subtitle' }, sub)),
    h('div', { class: 'actions' }, picker,
      posting && h('a', { class: 'btn', href: posting, target: '_blank', rel: 'noopener noreferrer' }, 'Open posting', icon('external'))));

  app.replaceChildren(backLink(), titleBlock,
    h('div', { class: 'columns' },
      h('div', { class: 'stack' }, descriptionCard(job), notesCard(job)),
      h('div', { class: 'stack' }, detailsCard(job, posting), matchCard(job), cvCard(job), timelineCard(job))));
}

function backLink() {
  return h('a', { class: 'back', href: '#/' }, icon('back'), 'All applications');
}

/** @param {Job} job */
function descriptionCard(job) {
  const text = job.description.trim();
  const body = h('p', { class: 'description' }, text || 'No description was saved for this job.');
  const card = h('section', { class: 'card' }, h('div', { class: 'card-body' }, h('h2', null, 'Job description'), body));
  if (text.length > 1500) {
    body.classList.add('clamped');
    const toggle = h('button', { class: 'link-btn', type: 'button' }, 'Show full description');
    toggle.addEventListener('click', () => {
      const clamped = body.classList.toggle('clamped');
      toggle.textContent = clamped ? 'Show full description' : 'Show less';
    });
    card.firstChild?.appendChild(toggle);
  }
  return card;
}

/** @param {Job & { events: JobEvent[] }} job */
function notesCard(job) {
  const notes = job.events.filter((e) => e.type === 'note').reverse();
  const input = /** @type {HTMLTextAreaElement} */ (h('textarea', {
    placeholder: 'Add a note — e.g. “Recruiter: Sara, asked about salary expectations”', 'aria-label': 'New note', maxlength: 5000,
  }));
  const add = /** @type {HTMLButtonElement} */ (h('button', { class: 'btn primary', type: 'button' }, 'Add note'));
  add.addEventListener('click', async () => {
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    add.disabled = true;
    try {
      await api(`/api/jobs/${job.id}/notes`, { method: 'POST', body: JSON.stringify({ text }) });
      await loadJobs().catch(() => {});
      await renderDetail(job.id);
      toast('Note added');
    } catch (e) {
      toast(`Could not add the note: ${/** @type {Error} */ (e).message}`);
      add.disabled = false;
    }
  });
  return h('section', { class: 'card' }, h('div', { class: 'card-body' },
    h('h2', null, 'Notes'),
    notes.length > 0 && h('ul', { class: 'notes-list' },
      ...notes.map((n) => h('li', null, n.text, h('div', { class: 'muted small' }, relativeTime(n.at))))),
    input, h('div', { class: 'right-align' }, add)));
}

/** @param {Job} job @param {string | null} posting */
function detailsCard(job, posting) {
  /** @param {string} k @param {Node | string} v */
  const kv = (k, v) => h('div', { class: 'kv' }, h('span', { class: 'muted' }, k), typeof v === 'string' ? h('span', null, v) : v);
  let host = '';
  if (posting) {
    const u = new URL(posting);
    host = (u.hostname.replace(/^www\./, '') + u.pathname).replace(/\/$/, '');
  }
  return h('section', { class: 'card' }, h('div', { class: 'card-body' },
    h('h2', null, 'Details'),
    kv('Status', pill(job.displayStatus)),
    kv('Applied', job.appliedAt ? formatDate(job.appliedAt) : 'Not yet'),
    kv('Last activity', `${formatDate(job.lastActivityAt)} · ${relativeTime(job.lastActivityAt)}`),
    kv('Location', job.location || '—'),
    kv('Source', posting
      ? h('a', { href: posting, target: '_blank', rel: 'noopener noreferrer', class: 'ellipsis', title: posting }, host)
      : '—')));
}

/** Claude's rating of how well the job fits the CV. @param {Job} job */
function matchCard(job) {
  const r = job.rating;
  /** @param {string} title @param {string[]} items */
  const list = (title, items) => items.length > 0 && h('div', { class: 'match-list' },
    h('h3', null, title), h('ul', null, ...items.map((i) => h('li', null, i))));
  const body = r
    ? h('div', null,
      h('div', { class: 'match-head' }, matchBadge(r.score, `${r.score} out of 100`),
        h('div', null, h('div', { class: `match-decision d-${r.decision}` }, decisionLabel(r.decision)),
          h('div', { class: 'muted small' }, `${r.score}/100 · rated ${formatDate(r.ratedAt)}`))),
      h('p', { class: 'match-summary' }, r.summary),
      list('Strengths', r.strengths), list('Gaps', r.gaps),
      r.cvTips && h('div', { class: 'match-list' }, h('h3', null, 'What to change in your CV'), h('p', { class: 'description' }, r.cvTips)))
    : h('p', { class: 'muted' }, 'Not rated yet.');
  return h('section', { class: 'card' }, h('div', { class: 'card-body' },
    h('h2', null, 'Match'), body,
    h('p', { class: 'muted small description' }, `${r ? 'Want a fresh rating?' : 'Want one?'} Ask Codex or Claude: “rate the ${job.company} job”.`)));
}

/** @param {Job & { cvs: CvFile[] }} job */
function cvCard(job) {
  const [latest, ...older] = job.cvs;
  const view = (/** @type {CvFile} */ cv) => openCvViewer({ title: `CV for ${job.title}`, sub: `${job.company} · made ${formatDate(cv.at)}`, url: cv.url, download: cv.file });
  const body = latest
    ? h('div', null,
      cvFile('Latest version', `Generated · ${formatDate(latest.at)} · ${relativeTime(latest.at)}`, () => view(latest), latest.file),
      older.length > 0 && h('details', { class: 'cv-versions' },
        h('summary', null, `${older.length} older ${older.length === 1 ? 'version' : 'versions'}`),
        h('ul', null, ...older.map((cv) => h('li', null,
          h('span', null, formatDate(cv.at), h('span', { class: 'muted small' }, ` · ${relativeTime(cv.at)}`)),
          h('button', { class: 'link-btn', type: 'button', onclick: () => view(cv) }, 'View'))))))
    : h('p', { class: 'muted' }, 'No tailored CV yet.');
  return h('section', { class: 'card' }, h('div', { class: 'card-body' },
    h('h2', null, 'Tailored CV'), body,
    h('p', { class: 'muted small description' },
      `${job.hasCv ? 'Need a new version?' : 'Want one?'} Ask Codex or Claude: “tailor my CV for the ${job.company} job”.`)));
}

/** @param {Job & { events: JobEvent[] }} job */
function timelineCard(job) {
  return h('section', { class: 'card' }, h('div', { class: 'card-body' },
    h('h2', null, 'Timeline'),
    h('ol', { class: 'timeline' }, ...timeline(job).map((e) => h('li', { class: toneClass(e.tone) },
      h('div', null,
        h('div', { class: 't-title' }, e.title),
        h('div', { class: 'muted small' }, [e.detail, `${formatDate(e.at)}`].filter(Boolean).join(' · '))))))));
}

// ---------- Search settings ----------

/** @typedef {{ code: string, name: string, geoId: number, selected: boolean, needsVisa: boolean }} Country */
/** @typedef {{ id: string, name: string, covers: 'all' | string[], via: 'browser' | 'jobspy', off: string[] }} SiteSetting */
/** @typedef {{ savePerCountry: number, openPerCountry: number, openPerRun: number, pagesPerTitle: number,
 *   postedWithin: 'day'|'week'|'month' }} SearchLimits */

/** The number fields of the search limits, with the same ranges the server allows. */
const LIMIT_FIELDS = /** @type {const} */ ([
  { key: 'savePerCountry', label: 'Jobs to save per country', min: 1, max: 30, help: 'LinkedIn jobs that fit, kept as Saved.' },
  { key: 'openPerCountry', label: 'Jobs to open per country', min: 1, max: 50, help: 'Jobs your assistant opens and reads to find those.' },
  { key: 'openPerRun', label: 'Jobs to open per search', min: 1, max: 150, help: 'For all countries together.' },
  { key: 'pagesPerTitle', label: 'Results pages per job title', min: 1, max: 4, help: '25 jobs a page, in each country.' },
]);

/**
 * The search-limit fields, filled from `limits`.
 * @param {SearchLimits} limits
 */
function limitFields(limits) {
  const inputs = LIMIT_FIELDS.map((f) => /** @type {HTMLInputElement} */ (h('input', {
    id: `f-${f.key}`, type: 'number', min: f.min, max: f.max, step: 1, value: limits[f.key],
  })));
  const posted = /** @type {HTMLSelectElement} */ (h('select', { id: 'f-postedWithin' },
    ...[['day', 'Past 24 hours'], ['week', 'Past week'], ['month', 'Past month']]
      .map(([v, label]) => h('option', { value: v, selected: limits.postedWithin === v }, label))));
  const el = h('div', { class: 'profile-fields' },
    h('div', { class: 'field-row' }, ...LIMIT_FIELDS.map((f, i) => h('div', { class: 'field' },
      h('label', { for: `f-${f.key}` }, f.label), inputs[i], h('span', { class: 'muted small' }, `${f.help} ${f.min}–${f.max}.`)))),
    h('div', { class: 'field' }, h('label', { for: 'f-postedWithin' }, 'Posted within'), posted));
  return {
    el,
    /** @returns {SearchLimits | string} what the form shows now, or what is wrong */
    value() {
      /** @type {Record<string, unknown>} */
      const out = { postedWithin: posted.value };
      for (const [i, f] of LIMIT_FIELDS.entries()) {
        const v = inputs[i].value.trim();
        const n = Number(v);
        if (!/^\d+$/.test(v) || n < f.min || n > f.max) return `${f.label} must be a whole number from ${f.min} to ${f.max}.`;
        out[f.key] = n;
      }
      return /** @type {SearchLimits} */ (out);
    },
    reset() {
      LIMIT_FIELDS.forEach((f, i) => { inputs[i].value = String(DEFAULT_LIMITS[f.key]); });
      posted.value = DEFAULT_LIMITS.postedWithin;
    },
  };
}

/** @type {SearchLimits} same as the server's defaults */
const DEFAULT_LIMITS = { savePerCountry: 10, openPerCountry: 25, openPerRun: 80, pagesPerTitle: 2, postedWithin: 'week' };

// ---------- Setup pieces (shared by the wizard and Settings) ----------

/**
 * @typedef {{ titles: string[], yearsExperience: number | null, languages: string[], skills: string[],
 *   livesIn: string, filledBy: 'claude'|'user'|null, filledAt: string | null }} Profile
 * @typedef {{ setupDone: boolean, cv: { pdf: boolean, pdfAt: string | null, text: boolean, textAt: string | null },
 *   profile: Profile, countries: string[], seen: import('./view.js').Seen }} Setup
 */

const SETTINGS_HELP = 'Open Codex or Claude Code in the MY-Tracker folder and say “set up my job search”. Your assistant reads your CV and fills this in.';
const CV_MAX = 5 * 1024 * 1024;

/** @returns {Promise<Setup>} */
const loadSetup = () => api('/api/setup');

/** Upload a PDF as the CV; returns true on success. @param {File} file */
async function uploadCv(file) {
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) {
    toast('Pick a PDF file.');
    return false;
  }
  if (file.size > CV_MAX) {
    toast('The PDF must be 5 MB or smaller.');
    return false;
  }
  try {
    const res = await fetch('/api/cv', { method: 'PUT', headers: { 'content-type': 'application/pdf' }, body: file });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Upload failed (${res.status})`);
    toast('CV uploaded');
    return true;
  } catch (e) {
    toast(`Could not upload: ${/** @type {Error} */ (e).message}`);
    return false;
  }
}

/** What we know about the CV, in a sentence. @param {Setup['cv']} cv */
function cvStatus(cv) {
  if (cv.pdf && cv.pdfAt && (!cv.textAt || cv.pdfAt > cv.textAt)) {
    return `PDF uploaded ${relativeTime(cv.pdfAt)}. Your assistant reads it the first time it needs it.`;
  }
  if (cv.pdf && cv.pdfAt) return `PDF uploaded ${relativeTime(cv.pdfAt)}; Your assistant has read it.`;
  if (cv.text) return 'Your CV is already set (as text). Upload a PDF to replace it.';
  return 'No CV yet.';
}

/** A file button that uploads a PDF and then calls `done`. @param {string} label @param {() => void} done */
function cvUploadButton(label, done) {
  const input = /** @type {HTMLInputElement} */ (h('input', { type: 'file', accept: 'application/pdf,.pdf', class: 'visually-hidden' }));
  const btn = /** @type {HTMLButtonElement} */ (h('button', { class: 'btn', type: 'button', onclick: () => input.click() }, label));
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    btn.disabled = true;
    const ok = await uploadCv(file);
    btn.disabled = false;
    input.value = '';
    if (ok) done();
  });
  return h('span', null, btn, input);
}

/**
 * Text chips you add with Enter and remove with ×.
 * @param {string} label @param {string[]} items @param {number | undefined} max (undefined: no limit) @param {string} placeholder @param {() => void} onChange
 */
function chipsField(label, items, max, placeholder, onChange) {
  let list = [...items];
  const id = `f-${label.toLowerCase().replace(/\W+/g, '-')}`;
  const chips = h('ul', { class: 'chips', 'aria-label': label });
  const input = /** @type {HTMLInputElement} */ (h('input', { id, type: 'text', placeholder, maxlength: 60 }));
  const render = () => chips.replaceChildren(...list.map((v) => h('li', { class: 'chip' }, v,
    h('button', { type: 'button', 'aria-label': `Remove ${v}`, onclick: () => { list = list.filter((x) => x !== v); render(); onChange(); } }, '×'))));
  const add = () => {
    if (!input.value.trim()) return;
    list = cleanList([...list, ...input.value.split(',')], max);
    input.value = '';
    render();
    onChange();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); }
  });
  input.addEventListener('blur', add);
  render();
  return {
    el: h('div', { class: 'field' }, h('label', { for: id }, label), chips, input,
      h('span', { class: 'muted small' }, max === undefined ? 'Press Enter to add.' : `Press Enter to add. Up to ${max}.`)),
    get: () => { add(); return list; },
  };
}

/**
 * The editable profile. `onTouch` fires when a field changes.
 * @param {Profile} p @param {() => void} [onTouch]
 */
function profileFields(p, onTouch = () => {}) {
  const titles = chipsField('Job titles to search for', p.titles, undefined, 'e.g. AI Engineer', onTouch);
  const languages = chipsField('Languages you speak', p.languages, 10, 'e.g. English', onTouch);
  const skills = chipsField('Main skills', p.skills, undefined, 'e.g. Python', onTouch);
  const years = /** @type {HTMLInputElement} */ (h('input', { id: 'f-years', type: 'number', min: 0, max: 50, step: 1,
    value: p.yearsExperience ?? '', oninput: onTouch }));
  const livesIn = /** @type {HTMLInputElement} */ (h('input', { id: 'f-lives', type: 'text', maxlength: 60, value: p.livesIn, oninput: onTouch }));
  const el = h('div', { class: 'profile-fields' },
    titles.el,
    h('div', { class: 'field-row' },
      h('div', { class: 'field' }, h('label', { for: 'f-years' }, 'Years of experience'), years),
      h('div', { class: 'field' }, h('label', { for: 'f-lives' }, 'Where do you live now?'), livesIn)),
    languages.el, skills.el);
  return {
    el,
    /** @returns {Omit<Profile, 'filledBy'|'filledAt'> | string} what the form shows now, or what is wrong */
    value() {
      const y = years.value.trim();
      if (y && !/^\d+$/.test(y)) return 'Years of experience must be a whole number.';
      return {
        titles: titles.get(), languages: languages.get(), skills: skills.get(), livesIn: livesIn.value.trim(),
        yearsExperience: y ? Number(y) : null,
      };
    },
  };
}

/**
 * Save what the person changed (only that, so nothing Claude filled is overwritten); returns true on success.
 * @param {ReturnType<typeof profileFields>} fields @param {Profile} loaded
 */
async function saveProfile(fields, loaded) {
  const v = fields.value();
  if (typeof v === 'string') {
    toast(v);
    return false;
  }
  const { filledBy: _b, filledAt: _a, ...shown } = loaded;
  const patch = profilePatch(shown, v);
  if (patch.titles && !patch.titles.length) {
    toast('Keep at least one job title.');
    return false;
  }
  if (!Object.keys(patch).length) return true;
  try {
    await api('/api/profile', { method: 'PUT', body: JSON.stringify(patch) });
    return true;
  } catch (e) {
    toast(`Could not save: ${/** @type {Error} */ (e).message}`);
    return false;
  }
}

/** @param {Profile} p */
function profileSource(p) {
  if (p.filledBy === 'claude' && p.filledAt) return `Filled by your assistant from your CV ${relativeTime(p.filledAt)}. Check it and change anything that’s off.`;
  if (p.filledBy === 'user' && p.filledAt) return `Last changed by you ${relativeTime(p.filledAt)}.`;
  return '';
}

const VISA_HELP = 'Search and pick your countries. For each one, tick “I need a visa” if an employer there would have to sponsor '
  + 'your visa: jobs that say they don’t sponsor are skipped only in those countries.';

/** A country's flag, from public/flags. @param {string} code */
function flag(code) {
  return h('img', { class: 'flag', src: `/flags/${code.toLowerCase()}.svg`, alt: '', width: 20, height: 15, loading: 'lazy' });
}

let comboIds = 0;

/**
 * Pick countries from a dropdown you can search; each picked country is listed below it with its own visa answer.
 * @param {Country[]} countries @param {() => void} [onChange]
 */
function countryPicker(countries, onChange = () => {}) {
  const id = `country-list-${++comboIds}`;
  const picked = new Set(countries.filter((c) => c.selected).map((c) => c.code));
  /** @type {Record<string, boolean>} */
  const visa = Object.fromEntries(countries.map((c) => [c.code, c.needsVisa]));
  /** @type {Country[]} */
  let shown = [];
  let active = -1;

  const input = /** @type {HTMLInputElement} */ (h('input', {
    type: 'text', class: 'combo-input', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': id,
    'aria-autocomplete': 'list', 'aria-label': 'Search countries', placeholder: 'Search countries…', autocomplete: 'off',
  }));
  const list = h('ul', { id, class: 'combo-list', role: 'listbox', 'aria-label': 'Countries', 'aria-multiselectable': 'true', hidden: true });
  const pickedList = h('ul', { class: 'picked-countries', 'aria-label': 'Picked countries' });

  const optionId = (/** @type {string} */ code) => `${id}-${code}`;
  const isOpen = () => !list.hidden;
  const open = () => {
    if (isOpen()) return;
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    renderList();
  };
  const close = () => {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  };

  const toggle = (/** @type {string} */ code) => {
    if (picked.has(code)) picked.delete(code);
    else picked.add(code);
    renderPicked();
    document.getElementById(optionId(code))?.setAttribute('aria-selected', String(picked.has(code)));
    onChange();
  };

  /** Highlight option `i` (wrapping around the list), or none when `i` is null. @param {number | null} i */
  const setActive = (i) => {
    active = i === null || !shown.length ? -1 : (i + shown.length) % shown.length;
    list.querySelectorAll('[role="option"]').forEach((el, n) => el.classList.toggle('active', n === active));
    if (active < 0) input.removeAttribute('aria-activedescendant');
    else {
      input.setAttribute('aria-activedescendant', optionId(shown[active].code));
      list.children[active]?.scrollIntoView({ block: 'nearest' });
    }
  };

  function renderList() {
    shown = searchCountries(countries, input.value);
    list.replaceChildren(...(shown.length
      ? shown.map((c) => h('li', {
          id: optionId(c.code), role: 'option', class: 'combo-option', 'aria-selected': String(picked.has(c.code)),
          // mousedown, not click, so the search box keeps focus and the list stays open
          onmousedown: (/** @type {MouseEvent} */ e) => { e.preventDefault(); toggle(c.code); },
        }, flag(c.code), h('span', { class: 'combo-name' }, c.name), h('span', { class: 'combo-check', 'aria-hidden': 'true' }, '✓')))
      : [h('li', { class: 'combo-empty muted' }, 'No country matches. More countries can be added on request.')]));
    list.scrollTop = 0; // a new list starts at its top, not where the old one was scrolled to
    setActive(input.value.trim() ? 0 : null);
  }

  function renderPicked() {
    const rows = countries.filter((c) => picked.has(c.code)).map((c) => {
      const box = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: visa[c.code],
        'aria-label': `I need a visa to work in ${c.name}`, onchange: () => { visa[c.code] = box.checked; } }));
      return h('li', { class: 'picked-country' },
        flag(c.code), h('span', { class: 'picked-name' }, c.name),
        h('label', { class: 'picked-visa' }, box, 'I need a visa'),
        h('button', { type: 'button', class: 'picked-remove', 'aria-label': `Remove ${c.name}`, onclick: () => toggle(c.code) }, '×'));
    });
    pickedList.replaceChildren(...(rows.length ? rows : [h('li', { class: 'picked-empty muted' }, 'No countries picked yet.')]));
  }

  input.addEventListener('focus', open);
  input.addEventListener('click', open);
  input.addEventListener('input', () => { open(); renderList(); });
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen()) open();
      if (e.key === 'ArrowDown') setActive(active + 1);
      else setActive(active < 0 ? -1 : active - 1);
    } else if (e.key === 'Enter') {
      if (!isOpen() || active < 0) return;
      e.preventDefault();
      toggle(shown[active].code);
      input.value = '';
      renderList();
    } else if (e.key === 'Escape' && isOpen()) {
      e.preventDefault();
      close();
    }
  });

  renderPicked();
  return {
    el: h('div', { class: 'country-picker' },
      h('div', { class: 'combo' }, icon('search'), input, list),
      pickedList),
    get: () => countries.filter((c) => picked.has(c.code)).map((c) => c.code),
    /** @returns {Record<string, boolean>} the visa answer of each picked country */
    visa: () => Object.fromEntries([...picked].map((code) => [code, visa[code]])),
  };
}

/** @param {ReturnType<typeof countryPicker>} picker */
async function saveCountries(picker) {
  try {
    await api('/api/settings', { method: 'PUT', body: JSON.stringify({ countries: picker.get(), needsVisa: picker.visa() }) });
    return true;
  } catch (e) {
    toast(`Could not save: ${/** @type {Error} */ (e).message}`);
    return false;
  }
}

/**
 * The Countries per site grid with its Save button: a checkbox where the site has jobs, a dash where it has none.
 * @param {{ countries: Country[], sites: SiteSetting[] }} settings
 */
function siteGridForm(settings) {
  const grid = siteGrid(settings.sites, settings.countries);
  if (!grid.columns.length) return h('p', { class: 'muted small' }, 'Pick target countries first.');
  /** @type {{ site: string, code: string, box: HTMLInputElement }[]} */
  const boxes = [];
  const head = h('tr', null, h('th', { scope: 'col' }, 'Site'), ...grid.columns.map((c) => h('th', { scope: 'col' }, c.name)));
  // A heading row above each group when both kinds of site are listed: the sites Claude opens, then the JobSpy boards.
  const groups = new Set(grid.rows.map((r) => r.via));
  const heading = (/** @type {string} */ via) => h('tr', { class: 'site-grid-group' },
    h('th', { scope: 'colgroup', colspan: String(grid.columns.length + 1) }, via === 'jobspy' ? 'Through JobSpy' : 'Job sites'));
  const body = grid.rows.flatMap((r, n) => [...(groups.size > 1 && r.via !== grid.rows[n - 1]?.via ? [heading(r.via)] : []),
    h('tr', null, h('th', { scope: 'row' }, r.name), ...r.cells.map((cell, i) => {
    const country = grid.columns[i].name;
    if (!cell.covered) return h('td', { class: 'muted', title: `No jobs on ${r.name} in ${country}` }, '—');
    const box = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', 'aria-label': `${r.name}: ${country}` }));
    box.checked = cell.on;
    boxes.push({ site: r.id, code: cell.code, box });
    return h('td', null, box);
  }))]);
  const save = /** @type {HTMLButtonElement} */ (h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    // Countries turned off outside the current targets stay off; the grid only changes the ones it shows.
    const shown = new Set(grid.columns.map((c) => c.code));
    /** @type {Record<string, string[]>} */
    const off = Object.fromEntries(settings.sites.map((s) => [s.id, s.off.filter((c) => !shown.has(c))]));
    for (const b of boxes) if (!b.box.checked) off[b.site].push(b.code);
    save.disabled = true;
    try {
      const next = await api('/api/settings/sites', { method: 'PUT', body: JSON.stringify({ off }) });
      settings.sites = next.sites;
      toast('Countries per site saved');
    } catch (e) {
      toast(`Could not save: ${/** @type {Error} */ (e).message}`);
    } finally {
      save.disabled = false;
    }
  } }, 'Save'));
  return h('div', null,
    h('div', { class: 'site-grid-wrap' }, h('table', { class: 'site-grid' }, h('thead', null, head), h('tbody', null, ...body))),
    h('div', { class: 'form-foot' }, h('span'), save));
}

/** The connections checklist. @param {Setup['seen']} seen @param {() => void} refresh */
function connectionList(seen, refresh) {
  /** @param {string} name @param {{ tone: string, label: string }} st @param {(Node | string)[]} steps */
  const row = (name, st, steps) => h('li', { class: `conn-row tone-${st.tone}` },
    h('div', { class: 'conn-head' }, h('span', { class: 'conn-name' }, name), h('span', { class: 'conn-state' }, st.label)),
    st.tone === 'wait' && steps.length ? h('div', { class: 'conn-steps muted' }, ...steps) : null);
  const confirmGmail = h('button', { class: 'btn', type: 'button', onclick: async () => {
    try {
      await api('/api/setup', { method: 'PUT', body: JSON.stringify({ gmailConfirmed: true }) });
      refresh();
    } catch (e) {
      toast(`Could not save: ${/** @type {Error} */ (e).message}`);
    }
  } }, 'I’ve connected it');
  return h('ul', { class: 'conn-list' },
    row('Server', { tone: 'ok', label: 'Running' }, []),
    row('Codex / Claude Code', connectionStatus('claude', seen), [
      'Open this project in Codex or Claude Code and ask about your jobs (README, step 4).']),
    row('Browser extension', connectionStatus('extension', seen), [
      'Load the extension (README, step 3), then save any job with it and this turns green.']),
    row('Gmail (optional)', connectionStatus('gmail', seen), [
      h('span', null, 'Connect Gmail in Codex or Claude Code, then ask for a review of your replies. '), confirmGmail]));
}

// ---------- Setup wizard ----------

const STEPS = ['Your CV', 'Your profile', 'Countries', 'Connections'];
let setupRender = 0;

/** @param {number} step */
function onSetupStep(step) {
  return location.hash === `#/setup/${step}`;
}

async function finishSetup() {
  try {
    await api('/api/setup', { method: 'PUT', body: JSON.stringify({ done: true }) });
    location.hash = '#/';
  } catch (e) {
    toast(`Could not save: ${/** @type {Error} */ (e).message}`);
  }
}

/** @param {number} step */
async function renderSetup(step) {
  const token = ++setupRender;
  /** @type {Setup} */
  let s;
  try {
    s = await loadSetup();
  } catch {
    if (!onSetupStep(step)) return;
    app.replaceChildren(h('div', { class: 'card empty' }, 'Could not load the setup. Is the server running?'));
    return;
  }
  if (!onSetupStep(step) || token !== setupRender) return;
  document.title = 'Set up — MY-Tracker';

  const next = /** @type {HTMLButtonElement} */ (h('button', { class: 'btn primary', type: 'button' }, step === 4 ? 'Finish' : 'Next'));
  const go = (/** @type {number} */ n) => { location.hash = `#/setup/${n}`; };
  /** @type {Node[]} */
  let body = [];
  /** @type {() => Promise<boolean>} */
  let beforeNext = async () => true;

  if (step === 1) {
    next.disabled = !s.cv.pdf && !s.cv.text;
    body = [
      h('h2', null, 'Upload your CV'),
      h('p', { class: 'muted' }, 'A PDF, up to 5 MB. Your assistant reads it to fill in your job-search profile and to tailor your CV for each job.'),
      h('p', null, cvStatus(s.cv)),
      h('div', null, cvUploadButton(s.cv.pdf || s.cv.text ? 'Replace PDF' : 'Choose PDF', () => renderSetup(1))),
    ];
  } else if (step === 2) {
    let touched = false;
    const fields = profileFields(s.profile, () => { touched = true; });
    const empty = !s.profile.titles.length;
    const waiting = h('div', { class: 'callout' }, h('strong', null, 'Let your assistant fill this in. '), SETTINGS_HELP,
      h('span', { class: 'muted small waiting' }, ' Waiting for your assistant… You can also fill it in yourself, or go on and come back later.'));
    body = [
      h('h2', null, 'Your job-search profile'),
      empty
        ? waiting
        : h('p', { class: 'muted' }, profileSource(s.profile)),
      fields.el,
    ];
    beforeNext = () => saveProfile(fields, s.profile);
    if (empty) {
      // Show Claude's answer as soon as it arrives. If the person has typed something meanwhile, ask first
      // instead of replacing what they typed.
      const poll = async () => {
        if (!onSetupStep(2) || token !== setupRender) return;
        try {
          const fresh = await loadSetup();
          if (!onSetupStep(2) || token !== setupRender) return;
          if (fresh.profile.titles.length) {
            if (!touched) renderSetup(2);
            else {
              waiting.replaceChildren(h('strong', null, 'Your assistant filled in your profile. '),
                h('button', { class: 'btn', type: 'button', onclick: () => renderSetup(2) }, 'Show it'),
                h('span', { class: 'muted small waiting' }, ' (this replaces what you typed here)'));
            }
            return;
          }
        } catch { /* keep waiting */ }
        setTimeout(poll, 4000);
      };
      setTimeout(poll, 4000);
    }
  } else if (step === 3) {
    /** @type {{ countries: Country[] }} */
    const settings = await api('/api/settings').catch(() => ({ countries: [] }));
    if (!onSetupStep(3) || token !== setupRender) return;
    const picker = countryPicker(settings.countries);
    body = [
      h('h2', null, 'Where do you want to work?'),
      h('p', { class: 'muted' }, 'The job search looks for jobs on LinkedIn in these countries.'),
      h('p', { class: 'muted small' }, VISA_HELP),
      picker.el,
    ];
    beforeNext = async () => {
      if (!picker.get().length) {
        toast('Pick at least one country.');
        return false;
      }
      return saveCountries(picker);
    };
  } else {
    body = [
      h('h2', null, 'Connections'),
      h('p', { class: 'muted' }, 'These turn green once they’ve been used. You can finish now and connect them later from Settings.'),
      connectionList(s.seen, () => renderSetup(4)),
    ];
  }

  next.addEventListener('click', async () => {
    next.disabled = true;
    const ok = await beforeNext();
    next.disabled = false;
    if (!ok) return;
    if (step === 4) await finishSetup();
    else go(step + 1);
  });

  app.replaceChildren(
    h('div', null, h('h1', null, 'Set up MY-Tracker'), h('p', { class: 'subtitle' }, 'Four short steps. You can change everything later in Settings.')),
    h('ol', { class: 'wizard-steps' }, ...STEPS.map((name, i) => h('li', {
      class: i + 1 === step ? 'current' : i + 1 < step ? 'done' : '', 'aria-current': i + 1 === step ? 'step' : null,
    }, h('span', { class: 'step-n' }, i + 1), name))),
    h('section', { class: 'card' }, h('div', { class: 'card-body' }, ...body,
      h('div', { class: 'form-foot' },
        h('button', { class: 'link-btn', type: 'button', onclick: finishSetup }, 'Skip setup'),
        h('div', { class: 'actions' },
          step > 1 ? h('button', { class: 'btn', type: 'button', onclick: () => go(step - 1) }, 'Back') : null, next)))));
}

// ---------- Settings ----------

async function renderSettings() {
  /** @type {Setup} */
  let s;
  /** @type {{ countries: Country[], limits: SearchLimits, sites: SiteSetting[] }} */
  let settings;
  /** @type {{ markdown: string | null }} */
  let cvText;
  try {
    [s, settings, cvText] = await Promise.all([loadSetup(), api('/api/settings'), api('/api/cv/text')]);
  } catch {
    if (!onSettings()) return;
    app.replaceChildren(backLink(), h('div', { class: 'card empty' }, 'Could not load the settings. Is the server running?'));
    return;
  }
  if (!onSettings()) return; // the person moved on while this was loading
  document.title = 'Settings — MY-Tracker';
  const reload = () => { if (onSettings()) renderSettings(); };

  /** @param {string} title @param {string} sub @param {...(Node | null)} children */
  const section = (title, sub, ...children) => h('section', { class: 'card' },
    h('div', { class: 'card-body' }, h('h2', null, title), sub ? h('p', { class: 'muted' }, sub) : null, ...children));

  // CV
  const md = /** @type {HTMLTextAreaElement} */ (h('textarea', { class: 'cv-text', 'aria-label': 'CV text', rows: 12 }, cvText.markdown ?? ''));
  const saveMd = /** @type {HTMLButtonElement} */ (h('button', { class: 'btn', type: 'button', onclick: async () => {
    saveMd.disabled = true;
    try {
      await api('/api/cv/text', { method: 'PUT', body: JSON.stringify({ markdown: md.value }) });
      toast('CV text saved');
    } catch (e) {
      toast(`Could not save: ${/** @type {Error} */ (e).message}`);
    } finally {
      saveMd.disabled = false;
    }
  } }, 'Save text'));
  const cvSection = section('Your CV', cvStatus(s.cv),
    h('div', { class: 'actions' }, cvUploadButton(s.cv.pdf ? 'Replace PDF' : 'Upload PDF', reload),
      s.cv.pdf ? h('button', { class: 'btn', type: 'button', onclick: () => openCvViewer(BASE_CV) }, icon('pdf'), 'View PDF') : null),
    h('details', null, h('summary', null, 'CV text your assistant works from'),
      h('p', { class: 'muted small' }, cvText.markdown === null
        ? 'Your assistant writes this from your PDF the first time it needs it.'
        : 'Your assistant made this from your CV. Fix anything it got wrong.'),
      md, h('div', null, saveMd)));

  // Profile
  const fields = profileFields(s.profile);
  const saveP = /** @type {HTMLButtonElement} */ (h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    saveP.disabled = true;
    if (await saveProfile(fields, s.profile)) { toast('Profile saved'); reload(); }
    saveP.disabled = false;
  } }, 'Save profile'));
  const refill = h('button', { class: 'link-btn', type: 'button', onclick: async () => {
    if (!confirm('Clear the titles, years, languages, skills and country so your assistant fills them from your CV again? Your countries and visa answers stay.')) return;
    try {
      await api('/api/profile/fill', { method: 'DELETE' });
      toast('Cleared. Ask Codex or Claude to “set up my job search”.');
      reload();
    } catch (e) {
      toast(`Could not clear: ${/** @type {Error} */ (e).message}`);
    }
  } }, 'Refill from CV');
  const profileSection = section('Job-search profile',
    s.profile.titles.length ? profileSource(s.profile) : '',
    s.profile.titles.length ? null : h('div', { class: 'callout' }, SETTINGS_HELP),
    fields.el, h('div', { class: 'form-foot' }, s.profile.titles.length ? refill : h('span'), saveP));

  // Countries
  const count = h('span', { class: 'muted small', 'aria-live': 'polite' });
  const picker = countryPicker(settings.countries, () => updateCount());
  const updateCount = () => {
    const n = picker.get().length;
    count.textContent = n === 0 ? 'No countries selected: the job search will ask you to pick some.' : `${n} selected`;
  };
  updateCount();
  const saveC = /** @type {HTMLButtonElement} */ (h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    saveC.disabled = true;
    if (await saveCountries(picker)) { toast('Countries saved'); reload(); }
    saveC.disabled = false;
  } }, 'Save'));
  const countrySection = section('Target countries', 'The job search looks for jobs in these countries.',
    h('p', { class: 'muted small' }, VISA_HELP), picker.el, h('div', { class: 'form-foot' }, count, saveC));

  // Countries per site
  const sitesSection = section('Countries per site',
    'Which of your countries each job site and JobSpy board searches. New countries start on.', siteGridForm(settings));

  // Search limits
  const limits = limitFields(settings.limits);
  const saveL = /** @type {HTMLButtonElement} */ (h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    const v = limits.value();
    if (typeof v === 'string') { toast(v); return; }
    saveL.disabled = true;
    try {
      await api('/api/settings/limits', { method: 'PUT', body: JSON.stringify(v) });
      toast('Search limits saved');
    } catch (e) {
      toast(`Could not save: ${/** @type {Error} */ (e).message}`);
    } finally {
      saveL.disabled = false;
    }
  } }, 'Save'));
  const resetL = h('button', { class: 'link-btn', type: 'button', onclick: () => limits.reset() }, 'Back to defaults');
  const limitsSection = section('Search limits',
    'How much one job search reads and keeps. Higher numbers find more jobs but take longer, and reading too many LinkedIn jobs at once can get your account checked.',
    limits.el, h('div', { class: 'form-foot' }, resetL, saveL));

  app.replaceChildren(backLink(),
    h('div', { class: 'title-block' },
      h('div', null, h('h1', null, 'Settings'), h('p', { class: 'subtitle' }, 'Your CV, what the job search looks for, and connections')),
      h('a', { class: 'btn', href: '#/setup/1' }, 'Run setup again')),
    cvSection, profileSection, countrySection, sitesSection, limitsSection,
    section('Connections', 'These turn green once they’ve been used.', connectionList(s.seen, reload)));
}

/** A reminder on the overview while the job search can't run yet. @param {Setup} s */
function setupNotice(s) {
  /** @type {string[]} */
  const missing = [];
  if (!s.cv.pdf && !s.cv.text) missing.push('upload your CV');
  if (!s.profile.titles.length) missing.push('let your assistant fill your profile');
  if (!s.countries.length) missing.push('pick target countries');
  if (!missing.length) return null;
  return h('div', { class: 'callout notice' }, h('strong', null, 'Finish setting up the job search: '),
    `${missing.join(', ')}. `, h('a', { href: '#/settings' }, 'Open Settings'));
}

/** @param {string} tone */
function toneClass(tone) {
  return STATUS_ORDER.includes(/** @type {any} */ (tone)) ? `s-${tone}` : `t-${tone}`;
}

// ---------- CVs ----------

const BASE_CV = { title: 'Your CV', sub: 'The PDF you uploaded', url: '/api/cv', download: 'cv.pdf' };

/**
 * Show a PDF over the page, with links to open it in a tab or download it. Esc, × or a click outside closes it.
 * @param {{ title: string, sub?: string, url: string, download?: string }} cv
 */
function openCvViewer(cv) {
  document.querySelector('dialog.viewer')?.close();
  const close = h('button', { class: 'btn viewer-close', type: 'button', 'aria-label': 'Close' }, '×');
  const dlg = /** @type {HTMLDialogElement} */ (h('dialog', { class: 'viewer', 'aria-label': cv.title },
    h('div', { class: 'viewer-head' },
      h('div', { class: 'viewer-title' }, h('strong', { class: 'ellipsis' }, cv.title), cv.sub ? h('span', { class: 'muted small ellipsis' }, cv.sub) : null),
      h('div', { class: 'actions' },
        h('a', { class: 'btn', href: cv.url, target: '_blank', rel: 'noopener' }, 'Open in new tab', icon('external')),
        h('a', { class: 'btn', href: cv.url, download: cv.download ?? 'cv.pdf' }, 'Download'),
        close)),
    h('iframe', { class: 'viewer-frame', src: cv.url, title: cv.title })));
  close.addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

/** A PDF row with a View button. @param {string} name @param {string} meta @param {() => void} view @param {string} [hint] */
function cvFile(name, meta, view, hint) {
  return h('div', { class: 'file' },
    h('span', { class: 'pill s-rejected', 'aria-hidden': 'true' }, 'PDF'),
    h('div', { class: 'file-meta' },
      h('div', { class: 'ellipsis', title: hint ?? name }, name),
      h('div', { class: 'muted small' }, meta)),
    h('button', { class: 'btn', type: 'button', onclick: view }, icon('pdf'), 'View'));
}

/** Your main CV, shown on its own page. Tailored CVs never replace it; each one opens from its job's page. */
async function renderMyCv() {
  /** @type {Setup} */
  let s;
  try {
    s = await loadSetup();
  } catch {
    if (!onMyCv()) return;
    app.replaceChildren(backLink(), h('div', { class: 'card empty' }, 'Could not load your CV. Is the server running?'));
    return;
  }
  if (!onMyCv()) return;
  document.title = 'My CV — MY-Tracker';
  const reload = () => { if (onMyCv()) renderMyCv(); };

  const head = h('div', { class: 'title-block' },
    h('div', null, h('h1', null, 'My CV'),
      h('p', { class: 'subtitle' }, s.cv.pdf && s.cv.pdfAt ? `Uploaded ${relativeTime(s.cv.pdfAt)}` : 'The CV your assistant starts from for every job')),
    h('div', { class: 'actions' },
      s.cv.pdf ? h('a', { class: 'btn', href: BASE_CV.url, target: '_blank', rel: 'noopener' }, 'Open in new tab', icon('external')) : null,
      s.cv.pdf ? h('a', { class: 'btn', href: BASE_CV.url, download: BASE_CV.download }, 'Download') : null,
      cvUploadButton(s.cv.pdf ? 'Replace PDF' : 'Upload PDF', reload)));
  const body = s.cv.pdf
    ? h('section', { class: 'card cv-page' }, h('iframe', { class: 'cv-page-frame', src: BASE_CV.url, title: 'My CV' }))
    : h('div', { class: 'card empty' }, s.cv.text
      ? 'Your CV is saved as text only. Upload the PDF to see it here.'
      : 'No CV yet. Upload your CV as a PDF to see it here.');
  app.replaceChildren(backLink(), head, body,
    h('p', { class: 'muted small' }, 'CVs your assistant tailors for a job are kept apart and never change this one. Open them from the job’s page.'));
}

// ---------- Router ----------

/** @param {number} id */
function onJobPage(id) {
  return location.hash === `#/job/${id}`;
}

function onSettings() {
  return location.hash === '#/settings';
}

function setupStep() {
  const m = /^#\/setup(?:\/([1-4]))?$/.exec(location.hash);
  return m ? Number(m[1] ?? 1) : 0;
}

function onMyCv() {
  return location.hash === '#/cv';
}

function onOverview() {
  return !/^#\/job\/\d+$/.test(location.hash) && !onSettings() && !onMyCv() && !setupStep();
}

async function route() {
  const m = /^#\/job\/(\d+)$/.exec(location.hash);
  document.querySelector('dialog.viewer')?.close();
  for (const [link, here] of /** @type {const} */ ([[settingsLink, onSettings()], [cvLink, onMyCv()]])) {
    if (here) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (m) {
    await renderDetail(Number(m[1]));
  } else if (onSettings()) {
    await renderSettings();
  } else if (onMyCv()) {
    await renderMyCv();
  } else if (setupStep()) {
    await renderSetup(setupStep());
  } else {
    const [, setup] = await Promise.all([
      loadJobs().catch(() => toast('Could not load jobs. Is the server running?')),
      loadSetup().catch(() => null),
    ]);
    if (!onOverview()) return; // a job was opened while the list was loading
    if (setup && !setup.setupDone) {
      location.replace('#/setup/1');
      return;
    }
    renderOverview(setup);
  }
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
checkServer();
setInterval(checkServer, 30_000);
route();
