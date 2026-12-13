# First-run Setup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new user is walked through setup in the dashboard (CV upload, countries, connections), Claude fills their job-search profile from the CV once, and the job-search skill works from that profile instead of one person's rules.

**Architecture:** New settings keys and a stored PDF in `data/` behind new `/api/setup|profile|cv` routes; the MCP server gains `set_profile` and tells Claude when to read the PDF and fill the profile; the dashboard gets a `#/setup` wizard and a fuller Settings page built with the existing `h()` builder; pure display helpers live in `view.js` with tests.

**Tech Stack:** Node 24 (type stripping), express 5, node:sqlite, @modelcontextprotocol/sdk, zod, node:test, vanilla JS dashboard.

**Spec:** `docs/superpowers/specs/2026-12-13-first-run-setup-design.md`

## Global Constraints

- One install is one person; no accounts.
- `needsSponsorship` is never set by Claude unless the call says `confirmedByUser: true`.
- Claude fills the profile only while it has no titles; replacing the CV doesn't refill it.
- Fresh installs default to no target countries (`[]`); a stored selection is kept.
- An existing install (base CV text or any job, and no `setup_done`) counts as set up: no forced wizard.
- CV upload: `application/pdf` only, ≤ 5 MB, must start with `%PDF-`; stored at `<dataDir>/base-cv.pdf`.
- Profile limits: titles 1–8 items of 1–60 chars; languages ≤ 10; skills ≤ 20 (items 1–60 chars); years 0–50 or null; livesIn ≤ 60 chars.
- Seen-times are written at most once a minute per item.
- Dashboard: no innerHTML; all text through `h()`/textContent. Existing CSP unchanged.
- All new routes sit behind the existing Host and Origin guards; JSON errors (400/404/413), never express's HTML page.
- Line endings LF; commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. The owner's existing install (CV text, 11 jobs, stored countries, no `setup_done`) opens straight to the overview and keeps NL/IE/CA. → test in Task 1 (`existing install counts as set up`).
2. A non-PDF body, a > 5 MB body, or an upload from another website's origin is refused with JSON and nothing is written. → tests in Task 2.
3. Claude calling `set_profile` with `needsSponsorship` but without `confirmedByUser` does not change it. → test in Task 3.
4. "Refill from CV" clears what Claude inferred but keeps the sponsorship answer. → test in Task 1.
5. The wizard's profile step stops polling once the user leaves `#/setup` (no stale renders over another page). → manual check in Task 4, step "browser check".

---

### Task 1: Storage — profile, setup state, seen-times, CV timestamps

**Files:**
- Modify: `server/src/jobs.ts`, `server/src/countries.ts`
- Test: `server/test/jobs.test.ts` (update the three NL/IE/CA default assertions to `[]`)

**Interfaces:**
- Produces (in `jobs.ts`):
  - `export type Profile = { titles: string[]; yearsExperience: number | null; languages: string[]; skills: string[]; needsSponsorship: boolean | null; livesIn: string; filledBy: 'claude' | 'user' | null; filledAt: string | null }`
  - `export type Seen = { claude: string | null; extension: string | null; gmail: string | null; gmailConfirmed: boolean }`
  - `export type SetupState = { setupDone: boolean; cvTextAt: string | null; cvPdfAt: string | null; seen: Seen }`
  - On `JobsRepo`: `getProfile(): Profile`; `setProfile(patch: unknown, by: 'claude' | 'user'): Profile` (merges the given fields onto the stored profile, validates each, sets `filledBy = by`, `filledAt = now`; throws `ValidationError`); `clearInferredProfile(): Profile`; `getSetupState(): SetupState`; `setSetupDone(): void`; `markSeen(what: 'claude' | 'extension' | 'gmail'): void`; `setGmailConfirmed(value: boolean): void`; `recordCvPdfUpload(): void`.
  - `setBaseCv` additionally stores `base_cv_text_at` (now).
- `countries.ts`: `DEFAULT_COUNTRIES = []`.

- [ ] **Step 1: Write the failing tests** in `server/test/jobs.test.ts` (use a fixed clock `() => new Date(t)` you advance):

