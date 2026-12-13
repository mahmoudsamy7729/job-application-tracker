const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createQueue } = require('../queue.js');

function memoryStorage() {
  let items = [];
  return { get: async () => items.slice(), set: async (next) => { items = next.slice(); }, peek: () => items };
}

function httpError(status) {
  const e = new Error(`HTTP ${status}`);
  e.status = status;
  return e;
}

const job = (n) => ({ title: `Job ${n}`, company: 'Acme', url: `https://acme.com/${n}` });

test('online save is created', async () => {
  const q = createQueue(memoryStorage(), async () => ({ created: true }));
  assert.deepEqual(await q.save(job(1)), { status: 'created', pending: 0 });
});

test('online save of a known job is updated', async () => {
  const q = createQueue(memoryStorage(), async () => ({ created: false }));
  assert.deepEqual(await q.save(job(1)), { status: 'updated', pending: 0 });
});

test('offline saves are queued and flushed later', async () => {
  const storage = memoryStorage();
  let online = false;
  const sent = [];
  const q = createQueue(storage, async (j) => {
    if (!online) throw new TypeError('Failed to fetch');
    sent.push(j.url);
    return { created: true };
  });
  assert.deepEqual(await q.save(job(1)), { status: 'queued', pending: 1 });
  assert.deepEqual(await q.save(job(2)), { status: 'queued', pending: 2 });
  assert.equal(await q.pending(), 2);
  online = true;
  assert.equal(await q.flush(), 0);
  assert.deepEqual(sent, ['https://acme.com/1', 'https://acme.com/2']);
  assert.deepEqual(storage.peek(), []);
});

test('flush keeps the jobs that still fail', async () => {
  const storage = memoryStorage();
  await storage.set([job(1), job(2)]);
  const q = createQueue(storage, async (j) => {
    if (j.url.endsWith('/2')) throw new TypeError('Failed to fetch');
    return { created: true };
  });
  assert.equal(await q.flush(), 1);
  assert.deepEqual(storage.peek().map((j) => j.url), ['https://acme.com/2']);
});

test('a 400 is invalid and not queued', async () => {
  const storage = memoryStorage();
  const q = createQueue(storage, async () => { const e = httpError(400); e.message = 'title is required'; throw e; });
  assert.deepEqual(await q.save(job(1)), { status: 'invalid', error: 'title is required', pending: 0 });
  assert.deepEqual(storage.peek(), []);
});

test('flush drops jobs the server rejects as invalid', async () => {
  const storage = memoryStorage();
  await storage.set([job(1)]);
  const q = createQueue(storage, async () => { throw httpError(400); });
  assert.equal(await q.flush(), 0);
});

test('a 500 is queued for retry', async () => {
  const q = createQueue(memoryStorage(), async () => { throw httpError(500); });
  assert.equal((await q.save(job(1))).status, 'queued');
});
