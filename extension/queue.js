// Offline queue for saves. Classic script: works in the popup, the service worker and Node tests.
// storage: { get(): Promise<Job[]>, set(jobs): Promise<void> }
// post(job): Promise<{created: boolean}>; rejects with err.status set for HTTP errors, without it for network errors.
function createQueue(storage, post) {
  const isInvalid = (err) => err && err.status === 400;

  async function pending() {
    return (await storage.get()).length;
  }

  async function save(job) {
    try {
      const { created } = await post(job);
      return { status: created ? 'created' : 'updated', pending: await pending() };
    } catch (err) {
      if (isInvalid(err)) return { status: 'invalid', error: err.message, pending: await pending() };
      const queued = await storage.get();
      queued.push(job);
      await storage.set(queued);
      return { status: 'queued', pending: queued.length };
    }
  }

  async function flush() {
    const queued = await storage.get();
    const keep = [];
    for (const job of queued) {
      try {
        await post(job);
      } catch (err) {
        if (!isInvalid(err)) keep.push(job);
      }
    }
    // Jobs saved while flushing were appended after our snapshot; keep them too.
    const latest = await storage.get();
    const next = keep.concat(latest.slice(queued.length));
    await storage.set(next);
    return next.length;
  }

  return { save, flush, pending };
}

if (typeof module !== 'undefined') module.exports = { createQueue };
