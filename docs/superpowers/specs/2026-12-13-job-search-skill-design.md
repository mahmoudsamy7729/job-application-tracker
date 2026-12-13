# Job-search skill — design

Approved in conversation on 2026-12-13.

## Intent

The user is job hunting to relocate abroad and wants the agent to do what we did by hand in the trial run:
search LinkedIn for recent jobs in the countries they target, keep the ones that fit their CV, save them in
the tracker as **Saved** (apply later), and report what it kept and skipped, with reasons. The countries are
chosen in the dashboard, so the user changes them without editing files.

## Goals

- A project skill, `.claude/skills/job-search/SKILL.md`, started with `/job-search` or "find me jobs".
- A **Search settings** page in the dashboard (`#/settings`) to tick target countries; stored in the database.
- MCP tools the skill needs: `save_job` (save a found job as `saved`) and `get_search_settings` (the ticked
  countries with their LinkedIn geoIds).
- Every saved job gets a note saying why it fits.

## Non-goals

- Applying, messaging, following, or anything that writes to LinkedIn.
- Scheduling the search (it runs when asked).
- Job titles in the settings page (they stay in the skill for now; may move later).
- Sites other than LinkedIn.

## Anti-goals

- Saving jobs the user can't take: ones that say no visa sponsorship, need a local work permit/residency,
  or need a language the user doesn't speak (Dutch, French, German, …).
- Behaving like a bot on the user's LinkedIn account: high volume, fast bursts, retrying through captchas.

## Approaches considered (how a found job reaches the tracker)

1. **MCP `save_job` tool** — the agent sends the job's fields. Simple, testable, works from any Claude.
   Costs tokens because the description passes through the agent. **Chosen.**
2. Extension saves on a request from the page — cheaper, but any LinkedIn script could push jobs into the
   tracker, and the extension must be changed and reloaded.
3. Official `#import=` link in the dashboard — free, but any site could inject jobs; needs a confirm step.

## Decisions

- **Countries are a fixed list in code** (`server/src/countries.ts`), each with its LinkedIn geoId, because
  LinkedIn ignores a typed location name. 26 countries, each geoId checked against LinkedIn on 2026-12-13.
  Default selection when nothing is stored: Netherlands, Ireland, Canada.
- Stored in a new `settings` key/value table (`target_countries` → JSON array of country codes).
- HTTP: `GET /api/settings` → `{ countries: [{ code, name, geoId, selected }] }`;
  `PUT /api/settings` with `{ countries: [codes] }` → 400 on unknown codes or a non-array; same shape back.
  An empty selection is allowed; the skill then tells the user to pick countries.
- `save_job` defaults `applied` to **false** (the repo's `upsert` defaults to true). Saving a URL that is
  already tracked updates its text and keeps its status.
- `get_search_settings` returns the ticked countries in list order with their geoIds.
- The request can override countries for one run ("search Germany only this time") without changing settings.
- **Reading LinkedIn:** from a linkedin.com tab in the user's browser, the skill reads LinkedIn's public job
  endpoints with `fetch` (`/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=…&geoId=…&f_TPR=r604800&sortBy=DD&start=0`
  for cards, `/jobs-guest/jobs/api/jobPosting/<id>` for the description), a few requests at a time with pauses.
  If those fail, it falls back to the search page.
- **Fit rules** live in the skill file in plain language so the user can edit them (visa, language, years,
  stack, seniority), with the trial's rules as the starting point.
- About 5 saved jobs per country per run; already tracked URLs are skipped (`list_jobs`).

## Left to the builder

The settings page layout (it follows the dashboard's existing cards and tokens), wording of tool
descriptions, and the report format.

## Change after testing (2026-12-13): read the signed-in search, not the guest pages

The first version read LinkedIn's guest endpoints (`/jobs-guest/...`). Testing showed two problems:
cookie-less guest requests hit HTTP 429 after about three postings and stayed blocked for minutes, and the
guest search returns 10 results a page against 25 (and "99+" in total) on the signed-in search. A comparison
of "AI Engineer" in the Netherlands, past week, found 21 of 25 signed-in results missing from the guest page
that could be read before the block.

The skill now reads the user's normal signed-in search page (`/jobs/search-results/`) in their browser: the
cards from the results list, and each job's full description from the job pane after clicking its card.
Because this runs in the user's session, it is slow and capped (about 15 jobs opened per country, 40 per run,
5–10 seconds between calls) and stops at the first login wall, checkpoint, captcha or "unusual activity"
page. The user accepted the account risk that comes with automating a signed-in session.
