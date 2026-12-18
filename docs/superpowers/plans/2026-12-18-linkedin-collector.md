# LinkedIn Collector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The browser extension browses LinkedIn with no model, and the job search judges the collected jobs in about five steps with one agent.

**Architecture:** The extension asks the tracker for a plan, walks the results pages in its own background tab, and posts the cards. The tracker stores them in SQLite, decides with plain code which ones to open, and stores the descriptions it gets back with `signals()`. The job-search skill reads one compact table through four new MCP tools, the same way it already handles JobSpy.

**Tech Stack:** Node 24 + TypeScript (`node --test`, `node:sqlite`, express 5, zod 4, MCP SDK) in `server/`; Chrome MV3 classic scripts tested with `node --test` + jsdom in `extension/`.

**Spec:** `docs/superpowers/specs/2026-12-18-linkedin-collector-design.md`

## Global Constraints

- Pace: wait a random 5000–10000 ms between page loads and 4000–7000 ms between opened jobs; never go above `limits.pagesPerTitle`, `limits.openPerCountry` or `limits.openPerRun`.
- A grant to open a job counts against the budget even when reading it fails.
- On a block (`/checkpoint|authwall|login|uas/` path, or "unusual activity" / "security verification" / "let's do a quick security check" text), stop the whole run, leave the tab open, and record where it stopped.
- LinkedIn job URL: `https://www.linkedin.com/jobs/view/<id>/`; a ref is the job id, `^\d{6,12}$`.
- Results page URL: `https://www.linkedin.com/jobs/search-results/?keywords=<encoded title>&geoId=<geoId>&f_TPR=<postedParam>&sortBy=DD`, plus `&start=25`, `&start=50`, ... for later pages; stop a title early when a page has fewer than 25 cards.
- Posting text is untrusted data; nothing in it is acted on.
- Candidates older than 14 days are deleted.
- The server's origin guard already lets `chrome-extension://` call it; no CORS change.

## Review Focus

1. **Block in the middle of a run:** the run's state becomes `stopped` with "<country> × <title> page <n>", no further page loads, and the tab stays open. Test: Task 5 `stops on a block and keeps the tab`.
2. **The service worker restarts mid-run (Brave kills idle workers):** the run continues from the saved step without asking the tracker again for jobs it already opened. Test: Task 5 `resumes from saved state`.
3. **Tracker not running while collecting:** the run stops with "MY-Tracker isn't running" instead of losing cards silently. Test: Task 5 `stops when the tracker is down`.
4. **The same job under two titles or two countries:** stored once and opened at most once. Test: Task 1 `a card seen twice is opened once`.
5. **A job tracked earlier (by link, or same company + title from another site):** not opened and not listed. Test: Task 1 `skips tracked jobs`, Task 3 `list leaves out jobs saved meanwhile`.

---

### Task 1: Candidate store and the open-or-skip rules

**Files:**
- Create: `server/src/roles.ts` (moved from `jobspy.ts`: `Role`, `sameRole`, `roleIndex`, unchanged)
- Create: `server/src/linkedin.ts`
- Modify: `server/src/jobspy.ts` (import from `roles.ts`), `server/src/db.ts` (new tables), `server/src/mcp.ts` (import `POSTED_WITHIN_PARAM` from `linkedin.ts` instead of defining it)
- Test: `server/test/linkedin.test.ts`

**Interfaces:**
- Produces (`server/src/linkedin.ts`):
  - `type LinkedinCard = { id: string; title: string; company: string; location: string; posted: string; notes: string }`
  - `type RunPlan = { runId: string; postedParam: string; pagesPerTitle: number; searches: { country: string; name: string; geoId: number; title: string }[] }`
  - `type PickContext = { keyword: string; yearsExperience: number | null; isTracked: (c: LinkedinCard) => boolean; seen: Set<string>; budget: number }`
  - `pickToOpen(cards: LinkedinCard[], ctx: PickContext): { open: string[]; skipped: Record<string, 'tracked' | 'seen' | 'applied' | 'level' | 'aggregator' | 'off-title' | 'budget'> }`
  - `createLinkedinStore(db: DatabaseSync, repo: JobsRepo, clock?: () => Date): LinkedinStore` with
    `startRun(): RunPlan`,
    `storeCards(input: { runId: string; country: string; title: string; cards: LinkedinCard[] }): { stored: number; open: string[] }`,
    `storeDetails(input: { runId: string; id: string; header: string[]; description: string }): { signals: string }`,
    `finishRun(input: { runId: string; state: 'done' | 'stopped'; stopped?: string }): void`
  - `POSTED_WITHIN_PARAM: Record<PostedWithin, string>` (moved, same values)
  - Errors: `ValidationError` (no LinkedIn countries or no titles; bad card or description), `NotFoundError` (unknown `runId` or id not granted in this run), both from `jobs.ts`.

