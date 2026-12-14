---
name: job-search
description: Find recent jobs on LinkedIn that fit the user's CV and job-search profile in their target countries and save them to MY-Tracker as "saved" (apply later). Use when the user says "find me jobs", "search for jobs", "look for new jobs", "/job-search", asks for jobs in a country ("any AI jobs in Germany this week?"), or says "set up my job search" (then only fill the profile from the CV; see Setup only).
---

# Job search

Find recent LinkedIn jobs that fit the user's CV, save the good ones in MY-Tracker as **saved**, and report
what you kept and what you skipped, with reasons. You only **read** LinkedIn: never apply, message, follow,
connect, or change anything on the user's account.

## What you need

- The `my-tracker` MCP server (tools `get_base_cv`, `set_base_cv`, `get_search_settings`, `set_profile`,
  `set_visa_needs`, `list_jobs`, `save_job`, `add_note`).
  If those tools are missing, the local server is not running: tell the user to start it and stop.
- A browser where the user is **signed in to LinkedIn**: Claude in Chrome (the user's Brave/Chrome). You read
  LinkedIn's normal job search the way the user would, in their session, so go slowly (see Pace and limits).
  If no browser tool is connected, say so and stop. Never sign in for the user or type their password.

## Inputs (the request may override any of these for this run only)

| Input | Default |
|---|---|
| Countries | `get_search_settings` `countries` (chosen in the dashboard: http://127.0.0.1:4177/#/settings) |
| Job titles (keywords) | `get_search_settings` `profile.titles` |
| Posted within | past week (`f_TPR=r604800`); "today" = `r86400`, "this month" = `r2592000` |
| Jobs to save | about 5 per country |

If the user names countries in the request ("Germany only this time"), use those for this run and do not
change the saved settings. Their geoIds are in `get_search_settings`' `available` list; a country not in that
list isn't supported yet, so say so. If `get_search_settings` returns no countries and the request names none,
tell the user to pick them in the dashboard and stop.

## Setup only ("set up my job search")

Do step 1 below and nothing else: read the CV, fill the profile, and report. In the report, list the target
countries with whether each is treated as needing a visa (`needsVisa`), and say the user can change that per
country in Settings → Target countries, or tell you. Don't open LinkedIn.

## Steps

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

   Keep the tracked URLs from `list_jobs` so you skip jobs already saved.
2. **Open one LinkedIn tab** with the search page for the first country × keyword (URL below). If LinkedIn
   shows a login page, a checkpoint, or a captcha, stop and ask the user to deal with it; never try to get past
   it yourself.
3. **Search each country × keyword.** Navigate the tab to
   `https://www.linkedin.com/jobs/search-results/?keywords=<keyword, URL-encoded>&geoId=<geoId>&f_TPR=r604800&sortBy=DD`
   and run the **cards** snippet: it returns the 25 cards on that page (id, title, company, location, posted,
   notes such as Easy Apply or Viewed; `posted` is blank on cards the user already viewed, and the job header
   has it). LinkedIn mixes in relevance, so the list is only roughly newest-first.
   Read page 2 (same URL plus `&start=25`) only if page 1 gave fewer than 3 possible fits.
4. **Shortlist from the cards** before opening anything: drop titles far from `profile.titles` (another field
   or another main language than `profile.skills` has), titles above the user's level (Staff/Principal/
   Director/Head when `yearsExperience` is under 8; Lead when under 5; if `yearsExperience` is null, judge
   the level from the CV), drop aggregators and
   re-posters when the employer is unknown (e.g. Jobgether), and drop jobs already tracked
   (URL `https://www.linkedin.com/jobs/view/<id>/`).
5. **Read each shortlisted job** with the **job** snippet, run on the same results page (it clicks the card
   and reads the job pane: header lines with place, posted date, applicants, workplace and type, plus the
   full description). Judge it against the CV with the fit rules below. At most 2 jobs per snippet call.
6. **Save each fit** with `save_job`:
   `{ title, company, url: "https://www.linkedin.com/jobs/view/<id>/", description, location, source: "linkedin" }`
   (leave `applied` out: it defaults to false = saved). `location` is the header's place (before the first
   `·`). `description` is the job snippet's
   `descriptionParts` joined with no separator (`parts.join('')`), copied exactly: don't summarise it,
   because tailored CVs are written from it. Then `add_note` on the returned job id:
   `Why it fits: <2–3 short points tying the job to the CV>. Watch out: <gap, e.g. asks 5 years, you have 3>.`
7. **Report** to the user (in their language) as two short tables: **Saved** (company, title, place, why) and
   **Skipped** (company, title, reason), plus one line per country with how many you looked at. End with the
   dashboard link http://127.0.0.1:4177/.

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

## Snippets

Run these with the browser's JavaScript tool in the LinkedIn tab, on a search results page. Each call stays
well under the tool's ~45-second limit. Don't return URLs with query strings from page scripts: the tool
blanks them out; use job ids.

**`blocked` in a result means LinkedIn put up a login page, a checkpoint or a security check. Stop the whole
run there:** save nothing more, don't retry, tell the user what you got through, and ask them to look at the
tab. Do the same if a snippet suddenly finds no cards on a page that should have them.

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
browser's page-text tool instead, and tell the user the snippets need updating.

## Pace and limits

- One LinkedIn tab. Wait about 5–10 seconds between snippet calls and between page loads; the job snippet
  already pauses 4–7 seconds between jobs.
- At most 2 results pages per country × keyword, about 15 jobs opened per country, and about 40 jobs opened
  per run. These limits keep the run close to how a person browses; don't raise them on your own.
- Stop at once on `blocked`, a login wall, checkpoint, captcha, or an "unusual activity" message and tell the
  user; do not retry.
- Close the tab when you're done.
