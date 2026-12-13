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

function refreshSaveButton() {
  $('save').disabled = !($('title').value.trim() && $('company').value.trim());
}

async function readActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return {};
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['extract.js'] });
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => extractJob(document, location),
    });
    return result || { url: tab.url };
  } catch (_) {
    // chrome:// pages, the Web Store and PDFs can't be read: the user fills the form.
    return { url: tab.url || '' };
  }
}

async function init() {
  showPending(await queue.flush());
  const job = await readActiveTab();
  for (const f of fields) $(f).value = job[f] || '';
  $('form').dataset.source = job.source || '';
  refreshSaveButton();
  (job.title ? $('save') : $('title')).focus();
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

void init();
