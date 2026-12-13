// Shared by the popup and the service worker.
const API = 'http://127.0.0.1:4177/api/jobs';

const queueStorage = {
  get: async () => (await chrome.storage.local.get('pendingJobs')).pendingJobs || [],
  set: async (jobs) => chrome.storage.local.set({ pendingJobs: jobs }),
};

async function postJob(job) {
  const res = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(job) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

// One lock shared by the popup and the service worker, so their queue writes never interleave.
const queueLock = (fn) => navigator.locks.request('my-tracker-pending-jobs', fn);

const queue = createQueue(queueStorage, postJob, queueLock);

async function updateBadge(count) {
  await chrome.action.setBadgeText({ text: count ? String(count) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#9a6700' });
}
