---
name: job-search
description: Find recent jobs on LinkedIn that fit the user's CV in their target countries and save them to MY-Tracker as "saved" (apply later). Use when the user says "find me jobs", "search for jobs", "look for new jobs", "/job-search", or asks for jobs in a country ("any AI jobs in Germany this week?").
---

# Job search

Find recent LinkedIn jobs that fit the user's CV, save the good ones in MY-Tracker as **saved**, and report
what you kept and what you skipped, with reasons. You only **read** LinkedIn: never apply, message, follow,
connect, or change anything on the user's account.

## What you need

- The `my-tracker` MCP server (tools `get_base_cv`, `get_search_settings`, `list_jobs`, `save_job`, `add_note`).
  If those tools are missing, the local server is not running: tell the user to start it and stop.
- A browser: Claude in Chrome (the user's Brave/Chrome). LinkedIn sign-in is not needed: the snippets
  read LinkedIn's public job pages without the user's cookies. If no browser tool is connected, say so and stop.

## Inputs (the request may override any of these for this run only)

| Input | Default |
|---|---|
| Countries | `get_search_settings` (chosen in the dashboard: http://127.0.0.1:4177/#/settings) |
| Job titles (keywords) | `AI Engineer`, `Python Backend Engineer` (also good: `LLM Engineer`, `Generative AI Engineer`) |
| Posted within | past week (`f_TPR=r604800`); "today" = `r86400`, "this month" = `r2592000` |
| Jobs to save | about 5 per country |

If the user names countries in the request ("Germany only this time"), use those for this run and do not
change the saved settings. Their geoIds are in `get_search_settings`' `available` list; a country not in that
list isn't supported yet, so say so. If `get_search_settings` returns no countries and the request names none,
tell the user to pick them in the dashboard and stop.

## Steps

1. **Load context.** Call `get_base_cv` (if there is none, ask the user for their CV and stop),
   `get_search_settings`, and `list_jobs` (no filter). Keep the tracked URLs so you skip jobs already saved.
2. **Open one LinkedIn tab** in the browser at `https://www.linkedin.com/jobs/`. If LinkedIn shows a login
   page, a checkpoint, or a captcha, stop and ask the user to deal with it; never try to get past it yourself.
3. **Search each country × keyword** by running the search snippet below in that tab. It returns up to
   10 cards (id, title, company, location, posted date) per page, newest first. Read page 2 (`start=10`) only
   if page 1 gave fewer than 3 possible fits.
4. **Shortlist from the cards** before opening anything: drop titles that are clearly off (Staff/Principal/
   Director/Head/Lead, Java/.NET/Go-only, data scientist, SRE, mobile, sales), drop aggregators and
   re-posters when the employer is unknown (e.g. Jobgether), and drop jobs already tracked
   (URL `https://www.linkedin.com/jobs/view/<id>/`).
5. **Read each shortlisted job** with the posting snippet (description, seniority, employment type) and judge
   it against the CV with the fit rules below. Read at most 3 postings per snippet call (see Pace and limits).
6. **Save each fit** with `save_job`:
   `{ title, company, url: "https://www.linkedin.com/jobs/view/<id>/", description, location, source: "linkedin" }`
   (leave `applied` out: it defaults to false = saved). `description` is the posting snippet's
   `descriptionParts` joined with no separator (`parts.join('')`), copied exactly: don't summarise it,
   because tailored CVs are written from it. Then `add_note` on the returned job id:
   `Why it fits: <2–3 short points tying the job to the CV>. Watch out: <gap, e.g. asks 5 years, you have 3>.`
7. **Report** to the user (in their language) as two short tables: **Saved** (company, title, place, why) and
   **Skipped** (company, title, reason), plus one line per country with how many you looked at. End with the
   dashboard link http://127.0.0.1:4177/.

## Fit rules (edit these to change what gets saved)

Skip when the posting says any of these:
- **Visa / right to work:** "no visa sponsorship", "must be authorized/eligible to work in <country>",
  "EU passport / Stamp 4", "permanent resident or citizen", "legally eligible to work in Canada".
- **Language:** requires Dutch, French, German, or any language other than English and Arabic
  (a posting written in Dutch/German/French usually means the language is required, so skip it).
- **Experience:** asks 7+ years, or 5+ years for a senior/lead role. 4–5 years is fine as a stretch when the
  stack matches well; say so in the note.
- **Stack:** the main language is not Python (or PHP/Laravel for backend roles), or it is pure ML research /
  model training / data science.
- **Location:** remote roles limited to a country the user doesn't live in only count as fits when the
  employer is in a target country and the posting does not exclude non-residents.

Keep (strong signals, in order): Python + FastAPI/Django; LLM apps (RAG, agents, tool calling, MCP,
LangGraph, evaluation); backend with PostgreSQL/Redis/queues/Docker/AWS; legal-tech or SaaS products;
"we sponsor visas", "relocation support", or (Netherlands) a recognised sponsor / "kennismigrant".

## Snippets

Run these with the browser's JavaScript tool **in the linkedin.com tab**. They read LinkedIn's public job
pages (the ones logged-out visitors see) with `credentials: 'omit'`, so the requests carry none of the
user's cookies and aren't tied to their account. Keep each call under ~40 seconds.

**`blocked` in a result means LinkedIn refused (429 = too many requests, or a redirect to a login or
checkpoint page). Stop the whole run there:** save nothing more, don't retry, and tell the user what you
got through and that they can run it again later.

Search (returns up to 10 cards, or `{ blocked }`):

```js
await (async () => {
  const q = { keywords: 'AI Engineer', geoId: 102890719, f_TPR: 'r604800', sortBy: 'DD', start: 0 };
  const r = await fetch('/jobs-guest/jobs/api/seeMoreJobPostings/search?' + new URLSearchParams(q), { credentials: 'omit' });
  if (!r.ok || r.redirected) return { blocked: r.status, url: r.url };
  const html = await r.text();
  const decode = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&(quot|apos|nbsp|lt|gt|amp);/g, (_, n) => ({ quot: '"', apos: "'", nbsp: ' ', lt: '<', gt: '>', amp: '&' })[n]);
  const text = (s) => decode((s ?? '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
  return html.split(/<li[\s>]/).slice(1).map((card) => ({
    id: card.match(/urn:li:jobPosting:(\d+)/)?.[1],
    title: text(card.match(/base-search-card__title[^>]*>([\s\S]*?)<\/h3>/)?.[1]),
    company: text(card.match(/base-search-card__subtitle[^>]*>([\s\S]*?)<\/h4>/)?.[1]),
    location: text(card.match(/job-search-card__location[^>]*>([\s\S]*?)<\/span>/)?.[1]),
    posted: card.match(/<time[^>]*datetime="([^"]+)"/)?.[1],
  })).filter((c) => c.id);
})();
```

Posting (details of up to 3 jobs; stops at the first `blocked`):

```js
await (async () => {
  const ids = ['4501749086'];
  const decode = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&(quot|apos|nbsp|lt|gt|amp);/g, (_, n) => ({ quot: '"', apos: "'", nbsp: ' ', lt: '<', gt: '>', amp: '&' })[n]);
  const text = (s) => decode((s ?? '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
  const body = (s) => decode(s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|li|ul|ol|h\d)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ').replace(/<[^>]+>/g, '')).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const out = [];
  for (const id of ids) {
    const r = await fetch(`/jobs-guest/jobs/api/jobPosting/${id}`, { credentials: 'omit' });
    if (!r.ok || r.redirected) { out.push({ id, blocked: r.status, url: r.url }); break; }
    const ph = await r.text();
    const m1 = (re) => text(ph.match(re)?.[1]);
    out.push({
      id, url: `https://www.linkedin.com/jobs/view/${id}/`,
      title: m1(/top-card-layout__title[^>]*>([\s\S]*?)<\/h\d>/), company: m1(/topcard__org-name-link[^>]*>([\s\S]*?)<\/a>/),
      location: m1(/topcard__flavor topcard__flavor--bullet"[^>]*>([\s\S]*?)<\/span>/), posted: m1(/posted-time-ago__text[^>]*>([\s\S]*?)<\/span>/),
      criteria: [...ph.matchAll(/job-criteria-subheader[^>]*>([\s\S]*?)<\/h3>\s*<span[^>]*>([\s\S]*?)<\/span>/g)].map((x) => `${text(x[1])}: ${text(x[2])}`),
      // The browser tool cuts any string longer than ~1500 characters, so the text comes back in parts.
      descriptionParts: body(ph.match(/show-more-less-html__markup[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? '').match(/[\s\S]{1,1000}/g) ?? [],
    });
    await new Promise((res) => setTimeout(res, 4000));
  }
  return out;
})();
```

Never save a job whose `descriptionParts` is empty: read it again later or skip it.

If these return nothing (LinkedIn changed its pages), fall back to opening
`https://www.linkedin.com/jobs/search/?keywords=<kw>&geoId=<geoId>&f_TPR=r604800&sortBy=DD` and
`https://www.linkedin.com/jobs/view/<id>/` and reading the "About the job" section; tell the user the
snippets need updating.

## Pace and limits

- One LinkedIn tab, at most 3 postings per call, about 10 seconds between calls, and no more than about
  40 requests per run. LinkedIn throttles cookie-less requests quickly, so fewer, slower reads go further.
- Stop at once on `blocked`, a login wall, checkpoint, or captcha and tell the user; do not retry.
- Close the tab when you're done.
