---
name: job-search
description: Find recent jobs on LinkedIn, Google Careers, Arbeitnow and Relocate.me that fit the user's CV and job-search profile in their target countries and save them to MY-Tracker as "saved" (apply later). Use when the user says "find me jobs", "search for jobs", "look for new jobs", "/job-search", or asks for jobs in a country ("any AI jobs in Germany this week?"). For "set up my job search" use the setup skill (/setup).
---

# Job search

Find recent jobs on LinkedIn, Google Careers (google.com/about/careers), Arbeitnow (arbeitnow.com and its UK,
France and Switzerland sites) and Relocate.me (tech jobs with relocation) that fit the user's CV, save the good
ones in MY-Tracker as **saved**, and report what you kept and what you skipped, with reasons. You only **read**
these sites: never apply, message, follow, connect, bookmark, subscribe, or change anything on the user's
accounts.

Every site is searched by **its own agent in its own browser tab**, all at the same time. You, the main agent,
get the run ready, start one agent per site, and write the report when they are done.

## What you need

- The `my-tracker` MCP server (tools `get_base_cv`, `set_base_cv`, `get_search_settings`, `set_profile`,
  `set_visa_needs`, `list_jobs`, `save_job`, `add_note`).
  If those tools are missing, the local server is not running: tell the user to start it and stop.
- A browser where the user is **signed in to LinkedIn**: Claude in Chrome (the user's Brave/Chrome). You read
  LinkedIn's normal job search the way the user would, in their session, so go slowly (see the LinkedIn
  section). If no browser tool is connected, say so and stop. Never sign in for the user or type their password.
  Google Careers, Arbeitnow and Relocate.me are public and need no sign-in, so a run that skips LinkedIn needs
  no LinkedIn session.
