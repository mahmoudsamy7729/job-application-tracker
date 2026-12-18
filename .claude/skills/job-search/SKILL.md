---
name: job-search
description: Find recent jobs on LinkedIn, Google Careers, Hacker News "Who is hiring", Workable, Arbeitnow, Relocate.me and country job boards (Arbeitsagentur, MyCareersFuture, Sponsored Jobs UK, Landing.jobs, Dice) and through JobSpy (Indeed, Glassdoor, ZipRecruiter, Bayt, Google Jobs, HelloWork, SEEK), that fit the user's CV and job-search profile in their target countries and save them to MY-Tracker as "saved" (apply later). Use when the user says "find me jobs", "search for jobs", "look for new jobs", "/job-search", or asks for jobs in a country ("any AI jobs in Germany this week?"). For "set up my job search" use the setup skill (/setup).
---

# Job search

## JobSpy only
When the request asks **only** for JobSpy or its boards (Indeed, Glassdoor, ZipRecruiter, Bayt, Google Jobs,
HelloWork, SEEK) and names no other site, read `jobspy.md` next to this file and follow it yourself, with the
Shortlist rules and Fit rules below. Skip the rest of this file (Steps, Agent brief, the browser parts and
`sites/`).

Otherwise find recent jobs on **every source the user has on**: the job sites in Sources below (LinkedIn,
Google Careers, Hacker News "Who is hiring", Workable, Arbeitnow, Relocate.me, and country boards such as
Arbeitsagentur for Germany, MyCareersFuture for Singapore, Sponsored Jobs UK, Landing.jobs, and Dice for the
US) **and the JobSpy boards**, each in the countries the user left on for it in Settings → Countries per site.
Save the jobs that fit the user's CV in MY-Tracker as **saved**, and report what you kept and what you
skipped, with reasons. You only **read** these sites: never apply, message, follow, connect, bookmark,
subscribe, or change anything on the user's accounts.

Every site is searched by **its own agent in its own browser tab**, LinkedIn by **one LinkedIn agent** that
judges the jobs the MY-Tracker extension collected (no browser), and all the JobSpy boards by **one JobSpy
agent** (no browser), all at the same time. You, the main agent, get the run ready, start the agents, and write
the report when they are done.

## What you need

- The `my-tracker` MCP server (tools `get_base_cv`, `set_base_cv`, `get_search_settings`, `set_profile`,
  `set_visa_needs`, `list_jobs`, `save_job`, `add_note`).
  If those tools are missing, the local server is not running: tell the user to start it and stop.
- For LinkedIn, jobs the **MY-Tracker extension collected**: the user clicks **Collect LinkedIn jobs** in its
  popup, in the browser signed in to LinkedIn, and the extension reads LinkedIn at a person's pace and stores
  the jobs (`list_linkedin_candidates`). You never browse LinkedIn yourself, except when the request asks to
  search LinkedIn live in the browser: then one agent (model `opus`) follows `sites/linkedin.md` with the Agent
  brief, slowly, in the user's signed-in session; never sign in for the user or type their password.