```ts
test('profile starts empty', ...) // getProfile() deepEquals { titles: [], yearsExperience: null, languages: [], skills: [], needsSponsorship: null, livesIn: '', filledBy: null, filledAt: null }
test('setProfile merges, records who filled it, and persists', ...)
  // setProfile({ titles: ['AI Engineer'], yearsExperience: 3 }, 'claude') → titles ['AI Engineer'], years 3, filledBy 'claude', filledAt = clock ISO
  // setProfile({ needsSponsorship: true }, 'user') → titles still ['AI Engineer'], needsSponsorship true, filledBy 'user'
  // a second repo on the same db reads the same profile
test('setProfile rejects bad input', ...)
  // each throws ValidationError: null; 'x'; { titles: 'AI' }; { titles: [] }; { titles: Array(9).fill('a') }; { titles: ['x'.repeat(61)] };
  // { yearsExperience: 51 }; { yearsExperience: -1 }; { yearsExperience: 2.5 }; { languages: Array(11).fill('a') };
  // { skills: Array(21).fill('a') }; { needsSponsorship: 'yes' }; { livesIn: 'x'.repeat(61) }; { titles: ['  '] }
  // and the stored profile is unchanged after each
test('setProfile trims and de-duplicates list items', ...) // titles [' AI Engineer ', 'AI Engineer', 'LLM Engineer'] → ['AI Engineer', 'LLM Engineer']
test('clearInferredProfile keeps the sponsorship answer', ...)
  // after setProfile({titles:['AI Engineer'], yearsExperience:3, languages:['English'], skills:['Python'], livesIn:'Egypt', needsSponsorship:true}, 'user')
  // clearInferredProfile() → { titles: [], yearsExperience: null, languages: [], skills: [], needsSponsorship: true, livesIn: '', filledBy: null, filledAt: null }
test('a fresh install is not set up and targets no countries', ...) // getSetupState().setupDone false; getTargetCountries() []
test('existing install counts as set up', ...) // (a) after setBaseCv('# CV') → setupDone true; (b) fresh repo after upsert(job) → setupDone true
test('setSetupDone sticks', ...) // fresh → setSetupDone() → setupDone true
test('CV timestamps', ...) // setBaseCv → cvTextAt = clock ISO, cvPdfAt null; advance; recordCvPdfUpload → cvPdfAt = new ISO
test('markSeen writes at most once a minute', ...)
  // t0 markSeen('claude') → seen.claude = t0; t0+30s markSeen → still t0; t0+61s → t0+61s; extension and gmail independent
test('gmail confirmation', ...) // setGmailConfirmed(true) → seen.gmailConfirmed true; false → false
test('a stored corrupt profile reads as empty', ...) // INSERT settings('profile','{bad') via the db → getProfile() equals the empty profile
```

- [ ] **Step 2: Run** `cd server && node --test test/jobs.test.ts` — Expected: the new tests FAIL (methods missing), the three updated default assertions FAIL (still NL/IE/CA).
- [ ] **Step 3: Implement** in `jobs.ts`: private `readSetting(key): unknown | undefined` (JSON.parse, `undefined` on missing or bad JSON) and `writeSetting(key, value)` (upsert JSON) reused by countries, profile (`profile`), setup (`setup_done`), seen (`seen`), and timestamps (`base_cv_text_at`, `base_cv_pdf_at`). Validation lives in one `parseProfilePatch(patch: unknown): Partial<Profile>`; reading coerces anything malformed back to the empty profile field by field. `setupDone` = stored `true`, else (no stored value and (base CV text exists or `SELECT 1 FROM jobs LIMIT 1`)). `markSeen` compares with the stored time using the repo clock. Set `DEFAULT_COUNTRIES = []`.
- [ ] **Step 4: Run** `node --test test/jobs.test.ts` then `node --test "test/**/*.test.ts"` and `npx tsc --noEmit` — Expected: all PASS except the http default-countries assertions (fixed in Task 2), clean tsc.
- [ ] **Step 5: Commit** `feat(server): store the job-search profile, setup state and connection times`

---

### Task 2: HTTP — setup, profile, CV upload and seen-tracking