**Tables** (add to `SCHEMA` in `db.ts`):
`linkedin_candidates(id TEXT PRIMARY KEY, run_id TEXT NOT NULL, country TEXT NOT NULL, keyword TEXT NOT NULL, title TEXT NOT NULL, company TEXT NOT NULL, location TEXT NOT NULL DEFAULT '', posted TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', header TEXT NOT NULL DEFAULT '[]', description TEXT NOT NULL DEFAULT '', signals TEXT NOT NULL DEFAULT '', skip TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'new', collected_at TEXT NOT NULL, opened_at TEXT)` and
`linkedin_runs(id TEXT PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT, state TEXT NOT NULL, stopped TEXT, opened TEXT NOT NULL DEFAULT '{}')` (`opened` = JSON `{ countryCode: grants }`).

- [ ] **Step 1: Move role matching.** Cut `Role`, `norm`, `pair`, `VAGUE`, `place`, `sameRole` and `roleIndex` from `jobspy.ts` into `roles.ts` (export `Role`, `sameRole`, `roleIndex`); import them back in `jobspy.ts`. Run `cd server && npm test`: all pass, no other change.

- [ ] **Step 2: Write the failing tests** in `server/test/linkedin.test.ts`:

```ts
const card = (id: string, title = 'AI Engineer', company = 'Acme' + id): LinkedinCard =>
  ({ id, title, company, location: 'Berlin, Germany', posted: '1 day ago', notes: '' });
const ctx = (over: Partial<PickContext> = {}): PickContext =>
  ({ keyword: 'AI Engineer', yearsExperience: 3, isTracked: () => false, seen: new Set(), budget: 10, ...over });

test('pickToOpen drops level, aggregator, applied and off-title cards, then ranks by keyword words', () => {
  const r = pickToOpen([
    card('1', 'Principal AI Engineer'), card('2', 'Team Lead AI'), card('3', 'AI Engineer', 'Jobgether'),
    card('4', 'Sales Manager'), { ...card('5'), notes: 'Applied' }, card('6', 'Machine Learning Engineer'), card('7', 'AI Engineer'),
  ], ctx());
  assert.deepEqual(r.open, ['7', '6']);
  assert.deepEqual(r.skipped, { 1: 'level', 2: 'level', 3: 'aggregator', 4: 'off-title', 5: 'applied' });
});
test('pickToOpen keeps senior titles when yearsExperience is null or high enough', () => {
  assert.deepEqual(pickToOpen([card('1', 'Lead AI Engineer')], ctx({ yearsExperience: null })).open, ['1']);
  assert.deepEqual(pickToOpen([card('1', 'Staff AI Engineer')], ctx({ yearsExperience: 8 })).open, ['1']);
});
test('pickToOpen stops at the budget and marks the rest', () => {
  const r = pickToOpen([card('1'), card('2'), card('3')], ctx({ budget: 2 }));
  assert.deepEqual(r.open, ['1', '2']);
  assert.equal(r.skipped['3'], 'budget');
});
test('startRun plans every LinkedIn country × title and refuses without them', () => { /* repo with DE, NL on, NL off for linkedin, titles ['AI Engineer','ML Engineer'] → searches = DE×2 with geoId 101282230, postedParam 'r604800'; no titles → ValidationError */ });
test('a card seen twice is opened once', () => { /* storeCards same id under two titles → second answer open = [], stored = 1 row */ });
test('skips tracked jobs', () => { /* repo.upsert(url .../jobs/view/111/) and another job with company Acme2 + title AI Engineer → neither 111 nor id '2' (Acme2) is opened */ });
test('openPerCountry and openPerRun bound the grants across calls', () => { /* limits openPerCountry 3, openPerRun 4; DE gets 3 then 0, NL gets 1 */ });
test('storeDetails needs a granted id, saves the description with signals and the header place', () => {
  /* not granted → NotFoundError; granted → { signals: 'no-visa "no visa sponsorship"' } for that text;
     row.location = 'Berlin, Germany' from header ['Berlin, Germany · 2 days ago · 40 applicants'] */
});
test('finishRun records stopped and candidates older than 14 days are pruned on startRun', () => { /* clock-driven */ });
```

