// MY-Tracker dashboard. Job text comes from other websites, so it only ever reaches the page
// through text nodes and attribute setters (see `h`), never as HTML.
import {
  STATUS_ORDER, PICKABLE, statusLabel, countByStatus, filterJobs, sortJobs, relativeTime, formatDate,
  lastUpdate, timeline,
} from './view.js';

/** @typedef {import('./view.js').Job} Job */
/** @typedef {import('./view.js').JobEvent} JobEvent */

const app = /** @type {HTMLElement} */ (document.getElementById('app'));
const toastEl = /** @type {HTMLElement} */ (document.getElementById('toast'));
const serverEl = /** @type {HTMLElement} */ (document.getElementById('server-status'));
const settingsLink = /** @type {HTMLElement} */ (document.getElementById('settings-link'));

/** Cards on the overview, in the Figma order (withdrawn stays in the filter menu only). */
const CARD_STATUSES = ['all', 'saved', 'applied', 'assessment', 'interview', 'offer', 'rejected', 'ghosted'];

const state = {
  /** @type {Job[]} */ jobs: [],
  /** @type {string} */ status: 'all',
  search: '',
  /** @type {'newest'|'oldest'|'updated'} */ sort: 'newest',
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

function renderOverview() {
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
  h('option', { value: 'updated', selected: state.sort === 'updated' }, 'Last update'));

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
      ...['Job', 'Location', 'Status', 'Applied', 'Last update', 'CV'].map((t, i) =>
        h('span', { role: 'columnheader', class: ['c-job', 'c-location', 'c-status', 'c-applied', 'c-update', 'c-cv'][i] }, t))),
    rows, foot);

  app.replaceChildren(
    h('div', null, h('h1', null, 'Your applications'), h('p', { class: 'subtitle' }, subtitle)),
    stats, table);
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
    h('div', { class: 'cell c-applied' }, j.appliedAt ? formatDate(j.appliedAt) : '—'),
    h('div', { class: 'cell c-update' },
      h('div', { class: 'ellipsis', title: upd.text }, upd.text),
      h('div', { class: 'muted small' }, relativeTime(upd.at))),
    h('div', { class: 'cell c-cv' }, j.hasCv
      ? h('a', { class: 'cv-link', href: `/api/jobs/${j.id}/cv`, target: '_blank', rel: 'noopener',
        onclick: (/** @type {Event} */ e) => e.stopPropagation() }, 'PDF ↗')
      : h('span', { class: 'muted' }, '—')));
}

// ---------- Job detail ----------

/** @param {number} id */
async function renderDetail(id) {
  /** @type {Job & { events: JobEvent[] }} */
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
      h('div', { class: 'stack' }, detailsCard(job, posting), cvCard(job), timelineCard(job))));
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

/** @param {Job & { events: JobEvent[] }} job */
function cvCard(job) {
  const cvEvent = [...job.events].reverse().find((e) => e.type === 'cv');
  const body = job.hasCv
    ? h('div', { class: 'file' },
      h('span', { class: 'pill s-rejected', 'aria-hidden': 'true' }, 'PDF'),
      h('div', { class: 'file-meta' },
        h('div', { class: 'ellipsis', title: cvEvent?.text ?? '' }, cvEvent?.text ?? 'Tailored CV'),
        h('div', { class: 'muted small' }, cvEvent ? `Made by Claude · ${formatDate(cvEvent.at)}` : 'Made by Claude')),
      h('a', { class: 'btn', href: `/api/jobs/${job.id}/cv`, target: '_blank', rel: 'noopener' }, 'Open', icon('external')))
    : h('p', { class: 'muted' }, 'No tailored CV yet.');
  return h('section', { class: 'card' }, h('div', { class: 'card-body' },
    h('h2', null, 'Tailored CV'), body,
    h('p', { class: 'muted small description' },
      `${job.hasCv ? 'Need a new version?' : 'Want one?'} Ask Claude: “tailor my CV for the ${job.company} job”.`)));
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

/** @typedef {{ code: string, name: string, geoId: number, selected: boolean }} Country */

async function renderSettings() {
  /** @type {{ countries: Country[] }} */
  let data;
  try {
    data = await api('/api/settings');
  } catch {
    if (!onSettings()) return;
    app.replaceChildren(backLink(), h('div', { class: 'card empty' }, 'Could not load the settings. Is the server running?'));
    return;
  }
  if (!onSettings()) return; // the person moved on while this was loading
  document.title = 'Search settings — MY-Tracker';

  const boxes = data.countries.map((c) =>
    /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', name: 'country', value: c.code, checked: c.selected })));
  const count = h('span', { class: 'muted small', 'aria-live': 'polite' });
  const save = /** @type {HTMLButtonElement} */ (h('button', { class: 'btn primary', type: 'submit' }, 'Save'));
  const updateCount = () => {
    const n = boxes.filter((b) => b.checked).length;
    count.textContent = n === 0 ? 'No countries selected: the job search will ask you to pick some.' : `${n} selected`;
  };

  const form = h('form', { class: 'card-body' },
    h('h2', null, 'Target countries'),
    h('p', { class: 'muted' }, 'The job-search skill looks for jobs on LinkedIn in these countries.'),
    h('div', { class: 'country-grid' }, ...data.countries.map((c, i) => h('label', { class: 'country' }, boxes[i], c.name))),
    h('div', { class: 'form-foot' }, count, save));
  form.addEventListener('change', updateCount);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    save.disabled = true;
    try {
      const countries = boxes.filter((b) => b.checked).map((b) => b.value);
      await api('/api/settings', { method: 'PUT', body: JSON.stringify({ countries }) });
      toast('Search settings saved');
    } catch (e) {
      toast(`Could not save: ${/** @type {Error} */ (e).message}`);
    } finally {
      save.disabled = false;
    }
  });
  updateCount();

  app.replaceChildren(backLink(),
    h('div', { class: 'title-block' },
      h('div', null, h('h1', null, 'Search settings'), h('p', { class: 'subtitle' }, 'Where the job search looks for jobs'))),
    h('section', { class: 'card' }, form));
}

/** @param {string} tone */
function toneClass(tone) {
  return STATUS_ORDER.includes(/** @type {any} */ (tone)) ? `s-${tone}` : `t-${tone}`;
}

// ---------- Router ----------

/** @param {number} id */
function onJobPage(id) {
  return location.hash === `#/job/${id}`;
}

function onSettings() {
  return location.hash === '#/settings';
}

function onOverview() {
  return !/^#\/job\/\d+$/.test(location.hash) && !onSettings();
}

async function route() {
  const m = /^#\/job\/(\d+)$/.exec(location.hash);
  if (onSettings()) settingsLink.setAttribute('aria-current', 'page');
  else settingsLink.removeAttribute('aria-current');
  if (m) {
    await renderDetail(Number(m[1]));
  } else if (onSettings()) {
    await renderSettings();
  } else {
    try {
      await loadJobs();
    } catch {
      toast('Could not load jobs. Is the server running?');
    }
    if (!onOverview()) return; // a job was opened while the list was loading
    renderOverview();
  }
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
checkServer();
setInterval(checkServer, 30_000);
route();
