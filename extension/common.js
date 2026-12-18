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

// The LinkedIn collector's calls (see server/src/http.ts). Errors carry err.status, like postJob, or err.offline.
const LINKEDIN_API = 'http://127.0.0.1:4177/api/linkedin';

async function callTracker(method, path, body) {
  let res;
  try {
    res = await fetch(LINKEDIN_API + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  } catch (cause) {
    const err = new Error("MY-Tracker isn't running");
    err.offline = true;
    err.cause = cause;
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

const linkedinApi = {
  startRun: () => callTracker('POST', '/runs'),
  postCards: (body) => callTracker('POST', '/cards', body),
  postDetails: (body) => callTracker('POST', '/details', body),
  finishRun: (runId, body) => callTracker('PUT', `/runs/${encodeURIComponent(runId)}`, body),
};