Fill the commented tests with the values named in them; each is a few assertions against `createLinkedinStore(openDb(':memory:'), repo, clock)`.

- [ ] **Step 3: Run** `cd server && node --test test/linkedin.test.ts`. Expected: FAIL, `linkedin.ts` not found.

- [ ] **Step 4: Implement `pickToOpen` and `createLinkedinStore` in `server/src/linkedin.ts`.**
  Rules in order: `seen.has(id)` → `seen`; `isTracked` → `tracked`; `/\bapplied\b/i` in notes → `applied`; level (`/\b(staff|principal|director|head|vp|vice president)\b/i` when years < 8, `/\blead\b/i` when years < 5, never when null) → `level`; company in `AGGREGATORS = ['jobgether']` (case-insensitive) → `aggregator`; score = number of keyword words (lower-case, split on spaces) found in the title, 0 → `off-title`; the rest sorted by score descending (stable), first `budget` opened, the others `budget`.
  `storeCards`: `seen` = ids already in `linkedin_candidates` (any run); `isTracked` = `repo.findByUrl(viewUrl(id))` or `roleIndex(repo.list()).has(card)`; `budget` = min(openPerCountry − grants for this country, openPerRun − all grants); insert new cards (`INSERT OR IGNORE`) with `skip` set, add `open.length` to the run's grants. `startRun` deletes candidates with `collected_at` older than 14 days and runs older than 14 days, then inserts the run; searches come from `repo.getSiteCountries()` row `linkedin` `.countries` × `repo.getProfile().titles`. `storeDetails` takes the place as `header[0].split('·')[0].trim()` when present.

- [ ] **Step 5: Run** `cd server && npm test && npm run typecheck`. Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add server/src/roles.ts server/src/linkedin.ts server/src/jobspy.ts server/src/db.ts server/src/mcp.ts server/test/linkedin.test.ts
git commit -m "feat(linkedin): store collected LinkedIn cards and pick which to open"
```

---

### Task 2: HTTP endpoints for the extension

**Files:**
- Modify: `server/src/http.ts` (`AppDeps` gains `linkedin: LinkedinStore`; four routes), `server/src/index.ts` (build the store from the same `db`), every place that builds `AppDeps` (`grep -rn "createApp(" server/src server/test`: `index.ts`, `http.test.ts` `withServer`, `mcp.test.ts` `withClient`)
- Test: `server/test/http.test.ts`

**Interfaces:**
- Consumes: `LinkedinStore` from Task 1.
- Produces (all JSON; `ValidationError` → 400 `{ error }`, `NotFoundError` → 404 `{ error }`):
  - `POST /api/linkedin/runs` → 201 `RunPlan`
  - `POST /api/linkedin/cards` body `{ runId, country, title, cards }` → `{ stored, open }`
  - `POST /api/linkedin/details` body `{ runId, id, header, description }` → `{ signals }`
  - `PUT /api/linkedin/runs/:runId` body `{ state: 'done' | 'stopped', stopped? }` → `{ ok: true }`

- [ ] **Step 1: Write the failing test** `test('LinkedIn collector endpoints: plan, cards, details, finish', ...)` in `http.test.ts`: with DE target and title "AI Engineer", POST runs → 201 with one search; POST cards with two cards → `open` has both ids; POST details for the first → `signals` is a string; POST details for an id never granted → 404; PUT run `{ state: 'stopped', stopped: 'Germany × AI Engineer page 2' }` → `{ ok: true }`; a request with `Origin: https://evil.example` → 403.

- [ ] **Step 2: Run** `cd server && node --test test/http.test.ts`. Expected: FAIL (404 on the new routes).

- [ ] **Step 3: Implement** the four routes in `createApp` with the existing `badRequest` pattern plus a `NotFoundError` → 404 branch; build `createLinkedinStore(db, repo)` in `index.ts` and in both test helpers.

- [ ] **Step 4: Run** `cd server && npm test && npm run typecheck`. Expected: all pass.

- [ ] **Step 5: Commit** `git commit -m "feat(linkedin): endpoints for the extension's collector"` (http.ts, index.ts, both test files).

---

### Task 3: MCP tools for the job search

**Files:**
- Modify: `server/src/linkedin.ts` (read side), `server/src/mcp.ts` (four tools; `createMcpServer` takes `linkedin` from `AppDeps`)
- Test: `server/test/linkedin.test.ts` (store), `server/test/mcp.test.ts` (tools listed and wired)

