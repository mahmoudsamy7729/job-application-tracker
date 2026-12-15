# Countries per site Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user pick, per job site, which of their target countries it searches (Settings and `/setup`), and make the job-search skill give each site agent only those countries.

**Architecture:** A `sites.ts` list in the server (id, name, countries covered) is the one place sites live. The repo stores the boxes the user turned off (`site_countries_off`), so new countries and sites default on. HTTP, MCP and the dashboard read and write that; the two skills use the MCP fields.

**Tech Stack:** Node 24, TypeScript (type stripping), Express, node:sqlite, `@modelcontextprotocol/sdk`, zod, plain JS dashboard (`server/public/app.js`, pure helpers in `view.js`), `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-15-countries-per-site-design.md`

## Global Constraints

- Site ids equal the `save_job` `source` values: `linkedin`, `google`, `arbeitnow`, `relocate.me`.
- Arbeitnow covers `['DE', 'GB', 'FR', 'CH']`; the other three cover `'all'`.
- Stored setting key: `site_countries_off`, shape `{ [siteId]: countryCode[] }`.
- New target countries and new sites are searched by default (stored as "off" lists, never "on" lists).
- MCP writes of the user's choices require `confirmedByUser: true`, like `set_target_countries`.
- Run `npm test` and `npm run typecheck` in `server` before each commit.

## Review Focus

