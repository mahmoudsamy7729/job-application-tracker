importScripts('queue.js', 'common.js', 'linkedin.js', 'collector.js');

async function flushAndBadge() {
  await updateBadge(await queue.flush());
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Waits until the tab finished loading (at most 30 s; the page readers wait for the cards themselves). */
async function waitLoaded(tabId) {
  await sleep(1000); // let a navigation that was just asked for begin
  for (let t = 0; t < 58; t++) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete') return;
    await sleep(500);
  }
}

/** Runs a reader from linkedin.js in the collector's tab, injecting the file once per page load. */
async function inPage(tabId, func, args = []) {
  const [{ result: ready }] = await chrome.scripting.executeScript({ target: { tabId }, func: () => typeof collectCardsInPage === 'function' });
  if (!ready) await chrome.scripting.executeScript({ target: { tabId }, files: ['linkedin.js'] });
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return result;
}

const linkedin = createCollector({
  api: linkedinApi,
  browser: {
    async openTab(url) {
      const tab = await chrome.tabs.create({ url, active: false });
      await waitLoaded(tab.id);
      return tab.id;
    },
    async navigate(tabId, url) {
      await chrome.tabs.update(tabId, { url });
      await waitLoaded(tabId);
    },
    collectCards: (tabId) => inPage(tabId, () => collectCardsInPage()),
    openJob: (tabId, id) => inPage(tabId, (jobId) => openJobInPage(jobId), [id]),
    closeTab: (tabId) => chrome.tabs.remove(tabId),
    // Tab ids start over when the browser restarts: a saved id is ours only while it still shows LinkedIn.
    isOurTab: async (tabId) => {
      try {
        return /^https:\/\/www\.linkedin\.com\//.test((await chrome.tabs.get(tabId)).url || '');
      } catch (_) {
        return false;
      }
    },
  },
  store: {
    get: async () => (await chrome.storage.local.get('linkedinState')).linkedinState || null,
    set: (state) => chrome.storage.local.set({ linkedinState: state }),
  },
  status: (run) => chrome.storage.local.set({ linkedinRun: run }),
  sleep,
  random: Math.random,
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'linkedin:start') void linkedin.start();
  if (msg && msg.type === 'linkedin:stop') void linkedin.stop();
});

const createAlarms = () => {
  chrome.alarms.create('flush', { periodInMinutes: 5 });
  // Wakes the service worker if the browser stopped it in the middle of a LinkedIn run.
  chrome.alarms.create('linkedin-resume', { periodInMinutes: 1 });
};
chrome.runtime.onInstalled.addListener(createAlarms);
chrome.runtime.onStartup.addListener(() => {
  createAlarms();
  void flushAndBadge();
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'flush') void flushAndBadge();
  if (alarm.name === 'linkedin-resume') void linkedin.resume();
});

// A restarted service worker continues a saved run.
void linkedin.resume();