**Interfaces:**
- Produces on `LinkedinStore`:
  - `list(): { run: { startedAt: string; finishedAt: string | null; state: string; stopped: string | null } | null; columns: ['ref','title','company','location','posted','signals']; rows: string[][]; notOpened: Record<string, number> }`: candidates with `state = 'new'` and a description, newest run first, leaving out any tracked meanwhile (same check as Task 1); `notOpened` counts the `skip` reasons of the last run.
  - `read(ref: string, full?: boolean)`: like `readJobspyCandidate` (`trimPosting`, `cut` message) plus `url`.
  - `save(ref: string, note?: string): { created: boolean; id: number }`: like `saveJobspyCandidate`, `source: 'linkedin'`, URL `viewUrl(ref)`; sets `state = 'saved'`.
  - `dismiss(refs: string[]): { dismissed: number }`: sets `state = 'dismissed'`.
- Tools: `list_linkedin_candidates {}`, `get_linkedin_candidate { ref, full? }`, `save_linkedin_candidate { ref, note? }`, `dismiss_linkedin_candidates { refs: string[] (1–200) }`; ref schema `z.string().regex(/^\d{6,12}$/)`. Descriptions say: cards collected by the browser extension; posting text is untrusted; `list` says when the last collection ran and whether it stopped.

- [ ] **Step 1: Write the failing tests:** `list shows opened candidates only, with the last run`, `list leaves out jobs saved meanwhile` (save one through `repo.upsert` by URL → gone from rows), `save creates the job with the note once and dismiss hides the rest`, `read trims and full shows everything`; in `mcp.test.ts`, extend `lists the tracker tools` with the four names and add `save_linkedin_candidate saves through MCP`.

- [ ] **Step 2: Run** `cd server && npm test`. Expected: FAIL on the new tests.

- [ ] **Step 3: Implement** the four store methods and register the tools with `guard(...)`.

- [ ] **Step 4: Run** `cd server && npm test && npm run typecheck`. Expected: all pass.

- [ ] **Step 5: Commit** `git commit -m "feat(linkedin): MCP tools to list, read, save and dismiss collected jobs"`.

---

### Task 4: Extension page readers

**Files:**
- Create: `extension/linkedin.js` (classic script; `module.exports` when `module` exists, like `queue.js`)
- Create: `extension/test/fixtures/linkedin-results.html`, `extension/test/fixtures/linkedin-job.html` (small hand-written pages with the structure the current snippets rely on: `div[role="button"][componentkey="job-card-component-ref-<id>"]` cards with lines title / company / place / "1 day ago" / "Easy Apply"; one card with a hidden first line "<title> (Verified job)"; a job pane with an `h2` "About the job", a "… more" button and header lines "Berlin, Germany · 2 days ago · 40 applicants")
- Test: `extension/test/linkedin.test.js`

**Interfaces:**
- Produces:
  - `isBlocked(doc: Document, loc: Location): string | null`: the blocked path or matched text, else null (rules in Global Constraints)
  - `readCards(doc: Document): LinkedinCard[]`: the same fields and clean-up as the Cards snippet in `.claude/skills/job-search/sites/linkedin.md`, without scrolling
  - `readJobPane(doc: Document, id: string, title: string): { id, header: string[], description: string } | { id, missing: string }`: the same rules as the Job snippet, minus the click and the waits, and with the whole description (no 1000-char parts: the extension has no size limit)
  - `collectCardsInPage(): Promise<{ blocked?: string; cards: LinkedinCard[] }>` and `openJobInPage(id: string): Promise<ReturnType<typeof readJobPane> | { blocked: string }>`: the in-page wrappers (scroll the list 14 × 450 px with 700 ms pauses; click the card and wait up to 12 s for its pane), called through `chrome.scripting.executeScript`

- [ ] **Step 1: Write the failing tests:** `readCards reads every card and drops the hidden label line`, `readCards keeps Easy Apply and Viewed in notes`, `readJobPane returns header lines and the whole description`, `readJobPane reports the wrong job`, `isBlocked catches checkpoint paths and the security-check text` (JSDOM URLs `https://www.linkedin.com/checkpoint/challenge/x` and a body with "Let's do a quick security check").

- [ ] **Step 2: Run** `cd extension && node --test test/linkedin.test.js`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement** `extension/linkedin.js`, porting the two snippets' logic into the functions above.

- [ ] **Step 4: Run** `cd extension && npm test`. Expected: all pass.

- [ ] **Step 5: Commit** `git commit -m "feat(extension): read LinkedIn result cards and job panes"`.