**Files:**
- Modify: `server/src/http.ts`, `server/src/index.ts`
- Test: `server/test/http.test.ts` (helper passes a temp `dataDir`; update the default-countries assertions to `[]`)

**Interfaces:**
- Consumes: Task 1 repo methods.
- Produces: `export type AppDeps = { repo: JobsRepo; cvDir: string; dataDir: string }`; `export const CV_PDF_NAME = 'base-cv.pdf'`. `index.ts` passes `dataDir: join(root, 'data')`. Routes:
  - `GET /api/setup` → `{ setupDone, cv: { pdf: boolean, pdfAt, text: boolean, textAt }, profile, countries: string[], seen }`
  - `PUT /api/setup` `{ done: true }` → `setSetupDone()`; `{ gmailConfirmed: boolean }` → `setGmailConfirmed`; anything else 400. Returns the `GET /api/setup` body.
  - `PUT /api/profile` (patch) → `setProfile(body, 'user')` → `{ profile }`; ValidationError → 400.
  - `DELETE /api/profile/fill` → `clearInferredProfile()` → `{ profile }`.
  - `PUT /api/cv` raw `application/pdf` ≤ 5 MB → writes `<dataDir>/base-cv.pdf` (mkdir -p), `recordCvPdfUpload()` → `{ ok: true, pdfAt }`; wrong content-type or not starting with `%PDF-` → 400; too large → 413 `{ error: 'the PDF must be 5 MB or smaller' }`.
  - `GET /api/cv` → the PDF (`application/pdf`, `no-store`), 404 JSON if none.
  - `GET /api/cv/text` → `{ markdown: string | null }`; `PUT /api/cv/text { markdown }` (non-empty string) → `setBaseCv` → `{ ok: true }`.
  - Middleware: Origin starting `chrome-extension://` → `repo.markSeen('extension')`; `POST /mcp` → `repo.markSeen('claude')`.
  - The JSON error handler also maps `entity.too.large` → 413 JSON.

- [ ] **Step 1: Write the failing tests** (dashboard requests send `origin: base`):

```ts
test('GET /api/setup on a fresh install', ...) // setupDone false, cv { pdf:false, pdfAt:null, text:false, textAt:null }, countries [], profile.titles []
test('PUT /api/setup marks setup done and records the Gmail tick', ...) // {done:true} → setupDone true; {gmailConfirmed:true} → seen.gmailConfirmed true; {} → 400; {done:false} → 400
test('PUT /api/profile saves and validates', ...) // {titles:['AI Engineer'],needsSponsorship:true} → 200, profile.filledBy 'user'; {titles:[]} → 400 JSON; repo unchanged
test('DELETE /api/profile/fill keeps the sponsorship answer', ...)
test('PUT /api/cv stores a PDF', ...) // body Buffer.from('%PDF-1.7\n...'), content-type application/pdf → 200; file exists at join(dataDir,'base-cv.pdf') with same bytes; GET /api/setup cv.pdf true; GET /api/cv returns the bytes with content-type application/pdf
test('PUT /api/cv refuses non-PDFs and big files', ...)
  // text/plain body → 400; application/pdf body 'hello' → 400; 5 MB + 1 byte starting with %PDF- → 413 JSON; no file written in any case
test('PUT /api/cv from another site is refused', ...) // origin https://evil.example → 403, no file
test('GET /api/cv without an upload is 404 JSON', ...)
test('CV text can be read and edited', ...) // GET → {markdown:null}; PUT {markdown:'# Me'} → 200; repo.getBaseCv() '# Me'; PUT {markdown:''} → 400
test('requests from the extension and Claude are recorded', ...)
  // POST /api/jobs with EXT origin → GET /api/setup seen.extension not null; a POST /mcp (any JSON-RPC body, e.g. an initialize call) → seen.claude not null
```

