// The LinkedIn collector: walks the results pages of every country × title in its own tab, at a person's pace,
// sends the cards to MY-Tracker, opens the jobs MY-Tracker grants and sends their descriptions. No model involved.
// Progress is saved after every page and every job, so a run continues when the browser restarts the service worker.
// Classic script: loaded by the service worker and by the Node tests.
//
// deps: { api, browser, store, status, sleep, random }, see the plan (docs/superpowers/plans/2026-12-18-linkedin-collector.md, Task 5).

const PAGE_SIZE = 25;
const resultsUrl = (search, postedParam, page) =>
  `https://www.linkedin.com/jobs/search-results/?keywords=${encodeURIComponent(search.title)}&geoId=${search.geoId}`
  + `&f_TPR=${postedParam}&sortBy=DD${page ? `&start=${page * PAGE_SIZE}` : ''}`;

function createCollector(deps) {
  const { api, browser, store } = deps;
  let deciding = null; // a run() reading its saved state or starting a run
  let looping = false;
  let stopRequested = false;

  const where = (st) => {
    const s = st.searches[Math.min(st.search, st.searches.length - 1)];
    return `${s.name} × ${s.title} page ${Math.max(st.page, 1)}`;
  };
  const report = (st, state, extra = {}) =>
    deps.status({ state, step: st ? where(st) : '', counts: st ? st.counts : { pages: 0, cards: 0, opened: 0 }, ...extra, at: new Date().toISOString() });
  const save = (st) => store.set(st);

  /** Closes the collector's tab, only if it still is ours (tab ids start over when the browser restarts). */
  async function closeOurTab(st) {
    if (st && st.tabId != null && await browser.isOurTab(st.tabId).catch(() => false)) await browser.closeTab(st.tabId).catch(() => {});
  }

  /** Ends the run as stopped: the tracker records why, the tab closes unless LinkedIn blocked us (the user looks at it). */
  async function halt(st, why, keepTab) {
    await api.finishRun(st.runId, { state: 'stopped', stopped: why }).catch(() => {});
    if (!keepTab) await closeOurTab(st);
    await save(null);
    await report(st, 'stopped', { stopped: why });
  }

  /** The tracker can't be reached, refused a step, or the tab failed: the run can't go on. */
  async function fail(st, err) {
    const message = (err && err.message) || String(err);
    const why = err && err.offline ? "MY-Tracker isn't running. Start it and collect again."
      : err && err.status !== undefined ? message
      : `The LinkedIn tab failed (${message})${st ? ` on ${where(st)}` : ''}.`;
    if (st && !(err && err.offline)) await api.finishRun(st.runId, { state: 'stopped', stopped: why }).catch(() => {});
    await closeOurTab(st);
    await save(null);
    await report(st, 'error', { stopped: why });
  }

  async function loop(st) {
    try {
      if (st.tabId != null && !(await browser.isOurTab(st.tabId).catch(() => false))) {
        // The browser restarted: the old tab is gone, and its id may now be one of the user's tabs. Load the page
        // again in a new tab; the tracker grants its unread jobs again.
        if (st.toOpen.length) Object.assign(st, { page: Math.max(0, st.page - 1), lastPage: false });
        Object.assign(st, { tabId: null, toOpen: [] });
        await save(st);
      }
      while (st.search < st.searches.length) {
        if (stopRequested) return await halt(st, `stopped by you on ${where(st)}`, false);
        if (st.toOpen.length) {
          const id = st.toOpen[0];
          await deps.sleep(4000 + deps.random() * 3000);
          const r = await browser.openJob(st.tabId, id);
          if (r && r.blocked) return await halt(st, `LinkedIn showed a security check (${r.blocked}) on ${where(st)}`, true);
          if (r && !r.missing) {
            try {
              await api.postDetails({ runId: st.runId, id, header: r.header, description: r.description });
              st.counts.opened++;
            } catch (err) {
              if (err.status === undefined) throw err; // offline: the run can't go on; a refused job is only skipped
            }
          }
          st.toOpen.shift();
          await save(st);
          await report(st, 'running');
          continue;
        }
        if (st.lastPage || st.page >= st.pagesPerTitle) {
          Object.assign(st, { search: st.search + 1, page: 0, lastPage: false });
          await save(st);
          continue;
        }
        const search = st.searches[st.search];
        const url = resultsUrl(search, st.postedParam, st.page);
        await deps.sleep(5000 + deps.random() * 5000);
        if (st.tabId == null) {
          st.tabId = await browser.openTab(url);
          await save(st);
        } else {
          await browser.navigate(st.tabId, url);
        }
        st.page++;
        const page = await browser.collectCards(st.tabId);
        if (page.blocked) return await halt(st, `LinkedIn showed a security check (${page.blocked}) on ${where(st)}`, true);
        const { open } = await api.postCards({ runId: st.runId, country: search.country, title: search.title, cards: page.cards });
        st.counts.pages++;
        st.counts.cards += page.cards.length;
        st.toOpen = open;
        st.lastPage = page.cards.length < PAGE_SIZE;
        await save(st);
        await report(st, 'running');
      }
      await api.finishRun(st.runId, { state: 'done' });
      await closeOurTab(st);
      await save(null);
      await report(st, 'done');
    } catch (err) {
      await fail(st, err);
    }
  }

  // One run at a time. A start that comes while a resume is still reading its saved state (the popup's message
  // wakes a sleeping service worker, whose first act is to resume) waits for that answer instead of being dropped.
  async function run(getState) {
    while (deciding) await deciding;
    if (looping) return;
    let st = null;
    deciding = (async () => { st = await getState(); })();
    try {
      await deciding;
    } finally {
      deciding = null;
    }
    if (!st) return;
    looping = true;
    stopRequested = false;
    try {
      await loop(st);
    } finally {
      looping = false;
    }
  }

  return {
    /** Starts a new run, unless one is running or saved (resume continues that one). */
    start: () => run(async () => {
      if (await store.get()) return null;
      let plan;
      try {
        plan = await api.startRun();
      } catch (err) {
        await fail(null, err);
        return null;
      }
      const st = {
        runId: plan.runId, searches: plan.searches, postedParam: plan.postedParam, pagesPerTitle: plan.pagesPerTitle,
        search: 0, page: 0, lastPage: false, tabId: null, toOpen: [], counts: { pages: 0, cards: 0, opened: 0 },
      };
      await save(st);
      await report(st, 'running');
      return st;
    }),
    /** Continues a saved run after the service worker restarted. */
    resume: () => run(() => store.get()),
    /** Stops the running run at its next step, or ends a saved run nobody is running. */
    async stop() {
      if (looping) {
        stopRequested = true;
        return;
      }
      const st = await store.get();
      if (st) await halt(st, `stopped by you on ${where(st)}`, false);
    },
  };
}

if (typeof module !== 'undefined') module.exports = { createCollector, resultsUrl };
