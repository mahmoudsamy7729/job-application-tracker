# Job-search skill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an agent search LinkedIn in the user's target countries (picked in the dashboard) and save fitting jobs to the tracker as Saved.

**Architecture:** A `settings` table + fixed country list on the server; `GET/PUT /api/settings` for the dashboard's new `#/settings` page; two MCP tools (`get_search_settings`, `save_job`); a project skill file that drives the search from the user's browser.

**Tech Stack:** Node 24 (type-stripped TS), express 5, node:sqlite, @modelcontextprotocol/sdk, zod, node:test; vanilla JS dashboard.

**Spec:** `docs/superpowers/specs/2026-12-13-job-search-skill-design.md`

## Global Constraints

- Files stay LF; TypeScript uses only erasable syntax; imports end in `.ts`.
- Dashboard text goes through `h()` only (no innerHTML); CSP unchanged.
- Default countries when none stored: `['NL', 'IE', 'CA']`.
- `save_job` default `applied` is `false`.
- Server tests: `cd server && node --test "test/**/*.test.ts"`; types: `npx tsc --noEmit`.

## Review Focus

- Stored settings holding a code no longer in the list (list edited later) → ignored, not a crash.
- `PUT /api/settings` with duplicates, a string, `null`, or numbers → 400 or de-duplicated, never stored as junk.
- `save_job` on a URL already tracked as `applied`/`interview` → status unchanged.
- Opening `#/settings` then a job quickly → no stale render overwrites the page (same guard as job pages).
- The overview must not render on `#/settings` (today `onOverview()` treats every non-job hash as overview).

---

### Task 1: Countries and settings storage

**Files:** Create `server/src/countries.ts`; Modify `server/src/db.ts`, `server/src/jobs.ts`; Test `server/test/jobs.test.ts`

**Interfaces — Produces:**
- `COUNTRIES: readonly { code: string; name: string; geoId: number }[]` (26 entries, order as shown in the UI), `DEFAULT_COUNTRIES = ['NL','IE','CA']`.
- `JobsRepo.getTargetCountries(): string[]` and `JobsRepo.setTargetCountries(codes: unknown): string[]` (throws `ValidationError` for non-array / unknown code; de-duplicates; returns stored codes in `COUNTRIES` order).

- [ ] Tests: default is `['NL','IE','CA']`; set `['DE','NL','DE']` → returns `['NL','DE']` and persists; `[]` allowed; `['XX']` and `'NL'` throw `ValidationError`; a stored unknown code (written straight to the table) is dropped on read.
- [ ] Run → FAIL. Implement (`settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)` in SCHEMA). Run → PASS. Commit.

### Task 2: HTTP settings routes

**Files:** Modify `server/src/http.ts`; Test `server/test/http.test.ts`

**Interfaces — Produces:** `GET /api/settings` → `{ countries: { code, name, geoId, selected }[] }`; `PUT /api/settings` `{ countries: string[] }` → same shape, 400 `{error}` on bad input.

- [ ] Tests: GET default has 26 entries with NL/IE/CA selected; PUT `['DE']` then GET → only DE selected; PUT `{countries:'DE'}` → 400; PUT from an evil Origin → 403.
- [ ] FAIL → implement → PASS → commit.

### Task 3: MCP tools

**Files:** Modify `server/src/mcp.ts`; Test `server/test/mcp.test.ts`

**Interfaces — Produces:** `get_search_settings({})` → `{ countries: {code,name,geoId}[] }` (+ a hint when empty); `save_job({ title, company, url, description?, location?, source?, applied? })` → `{ created, job }` (job without description).

- [ ] Tests: tool list is now ten; `save_job` creates status `saved`; `save_job` on a job already `interview` keeps `interview` and returns `created:false`; bad URL → `isError`; `get_search_settings` returns NL/IE/CA with geoIds by default and follows `setTargetCountries`.
- [ ] FAIL → implement → PASS → commit.

### Task 4: Dashboard settings page

**Files:** Modify `server/public/index.html`, `server/public/app.js`, `server/public/app.css`

- [ ] Top bar gets a "Settings" link to `#/settings`. `route()` renders `renderSettings()` there; `onOverview()` becomes true only for `''`, `#`, `#/`; settings render guards against stale loads like job pages.
- [ ] Page: back link, card "Target countries" with a checkbox per country (name), hint "The job-search skill searches LinkedIn in these countries.", count of selected, Save button → `PUT /api/settings` → toast.
- [ ] `node --check public/app.js`; check live in the browser pane (tick, save, reload keeps it; narrow width wraps). Commit.

### Task 5: The skill and docs

**Files:** Create `.claude/skills/job-search/SKILL.md`; Modify `README.md`

- [ ] SKILL.md frontmatter (`name: job-search`, description with triggers). Body: inputs/overrides, steps (get_base_cv → get_search_settings → list_jobs → per country/title fetch guest endpoints from a linkedin.com tab in batches → judge with the fit rules → save_job + add_note "Why it fits: …" → report table), the fetch snippets, fit rules, safety rules, stop conditions.
- [ ] README: settings page + `/job-search` under Daily use. Commit.

### Task 6: Verify end to end

- [ ] Full server suite + tsc + extension suite green. Restart is not needed for public files, but the server code changed: restart the local server, then run the skill once for real on one country with a small cap and check the dashboard.