- A tool for starting agents (Claude Code's Agent tool). Without one, search the sites yourself one after
  another, each in its own tab as Browser tabs says and only in its countries (step 2), following
  the same site sections, then save and report as below.

## Inputs (the request may override any of these for this run only)

| Input | Default |
|---|---|
| Sources | every site in Sources below. "Only LinkedIn" / "only Arbeitnow" picks one; "skip Relocate.me" drops one |
| Countries | `get_search_settings` `countries` (chosen in the dashboard: http://127.0.0.1:4177/#/settings) |
| Job titles (keywords) | `get_search_settings` `profile.titles` |
| Posted within | LinkedIn: `limits.postedWithin` from `get_search_settings`, put in search links as `f_TPR=<limits.postedWithinParam>`; "today" in the request = `r86400`, "this week" = `r604800`, "this month" = `r2592000`. Arbeitnow: `date_posted` `24h` / `7d` for day / week, `all` for month (then skip cards older than 30 days). Google Careers and Relocate.me show no useful dates: read newest first / everything not tracked |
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

| Source | `source` in `save_job` | Sign-in | Model | Section |
|---|---|---|---|---|
| LinkedIn | `linkedin` | the user's LinkedIn session | `opus` | LinkedIn |
| Google Careers | `google` | none | `sonnet` | Google Careers |
| Arbeitnow | `arbeitnow` | none | `sonnet` | Arbeitnow |
| Relocate.me | `relocate.me` | none | `sonnet` | Relocate.me |

LinkedIn runs on Opus because it is the riskiest part (the user's own account, pace, blocks); the public sites
run on Sonnet to save tokens.

**Adding a site:** add it to `server/src/sites.ts` (its id, name, and the countries it really has jobs in: a
Europe-only board lists the European codes from `countries.ts`, not `all`), add a row here, and add a
`## <Source>` section under Sites with the same parts as the others: what the site is, then numbered steps
**Search**, **Shortlist**, **Read**, **Save** (the `save_job` fields that are special to it), its **Limits**,
and its snippets. Pick `sonnet` unless the site needs the user's sign-in. Nothing else changes: Settings shows the
new site with every country on, and the run starts an agent for it with its countries and model.

## Setup

First-run setup (CV, profile, countries, visas) is the setup skill's job (`/setup`). If setup isn't done when
the user asks for a search, step 1 below fills only what the search needs.

## Steps (main agent)

1. **Load context.** Call `get_base_cv`, `get_search_settings` and `list_jobs` (no filter), and do what they
   ask before searching:
   - If `get_base_cv` points to a PDF, read that file, write the CV out as faithful markdown (every fact, nothing
     added) and save it with `set_base_cv`. If there is no CV at all, ask the user to upload it in the dashboard
     (Settings) and stop.
   - If the profile is empty (`get_search_settings` `notes` says so), infer it from the CV: 2–5 job titles the
     person fits, total years of professional experience, languages, main skills, and the country they live
     in. Save it with `set_profile` and tell the user what you filled and that they can change it in Settings.
   - Each country has `needsVisa`: whether the user needs visa sponsorship to work there. It is their answer
     from Settings, or a default (yes everywhere except the country they live in). If the user tells you in
     chat that they need or don't need a visa somewhere, save it with `set_visa_needs` and
     `confirmedByUser: true`. Never guess it from the CV.
   - If no countries are selected and the request names none, tell the user to pick them in the dashboard and
     stop.

   The agents read the CV, settings and tracked jobs themselves, so all you pass on is what the request
   changes for this run.
2. **Pick the sources and their countries:** the sources the request keeps, each with its countries, and a
   line for the report about any country it won't search:
   - **Usual run** (countries from Settings): the site's `sites[].countries`. A site left with none doesn't
     run: `<Source>: not searched (you turned it off for <its off countries>)` when its `off` isn't empty, else
     `<Source>: not searched (no jobs in your countries)`. A site that runs with some countries `off`:
     `<Source>: skipped <countries> (turned off in Settings)`.
   - **The request names countries** for this run: each site gets the named countries it has jobs in
     (`sites[].covers`: `all`, or the codes listed). A named country a site has no jobs in:
     `<Source>: no jobs in <country>`. A named country the user had turned off for a site is searched anyway,
     since they asked for it now: `<Source>: searched <country> because you asked, though it's off in Settings`.
3. **Start one agent per source, all in one message**, so they run at the same time (a general-purpose agent,
   in the background, with `model` from the row's Model). Give each the Agent brief below, with only its own
   countries from step 2, by name (`countries` gives each code's name). Don't search yourself meanwhile: wait until every agent has reported. If an agent
   fails or never reports, say so for its source in the report; don't redo its work unless the user asks.
4. **Check for the same job saved twice.** Agents check the tracker before each save, but two can find the
   same job at the same moment. Call `list_jobs` again: if a job saved in this run has the same company and title
   (as Tracked jobs defines it) as another tracked job, `add_note` on the newer one:
   `Same job as "<title>" at <company> from <source>: <url>`, and list it in the report.
5. **Close leftover tabs.** List the browser's tabs (Claude in Chrome: `tabs_context_mcp`) and close any tab
   an agent left open, except a LinkedIn tab whose agent stopped on a block: leave that one for the user.
6. **Report** to the user (in their language) from the agents' results, as two short tables: **Saved**
   (source, company, title, place, why) and **Skipped** (source, company, title, reason; "already saved from
   LinkedIn" for a job tracked from another site), plus one line per country and source with how many you
   looked at, the lines from step 2, and the possible duplicates from step 4. If an agent stopped early
   (`stopped`), say where and why first. End with the dashboard link http://127.0.0.1:4177/.

## Agent brief

Fill in the `<...>` parts and send it as the agent's prompt:

```
Search <Source> for jobs for the MY-Tracker user and save the ones that fit. Your instructions are in
<absolute path of this SKILL.md>: read the parts "Inputs", "Browser tabs", "Tracked jobs", "Shortlist rules",
"Fit rules", "Saving a job" and "<Source>" (plus any section it points you to), and follow them. Search only <Source>.

This run: countries <this source's countries from step 2, by name> (search only these, even though
get_search_settings lists more), job titles <profile titles | the ones the request gives>, posted within
<settings | today / this week / this month>, limits <settings | what the request says, e.g. "save 20 per
country">.

First load the tools you need (with ToolSearch if they are deferred): the my-tracker tools get_base_cv,
get_search_settings, list_jobs, save_job and add_note, and the Claude in Chrome tools tabs_create_mcp,
tabs_close_mcp, navigate, javascript_tool and get_page_text. Then call get_base_cv, get_search_settings and
list_jobs yourself. Only read the site: never apply, message, sign in, or change anything on it.

Work only in a tab you create yourself, and close it when you are done. Other agents are searching other
sites in other tabs of the same browser at the same time: never touch their tabs.

When you are done, reply with only the JSON result described under "Agent result".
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

`stopped` is `null` after a full run, or says where and why the agent stopped early (e.g. `"LinkedIn
checkpoint on Germany × AI Engineer page 2"`). `skipped` lists jobs the agent opened, or dropped from the cards
for a reason worth telling (already tracked, level, language); leave out cards that were plainly another field.

## Tracked jobs

Skip jobs already in the tracker (`list_jobs`): by URL, and across sites by company and title. A job counts as
already tracked when a tracked job has the same company (ignoring case and endings like Inc, GmbH, B.V., Ltd)
and the same title apart from case, punctuation and gender tags such as `(m/w/d)` or `(f/m/x)`; the same job
is often posted on several of these sites. Other agents save jobs while you work, so right before each
`save_job` call `list_jobs` with `company` set to the job's company and check again.

## Shortlist rules

Drop from the cards, before opening anything: titles far from `profile.titles` (another field or another main
language than `profile.skills` has), titles above the user's level (Staff/Principal/Director/Head when
`yearsExperience` is under 8; Lead when under 5; if `yearsExperience` is null, judge the level from the CV),
aggregators and re-posters when the employer is unknown (e.g. Jobgether), and jobs already tracked. Each site's
section adds its own rules.

## Saving a job

Save each fit with `save_job`: `{ title, company, url, description, location, source }` (leave `applied` out:
it defaults to false = saved), with `source` from the Sources table and `url`, `location` as the site's section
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

# Sites

## LinkedIn

LinkedIn's normal job search, read in the user's signed-in session. One agent and **one tab**, never more, and
slowly (see Limits): LinkedIn may block the user's account if it looks like a bot.

1. **Search.** Open your tab on the search page for the first country × keyword (URL below). If LinkedIn shows a
   login page, a checkpoint, or a captcha, stop: set `stopped` and never try to get past it yourself.
   For each country × keyword, navigate your tab to
   `https://www.linkedin.com/jobs/search-results/?keywords=<keyword, URL-encoded>&geoId=<geoId>&f_TPR=<limits.postedWithinParam>&sortBy=DD`
   and run the **Cards** snippet: it returns the 25 cards on that page (id, title, company, location, posted,
   notes such as Easy Apply or Viewed; `posted` is blank on cards the user already viewed, and the job header
   has it). LinkedIn mixes in relevance, so the list is only roughly newest-first.
   Read up to `limits.pagesPerTitle` pages (page 2 is the same URL plus `&start=25`, page 3 `&start=50`, page 4
   `&start=75`); stop early when a page has fewer than 25 cards.
2. **Shortlist** from the cards with the Shortlist rules. A LinkedIn job's tracked URL is
   `https://www.linkedin.com/jobs/view/<id>/`.
3. **Read each shortlisted job** with the **Job** snippet, run on the same results page (it clicks the card
   and reads the job pane: header lines with place, posted date, applicants, workplace and type, plus the
   full description). Judge it against the CV with the Fit rules. At most 2 jobs per snippet call.
4. **Save each fit** as Saving a job says, with `url: "https://www.linkedin.com/jobs/view/<id>/"` and
   `location` = the header's place (before the first `·`).

**Limits.** Wait about 5–10 seconds yourself between snippet calls and between page loads (the browser's
wait action, e.g. Claude in Chrome's `computer` with `action: "wait"`); the pauses inside the snippets don't
count for this. The Job snippet also pauses 4–7 seconds between jobs. The user sets how much a run reads in Settings (`get_search_settings` →
`limits`): at most `limits.pagesPerTitle` results pages per country × keyword, about `limits.openPerCountry`
jobs opened per country, and about `limits.openPerRun` jobs opened per run. A number the user gives in the
request ("save 20 per country this time") counts for that run only. Never go above these on your own: they keep
the run close to how a person browses. If `limits` is missing (an older server), use 2 pages, 25 per country,
80 per run, 10 saved per country, past week. Stop at once on `blocked`, a login wall, checkpoint, captcha, or an
"unusual activity" message: save nothing more, don't retry, and say in `stopped` what you got through.

### LinkedIn snippets

Run these with the browser's JavaScript tool in your LinkedIn tab, on a search results page. Each call stays
well under the tool's ~45-second limit. Don't return URLs with query strings from page scripts: the tool
blanks them out; use job ids.

**`blocked` in a result means LinkedIn put up a login page, a checkpoint or a security check. Stop LinkedIn
there:** save nothing more, don't retry, leave the tab open for the user to look at, and say in `stopped` what
you got through (the main agent tells the user). Do the same if a snippet suddenly finds no cards on a page that should have them.

Cards (all cards on the current results page):

```js
await (async () => {
  const blocked = () => /\/(checkpoint|authwall|login|uas)\b/.test(location.pathname) || /unusual activity|security verification|let's do a quick security check/i.test(document.body.innerText.slice(0, 3000));
  const sel = 'div[role="button"][componentkey^="job-card-component-ref-"]';
  for (let t = 0; t < 20 && !document.querySelector(sel); t++) { if (blocked()) break; await new Promise((r) => setTimeout(r, 500)); }
  if (blocked()) return { blocked: location.pathname };
  const first = document.querySelector(sel);
  if (!first) return { cards: [], note: 'no job cards on this page' };
  const cards = new Map();
  const grab = () => document.querySelectorAll(sel).forEach((el) => {
    let lines = el.innerText.replace(/&amp;/g, '&').split('\n').map((s) => s.trim()).filter(Boolean);
    if (lines.length > 2 && lines[0].includes(lines[1])) lines = lines.slice(1); // hidden label line: "<title> (Verified job)"
    if (lines.length < 3) return;
    cards.set(el.getAttribute('componentkey').replace('job-card-component-ref-', ''), {
      title: lines[0], company: lines[1], location: lines[2],
      posted: lines.find((l) => /\bago$/.test(l) && !/^Posted/.test(l)) ?? '',
      notes: lines.slice(3).filter((l) => /Easy Apply|Promoted|Viewed|Applied|applicants?|connection/i.test(l)).join(', '),
    });
  });
  let box = first;
  while (box && !(box.scrollHeight > box.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  for (let i = 0; i < 14; i++) { grab(); if (box) box.scrollTop += 450; await new Promise((r) => setTimeout(r, 700)); }
  grab();
  return {
    results: document.body.innerText.match(/[\d,+]+ results?/i)?.[0] ?? '',
    cards: [...cards].map(([id, c]) => ({ id, ...c })),
  };
})();
```

Job (up to 2 jobs from the current results page; set `ids`):

```js
await (async () => {
  const ids = ['4501749086'];
  const blocked = () => /\/(checkpoint|authwall|login|uas)\b/.test(location.pathname) || /unusual activity|security verification|let's do a quick security check/i.test(document.body.innerText.slice(0, 3000));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = [];
  for (const id of ids) {
    if (blocked()) { out.push({ id, blocked: location.pathname }); break; }
    const card = document.querySelector(`div[role="button"][componentkey="job-card-component-ref-${id}"]`);
    if (!card) { out.push({ id, missing: 'not on this results page' }); continue; }
    let lines = card.innerText.replace(/&amp;/g, '&').split('\n').map((s) => s.trim()).filter(Boolean);
    if (lines.length > 2 && lines[0].includes(lines[1])) lines = lines.slice(1);
    const title = lines[0];
    card.scrollIntoView({ block: 'center' });
    await sleep(600);
    card.click();
    let heading;
    for (let t = 0; t < 24 && !heading; t++) {
      await sleep(500);
      if (new URLSearchParams(location.search).get('currentJobId') !== id) continue; // the pane lags behind the click
      heading = [...document.querySelectorAll('h2, h3')].find((e) => /^About the job$/i.test(e.innerText.trim()));
    }
    if (!heading) { out.push({ id, missing: 'job pane did not load' }); continue; }
    let section = heading.parentElement;
    while (section && section.innerText.length < 300) section = section.parentElement;
    const more = [...section.querySelectorAll('button')].find((b) => /more$/i.test(b.innerText.trim()));
    if (more) { more.click(); await sleep(500); }
    let pane = section;
    while (pane.parentElement && !/\bApply\b|\bSave\b/.test(pane.innerText.slice(0, pane.innerText.indexOf('About the job')))) pane = pane.parentElement;
    const header = pane.innerText.slice(0, pane.innerText.indexOf('About the job')).split('\n').map((s) => s.trim()).filter(Boolean);
    if (!header.some((l) => l.includes(title))) { out.push({ id, missing: 'job pane shows another job' }); continue; }
    const description = section.innerText.replace(/^About the job\s*/, '').replace(/\s*…\s*more\s*$/, '')
      .replace(/\n*(Benefits found in job post|Set alert for similar jobs|See more jobs like this)[\s\S]*$/, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    out.push({
      id, url: `https://www.linkedin.com/jobs/view/${id}/`,
      header: header.filter((l) => !/^(Apply|Save|Easy Apply|Share|Show more options|Show match details)$|^Your profile/i.test(l)).slice(0, 6),
      // The browser tool cuts any string longer than ~1500 characters, so the text comes back in parts.
      descriptionParts: description.match(/[\s\S]{1,1000}/g) ?? [],
    });
    await sleep(4000 + Math.random() * 3000);
  }
  return out;
})();
```

Never save a job whose `descriptionParts` is empty, or that came back `missing`: read it again or skip it.
Two cards can carry the same posting (e.g. Sogeti and its parent Capgemini); judge it once.

If the cards snippet finds nothing on a page that shows jobs, LinkedIn changed its page: read the page with the
browser's page-text tool instead, and say in `stopped` that the snippets need updating.

## Google Careers

Google's own jobs (Google, YouTube, Google Cloud, DeepMind…). One agent and one tab.

1. **Search.** For each country × keyword, navigate your tab to
   `https://www.google.com/about/careers/applications/jobs/results?q=<keyword, URL-encoded>&location=<country name>&sort_by=date`
   (the country's English name as `available` gives it, e.g. `location=Netherlands`; no quotes around the
   keyword: Google matches loosely, and quoted titles often find nothing). Run the **Google cards** snippet: up
   to 20 cards (id, path, title, company, locations, level). If `next` is true and page 1 gave fewer than 3
   possible fits, read page 2 (same URL plus `&page=2`). `0 jobs matched` is a normal answer for small
   countries: move on.
2. **Shortlist from the cards** with the Shortlist rules, plus: drop `Director` always, and
   `Advanced` when `yearsExperience` is under 5 (Google's Advanced roles ask 5–8+ years); drop cards whose
   locations don't include the target country (a "+N more" may hide it: keep those); drop jobs already tracked
   (the snippet's `url` is the tracked URL).
3. **Read each shortlisted job** with the **Google job** snippet (set `paths` to the cards' `path`, at most 3
   per call). It reads the job's own page in the background, so the tab doesn't move. Google puts the years
   under "Minimum qualifications": judge experience from there.
4. **Save each fit** as Saving a job says, with `url` exactly as the snippet returns it (the MY-Tracker
   extension saves the same URL, so a job saved both ways is recognised) and `location` = the one place in the
   target country from `locations` (e.g. `Dublin, Ireland`, not the whole list).

**Limits.** At most 2 results pages per country × keyword and about 10 jobs read per country; the Google job
snippet already pauses 1.5–3 seconds between jobs.

Google cards (all cards on the current results page):

```js
await (async () => {
  const sel = 'a[href*="jobs/results/"][aria-label^="Learn more about"]';
  for (let t = 0; t < 20 && !document.querySelector(sel); t++) { if (/\b0 jobs matched/.test(document.body.innerText)) break; await new Promise((r) => setTimeout(r, 500)); }
  const icon = (root, name) => { const i = [...root.querySelectorAll('i')].find((e) => e.textContent.trim() === name); return i ? i.parentElement.textContent.replace(name, '').replace(/\s+/g, ' ').replace(/\s+;/g, ';').trim() : ''; };
  const cards = new Map();
  for (const a of document.querySelectorAll(sel)) {
    const path = new URL(a.getAttribute('href'), document.baseURI).pathname.split('/').pop();
    const id = path.match(/^\d+/)?.[0];
    const li = a.closest('li');
    if (!id || !li || cards.has(id)) continue;
    cards.set(id, { id, path, url: `https://www.google.com/about/careers/applications/jobs/results/${path}`,
      title: li.querySelector('h3')?.textContent.trim() ?? '', company: icon(li, 'corporate_fare'),
      locations: icon(li, 'place'), level: icon(li, 'bar_chart').split(' ')[0] });
  }
  return { matched: document.body.innerText.match(/[\d,]+ jobs? matched/)?.[0] ?? '', next: !!document.querySelector('a[aria-label="Go to next page"]'), cards: [...cards.values()] };
})();
```

Google job (up to 3 jobs; set `paths`; runs on any Google Careers page):

```js
await (async () => {
  const paths = ['72655815659397830-software-engineer-iii-global-network-edge'];
  const base = 'https://www.google.com/about/careers/applications/jobs/results/';
  // Google Careers lets page scripts parse HTML only through a Trusted Types policy.
  window.__myTrackerHtml ??= trustedTypes.createPolicy('my-tracker-' + Date.now(), { createHTML: (s) => s });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const icon = (root, name) => { const i = [...root.querySelectorAll('i')].find((e) => e.textContent.trim() === name); return i ? clean(i.parentElement.textContent.replace(name, '')).replace(/\s+;/g, ';') : ''; };
  const toText = (root) => {
    let out = '';
    const walk = (n) => {
      if (n.nodeType === 3) { out += n.nodeValue; return; }
      if (n.nodeType !== 1 || /^(SCRIPT|STYLE)$/.test(n.nodeName)) return;
      const block = /^(P|DIV|LI|UL|OL|BR|H[1-6]|SECTION|TABLE|TR)$/.test(n.nodeName);
      if (block) out += '\n';
      if (n.nodeName === 'LI') out += '• ';
      n.childNodes.forEach(walk);
      if (block) out += '\n';
    };
    walk(root);
    return out.split('\n').map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  };
  const out = [];
  for (const path of paths) {
    let res;
    for (let t = 0; t < 2 && !res; t++) res = await fetch(base + path).catch(() => sleep(3000)); // one retry on a network error
    if (!res || !res.ok) { out.push({ path, missing: res ? `HTTP ${res.status}` : 'network error' }); continue; }
    const doc = new DOMParser().parseFromString(window.__myTrackerHtml.createHTML(await res.text()), 'text/html');
    // The open job is the block holding both an h2 (its title) and its "Minimum qualifications" / "About the job" headings.
    const heading = [...doc.querySelectorAll('h3')].find((h) => /^(Minimum qualifications|About the job)/.test(clean(h.textContent)));
    let pane = heading;
    while (pane && !pane.querySelector('h2')) pane = pane.parentElement;
    if (!pane) { out.push({ path, missing: 'no job on this page' }); continue; }
    const all = toText(pane);
    const start = all.search(/Minimum qualifications|Preferred qualifications|About the job/);
    const end = all.indexOf('Information collected and processed');
    const description = all.slice(Math.max(start, 0), end < 0 ? undefined : end).trim();
    out.push({
      path, url: base + path,
      title: clean(pane.querySelector('h2').textContent), company: icon(pane, 'corporate_fare') || 'Google',
      locations: icon(pane, 'place'), level: icon(pane, 'bar_chart').split(' ')[0],
      // The browser tool cuts any string longer than ~1500 characters, so the text comes back in parts.
      descriptionParts: description.match(/[\s\S]{1,1000}/g) ?? [],
    });
    await sleep(1500 + Math.random() * 1500);
  }
  return out;
})();
```

Never save a Google job that came back `missing` or with empty `descriptionParts`. If `trustedTypes.createPolicy`
throws, or the cards snippet finds nothing on a page that shows jobs, Google changed its page: stop and say
in `stopped` that the Google Careers snippets need updating.

## Arbeitnow

A job board for Germany with sister sites for three more countries. It has a visa sponsorship filter, and many
postings are in German (the language fit rule skips those when German isn't in `profile.languages`). One agent
and one tab, moved from site to site. It covers only these countries:

| Country | Site |
|---|---|
| Germany (DE) | `https://www.arbeitnow.com/` |
| United Kingdom (GB) | `https://www.arbeitnow.co.uk/` |
| France (FR) | `https://www.arbeitnow.fr/` |
| Switzerland (CH) | `https://www.arbeitnow.ch/` |

