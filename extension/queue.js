// Offline-safe save queue. Classic script: works in the popup, the service worker and Node tests.
//
// storage: { get(): Promise<Entry[]>, set(entries): Promise<void> }   Entry = { qid, job }
// post(job): Promise<{created: boolean}>; rejects with err.status for HTTP errors, without it for network errors.
// lock(fn): runs fn exclusively across popup and service worker (navigator.locks); optional.
//
// A job is written to storage BEFORE it is sent, and removed by its id only once the server answered,
// so closing the popup mid-request or two flushes running at once can never lose it.
function createQueue(storage, post, lock) {
  const exclusive = lock || ((fn) => fn());
  const isInvalid = (err) => err && err.status === 400;
  const isNetwork = (err) => !err || err.status === undefined;
  let counter = 0;
  const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${counter++}`;

  const add = (entry) => exclusive(async () => {
    const entries = await storage.get();
    entries.push(entry);
    await storage.set(entries);
  });
  const remove = (qid) => exclusive(async () => {
    const entries = await storage.get();
    await storage.set(entries.filter((e) => e.qid !== qid));
  });

  async function pending() {
    return (await storage.get()).length;
  }

  async function save(job) {
    const entry = { qid: newId(), job };
    await add(entry);
    try {
      const { created } = await post(job);
      await remove(entry.qid);
      return { status: created ? 'created' : 'updated', pending: await pending() };
    } catch (err) {
      if (isInvalid(err)) {
        await remove(entry.qid);
        return { status: 'invalid', error: err.message, pending: await pending() };
      }
      return { status: 'queued', pending: await pending() };
    }
  }

  async function flush() {
    for (const entry of await storage.get()) {
      try {
        await post(entry.job);
        await remove(entry.qid);
      } catch (err) {
        if (isInvalid(err)) await remove(entry.qid);
        else if (isNetwork(err)) break; // server is down: don't wait on every job
      }
    }
    return pending();
  }

  return { save, flush, pending };
}

if (typeof module !== 'undefined') module.exports = { createQueue };