- [ ] **Step 2: Run** `node --test test/http.test.ts` — Expected: new tests FAIL.
- [ ] **Step 3: Implement.** `express.raw({ type: 'application/pdf', limit: '5mb' })` on the `PUT /api/cv` route only; check `req.is('application/pdf')` and the `%PDF-` prefix before writing; write to a temp name then rename. Add `dataDir` to the test helpers in `http.test.ts` and `mcp.test.ts` (`mkdtempSync`).
- [ ] **Step 4: Run** the full server suite and `npx tsc --noEmit` — Expected: all PASS, clean.
- [ ] **Step 5: Commit** `feat(server): setup, profile and CV upload routes; record when Claude and the extension connect`

---

### Task 3: MCP — CV from the PDF, `set_profile`, profile in search settings, Gmail seen

**Files:**
- Modify: `server/src/mcp.ts`
- Test: `server/test/mcp.test.ts`

**Interfaces:**
- Consumes: `AppDeps.dataDir`, `CV_PDF_NAME`, Task 1 repo methods.
- Produces:
  - `get_base_cv`: returns the text when it exists and (`cvPdfAt` is null or `cvTextAt` ≥ `cvPdfAt`); otherwise, if the PDF exists, returns `The user's CV is the PDF at <absolute path>. Read it, write it out as faithful markdown (keep every fact, add nothing), call set_base_cv with it, then continue.`; with neither, the current "No base CV saved yet…" text. When the profile has no titles, append the fill-profile instruction (below).
  - `set_profile` input: `titles?: string[]`, `yearsExperience?: number | null`, `languages?: string[]`, `skills?: string[]`, `livesIn?: string`, `needsSponsorship?: boolean`, `confirmedByUser?: boolean`. Drops `needsSponsorship` unless `confirmedByUser === true`; calls `repo.setProfile(rest, 'claude')`; returns `{ profile, ignored?: ['needsSponsorship'] }`.
  - `get_search_settings` returns `{ countries, available, profile }` plus `notes: string[]`: no countries → existing note; no titles → fill-profile instruction; `needsSponsorship === null` → "Ask the user whether they need visa sponsorship to work in their target countries and save the answer with set_profile (confirmedByUser: true)."
  - Fill-profile instruction text: `The job-search profile is empty. From the base CV, infer 2–5 job titles the person fits (from recent roles and stack), total years of professional experience, the languages listed, main skills and domains, and the country they live in; call set_profile with them; then tell the user what you filled and that they can change it in the dashboard (Settings).`
  - `find_jobs_for_email` calls `repo.markSeen('gmail')`.
  - Tool count becomes eleven.

- [ ] **Step 1: Write the failing tests:**

```ts
test('lists the eleven tools', ...) // includes 'set_profile'
test('get_base_cv points Claude to an uploaded PDF', ...)
  // write join(dataDir,'base-cv.pdf'), repo.recordCvPdfUpload() → text contains that absolute path and 'set_base_cv'
  // then call set_base_cv('# Me') → get_base_cv starts with '# Me'
test('get_base_cv prefers a newer PDF over older text', ...) // setBaseCv at t0, upload at t1 → points to PDF
  // (let withClient take an optional clock for createJobsRepo, so t0 and t1 differ; equal times count as text-current)
test('get_base_cv asks Claude to fill an empty profile', ...) // text set, no titles → result contains 'set_profile'; after setProfile titles → it doesn't
test('set_profile fills the profile as Claude', ...) // {titles:['AI Engineer'], yearsExperience:3, languages:['English','Arabic'], skills:['Python'], livesIn:'Egypt'} → profile.filledBy 'claude'
test('set_profile ignores sponsorship unless the user confirmed it', ...)
  // {titles:['X'], needsSponsorship:true} → repo.getProfile().needsSponsorship null, result.ignored ['needsSponsorship']
  // {needsSponsorship:true, confirmedByUser:true} → true
test('set_profile rejects bad input', ...) // {titles:[]} → isError, profile unchanged
test('get_search_settings returns the profile and what is missing', ...)
  // fresh: countries [], notes has 3 entries (countries, profile, sponsorship); after filling all → notes absent or []
test('find_jobs_for_email marks Gmail as used', ...) // call it → repo.getSetupState().seen.gmail not null
```

Update the existing `get_search_settings` tests for the new shape (`notes` instead of `note`).

