const $ = (id) => document.getElementById(id);
const fields = ['title', 'company', 'location', 'url', 'description'];

function setStatus(text, kind) {
  $('status').textContent = text;
  $('status').className = kind || '';
}

function showPending(n) {
  $('pending').textContent = n ? `${n} job${n === 1 ? '' : 's'} waiting to be sent to MY-Tracker.` : '';
  void updateBadge(n);
}

function isWebUrl(value) {
  try {
    const u = new URL(value.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch (_) {
    return false;
  }
}

// The server rejects these too; checking here means a job saved offline can't be dropped later as invalid.
function refreshSaveButton() {
  const urlOk = isWebUrl($('url').value);
  $('url').setCustomValidity(urlOk ? '' : 'Needs a web link (http or https)');
  $('save').disabled = !($('title').value.trim() && $('company').value.trim() && urlOk);
}

// The page's job (form mode), or { list } when the page is a list of jobs (picker mode).
async function readActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return {};
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['extract.js'] });
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const list = listJobs(document, location);
        return list.length ? { list } : extractJob(document, location);
      },
    });
    return result || { url: tab.url };
  } catch (_) {
    // chrome:// pages, the Web Store and PDFs can't be read: the user fills the form.
    return { url: tab.url || '' };
  }
}

// A card only has title, company and place: read the job's own page for the description.
// Fetched here, not in the tab: Google Careers blocks parsing HTML from page scripts (Trusted Types).
async function readFullJob(card) {
  try {
    const res = await fetch(card.url, { credentials: 'include' });
    if (!res.ok) return card;
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const full = extractJob(doc, new URL(card.url));
    const job = { ...card };
    for (const f of fields) if (full[f]) job[f] = full[f];
    return job;
  } catch (_) {
    return card;
  }
}

const RESULT_TEXT = { created: ['✓ Saved', 'ok'], updated: ['✓ Updated', 'ok'], queued: ['Queued', 'warn'], invalid: ['✗', 'err'] };

function showPicker(list) {
  $('form').hidden = true;
  $('picker').hidden = false;
  const boxes = list.map((card) => {
    const li = document.createElement('li');
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    const info = document.createElement('span');
    const title = document.createElement('span');
    title.className = 'title';
    title.textContent = card.title;
    title.dir = 'auto';
    const meta = document.createElement('span');
    meta.className = 'meta';
    meta.textContent = [card.company, card.location].filter(Boolean).join(' · ');
    const result = document.createElement('span');
    result.className = 'result';
    info.append(title, meta);
    label.append(box, info, result);
    li.append(label);
    $('jobs').append(li);
    return { box, card, result };
  });

  const selected = () => boxes.filter((b) => b.box.checked);
  const refresh = () => {
    const n = selected().length;
    $('save-many').disabled = n === 0;
    $('save-many').textContent = n ? `Save ${n} selected` : 'Save selected';
    $('all').checked = n === boxes.length;
    $('all').indeterminate = n > 0 && n < boxes.length;
  };
  $('jobs').addEventListener('change', refresh);
  $('all').addEventListener('change', () => {
    for (const b of boxes) b.box.checked = $('all').checked;
    refresh();
  });

  $('save-many').addEventListener('click', async () => {
    const chosen = selected();
    $('save-many').disabled = true;
    $('all').disabled = true;
    for (const b of boxes) b.box.disabled = true;
    let done = 0;
    let lastPending = 0;
    const counts = {};
    for (const b of chosen) {
      $('many-status').className = '';
      $('many-status').textContent = `Saving ${done + 1} of ${chosen.length}… keep this open`;
      b.result.textContent = '…';
      const job = await readFullJob(b.card);
      job.applied = false;
      const r = await queue.save(job);
      lastPending = r.pending;
      counts[r.status] = (counts[r.status] || 0) + 1;
      const [text, kind] = RESULT_TEXT[r.status] || ['✗', 'err'];
      b.result.textContent = text;
      b.result.className = `result ${kind}`;
      if (r.error) b.result.title = r.error;
      b.box.checked = false;
      done++;
    }
    showPending(lastPending);
    const saved = (counts.created || 0) + (counts.updated || 0);
    const failed = done - saved - (counts.queued || 0);
    if (counts.queued) {
      $('many-status').className = 'warn';
      $('many-status').textContent = `Server offline — ${counts.queued} saved locally, will retry`;
    } else {
      $('many-status').className = failed ? 'err' : 'ok';
      $('many-status').textContent = `✓ ${saved} saved for later` + (failed ? `, ${failed} could not be saved` : '');
    }
    $('all').disabled = false;
    for (const b of boxes) b.box.disabled = false;
    refresh();
  });
  refresh();
}

async function init() {
  const job = await readActiveTab();
  if (job.list) showPicker(job.list);
  else {
    for (const f of fields) $(f).value = job[f] || '';
    $('form').dataset.source = job.source || '';
    refreshSaveButton();
    (job.title ? $('save') : $('title')).focus();
  }
  // Send anything left from earlier without holding up the form.
  queue.pending().then(showPending);
  queue.flush().then(showPending);
}

$('form').addEventListener('input', refreshSaveButton);

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const job = Object.fromEntries(fields.map((f) => [f, $(f).value.trim()]));
  job.source = $('form').dataset.source || undefined;
  job.applied = document.querySelector('input[name="applied"]:checked').value === 'yes';

  $('save').disabled = true;
  setStatus('Saving…');
  const result = await queue.save(job);
  refreshSaveButton();
  showPending(result.pending);

  if (result.status === 'created') setStatus(job.applied ? '✓ Saved' : '✓ Saved for later', 'ok');
  else if (result.status === 'updated') setStatus('✓ Already tracked — updated', 'ok');
  else if (result.status === 'queued') setStatus(`Server offline — saved locally, will retry (${result.pending} waiting)`, 'warn');
  else setStatus(result.error || 'Could not save', 'err');
});

// The LinkedIn collector runs in the service worker (background.js); the popup starts and stops it and shows its progress.
function linkedinText(run) {
  if (!run) return '';
  const c = run.counts || {};
  const done = `${c.pages || 0} pages, ${c.cards || 0} jobs seen, ${c.opened || 0} opened`;
  if (run.state === 'running') return `Collecting… ${run.step || ''} (${done})`;
  if (run.state === 'done') return `✓ Done: ${done}. Now ask Claude or Codex to search your jobs.`;
  return `${run.state === 'error' ? '✗' : 'Stopped'}: ${run.stopped || ''}`;
}

function showLinkedinRun(run) {
  const running = !!run && run.state === 'running';
  $('li-start').hidden = running;
  $('li-stop').hidden = !running;
  $('li-status').textContent = linkedinText(run);
  $('li-status').className = run ? run.state : '';
}

chrome.storage.local.get('linkedinRun').then((o) => showLinkedinRun(o.linkedinRun));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.linkedinRun) showLinkedinRun(changes.linkedinRun.newValue);
});
$('li-start').addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'linkedin:start' });
  showLinkedinRun({ state: 'running', step: 'starting', counts: {} });
});
$('li-stop').addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'linkedin:stop' });
});

void init();