1. **Search.** For each target country it covers, navigate your tab to the country's site, then run the **Arbeitnow cards**
   snippet with `visa` = the country's `needsVisa` and `datePosted` as in Inputs. It asks the site's own search
   (the one its search box uses), newest first, and returns up to 35 cards per page (url, title, company,
   location, posted, remote).
   - **Visa filter on:** leave `search` empty and read every page (`page = 1, 2, 3` while `next` is true). The
     filter leaves few jobs (about 70 a week in Germany), and the site's word search is unreliable: on
     2026-12-14 "LLM Engineer" returned exactly the same jobs as "AI Engineer", and "Full Stack Engineer" none.
   - **Visa filter off:** many more jobs, so search with one or two short words per title instead of the whole
     title (`Python`, `Backend`, `AI`), at most 3 pages each.
   The shortlist below does the real matching on titles.
2. **Shortlist from the cards** with the Shortlist rules, plus: drop cards whose location is outside the
   country unless `remote` is true. The browser tool sometimes masks a card's `company` as
   `[BLOCKED: Base64 encoded data]` (seen 2026-12-14 on a company named like `stealthrocketrystartup`): take
   the company from the card's `url` instead (`/jobs/companies/<company>/...`), and when saving use the Site
   job snippet's `company`.
3. **Read each shortlisted job** with the **Site job** snippet (set `urls`, at most 3 per call), run in your
   tab while it is on the same site as the jobs. `benefits` often says "Visa sponsorship possible" or "English speaker
   friendly": a strong keep signal in a country with `needsVisa: true`. A remote job's `remoteFrom` names
   the country it hires from: apply the Location fit rule to it.
