const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createQueue } = require('../queue.js');

function memoryStorage() {
  let items = [];
  return {
    get: async () => items.slice(),
    set: async (next) => { items = next.slice(); },
    urls: () => items.map((e) => e.job.url),
    seed: (jobs) => { items = jobs.map((job, i) => ({ qid: `seed-${i}`, job })); },
  };
}

// Same contract as navigator.locks.request(name, fn): runs fn exclusively.
function mutex() {
  let tail = Promise.resolve();
  return (fn) => {
    const run = tail.then(fn);
    tail = run.catch(() => {});
    return run;
  };
}

function httpError(status, message) {
  const e = new Error(message || `HTTP ${status}`);
  e.status = status;
  return e;
}
const offline = () => new TypeError('Failed to fetch');
const tick = () => new Promise((r) => setTimeout(r, 5));
const job = (n) => ({ title: `Job ${n}`, company: 'Acme', url: `https://acme.com/${n}` });

test('online save is created and nothing stays queued', async () => {
  const storage = memoryStorage();
  const q = createQueue(storage, async () => ({ created: true }), mutex());
  assert.deepEqual(await q.save(job(1)), { status: 'created', pending: 0 });
  assert.deepEqual(storage.urls(), []);
});

test('online save of a known job is updated', async () => {
  const q = createQueue(memoryStorage(), async () => ({ created: false }), mutex());
  assert.deepEqual(await q.save(job(1)), { status: 'updated', pending: 0 });
});

test('save writes the job to storage before sending it', async () => {
  const storage = memoryStorage();
  let seenWhilePosting = null;
  const q = createQueue(storage, async (j) => {
    seenWhilePosting = storage.urls();
    assert.equal(j.qid, undefined, 'the queue id is not sent to the server');
    return { created: true };
  }, mutex());
  await q.save(job(1));
  assert.deepEqual(seenWhilePosting, ['https://acme.com/1']);
});

test('offline saves are queued and flushed later', async () => {
  const storage = memoryStorage();
  let online = false;
  const sent = [];
  const q = createQueue(storage, async (j) => {
    if (!online) throw offline();
    sent.push(j.url);
    return { created: true };
  }, mutex());
  assert.deepEqual(await q.save(job(1)), { status: 'queued', pending: 1 });
  assert.deepEqual(await q.save(job(2)), { status: 'queued', pending: 2 });
  assert.equal(await q.pending(), 2);
  online = true;
  assert.equal(await q.flush(), 0);
  assert.deepEqual(sent, ['https://acme.com/1', 'https://acme.com/2']);
  assert.deepEqual(storage.urls(), []);
});

test('flush stops at the first network error', async () => {
  const storage = memoryStorage();
  storage.seed([job(1), job(2), job(3)]);
  let calls = 0;
  const q = createQueue(storage, async () => { calls++; throw offline(); }, mutex());
  assert.equal(await q.flush(), 3);
  assert.equal(calls, 1);
});

test('flush keeps jobs the server failed on and goes on', async () => {
  const storage = memoryStorage();
  storage.seed([job(1), job(2)]);
  const q = createQueue(storage, async (j) => {
    if (j.url.endsWith('/1')) throw httpError(500);
    return { created: true };
  }, mutex());
  assert.equal(await q.flush(), 1);
  assert.deepEqual(storage.urls(), ['https://acme.com/1']);
});

test('concurrent flushes and an offline save keep the new job', async () => {
  const storage = memoryStorage();
  storage.seed([job(1), job(2)]);
  const q = createQueue(storage, async (j) => {
    await tick();
    if (j.url.endsWith('/9')) throw offline();
    return { created: true };
  }, mutex());
  const [, , saved] = await Promise.all([q.flush(), q.flush(), q.save(job(9))]);
  assert.equal(saved.status, 'queued');
  assert.deepEqual(storage.urls(), ['https://acme.com/9']);
});

test('a 400 is invalid and not queued', async () => {
  const storage = memoryStorage();
  const q = createQueue(storage, async () => { throw httpError(400, 'title is required'); }, mutex());
  assert.deepEqual(await q.save(job(1)), { status: 'invalid', error: 'title is required', pending: 0 });
  assert.deepEqual(storage.urls(), []);
});

test('flush drops jobs the server rejects as invalid', async () => {
  const storage = memoryStorage();
  storage.seed([job(1)]);
  const q = createQueue(storage, async () => { throw httpError(400); }, mutex());
  assert.equal(await q.flush(), 0);
});

test('a 500 on save is queued for retry', async () => {
  const q = createQueue(memoryStorage(), async () => { throw httpError(500); }, mutex());
  assert.equal((await q.save(job(1))).status, 'queued');
});

test('works without a lock function', async () => {
  const q = createQueue(memoryStorage(), async () => ({ created: true }));
  assert.equal((await q.save(job(1))).status, 'created');
});
