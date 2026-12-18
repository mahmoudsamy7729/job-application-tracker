const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

/** common.js's linkedinApi, with `fetch` played by the test. */
function api(fetch) {
  const context = vm.createContext({ fetch, createQueue: () => ({}), navigator: {}, chrome: {}, JSON, Error });
  return vm.runInContext(`${readFileSync(join(__dirname, '..', 'common.js'), 'utf8')}\n;linkedinApi`, context);
}

test('linkedinApi marks a failed fetch as offline and keeps the HTTP status otherwise', async () => {
  const offline = await api(async () => { throw new TypeError('Failed to fetch'); }).startRun().catch((e) => e);
  assert.equal(offline.offline, true);
  const refused = await api(async () => ({ ok: false, status: 400, json: async () => ({ error: 'Fill the job titles in Settings first.' }) }))
    .startRun().catch((e) => e);
  assert.equal(refused.status, 400);
  assert.equal(refused.offline, undefined);
  assert.equal(refused.message, 'Fill the job titles in Settings first.');
});

test('linkedinApi sends the run id in the finish URL', async () => {
  let seen;
  await api(async (url, opts) => { seen = [url, opts.method, JSON.parse(opts.body)]; return { ok: true, status: 200, json: async () => ({ ok: true }) }; })
    .finishRun('run 1', { state: 'done' });
  assert.deepEqual(seen, ['http://127.0.0.1:4177/api/linkedin/runs/run%201', 'PUT', { state: 'done' }]);
});