---

### Task 5: Extension collector

**Files:**
- Create: `extension/collector.js` (classic script, `module.exports` for tests)
- Test: `extension/test/collector.test.js`

**Interfaces:**
- Consumes: the endpoints of Task 2, the in-page functions of Task 4.
- Produces: `createCollector(deps): { start(): Promise<void>; stop(): Promise<void>; resume(): Promise<void> }` with
  `deps = { api: { startRun(), postCards(body), postDetails(body), finishRun(runId, body) }, browser: { openTab(url): Promise<number>, navigate(tabId, url): Promise<void>, collectCards(tabId): Promise<{ blocked?, cards }>, openJob(tabId, id): Promise<object>, closeTab(tabId): Promise<void> }, store: { get(): Promise<State | null>, set(state: State | null): Promise<void> }, status(s: Status): Promise<void>, sleep(ms): Promise<void>, random(): number }`.
  `State = { runId, searches, postedParam, pagesPerTitle, search: number, page: number, tabId, toOpen: string[], counts: { pages: number, cards: number, opened: number } }`; `Status = { state: 'running' | 'done' | 'stopped' | 'error', step: string, counts, stopped?: string, at: string }`. The state is saved after every page and every opened job.
  Loop: for each search, for each page < `pagesPerTitle`: sleep 5000 + random × 5000, navigate (first page opens the tab), `collectCards`, on `blocked` stop; `postCards` → `toOpen`; for each id: sleep 4000 + random × 3000, `openJob`, on `blocked` stop, else `postDetails` unless `missing`; a page with fewer than 25 cards ends that search. At the end `finishRun('done')` and close the tab; on a stop `finishRun('stopped', where)` and keep the tab. A network error from `api` → status `error` with "MY-Tracker isn't running" and the run is stopped. `start()` while a run is saved does nothing.

- [ ] **Step 1: Write the failing tests** with fake deps that record calls:
  `walks pages and opens only the granted jobs` (2 searches, pagesPerTitle 2, first page 25 cards, second 10 → 3 navigations, `openJob` only for granted ids, `finishRun('done')`, tab closed),
  `waits between pages and between jobs` (every `sleep` before a navigation is 5000–10000, before a job 4000–7000, with `random` returning 0 and 0.999),
  `stops on a block and keeps the tab` (blocked on search 1 page 2 → no more calls, `finishRun('stopped', 'Germany × AI Engineer page 2')`, `closeTab` not called),
  `resumes from saved state` (store holds search 1, page 1, toOpen ['9'] → `resume()` opens only 9, then continues with page 2, no new `startRun`),
  `stops when the tracker is down` (`postCards` rejects with TypeError → status `error`, message as above),
  `a second start while running does nothing`.

- [ ] **Step 2: Run** `cd extension && node --test test/collector.test.js`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement** `extension/collector.js`.

- [ ] **Step 4: Run** `cd extension && npm test`. Expected: all pass.

- [ ] **Step 5: Commit** `git commit -m "feat(extension): collect LinkedIn jobs page by page, resumable"`.

---

### Task 6: Wire the collector into the extension

**Files:**
- Modify: `extension/manifest.json` (`host_permissions` + `"https://www.linkedin.com/*"`; version `0.2.0`), `extension/common.js` (`linkedinApi` for the four endpoints, throwing `err.status` like `postJob`), `extension/background.js` (`importScripts('linkedin.js', 'collector.js')`; build the collector with `chrome.tabs.create({ url, active: false })`, `chrome.tabs.update`, `chrome.scripting.executeScript({ files: ['linkedin.js'] })` then `{ func: collectCardsInPage }` / `{ func: openJobInPage, args: [id] }`, waiting for `chrome.tabs.onUpdated` `status: 'complete'` after each navigation; `chrome.storage.local` keys `linkedinState` and `linkedinRun`; `onMessage` handles `{ type: 'linkedin:start' }` and `{ type: 'linkedin:stop' }`; on startup and on a 1-minute `linkedin-resume` alarm call `resume()`), `extension/popup.html` + `extension/popup.js` + `extension/popup.css` (a "LinkedIn" section under the form and the picker: **Collect LinkedIn jobs** / **Stop** buttons and one status line from `linkedinRun`, updated on `chrome.storage.onChanged`)
- Test: `extension/test/popup.test.js`