- A stored off-list naming a removed site or unknown code (old data): read must drop it, not crash. Test in Task 1.
- A country turned off, then removed from targets, then added back: it stays off (the user's choice is kept). Test in Task 1.
- `PUT /api/settings/sites` with a non-object `off`, an unknown site or an unknown code: 400, nothing saved. Test in Task 2.
- `set_site_countries` naming a country the site doesn't cover: error, nothing saved. Test in Task 3.
- No target countries at all: the grid shows a hint instead of an empty table; `sites[].countries` are empty. Test in Task 4 (`siteGrid` with no countries).

---

### Task 1: Sites list and repo storage

**Files:**
- Create: `server/src/sites.ts`
- Modify: `server/src/jobs.ts`
- Test: `server/test/jobs.test.ts`

**Interfaces:**
- Produces: `export type Site = { id: string; name: string; covers: 'all' | readonly string[] }`, `export const SITES: readonly Site[]`, `export function siteCovers(site: Site, code: string): boolean` (sites.ts).
- Produces on `JobsRepo`: `getSiteCountriesOff(): Record<string, string[]>` (every site id present, known codes only, COUNTRIES order); `setSiteCountriesOff(off: unknown): Record<string, string[]>` (replaces the whole map; throws `ValidationError` for a non-object, unknown site id, non-array value or unknown code); `getSiteCountries(): { id: string; name: string; countries: string[]; notCovered: string[]; off: string[] }[]` (per site, over the target countries in target order: `countries` = covered and not off, `notCovered` = not covered, `off` = covered and off).

- [ ] **Step 1: Write the failing tests** in `jobs.test.ts`:
  - `getSiteCountriesOff starts with every site on`: equals `{ linkedin: [], google: [], arbeitnow: [], 'relocate.me': [] }`.
  - `getSiteCountries splits targets by coverage and choice`: targets `['NL', 'DE', 'EE']`, `setSiteCountriesOff({ google: ['EE'] })` → linkedin `{ countries: ['NL','DE','EE'], notCovered: [], off: [] }`, google `{ countries: ['NL','DE'], off: ['EE'] }`, arbeitnow `{ countries: ['DE'], notCovered: ['NL','EE'], off: [] }`.
  - `setSiteCountriesOff rejects bad input and changes nothing`: `'x'`, `{ indeed: [] }`, `{ google: 'DE' }`, `{ google: ['XX'] }` each throw `ValidationError`; the stored map is unchanged.
  - `an off country stays off when it leaves and rejoins the targets`: off `{ linkedin: ['DE'] }`, targets `['NL']` then `['NL','DE']` → linkedin `off: ['DE']`.
  - `stored off-lists drop unknown sites and codes`: write `site_countries_off` = `{ linkedin: ['DE','XX'], indeed: ['NL'] }` straight into the `settings` table → `getSiteCountriesOff()` gives linkedin `['DE']` and no `indeed`.
- [ ] **Step 2: Run** `npm test` in `server`. Expected: the new tests fail (`getSiteCountriesOff is not a function`).
- [ ] **Step 3: Implement** `sites.ts` with the four sites from Global Constraints, and the three repo methods in `jobs.ts` using `readSetting`/`writeSetting` and `knownCodes`.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(settings): store countries turned off per job site`.

### Task 2: HTTP settings for sites

**Files:**
- Modify: `server/src/http.ts`
- Test: `server/test/http.test.ts`

**Interfaces:**
- Consumes: `SITES`, `repo.getSiteCountriesOff()`, `repo.setSiteCountriesOff()` (Task 1).
- Produces: `GET /api/settings` body gains `sites: { id, name, covers: 'all' | string[], off: string[] }[]`; `PUT /api/settings/sites` with `{ off }` → 200 with the settings body, 400 `{ error }` on `ValidationError`, same origin guard as `/api/settings/limits`.

- [ ] **Step 1: Write the failing tests:** `GET /api/settings lists the sites` (4 sites, arbeitnow `covers` `['DE','GB','FR','CH']`, all `off` empty); `PUT /api/settings/sites saves the boxes turned off` (`{ off: { google: ['EE'] } }` → 200, body google `off: ['EE']`, repo agrees); `PUT /api/settings/sites rejects bad input and other sites` (`{ off: 'x' }`, `{ off: { indeed: [] } }`, `{ off: { google: ['XX'] } }` → 400, foreign origin → 403, repo unchanged), modelled on the limits tests.
- [ ] **Step 2: Run** `npm test`. Expected: the new tests fail.
- [ ] **Step 3: Implement:** add `sites` to `settingsBody()`, add the `PUT /api/settings/sites` route next to the limits route, calling `setSiteCountriesOff(req.body?.off)`.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(settings): API for countries per site`.

### Task 3: MCP fields and tool

**Files:**
- Modify: `server/src/mcp.ts`
- Test: `server/test/mcp.test.ts`

**Interfaces:**
- Consumes: `repo.getSiteCountries()`, `repo.getSiteCountriesOff()`, `repo.setSiteCountriesOff()`, `SITES`, `siteCovers` (Task 1).
- Produces: `get_search_settings` result gains `sites` (= `repo.getSiteCountries()`), and its description explains it. New tool `set_site_countries({ sites: Record<siteId, string[]> /* codes to search */, confirmedByUser?: boolean })`: refuses without `confirmedByUser: true`; for each given site, off = (target countries the site covers) − given; errors on an unknown site or a code the site doesn't cover or that isn't a target; sites not given keep their off-list; returns the search settings.

- [ ] **Step 1: Write the failing tests:** add `set_site_countries` to the tool-list test; `get_search_settings lists the countries each site searches` (targets NL, DE → arbeitnow `countries: ['DE'], notCovered: ['NL']`); `set_site_countries saves the user's choice per site` (`{ google: ['NL'] }` with targets NL, DE → google `off: ['DE']`, linkedin unchanged); `set_site_countries refuses without the user and bad codes` (no `confirmedByUser` → error; `{ arbeitnow: ['NL'] }` → error; `{ indeed: ['NL'] }` → error; nothing saved).
- [ ] **Step 2: Run** `npm test`. Expected: the new tests fail.
- [ ] **Step 3: Implement** both in `mcp.ts` next to `set_target_countries`.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(mcp): countries per site in search settings`.

### Task 4: Dashboard grid

**Files:**
- Modify: `server/public/view.js`, `server/public/app.js`, `server/public/style.css` (only if the existing table styles don't fit)
- Test: `server/test/view.test.ts`

**Interfaces:**
- Consumes: `GET /api/settings` `sites` and `countries` (`selected`), `PUT /api/settings/sites` (Task 2).
- Produces: `siteGrid(sites, countries)` in `view.js` → `{ columns: { code, name }[], rows: { id, name, cells: { code, covered: boolean, on: boolean }[] }[] }`, columns = the selected countries in list order.

- [ ] **Step 1: Write the failing tests:** `siteGrid marks covered and turned-off cells` (selected NL, DE; arbeitnow NL `covered: false`, google DE off → `on: false`); `siteGrid with no countries has no columns` (`columns: []`, every row's `cells: []`).
- [ ] **Step 2: Run** `npm test`. Expected: fails (`siteGrid` not exported).
- [ ] **Step 3: Implement** `siteGrid`, then in `renderSettings()` a section **Countries per site** after Target countries: sub-text "Which of your countries each job site searches. New countries start on."; a table with a checkbox per covered cell and `—` (with `title="No jobs on <site> in <country>"`) per uncovered one; when there are no columns, the hint "Pick target countries first."; a Save button that PUTs `{ off }` built from unchecked covered boxes, toasts "Countries per site saved". Make the Target countries Save re-render the page (`reload()`) so the grid's columns follow.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: all pass. Then open http://127.0.0.1:4177/#/settings, untick a box, Save, reload: the box stays unticked.
- [ ] **Step 5: Commit** `feat(dashboard): countries per site in Settings`.

### Task 5: Skills

**Files:**
- Modify: `.claude/skills/job-search/SKILL.md`, `.claude/skills/setup/SKILL.md`, `README.md`

**Interfaces:**
- Consumes: `get_search_settings` `sites`, tool `set_site_countries` (Task 3).

- [ ] **Step 1: Job-search skill:** drop the Countries column from Sources (say coverage lives in `server/src/sites.ts` and the user's choice in Settings → Countries per site); step 2 takes each source's countries from `sites[].countries`; a source with none doesn't run and the report says why (`off` non-empty → "you turned it off for <countries>", else "has no jobs in your countries"); "Adding a site" adds the `sites.ts` line; the brief passes `sites[].countries` by name.
- [ ] **Step 2: Setup skill:** open by telling the user what MY-Tracker is (a job-search engine: Claude searches the job sites and filters by their CV, visa and languages, so they don't have to). New step after countries and visas: show per site which chosen countries it will search (from `sites`; mention `notCovered`), say all are on by default, ask if they want any off, and save only their answer with `set_site_countries` (`confirmedByUser: true`). Mention Settings → Countries per site in the finish report.
- [ ] **Step 3: README:** one line in the Settings/job-search part about Countries per site.
- [ ] **Step 4: Check** every name used in the skills matches `mcp.ts` (`sites`, `countries`, `notCovered`, `off`, `set_site_countries`).
- [ ] **Step 5: Commit** `feat(skills): use the countries chosen per site` (together with the earlier uncommitted Model column change).
