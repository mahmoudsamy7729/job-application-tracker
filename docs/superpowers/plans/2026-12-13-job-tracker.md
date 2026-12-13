# MY-Tracker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Chrome extension with a "Save job" button that stores jobs in a local SQLite DB, served by one local Node process that also exposes an MCP server so Claude can track statuses from Gmail and tailor CVs.

**Architecture:** `server/` is one Node 24 process (TypeScript run directly via Node's type stripping, no build) listening on `127.0.0.1:4177`: REST under `/api` for the extension, MCP (Streamable HTTP, stateless) under `/mcp` for Claude, data in `node:sqlite`. `extension/` is a plain-JS Manifest V3 extension: popup extracts the job from the active tab, user edits, Save posts to the server or queues offline.

**Tech Stack:** Node 24.20, TypeScript (type-check only), `node:sqlite`, `node:test`, `express`, `@modelcontextprotocol/sdk`, `zod`, `marked` (CV markdown → HTML), headless Microsoft Edge (HTML → PDF); extension: vanilla JS, `jsdom` (tests only).

**Spec:** `docs/superpowers/specs/2026-12-13-job-tracker-design.md`

## Global Constraints

- Server binds to `127.0.0.1` only, port `4177` (env `PORT` overrides).
- Statuses: `saved`, `applied`, `assessment`, `interview`, `offer`, `rejected`, `withdrawn`; `ghosted` is computed, never stored: status `applied` and no activity for `21` days (activity = later of `appliedAt` and the latest event).
- Saving the same job URL twice updates the existing job; never resets its status or `appliedAt`. The only status a save can change is `saved → applied` (save with `applied: true`).
- `appliedAt` is `null` while `saved`; it is set the first time the job becomes `applied` (by save or `updateStatus`).
- Tailored CVs are saved as `.md` and `.pdf`; PDF made with headless Edge at `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` (env `EDGE_PATH` overrides).
- The extension only captures; no email, AI or CV logic in it.
- A failed save is never silent: queued in `chrome.storage.local`, shown in the popup, retried.
- Data stays local: DB in `data/tracker.db`, tailored CVs in `cvs/`; both git-ignored.
- TypeScript must use erasable syntax only (no `enum`, no `namespace`, no parameter properties); relative imports end in `.ts`.

## Review Focus

1. **LinkedIn tracking URLs:** `.../jobs/view/123/?refId=x&trackingId=y` and `.../jobs/collections/recommended/?currentJobId=123` must be the same job as `https://www.linkedin.com/jobs/view/123/` → tested in Task 1 (`normalizeUrl`).
2. **Server not running on Save:** job queued, popup says so with count, flushed later; a retried job that did reach the server is an upsert, not a duplicate → tested in Task 7 (`queue`) and Task 2 (upsert).
3. **ATS sender emails:** `"Acme Recruiting" <no-reply@greenhouse.io>` / subject "Your application to Acme" must match the Acme job even though the domain isn't Acme's → tested in Task 3 (`matchJobsForEmail`).
4. **Other websites hitting localhost:** a request with an `Origin` that isn't `chrome-extension://…` gets 403 on every route → tested in Task 4.
5. **Unsafe CV filenames:** company/title with Arabic text or `/ : * ? " < > |` produce a valid Windows filename (and a path with spaces/Arabic still prints to PDF) → tested in Task 3.

---

## File Structure

```
.gitignore                      data/, cvs/, node_modules/
README.md                       setup + daily use
server/
  package.json  tsconfig.json
  src/status.ts                 statuses + ghosted computation
  src/url.ts                    normalizeUrl
  src/db.ts                     openDb + schema
  src/jobs.ts                   JobsRepo (jobs, events, base CV)
  src/match.ts                  matchJobsForEmail
  src/cv.ts                     tailored CV file naming, HTML template, saving
  src/pdf.ts                    htmlToPdf via headless Edge
  src/http.ts                   express app: origin guard, /api, /mcp
  src/mcp.ts                    MCP server + tools
  src/index.ts                  entry: env, open db, listen
  test/*.test.ts
extension/
  manifest.json  popup.html  popup.css  popup.js  background.js
  extract.js                    extractJob(document, location) — pure
  queue.js                      createQueue(storage, post) — pure
  package.json                  jsdom devDependency, test script
  test/extract.test.js  test/queue.test.js
scripts/
  install-startup.ps1           Startup-folder launcher (hidden window)
```

---

### Task 1: Server scaffold, statuses, URL normalization

**Files:**
- Create: `.gitignore`, `server/package.json`, `server/tsconfig.json`, `server/src/status.ts`, `server/src/url.ts`
- Test: `server/test/status.test.ts`, `server/test/url.test.ts`

**Interfaces:**
- Produces:
  - `status.ts`: `STATUSES` (readonly tuple above), `type Status`, `type DisplayStatus = Status | 'ghosted'`, `GHOST_DAYS = 21`, `isStatus(x: unknown): x is Status`, `displayStatus(status: Status, lastActivity: Date, now: Date): DisplayStatus`
  - `url.ts`: `normalizeUrl(raw: string): string` — throws `Error('invalid url')` for non-http(s)

- [ ] **Step 1: Scaffold.** `git init` at repo root; `.gitignore` with `node_modules/`, `data/`, `cvs/`. `server/package.json`: `"type": "module"`, scripts `"test": "node --test \"test/**/*.test.ts\""`, `"typecheck": "tsc --noEmit"`, `"start": "node src/index.ts"`; deps `express`, `@modelcontextprotocol/sdk`, `zod`, `marked`; devDeps `typescript`, `@types/node`, `@types/express`. `tsconfig.json`: `module`/`moduleResolution` `nodenext`, `target` `es2023`, `strict`, `noEmit`, `allowImportingTsExtensions`, `erasableSyntaxOnly`. Run `npm install` in `server/`.

- [ ] **Step 2: Write failing tests**

```ts
// status.test.ts
const now = new Date('2026-12-31T00:00:00Z');
assert.equal(displayStatus('applied', new Date('2026-12-15T00:00:00Z'), now), 'applied');   // 16 days
assert.equal(displayStatus('applied', new Date('2026-12-10T00:00:00Z'), now), 'applied');   // exactly 21 days → not ghosted
assert.equal(displayStatus('applied', new Date('2026-12-09T23:59:59Z'), now), 'ghosted');   // > 21 days
assert.equal(displayStatus('interview', new Date('2026-01-01T00:00:00Z'), now), 'interview'); // only 'applied' ghosts
assert.equal(displayStatus('saved', new Date('2026-01-01T00:00:00Z'), now), 'saved');        // saved never ghosts
assert.equal(isStatus('ghosted'), false); assert.equal(isStatus('offer'), true); assert.equal(isStatus('saved'), true);
```

```ts
// url.test.ts
const canon = 'https://www.linkedin.com/jobs/view/123/';
assert.equal(normalizeUrl('https://www.linkedin.com/jobs/view/123/?refId=x&trackingId=y'), canon);
assert.equal(normalizeUrl('https://linkedin.com/jobs/view/123'), canon);
assert.equal(normalizeUrl('https://www.linkedin.com/jobs/collections/recommended/?currentJobId=123'), canon);
assert.equal(normalizeUrl('https://www.linkedin.com/jobs/search/?currentJobId=123&keywords=go'), canon);
assert.equal(normalizeUrl('https://boards.greenhouse.io/acme/jobs/9?utm_source=x&gh_src=y#apply'), 'https://boards.greenhouse.io/acme/jobs/9?gh_src=y');
assert.throws(() => normalizeUrl('chrome://extensions'));
```

- [ ] **Step 3: Run** `npm test` in `server/` → FAIL (modules missing).

- [ ] **Step 4: Implement.** `displayStatus`: ghosted iff `status === 'applied'` and `now - lastActivity > GHOST_DAYS * 86_400_000`. `normalizeUrl`: parse with `URL`; LinkedIn (host ends with `linkedin.com`) → job id from `/jobs/view/<id>` or `currentJobId` param → `https://www.linkedin.com/jobs/view/<id>/`; otherwise drop the hash and every `utm_*` param, keep other params in order.

- [ ] **Step 5: Run** `npm test` → PASS; `npm run typecheck` → no errors.

- [ ] **Step 6: Commit** `git add -A && git commit -m "server scaffold, statuses, url normalization"`

---

### Task 2: Database and jobs repository

**Files:**
- Create: `server/src/db.ts`, `server/src/jobs.ts`
- Test: `server/test/jobs.test.ts`

**Interfaces:**
- Consumes: `normalizeUrl`, `Status`, `DisplayStatus`, `displayStatus`, `isStatus` (Task 1)
- Produces:
  - `db.ts`: `openDb(path: string): DatabaseSync` — creates parent dir if needed, accepts `':memory:'`, creates tables `jobs`, `events`, `base_cv` if missing, enables foreign keys.
  - `jobs.ts`:
    ```ts
    export type JobInput = { title: string; company: string; url: string; description?: string; source?: string; location?: string;
      applied?: boolean /* default true */ };
    export type Job = { id: number; title: string; company: string; url: string; description: string; source: string | null;
      location: string | null; status: Status; displayStatus: DisplayStatus; createdAt: string; appliedAt: string | null;
      updatedAt: string; lastActivityAt: string };
    export type EventType = 'status_change' | 'note' | 'email' | 'cv';
    export type JobEvent = { id: number; jobId: number; at: string; type: EventType; text: string };
    export type JobFilter = { status?: DisplayStatus; company?: string; search?: string };
    export class NotFoundError extends Error {}
    export class ValidationError extends Error {}
    export type JobsRepo = {
      upsert(input: JobInput): { job: Job; created: boolean };
      list(filter?: JobFilter): Job[];                       // newest createdAt first
      get(id: number): (Job & { events: JobEvent[] }) | undefined;   // events oldest first
      updateStatus(id: number, status: Status, note?: string): Job;
      addEvent(id: number, type: EventType, text: string): JobEvent;
      getBaseCv(): string | null;
      setBaseCv(markdown: string): void;
    };
    export function createJobsRepo(db: DatabaseSync, clock?: () => Date): JobsRepo;
    ```
  - Timestamps are ISO strings from `clock()`. `lastActivityAt` = the later of (`appliedAt ?? createdAt`) and the latest event `at`.

- [ ] **Step 1: Write failing tests** (fresh `openDb(':memory:')` and a controllable clock per test)
  - `upsert creates a job with status applied`: `created === true`, `status === 'applied'`, `appliedAt === clock()`.
  - `upsert with applied:false saves for later`: `status === 'saved'`, `appliedAt === null`; advancing 30 days keeps `displayStatus === 'saved'`.
  - `re-save of a saved job with applied:true moves it to applied`: same id, `status 'applied'`, `appliedAt` = the second save's time, one `status_change` event `'saved → applied'`; ghost clock counts from that `appliedAt` (20 days later still `'applied'`).
  - `re-save with applied:false never downgrades`: an `interview` job re-saved with `applied:false` stays `interview`.
  - `updateStatus(id,'applied')` on a saved job sets `appliedAt`.
  - `upsert with same job under a tracking URL updates, not duplicates`: second upsert of `...view/123/?trackingId=z` with new title → `created === false`, same id, new title, `list().length === 1`; after `updateStatus(id,'interview')` then a third upsert, status is still `'interview'` and `appliedAt` unchanged.
  - `upsert rejects blank title/company and non-http url`: `assert.throws(..., ValidationError)` for `title: '  '`, `company: ''`, `url: 'chrome://x'`.
  - `updateStatus records a status_change event with note`: `get(id).events` → one event, `type 'status_change'`, text `'applied → interview: Phone screen invite'`.
  - `updateStatus on missing id throws NotFoundError`.
  - `ghosted after 21 days without activity`: advance clock 22 days → `displayStatus === 'ghosted'`; `list({status:'ghosted'})` returns it; after `addEvent(id,'note','x')` → `'applied'` again.
  - `list filters by company and search (case-insensitive, search covers title+company+description)`.
  - `base CV round-trip`: `getBaseCv() === null`, then `setBaseCv('# Me')` twice → `'# Me'` (single row).

- [ ] **Step 2: Run** `npm test` → FAIL.

- [ ] **Step 3: Implement** `db.ts` and `jobs.ts`. `jobs.url` is `UNIQUE`; upsert = select by normalized URL then insert/update in one transaction. Ghost filtering in `list` happens in JS after mapping rows (dataset is small).

- [ ] **Step 4: Run** `npm test` → PASS; `npm run typecheck` clean.

- [ ] **Step 5: Commit** `git commit -am "sqlite jobs repository"` (add new files first).

---

### Task 3: Email matching and tailored CV files (PDF)

**Files:**
- Create: `server/src/match.ts`, `server/src/cv.ts`, `server/src/pdf.ts`
- Test: `server/test/match.test.ts`, `server/test/cv.test.ts`, `server/test/pdf.test.ts`

**Interfaces:**
- Consumes: `Job`, `JobsRepo` (Task 2)
- Produces:
  - `matchJobsForEmail(jobs: Job[], sender: string, subject: string): Job[]` — matches, most recently updated first.
  - `tailoredCvPath(cvDir: string, job: Pick<Job, 'id' | 'company' | 'title'>): string` — returns the `.md` path; the PDF is the same path with `.pdf`.
  - `renderCvHtml(markdown: string): string` — full HTML document: `marked` output inside an ATS-friendly template (single column, real text, A4, 1.5cm margins, system sans-serif font, `dir="auto"` so Arabic lines render RTL, no images/tables for layout).
  - `pdf.ts`: `edgePath(): string` (env `EDGE_PATH`, else the Global Constraints path; throws `Error('Microsoft Edge not found')` if missing); `htmlToPdf(html: string, pdfPath: string): Promise<void>` — writes the HTML to a temp file, runs Edge via `execFile` with `--headless=new --disable-gpu --no-pdf-header-footer --print-to-pdf=<pdfPath> <file URL of temp html>`, 60 s timeout, rejects if the PDF wasn't created.
  - `saveTailoredCv(repo: JobsRepo, cvDir: string, jobId: number, markdown: string): Promise<{ mdPath: string; pdfPath: string }>` — creates `cvDir` if needed, writes `.md` (UTF-8) and `.pdf`, adds a `'cv'` event with the PDF file name; `NotFoundError` if no job.

- [ ] **Step 1: Write failing tests**
  - `matches by sender domain`: job company `Acme Inc.`, sender `jobs@acme.com` → [acme job]; sender `hr@mail.acme.co.uk` → [acme job].
  - `matches ATS sender by display name or subject`: sender `"Acme Recruiting" <no-reply@greenhouse.io>`, subject `Update on your application` → [acme]; sender `no-reply@myworkdayjobs.com`, subject `Your application to Acme` → [acme].
  - `ATS domain alone never matches`: job company `Lever`, sender `no-reply@lever.co`, subject `Hello` → `[]`.
  - `no false match on substrings`: company `AI` must not match subject `Your application to Maintain Corp` (word-boundary match).
  - `tailoredCvPath`: id 7, company `Acme/Labs: "R&D"`, title `Backend Engineer *Senior*` → `join(cvDir, '7-acme-labs-r-d-backend-engineer-senior.md')`; Arabic `شركة النور` / `مهندس` → name starts with `7-` , contains `شركة-النور`, has no character from `\/:*?"<>|`; total base name ≤ 80 chars.
  - `renderCvHtml` contains `<h1>Mahmoud</h1>` for `# Mahmoud`, has `<html` and `@page`, no `<script`.
  - `htmlToPdf writes a real PDF into a folder with spaces and Arabic` (temp dir `my cvs/سيرة`): file starts with `%PDF`. Skip the test (`t.skip`) if `edgePath()` throws.
  - `saveTailoredCv writes md + pdf and logs event` (temp dir via `fs.mkdtempSync`; same Edge skip).

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement.**
  `match.ts`: normalize company = lowercase, strip suffix words (`inc, llc, ltd, gmbh, co, corp, corporation, company, group, sa, plc`) and punctuation. ATS domains: `greenhouse.io, lever.co, myworkdayjobs.com, workday.com, smartrecruiters.com, ashbyhq.com, linkedin.com, icims.com, bamboohr.com, workable.com, teamtailor.com`. A job matches if (a) sender domain is not an ATS domain and the domain's main label (label before the public suffix; treat `co.uk`, `com.eg`, `com.sa`, `co.ae` etc. two-part suffixes) equals the normalized company with spaces removed, or (b) the normalized company appears as whole words in the sender display name or subject.
  `cv.ts`: slug = lowercase, runs of anything other than Latin letters/digits/Arabic letters (`؀-ۿ`) → `-`, trim dashes; `${id}-${slug(company)}-${slug(title)}` cut to 77 chars + `.md`.

- [ ] **Step 4: Run** → PASS; typecheck clean.

- [ ] **Step 5: Commit** `"email matching and tailored cv files"`.

---

### Task 4: HTTP app — origin guard and REST API

**Files:**
- Create: `server/src/http.ts`, `server/src/index.ts`
- Test: `server/test/http.test.ts`

**Interfaces:**
- Consumes: `JobsRepo`, `ValidationError`, `NotFoundError` (Task 2)
- Produces:
  - `createApp(deps: { repo: JobsRepo; cvDir: string }): express.Express` (Task 5 mounts `/mcp` inside this function).
  - Routes: `GET /api/health` → `200 {ok:true}`; `POST /api/jobs` (JSON `JobInput`, including `applied`) → `201 {job, created:true}` or `200 {job, created:false}`, `400 {error}` on `ValidationError`; `GET /api/jobs?status=&company=&search=` → `200 Job[]`.
  - Origin guard (first middleware, all routes): a request with an `Origin` header not starting with `chrome-extension://` → `403 {error:'forbidden origin'}`. No CORS headers are ever sent. JSON body limit `2mb`.
  - `index.ts`: `PORT` (default `4177`), data in `<repo>/data/tracker.db`, CVs in `<repo>/cvs` (paths resolved from `import.meta.dirname`), `listen(PORT, '127.0.0.1')`, logs one line on start.

- [ ] **Step 1: Write failing tests** (app on `listen(0)`, real `fetch`)
  - `health` → 200 `{ok:true}`.
  - `POST /api/jobs` with `Origin: chrome-extension://abc` → 201, `created:true`; same URL again → 200, `created:false`.
  - `POST` with blank title → 400 with `error` string.
  - `POST` and `GET` with `Origin: https://evil.example` → 403, and no job was created.
  - `GET /api/jobs?search=backend` filters.

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; typecheck clean.

- [ ] **Step 5: Smoke:** `npm start`, then `curl http://127.0.0.1:4177/api/health` → `{"ok":true}`; stop it.

- [ ] **Step 6: Commit** `"http api with origin guard"`.

---

### Task 5: MCP endpoint and tools

**Files:**
- Create: `server/src/mcp.ts`
- Modify: `server/src/http.ts` (mount `/mcp`)
- Test: `server/test/mcp.test.ts`

**Interfaces:**
- Consumes: `JobsRepo`, `matchJobsForEmail`, `saveTailoredCv`, `STATUSES`
- Produces: `createMcpServer(deps: { repo: JobsRepo; cvDir: string }): McpServer` (server name `my-tracker`). `/mcp` is stateless: per request, new server + `StreamableHTTPServerTransport({ sessionIdGenerator: undefined })`; `POST` handled, `GET`/`DELETE` → 405.
- Tools (zod input schemas; every result is one text content of pretty JSON; errors return `isError: true` with the message):

| Tool | Input | Returns |
|---|---|---|
| `list_jobs` | `status?` (STATUSES or `ghosted`), `company?`, `search?` | jobs without `description` |
| `get_job` | `id` | job with description + events |
| `update_status` | `id`, `status` (STATUSES), `note?` | updated job |
| `add_note` | `id`, `text` | event |
| `find_jobs_for_email` | `sender`, `subject` | matching jobs without description |
| `get_base_cv` | — | markdown or `"No base CV saved yet. Ask the user for it and call set_base_cv."` |
| `set_base_cv` | `markdown` | `"saved"` |
| `save_tailored_cv` | `id`, `markdown` | `{ pdfPath, mdPath }` |

  Each tool has a one-line description written for Claude, e.g. `update_status`: "Change a job's status after reading an email about it; put the email subject and date in note." `save_tailored_cv`: "Save a CV tailored to this job (full CV in markdown, based on get_base_cv; keep facts true, reorder and reword to match the job description). Returns the PDF path to give the user."

- [ ] **Step 1: Write failing tests** using the SDK `Client` + `StreamableHTTPClientTransport` against the app on `listen(0)`:
  - `tools/list` returns exactly the 8 names above.
  - `update_status` on a seeded job → `get_job` shows status and a `status_change` event.
  - `update_status` with `status: 'ghosted'` → rejected (input validation error).
  - `find_jobs_for_email` with `"Acme Recruiting" <no-reply@greenhouse.io>` → the Acme job.
  - `get_job` with unknown id → `isError: true`.

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; typecheck clean.

- [ ] **Step 5: Commit** `"mcp endpoint and tools"`.

---

### Task 6: Run at login, connect Claude, README

**Files:**
- Create: `scripts/install-startup.ps1`, `README.md`

- [ ] **Step 1: Write `install-startup.ps1`:** creates `MY-Tracker.vbs` in `[Environment]::GetFolderPath('Startup')` that runs `node "<repo>\server\src\index.ts"` with window style 0, then starts it once now. Idempotent (overwrites). A `-Uninstall` switch removes it.

- [ ] **Step 2: The user runs it in their own terminal** (the agent's shell writes to a private copy of `%APPDATA%`, so it must go through the user's terminal — `run_in_terminal` or ask them):
  `powershell -ExecutionPolicy Bypass -File scripts\install-startup.ps1`
  Expected: `curl http://127.0.0.1:4177/api/health` → `{"ok":true}`.

- [ ] **Step 3: Connect Claude Code:** `claude mcp add --transport http --scope user my-tracker http://127.0.0.1:4177/mcp`; expected: `claude mcp list` shows `my-tracker` connected.

- [ ] **Step 4: README:** install, load the unpacked extension (`chrome://extensions` → Developer mode → Load unpacked → `extension/`), connect Claude, connect the Gmail connector in Claude, and the two daily prompts from the spec ("Check my new emails and update the jobs", "Tailor my CV for job N").

- [ ] **Step 5: Commit** `"startup script and readme"`.

---

### Task 7: Extension — extraction and offline queue (pure logic)

**Files:**
- Create: `extension/extract.js`, `extension/queue.js`, `extension/package.json`
- Test: `extension/test/extract.test.js`, `extension/test/queue.test.js`

**Interfaces:**
- Produces (both files are classic scripts ending in `if (typeof module !== 'undefined') module.exports = {...}` so they work in the popup, the service worker, and Node tests):
  - `extractJob(doc: Document, loc: {href: string, hostname: string}): { title, company, location, description, url, source }` — all strings, `''` when unknown; `url = loc.href`; `source` = `'linkedin'` for linkedin hosts, else hostname.
  - `createQueue(storage, post)` where `storage = { get(): Promise<Job[]>, set(jobs: Job[]): Promise<void> }` and `post(job) → Promise<{created: boolean}>` (rejects when the server is unreachable or answers non-2xx with status ≠ 400). Returns `{ save(job): Promise<{status:'created'|'updated'|'queued'|'invalid', error?: string, pending: number}>, flush(): Promise<number /*pending after*/>, pending(): Promise<number> }`. A `400` is `invalid` and is not queued.

- [ ] **Step 1: Write failing tests** (`extension/package.json`: devDep `jsdom`, `"test": "node --test test/"`)
  - extract: JSON-LD `JobPosting` fixture (`title`, `hiringOrganization.name`, `jobLocation.address.addressLocality`, HTML `description` → plain text) → all fields filled.
  - extract: LinkedIn fixture using `.job-details-jobs-unified-top-card__job-title`, `.job-details-jobs-unified-top-card__company-name`, `#job-details` → filled, `source 'linkedin'`.
  - extract: page with only `<meta property="og:title">` and `<h1>` → title from `h1`, company `''`.
  - extract: empty document → all `''` except `url`/`source`; never throws.
  - queue: post resolves → `created`, pending 0.
  - queue: post rejects (offline) → `queued`, pending 1; second offline save → pending 2; `flush()` with working post → 0 and post called twice; `flush()` where the 2nd post fails → pending 1, the failed one kept.
  - queue: post rejects with a 400 error → `invalid`, nothing queued.

- [ ] **Step 2: Run** `npm test` in `extension/` → FAIL. **Step 3: Implement** (priority: JSON-LD → LinkedIn selectors → `og:`/`h1`; description text trimmed to 20 000 chars). **Step 4: Run** → PASS.

- [ ] **Step 5: Commit** `"extension extraction and offline queue"`.

---

### Task 8: Extension — popup, background retry, manifest

**Files:**
- Create: `extension/manifest.json`, `extension/popup.html`, `extension/popup.css`, `extension/popup.js`, `extension/background.js`, `extension/icons/` (16/48/128 PNG, simple)

**Interfaces:**
- Consumes: `extractJob`, `createQueue` (Task 7); server `POST /api/jobs` (Task 4)
- Manifest V3: `name` "MY-Tracker", `action.default_popup` popup.html, `background.service_worker` background.js, `permissions` `["activeTab","scripting","storage","alarms"]`, `host_permissions` `["http://127.0.0.1:4177/*"]`.

- [ ] **Step 1: Popup behavior:**
  - On open: `flush()` the queue, then inject `extract.js` into the active tab (`chrome.scripting.executeScript` files, then a func calling `extractJob(document, location)`); if injection fails (chrome:// pages, PDFs), show the form with the tab URL and empty fields.
  - Form: Title*, Company*, Location, URL, Description (textarea), and two radio options next to Save: `Applied already` (checked by default) / `Apply later` → sent as `applied: true|false`. Save disabled until Title and Company are non-blank.
  - Status line after Save: `✓ Saved` (or `✓ Saved for later` when `Apply later`) / `✓ Already tracked — updated` / `Server offline — saved locally, will retry (N waiting)` / the server's validation error. Pending count is shown whenever > 0.
  - `storage` adapter uses `chrome.storage.local` key `pendingJobs`; `post` uses `fetch('http://127.0.0.1:4177/api/jobs')`.

- [ ] **Step 2: `background.js`:** `importScripts('queue.js')`; `chrome.alarms.create('flush', { periodInMinutes: 5 })`; on alarm → `flush()`; set the action badge to the pending count (`''` when 0).

- [ ] **Step 3: Manual check** (server running, extension loaded unpacked):
  1. Open a LinkedIn job → popup fields filled → Save → `✓ Saved`; `GET /api/jobs` shows it.
  2. Save again → `✓ Already tracked — updated`; still one job.
  3. Open a Greenhouse/Lever job page → fields filled from JSON-LD → Save works.
  4. Stop the server → Save → offline message, badge `1` → start server → reopen popup → badge clears, job present.
  5. Open `chrome://extensions` → popup still opens with empty fields.
  6. Save a job with `Apply later` → status `saved`; save it again with `Applied already` → status `applied`.

- [ ] **Step 4: Commit** `"extension popup and background retry"`.

---

### Task 9: End-to-end with Claude

- [ ] **Step 1:** In Claude Code with `my-tracker` connected: "list my jobs" → the saved jobs appear.
- [ ] **Step 2:** "Here's my CV: …" → `set_base_cv`; "Tailor my CV for job 1" → `.md` + `.pdf` appear in `cvs/`, the PDF opens and looks right, event in `get_job`.
- [ ] **Step 3:** With the Gmail connector enabled: "Check my emails from the last 7 days and update my jobs" → Claude uses `find_jobs_for_email` and `update_status`; statuses change with notes quoting the subject. If the Gmail connector isn't available in this session, note it for the user and stop here.
- [ ] **Step 4:** Whole-branch review, then hand off.