4. **Save each fit** as Saving a job says, with `url` exactly as returned and `location` = the snippet's
   `location`, or the card's when that is blank.

**Limits.** At most 3 search pages per country (visa filter on) or per country × word (off), and about 15 jobs
read per country. The Site job snippet pauses 1.5–3 seconds between jobs; wait a few seconds between snippet
calls. Arbeitnow asks people not to hammer it.

Arbeitnow cards (one search page; set `search`, `visa`, `datePosted`, `page`; runs on any Arbeitnow site):

```js
await (async () => {
  const search = '', visa = true, datePosted = '7d', page = 1;
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const res = await fetch('/api/jobs?' + new URLSearchParams({ page, search, sort_by: 'newest', date_posted: datePosted, category: '',
    tags: visa ? JSON.stringify(['visa sponsorship']) : '', locale: 'en' }), { headers: { 'Content-Type': 'application/json' } }).catch(() => null);
  if (!res || !res.ok) return { error: res ? `HTTP ${res.status}` : 'network error' };
  const j = await res.json();
  const doc = new DOMParser().parseFromString(j.data || '', 'text/html');
  const cards = [...doc.querySelectorAll('li[data-slug]')].map((li) => {
    const a = li.querySelector('h3 a');
    // A card without a logo starts with the company's initials, so find the company by its own link.
    const company = clean(li.querySelector('a[title^="Jobs from"]')?.getAttribute('title')?.replace(/^Jobs from /, ''));
    const lines = li.textContent.split('\n').map(clean).filter(Boolean);
    const at = lines.indexOf(company);
    return { url: a?.href.split(/[?#]/)[0] ?? '', title: clean(a?.getAttribute('title')), company, location: at >= 0 ? lines[at + 1] ?? '' : '',
      posted: li.querySelector('time')?.getAttribute('datetime')?.slice(0, 10) ?? '', remote: /\bremote\b/i.test(li.textContent) };
  }).filter((c) => c.url && c.title);
  return { total: j.total ?? cards.length, page: j.current_page ?? page, next: !!j.next_page_url, cards };
})();
```