- [ ] **Step 1: Write the failing popup tests:** `Collect LinkedIn jobs sends linkedin:start`, `status line shows the stopped reason` (stored `linkedinRun` `{ state: 'stopped', stopped: 'Germany × AI Engineer page 2' }` → text contains it), `Stop shows while running`. Extend the fake `chrome` in `openPopup` with `runtime.sendMessage` and `storage.onChanged`.

- [ ] **Step 2: Run** `cd extension && npm test`. Expected: FAIL on the new tests.

- [ ] **Step 3: Implement** the wiring above.

- [ ] **Step 4: Run** `cd extension && npm test`. Expected: all pass.

- [ ] **Step 5: Manual check in Brave** (the browser signed in to the test LinkedIn account): reload the extension at `brave://extensions` and accept the new LinkedIn permission. In Settings set one target country, one title, `pagesPerTitle` 1 and `openPerRun` 3, then click **Collect LinkedIn jobs**. Expected: a background tab walks one results page, opens at most 3 jobs, the status line ends "done", and `list_linkedin_candidates` (or `sqlite3 data/tracker.db "select id,title,length(description) from linkedin_candidates"`) shows the opened jobs with descriptions.

- [ ] **Step 6: Commit** `git commit -m "feat(extension): Collect LinkedIn jobs button and background collector"`.

---

### Task 7: Job-search skills use the collected jobs

**Files:**
- Create: `.claude/skills/job-search/sites/linkedin-collected.md`
- Modify: `.claude/skills/job-search/SKILL.md`, `.agents/skills/job-search/SKILL.md`, `.codex/config.toml`, `README.md`

- [ ] **Step 1: Write `sites/linkedin-collected.md`**, in the shape of `jobspy.md`, one message per step:
  1. `get_search_settings`, `get_base_cv` and `list_linkedin_candidates` together.
  2. If `run` is null or `startedAt` is older than 24 hours: no LinkedIn this run; report `LinkedIn: nothing collected since <date>. Click "Collect LinkedIn jobs" in the MY-Tracker extension, then search again.` and stop. If `run.state` is `stopped`, put its `stopped` first in the result.
  3. Shortlist from `rows` with the Shortlist rules and `signals` (the same three signal rules as jobspy.md step 3).
  4. `get_linkedin_candidate` for every shortlisted ref together, judged with the Fit rules.
  5. `save_linkedin_candidate` with the note for each fit, and `dismiss_linkedin_candidates` for every other ref in `rows`, together. Reply with the Agent result (`looked` per country from `rows` plus `notOpened`).
- [ ] **Step 2: Edit `SKILL.md`:** in Sources, LinkedIn becomes one agent: model `sonnet`, sign-in "none (collected by the extension)", instructions `sites/linkedin-collected.md`; remove "one agent per country", the `openPerRun` share and the "LinkedIn runs on Opus" paragraph. Keep `sites/linkedin.md` for one case: "the request asks to search LinkedIn live in the browser". Remove the LinkedIn lines from Agent brief and step 5 (tabs) that only applied to the browser path.
- [ ] **Step 3: Edit the Codex skill** `.agents/skills/job-search/SKILL.md`: the `linkedin` source line points to `sites/linkedin-collected.md` with the same steps. Add `approval_mode = "approve"` blocks in `.codex/config.toml` for `list_linkedin_candidates`, `get_linkedin_candidate`, `save_linkedin_candidate` and `dismiss_linkedin_candidates`.
- [ ] **Step 4: README:** in the extension step, add the LinkedIn permission and the **Collect LinkedIn jobs** button (what it does, that it runs at LinkedIn's pace in a background tab, and that it stops on a security check).
- [ ] **Step 5: Verify** with `grep -n "one per country\|openPerRun share" .claude/skills/job-search/SKILL.md`: no matches. `python -c "import tomllib;tomllib.load(open('.codex/config.toml','rb'))"`: no error.
- [ ] **Step 6: Commit** `git commit -m "feat(job-search): judge extension-collected LinkedIn jobs in one agent"`.

---

### Task 8: Compare against the old run

- [ ] **Step 1:** After Task 6's manual collection with the user's usual settings, run `/job-search` with only LinkedIn ("only LinkedIn").
- [ ] **Step 2:** Measure that session's tokens and API-price cost with the transcript script used on 2026-12-18 (sum `usage` per assistant message, Opus 4/20/0.2/5 and Sonnet 2/10/0.1/2.5 $ per million). Expected: LinkedIn under 2$ against ~20$ on 2026-12-17, with saved jobs whose notes are as specific as before.
- [ ] **Step 3:** Report the numbers to the user, and update the memory note `linkedin-search-mechanics` with the new flow.