- [ ] **Step 2: Run** `node --test test/mcp.test.ts` — Expected: new tests FAIL.
- [ ] **Step 3: Implement** in `mcp.ts`.
- [ ] **Step 4: Run** the full server suite and `npx tsc --noEmit` — Expected: all PASS, clean.
- [ ] **Step 5: Commit** `feat(mcp): read the uploaded CV, set_profile, and say what setup is missing`

---

### Task 4: Dashboard — wizard and Settings

**Files:**
- Modify: `server/public/app.js`, `server/public/view.js`, `server/public/app.css`, `server/public/index.html` (only if the nav needs it)
- Test: `server/test/view.test.ts`

**Interfaces:**
- Consumes: Task 2 routes.
- Produces in `view.js`:
  - `export function connectionStatus(kind, seen, now = new Date())` → `{ label: string, tone: 'ok' | 'wait' }` for `kind` in `'claude' | 'extension' | 'gmail'`: a time → `ok`, "Connected · used <relativeTime>" (gmail: "Used by Claude <relativeTime>"); gmail with only `gmailConfirmed` → `ok`, "You connected it"; otherwise `wait`, "Not yet".
  - `export function cleanList(items, max)` → trimmed, non-empty, de-duplicated (case-insensitive), at most `max`.
  - `export function profileComplete(p)` → true when `titles.length > 0 && p.needsSponsorship !== null`.
- Routes in `app.js`: `#/setup` → `renderSetup(step)` with steps 1–4 (`#/setup/1`…`#/setup/4`); `#/settings` → expanded `renderSettings()`. On load, the overview fetches `/api/setup`: `setupDone === false` → `location.hash = '#/setup/1'`; set up but `!profileComplete(profile)` or no countries → a notice card on the overview linking to Settings.

Wizard content (copy may be adjusted, meaning may not):
1. **Your CV** — file input (`accept="application/pdf"`) → `PUT /api/cv` with the file as body; shows "Uploaded <relativeTime>. Claude reads it the first time it needs it." or, with text already set and no PDF, "Your CV is already set." plus Replace.
2. **Your profile** — when `titles` is empty: "Open Claude Code in this folder and say *set up my job search*. Claude reads your CV and fills this in." and poll `GET /api/setup` every 4 s **only while `location.hash` is `#/setup/2`**. When filled: "Filled by Claude from your CV <relativeTime>. Check it." Editable chips for titles, languages, skills (input + Enter to add, × to remove, via `cleanList`), number field for years, text for "Where do you live now?", and the required "Do you need visa sponsorship to work in your target countries?" Yes/No. Next saves with `PUT /api/profile`.
3. **Countries** — the existing country grid component (extract it from `renderSettings` into `countryGrid(data)` and reuse); Next saves with `PUT /api/settings`.
4. **Connections** — rows for Server (always ok), Claude, Extension, Gmail using `connectionStatus`; each `wait` row shows its steps (Claude: README step 4; Extension: "Load the extension (README step 3), then save any job with it and this turns green"; Gmail: "In Claude: Settings → Connectors → Gmail", plus an "I've connected it" button → `PUT /api/setup {gmailConfirmed:true}`). **Finish** → `PUT /api/setup {done:true}` → `#/`.
Every step has Back / Next and "Skip setup" (→ `PUT /api/setup {done:true}` → `#/`).

Settings page sections: **CV** (upload/replace, "View PDF" link to `/api/cv` when present, textarea with the CV text from `GET /api/cv/text` + Save → `PUT /api/cv/text`), **Job search profile** (same fields as step 2, Save, and "Refill from CV" → `DELETE /api/profile/fill` with a confirm()), **Target countries** (existing), **Connections** (same rows as step 4), **Run setup again** (link to `#/setup/1`).

- [ ] **Step 1: Write the failing tests** in `view.test.ts`:

```ts
test('connectionStatus', ...)
  // claude with seen.claude = now-2h → { tone:'ok', label:'Connected · used 2 hours ago' } (match relativeTime's wording)
  // extension with null → { tone:'wait', label:'Not yet' }
  // gmail with gmail null, gmailConfirmed true → { tone:'ok', label:'You connected it' }
  // gmail with a time → label starts with 'Used by Claude'
test('cleanList', ...) // ([' A ', 'a', '', 'B', 'C'], 2) → ['A', 'B']
test('profileComplete', ...) // titles [] → false; titles ['X'], needsSponsorship null → false; titles ['X'], false → true
```

