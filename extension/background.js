importScripts('queue.js', 'common.js');

async function flushAndBadge() {
  await updateBadge(await queue.flush());
}

chrome.runtime.onInstalled.addListener(() => chrome.alarms.create('flush', { periodInMinutes: 5 }));
chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create('flush', { periodInMinutes: 5 });
  void flushAndBadge();
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'flush') void flushAndBadge();
});