- A browser for the other sites: Claude in Chrome (the user's Brave/Chrome). They are public and need no
  sign-in. If no browser tool is connected, run only the LinkedIn and JobSpy agents and say the browser sites
  weren't searched (no browser connected).
- A tool for starting agents (Claude Code's Agent tool). Without one, search the sites yourself one after
  another, each in its own tab as Browser tabs says and only in its countries (step 2), following
the same site files, then the JobSpy boards with `jobspy.md` (its Steps 1–5), then save and report as below.

## Inputs (the request may override any of these for this run only)

| Input | Default |
|---|---|
| Sources | every site in Sources below plus the JobSpy boards. "Only LinkedIn" / "only Arbeitnow" picks one; "skip Relocate.me" drops one; "skip JobSpy" drops all the boards, "skip Indeed" one board |
| Countries | `get_search_settings` `countries` (chosen in the dashboard: http://127.0.0.1:4177/#/settings) |
| Job titles (keywords) | `get_search_settings` `profile.titles` |
| Posted within | LinkedIn: whatever Settings said when the extension collected (a request for another period can't change collected jobs: say so); a live browser search puts `limits.postedWithinParam` in its links as `f_TPR=`, "today" in the request = `r86400`, "this week" = `r604800`, "this month" = `r2592000`. Arbeitnow: `date_posted` `24h` / `7d` for day / week, `all` for month (then skip cards older than 30 days). Google Careers and Relocate.me show no useful dates: read newest first / everything not tracked. The other sites: each site's file says how it limits by date |
| Jobs to save | about `limits.savePerCountry` per country from LinkedIn, plus whatever fits on the other sites (they have far fewer fitting jobs per country) |

If the user names countries in the request ("Germany only this time"), use those for this run and do not
change the saved settings. Their geoIds are in `get_search_settings`' `available` list; a country not in that
list isn't supported yet, so say so. If `get_search_settings` returns no countries and the request names none,
tell the user to pick them in the dashboard and stop.

## Sources

One agent per row, on the row's **Model** (the Agent tool's `model`).

**Which countries each site searches** comes from `get_search_settings` `sites`: per site (`id` = the row's
`source`), `countries` are the target countries it searches, `notCovered` the ones it has no jobs in, and `off`
the ones the user turned off in Settings → Countries per site (http://127.0.0.1:4177/#/settings). Where each
site has jobs is set once in `server/src/sites.ts` and comes back as `covers` (`all`, or the codes listed). So
with targets Netherlands, Ireland, Canada, Germany and Estonia, Arbeitnow
searches Germany only, and a site the user turned off for Estonia skips Estonia.

`sites` also lists the **JobSpy boards** (`via: jobspy`: Indeed, Glassdoor, ZipRecruiter, Bayt, Google Jobs,
HelloWork, SEEK), the same way. They don't get a row or an agent each: they all go to the one **JobSpy** agent
(model `sonnet`, instructions `jobspy.md`, saves with the board id as `source`), which needs no browser. LinkedIn
through JobSpy is not part of a full run: the LinkedIn agent already searches LinkedIn.

| Source | `source` in `save_job` | Sign-in | Model | Instructions |
|---|---|---|---|---|
| LinkedIn | `linkedin` | none (the extension collected the jobs) | `sonnet` | `sites/linkedin-collected.md` (LinkedIn brief) |
| Google Careers | `google` | none | `sonnet` | `sites/google.md` |
| Arbeitnow | `arbeitnow` | none | `sonnet` | `sites/arbeitnow.md` |
| Relocate.me | `relocate.me` | none | `sonnet` | `sites/relocate.me.md` |
| Hacker News | `hn` | none | `sonnet` | `sites/hn.md` |
| Workable | `workable` | none | `sonnet` | `sites/workable.md` |
| Arbeitsagentur | `arbeitsagentur` | none | `sonnet` | `sites/arbeitsagentur.md` |
| MyCareersFuture | `mycareersfuture` | none | `sonnet` | `sites/mycareersfuture.md` |
| Sponsored Jobs UK | `sponsoredjobs.uk` | none | `sonnet` | `sites/sponsoredjobs.uk.md` |
| Landing.jobs | `landing.jobs` | none | `sonnet` | `sites/landing.jobs.md` |
| Dice | `dice` | none | `sonnet` | `sites/dice.md` |

Every agent runs on Sonnet to save tokens. LinkedIn's browsing happens in the extension, with no model; its
agent only judges the stored jobs and asks for promising unopened cards, in about six steps.

**Adding a site:** add it to `server/src/sites.ts` (its id, name, and the countries it really has jobs in: a
Europe-only board lists the European codes from `countries.ts`, not `all`), add a row here, and add a
`sites/<source>.md` file with the same parts as the others: what the site is, then numbered steps
**Search**, **Shortlist**, **Read**, **Save** (the `save_job` fields that are special to it), its **Limits**,
and its snippets. Pick `sonnet` unless the site needs the user's sign-in. Nothing else changes: Settings shows the
new site with every country on, and the run starts an agent for it with its countries and model.

## Setup

First-run setup (CV, profile, countries, visas) is the setup skill's job (`/setup`). If setup isn't done when
the user asks for a search, step 1 below fills only what the search needs.

## Steps (main agent)

1. **Load context.** Call `get_base_cv`, `get_search_settings` and `list_jobs` (`brief: true`), and do what they
   ask before searching:
   - If `get_base_cv` points to a PDF, read that file, write the CV out as faithful markdown (every fact, nothing
     added) and save it with `set_base_cv`. If there is no CV at all, ask the user to upload it in the dashboard
     (Settings) and stop.
   - If the profile is empty (`get_search_settings` `notes` says so), infer it from the CV: every job title
     the person fits (including the variants employers use), total years of professional experience,
     languages, main skills, and the country they live in. Save it with `set_profile` and tell the user what you filled and that they can change it in Settings.
   - Each country has `needsVisa`: whether the user needs visa sponsorship to work there. It is their answer
     from Settings, or a default (yes everywhere except the country they live in). If the user tells you in
     chat that they need or don't need a visa somewhere, save it with `set_visa_needs` and
     `confirmedByUser: true`. Never guess it from the CV.
   - If no countries are selected and the request names none, tell the user to pick them in the dashboard and
     stop.

   The agents read the CV, settings and tracked jobs themselves, so all you pass on is what the request
   changes for this run.
2. **Pick the sources and their countries:** the sources the request keeps, each with its countries, and a
   line for the report about any country it won't search. Do this for each browser site and each JobSpy board
   (`via: jobspy`, except `linkedin`); the JobSpy agent runs when at least one board has countries left:
   - **Usual run** (countries from Settings): the site's `sites[].countries`. A site left with none doesn't
     run: `<Source>: not searched (you turned it off for <its off countries>)` when its `off` isn't empty, else
     `<Source>: not searched (no jobs in your countries)`. A site that runs with some countries `off`:
     `<Source>: skipped <countries> (turned off in Settings)`.
   - **The request names countries** for this run: each site gets the named countries it has jobs in
     (`sites[].covers`: `all`, or the codes listed). A named country a site has no jobs in:
     `<Source>: no jobs in <country>`. A named country the user had turned off for a site is searched anyway,
     since they asked for it now: `<Source>: searched <country> because you asked, though it's off in Settings`.
3. **Start one agent per source and the JobSpy agent, all in one message**, so
   they run at the same time (a general-purpose agent, in the background, with `model` from the row's Model;
   `sonnet` for JobSpy). Give each browser site the Agent brief below, LinkedIn the LinkedIn brief and the
   JobSpy agent the JobSpy brief, each with only its own countries from step 2, by name (`countries` gives
   each code's name). Don't search yourself meanwhile: wait until every agent has reported. If an agent
   fails or never reports, say so for its source in the report; don't redo its work unless the user asks.
4. **Check for the same job saved twice.** Agents check the tracker before each save, but two can find the
   same job at the same moment. Call `list_jobs` (`brief: true`) again: if a job saved in this run has the same company and title
   (as Tracked jobs defines it) as another tracked job, `add_note` on the newer one:
   `Same job as "<title>" at <company> from <source>: <url>`, and list it in the report.
5. **Close leftover tabs.** List the browser's tabs (Claude in Chrome: `tabs_context_mcp`) and close any tab
   an agent left open. The extension's LinkedIn tab isn't one of them: never touch it.
6. **Report** to the user (in their language) from the agents' results, as two short tables: **Saved**
   (source, company, title, place, why) and **Skipped** (source, company, title, reason; "already saved from
   LinkedIn" for a job tracked from another site), plus one line per country and source with how many you
   looked at (each JobSpy board is its own source, from the JobSpy agent's `looked`; boards it says failed,
   too), the lines from step 2, and the possible duplicates from step 4. If an agent stopped early
   (`stopped`), say where and why first. End with the dashboard link http://127.0.0.1:4177/.

## Agent brief

Fill in the `<...>` parts and send it as the agent's prompt:

```
Search <Source> for jobs for the MY-Tracker user and save the ones that fit. Your instructions are in
<absolute path of this SKILL.md>: read the parts "Inputs", "Browser tabs", "Tracked jobs", "Shortlist rules",
"Fit rules" and "Saving a job", then <absolute path of sites/<source>.md> (plus any file it points you to), and
follow them. Search only <Source>.

This run: countries <this source's countries from step 2, by name> (search only
these, even though get_search_settings lists more), job titles <profile titles | the ones the request gives>, posted within
<settings | today / this week / this month>, limits <settings | what the request says, e.g. "save 20 per
country">.

First load the tools you need (with ToolSearch if they are deferred): the my-tracker tools get_base_cv,
get_search_settings, list_jobs, save_job and add_note, and the Claude in Chrome tools tabs_create_mcp,
tabs_close_mcp, navigate, javascript_tool and get_page_text. Then call get_base_cv, get_search_settings and
list_jobs (brief: true) yourself. Only read the site: never apply, message, sign in, or change anything on it.

Work only in a tab you create yourself, and close it when you are done. Other agents are searching other
sites in other tabs of the same browser at the same time: never touch their
tabs.

When you are done, reply with only the JSON result described under "Agent result".
```

## LinkedIn brief

Fill in the `<...>` parts and send it as the LinkedIn agent's prompt:

```
Judge the LinkedIn jobs the MY-Tracker extension collected and save the ones that fit. Your instructions are in
<absolute path of sites/linkedin-collected.md>: follow its Steps, with the "Shortlist rules", "Fit rules" and
"Agent result" in <absolute path of this SKILL.md>. Use only the my-tracker tools: no browser.

This run: countries <LinkedIn's countries from step 2, by name> (judge only jobs in these), limits <settings |
what the request says>.

First load the tools you need (with ToolSearch if they are deferred): the my-tracker tools get_base_cv,
get_search_settings, list_linkedin_candidates, get_linkedin_candidate, save_linkedin_candidate,
dismiss_linkedin_candidates and request_linkedin_candidates.

When you are done, reply with only the JSON result described under "Agent result" in SKILL.md.
```

## JobSpy brief

Fill in the `<...>` parts and send it as the JobSpy agent's prompt:

```
Search the JobSpy boards for jobs for the MY-Tracker user and save the ones that fit. Your instructions are in
<absolute path of jobspy.md>: follow its part "As the JobSpy agent of a full run", with the "Shortlist rules"
and "Fit rules" in <absolute path of this SKILL.md> (search_jobspy already leaves out tracked jobs). Use only the my-tracker tools: no
browser.

This run: boards and countries <each board from step 2 with its countries by name, e.g. "Indeed: Germany,
Netherlands; Google Jobs: Germany">, job titles <profile titles | the ones the request gives>, posted within
<settings | today / this week / this month>, limits <settings | what the request says>.

First load the tools you need (with ToolSearch if they are deferred): the my-tracker tools get_base_cv,
get_search_settings, search_jobspy, get_jobspy_candidate and save_jobspy_candidate.

When you are done, reply with only the JSON result described under "Agent result" in SKILL.md.
```

## Browser tabs

For each source agent (and for you, when you search the sites yourself):

- Create your own tab with the browser's new-tab tool (Claude in Chrome: `tabs_create_mcp`) and pass its tab id
  to every browser call. Don't use `navigate` with `newTab: true`: that tab lands outside Claude's tab group.
  Move between pages of your site by navigating your own tab.
- Never navigate, read, or close a tab you didn't create. Close yours with `tabs_close_mcp` when you are done
  or when you stop early, except a LinkedIn tab stopped by a block, which stays open for the user to look at.
- Anything a snippet sets on `window` is lost on every page load, so each snippet below defines everything it
  needs.
- Several agents share one browser, and Chrome slows down tabs that aren't in front, so a snippet can take
  longer than when one site runs alone. If a snippet call times out, run it once more with fewer items (one job
  per call); if it times out again, stop your source and say so in `stopped`.

## Agent result

Each source agent replies with this JSON and nothing else (counts per target country it searched):

```json
{
  "source": "arbeitnow",
  "stopped": null,
  "looked": [{ "country": "Germany", "cards": 70, "opened": 9 }],
  "saved": [{ "id": 42, "company": "Acme", "title": "AI Engineer", "location": "Berlin, Germany", "why": "Python + LLM agents; sponsors visas" }],
  "skipped": [{ "company": "Foo GmbH", "title": "Backend Engineer (m/w/d)", "reason": "German required" }]
}
```

The JobSpy agent uses `"source": "jobspy"` and adds `"board"` (the `site`, e.g. `indeed`) to every `looked`,
`saved` and `skipped` entry, plus `"failed": [{ "board": "glassdoor", "country": "Germany", "error": "..." }]`
for searches that failed or warned about HTTP 403/429.

`stopped` is `null` after a full run, or says where and why the agent stopped early (e.g. `"LinkedIn
checkpoint on Germany × AI Engineer page 2"`). `skipped` lists jobs the agent opened, or dropped from the cards
for a reason worth telling (already tracked, level, language); leave out cards that were plainly another field.

## Tracked jobs

Skip jobs already in the tracker (`list_jobs` with `brief: true`): by URL, and across sites by company and title. A job counts as
already tracked when a tracked job has the same company (ignoring case and endings like Inc, GmbH, B.V., Ltd)
and the same title apart from case, punctuation and gender tags such as `(m/w/d)` or `(f/m/x)`; the same job
is often posted on several of these sites. Other agents save jobs while you work, so right before each
`save_job` call `list_jobs` with `brief: true` and `company` set to the job's company and check again.

## Shortlist rules

Drop from the cards, before opening anything: titles far from `profile.titles` (another field or another main
language than `profile.skills` has), titles above the user's level (Staff/Principal/Director/Head when
`yearsExperience` is under 8; Lead when under 5; if `yearsExperience` is null, judge the level from the CV),
aggregators and re-posters when the employer is unknown (e.g. Jobgether), and jobs already tracked. Each site's
file adds its own rules.

## Saving a job

Save each fit with `save_job`: `{ title, company, url, description, location, source }` (leave `applied` out:
it defaults to false = saved), with `source` from the Sources table and `url`, `location` as the site's file
says. `description` is the snippet's `descriptionParts` joined with no separator (`parts.join('')`), copied
exactly: don't summarise it, because tailored CVs are written from it. Never save a job that came back
`missing` or with empty `descriptionParts`.

Then `add_note` on the returned job id:
`Why it fits: <2–3 short points tying the job to the CV>. Watch out: <gap, e.g. asks 5 years, you have 3>.`
If `save_job` returns `created: false`, the link was already tracked: don't add a note.

## Fit rules

These come from the profile (`get_search_settings` → `profile`); the user changes them in Settings.

Skip when the posting says any of these:
- **Visa / right to work** (only when the job's country has `needsVisa: true`; judge each country on its
  own): "no visa sponsorship", "must be authorized/eligible to work in <country>", "EU passport / Stamp 4",
  "permanent resident or citizen", "legally eligible to work in <country>".
- **Language:** requires a language that isn't in `profile.languages` (a posting written in a language the
  user doesn't have usually means it's required, so skip it). If `profile.languages` is empty, use the
  languages the CV lists, or English if it lists none; never skip everything because the list is empty.
- **Experience:** asks more than `yearsExperience + 2` years, or more than `yearsExperience + 1` for a
  senior/lead role. One or two years over is fine as a stretch when the skills match well; say so in the note.
  If `yearsExperience` is null, judge from the CV.
- **Stack:** the main language or tools aren't in `profile.skills` or the CV, or the role is a different field
  from `profile.titles` (e.g. pure research, data science, sales).
- **Location:** a remote role open only to people living in one country counts only if that country is
  `profile.livesIn`; otherwise skip it (the user would have to move first, and remote roles don't sponsor
  that). On-site and hybrid roles in a target country are judged by the other rules.

Keep (strong signals): the posting's main stack matches `profile.skills` (the more, the better); the domain
matches the CV's recent work; and, in a country with `needsVisa: true`, "we sponsor visas", "relocation
support", or a recognised sponsor (e.g. "kennismigrant" in the Netherlands).
