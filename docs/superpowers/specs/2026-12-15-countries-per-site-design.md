# Countries per site — design

Date: 2026-12-15. Status: approved in chat (short design).

## Why

The job search runs one agent per site (LinkedIn, Google Careers, Arbeitnow, Relocate.me). Each site has jobs in
different countries, and the user knows where a site is worth searching. Letting them pick, per site, which of their
target countries it searches saves time and tokens and keeps runs relevant. The bigger aim, in the user's words: MY-Tracker
is a complete job-search engine. The user shouldn't spend time searching and filtering; the agents do it for them.

## Goals

- Settings gets a **Countries per site** section: a grid with one row per site and one column per target country.
  A cell is a checkbox (the site searches that country) or `—` (the site has no jobs there).
- Everything new starts **on**: a newly added target country or a newly added site is searched until the user turns it
  off.
- A site with every box off doesn't run; the report says so.
- `get_search_settings` returns, per site, the countries it searches. The job-search skill gives each site agent only
  those.
- `/setup` explains what MY-Tracker is (a job-search engine that searches and filters for you), shows which sites will
  search which of the chosen countries, and saves any change the user asks for.

## Non-goals

- No per-site country choice in the dashboard's first-run wizard (`#/setup/…`); Settings and `/setup` are enough.
- No new sites, no change to how each site is searched.

## Approaches

1. **Site list in the server (picked).** A `sites.ts` list (id = `save_job` source, name, countries covered) next to
   `countries.ts`. The dashboard and MCP read it; the skill keeps each site's model and instructions. Adding a site =
   one line in `sites.ts` + a row and section in the skill.
2. Site list only in the skill: the dashboard can't show sites it doesn't know. Ruled out.
3. Store the per-site choice as free text the skill parses: no validation, no grid. Ruled out.

## Design

- **`server/src/sites.ts`:** `SITES = [{ id: 'linkedin', name: 'LinkedIn', covers: 'all' }, { id: 'google', name:
  'Google Careers', covers: 'all' }, { id: 'arbeitnow', name: 'Arbeitnow', covers: ['DE', 'GB', 'FR', 'CH'] }, { id:
  'relocate.me', name: 'Relocate.me', covers: 'all' }]`.
- **Storage:** setting `site_countries_off` = `{ [siteId]: countryCode[] }`, the boxes the user turned **off** (so new
  things default on). Unknown site ids and codes are dropped on read.
- **Repo:** `getSiteCountriesOff()`, `setSiteCountriesOff(map)` (validates known sites and codes; replaces the whole map),
  and a helper that gives each site's searched countries = targets ∩ covered − off, in target order.
- **HTTP:** `GET /api/settings` adds `sites: [{ id, name, covers, off }]`; `PUT /api/settings/sites` with `{ off }`
  saves and returns the settings body.
- **MCP:** `get_search_settings` adds `sites: [{ id, name, countries: [codes searched], notCovered: [target codes it
  has no jobs in], off: [target codes the user turned off] }]`. New tool `set_site_countries({ sites: { [siteId]: codes
  to search }, confirmedByUser })`: only the user's own choice; a site left out keeps its setting; stores the turned-off
  rest.
- **Dashboard:** the grid section under Target countries, with Save. Saving target countries re-renders the page so the
  grid's columns follow.
- **Job-search skill:** the Sources table drops its Countries column (it lives in `sites.ts` now) and keeps Model and
  Section. Step 2 takes each source's countries from `get_search_settings` `sites`; a source with none doesn't run, with
  the reason (turned off by you / site has no jobs in your countries). "Adding a site" says: add it to
  `server/src/sites.ts` too.
- **Setup skill:** opens by saying what MY-Tracker is. After countries and visas, a step shows which sites search which
  chosen countries (from `sites`), says everything is on by default, asks whether to turn any off, and saves only what
  the user says with `set_site_countries`.

## Left to the builder

Exact wording, CSS for the grid (reuse existing card/table styles), test names.