Site job (up to 3 jobs; set `urls`; runs on the Arbeitnow or Relocate.me site the jobs are on):

```js
await (async () => {
  const urls = ['https://www.arbeitnow.com/jobs/companies/otherworldly/senior-ai-engineer-berlin-27903'];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const toText = (html) => {
    let out = '';
    const walk = (n) => {
      if (n.nodeType === 3) { out += n.nodeValue; return; }
      if (n.nodeType !== 1 || /^(SCRIPT|STYLE)$/.test(n.nodeName)) return;
      const block = /^(P|DIV|LI|UL|OL|BR|H[1-6]|SECTION|TABLE|TR)$/.test(n.nodeName);
      if (block) out += '\n';
      if (n.nodeName === 'LI') out += '• ';
      n.childNodes.forEach(walk);
      if (block) out += '\n';
    };
    walk(new DOMParser().parseFromString(html, 'text/html').body);
    return out.split('\n').map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  };
  const out = [];
  for (const url of urls) {
    if (new URL(url).hostname !== location.hostname) { out.push({ url, missing: `open ${new URL(url).hostname} in the tab first` }); continue; }
    const res = await fetch(new URL(url).pathname).catch(() => null);
    if (!res || !res.ok) { out.push({ url, missing: res ? `HTTP ${res.status}` : 'network error' }); continue; }
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    // Both sites describe the job in the page's JobPosting data (schema.org).
    const job = [...doc.querySelectorAll('script[type="application/ld+json"]')]
      .flatMap((s) => { try { const d = JSON.parse(s.textContent); return d['@graph'] ?? [d]; } catch { return []; } })
      .find((d) => d && d['@type'] === 'JobPosting');
    if (!job) { out.push({ url, missing: 'no job on this page' }); continue; }
    const name = (p) => clean(typeof p === 'string' ? p : p?.name);
    const addr = [job.jobLocation].flat()[0]?.address ?? {};
    const description = toText(job.description || '');
    out.push({
      url: url.split(/[?#]/)[0], title: clean(job.title), company: clean(job.hiringOrganization?.name),
      // Blank when the job gives no place: use the card's location then.
      location: [addr.addressLocality, addr.addressCountry].map(name).filter(Boolean).join(', '),
      remote: job.jobLocationType === 'TELECOMMUTE', remoteFrom: [job.applicantLocationRequirements ?? []].flat().map(name).filter(Boolean).join(', '),
      posted: String(job.datePosted ?? '').slice(0, 10), benefits: clean([job.jobBenefits ?? []].flat().join(', ')),
      // Relocate.me lists the relocation package (visa, flights, housing help...) on the page, outside the job data.
      relocation: [...doc.querySelectorAll('.job-package__item')].map((e) => clean(e.textContent)).filter(Boolean),
      // The browser tool cuts any string longer than ~1500 characters, so the text comes back in parts.
      descriptionParts: description.match(/[\s\S]{1,1000}/g) ?? [],
    });
    await sleep(1500 + Math.random() * 1500);
  }
  return out;
})();
```