- [ ] **Step 2: Run** `node --test test/view.test.ts` — Expected: FAIL (exports missing).
- [ ] **Step 3: Implement** `view.js` helpers, then `app.js` routes, wizard, Settings sections and CSS (`.wizard-steps`, `.chips`, `.chip`, `.conn-row` + tones), all via `h()`. Every async render re-checks its route before touching the page (same guard style as `renderSettings`), and the step-2 poll uses `setTimeout` that only re-arms while on `#/setup/2`.
- [ ] **Step 4: Run** `node --test "test/**/*.test.ts"`, `node --check public/app.js public/view.js`, `npx tsc --noEmit` — Expected: PASS, clean.
- [ ] **Step 5: Browser check** (restart the production server via the restart script first, since TS changed):
  - The owner's install opens to the overview (no wizard); Settings shows CV "already set", profile empty with the instruction, NL/IE/CA ticked, connections: Claude ok, Extension ok or Not yet.
  - Start a fresh server on another port with an empty temp data dir (`PORT=4178`, a temp DB) and walk the wizard: upload a small PDF, fill step 2 by hand, pick a country, finish → overview. Leave step 2 for `#/settings` while it's polling and confirm nothing re-renders over Settings.
  - Narrow window (~700px): steps and chips wrap cleanly.
- [ ] **Step 6: Commit** `feat(dashboard): first-run setup wizard and a full Settings page`

---

### Task 5: Skill and README

**Files:**
- Modify: `.claude/skills/job-search/SKILL.md`, `README.md`

**Interfaces:**
- Consumes: `get_search_settings` shape and notes (Task 3), `set_profile`.

- [ ] **Step 1: Rewrite the skill's inputs, steps and fit rules:**
  - Step 1 loads `get_base_cv` (follow its instruction to read the PDF if it gives one), `get_search_settings`, `list_jobs`. Follow every entry in `notes` before searching (fill the profile from the CV; ask about sponsorship; if no countries, send the user to Settings and stop).
  - Keywords: `profile.titles`.
  - Fit rules from the profile: sponsorship rule only if `needsSponsorship`; language rule against `profile.languages`; experience: skip if the posting asks more than `yearsExperience + 2` years, or `+ 1` for senior/lead titles, else note a stretch; title filter: skip Staff/Principal/Director/Head when `yearsExperience < 8`; stack rule: skip when the main stack isn't in `profile.skills` or the CV; residence rule with `livesIn`; strong signals = `profile.skills`.
  - Remove every person-specific mention (Arabic, PHP/Laravel, the owner's titles).
  - Add trigger phrase "set up my job search" to the description: it runs only Step 1 (fill the profile) and reports what was filled.
- [ ] **Step 2: README:** Setup gets a final step "Open <http://127.0.0.1:4177/> and follow the setup; then in Claude Code say *set up my job search*." Daily use: Settings page replaces "Search settings".
- [ ] **Step 3: Check** `grep -n "Arabic\|Laravel\|PHP" .claude/skills/job-search/SKILL.md` — Expected: no output. Snippets unchanged (`git diff` shows no change inside the ```js blocks).
- [ ] **Step 4: Commit** `feat(skill): job search works from the user's profile`

---

### Task 6: Verify and ship

- [ ] Full server suite, `npx tsc --noEmit`, extension tests (`cd extension && npm test`) — Expected: all pass.
- [ ] Real check of the Claude side: call `get_search_settings` and `get_base_cv` through the MCP tools on the owner's install; follow the fill-profile instruction with `set_profile` from the owner's CV; ask the owner the sponsorship question in chat rather than guessing; confirm the dashboard's Settings shows "Filled by Claude".
- [ ] Fresh-context review of the whole branch (strongest model), Review Focus included; fix Critical/Important test-first.
- [ ] Push via terminal tab c1; open the PR in the browser with Summary, Testing and Deferred sections ending in the Claude Code line; the owner merges.