Never save a job that came back `missing` or with empty `descriptionParts`. If the cards snippet returns an
`error`, or no cards on a site that shows jobs for the same search, the site changed: stop and say in
`stopped` that the Arbeitnow snippets need updating.

## Relocate.me

Tech jobs from companies that help with relocation (visa, flights, housing). The free board is small (about 20
jobs across all countries); the rest needs a paid account, which you never sign up for. Read only the public
job list and job pages: its `/api/` and `/mcp` paths need an account. One agent and one tab.

1. **List.** Navigate your tab to `https://relocate.me/international-jobs` and run the **Relocate.me list**
   snippet with `countries` = the target countries' English names in lowercase, spaces as `-` (e.g.
   `netherlands`, `united-kingdom`). It returns every free job in those countries plus remote ones (url,
   country, city, company, slug, updated).
2. **Shortlist** from the slugs (they hold the job title) with the Shortlist rules. Drop ads that aren't one
   job (e.g. a paid list of jobs from another site).
3. **Read each shortlisted job** with the **Site job** snippet (it is in the Arbeitnow section; set `urls`, at
   most 3 per call).
   `relocation` lists the help on offer; "Visa services" counts as sponsorship. `missing` with `HTTP 404`
   means the job was taken down.
4. **Save each fit** as Saving a job says, with `url` exactly as returned. Add the relocation help to the
   note: `Relocation: <relocation list>`.

**Limits.** Every free job in the target countries is fine (there are few). The Site job snippet pauses 1.5–3
seconds between jobs; wait a few seconds between snippet calls.

Relocate.me list (all free jobs in `countries`, plus remote ones; runs on relocate.me):

```js
await (async () => {
  const countries = ['netherlands', 'germany', 'ireland', 'canada', 'estonia'];
  const res = await fetch('/sitemap-jobs.xml').catch(() => null);
  if (!res || !res.ok) return { error: res ? `HTTP ${res.status}` : 'network error' };
  const xml = new DOMParser().parseFromString(await res.text(), 'application/xml');
  const all = [...xml.getElementsByTagName('url')].map((u) => ({
    url: u.getElementsByTagName('loc')[0]?.textContent.trim() ?? '', updated: u.getElementsByTagName('lastmod')[0]?.textContent.trim() ?? '' }));
  const jobs = all.map((j) => {
    const [country, city, company, slug] = new URL(j.url).pathname.split('/').filter(Boolean);
    return { ...j, country, city, company, slug };
  }).filter((j) => j.slug && (countries.includes(j.country) || j.country === 'remote'));
  return { onBoard: all.length, jobs };
})();
```

If the list snippet returns an `error`, stop and say so in `stopped`.
