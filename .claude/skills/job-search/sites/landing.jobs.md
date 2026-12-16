# Landing.jobs

A small European tech job board, almost all in Portugal (Lisbon, Porto), with a few remote jobs and the odd
job elsewhere (Poland). About 60 jobs on the whole board, so read every recent card in the country rather
than searching word by word. It has "Visa support" and "Relocation support" filters, but on 2026-12-15 no live
job used them. Some postings are in Portuguese. One agent and one tab.

1. **Search.** Navigate your tab to `https://landing.jobs/jobs` and, for each target country it covers, run
   the **Landing.jobs cards** snippet with `country` = the country's ISO code (`PT`, `PL`) and `posted` from
   Inputs (`7`, `15`, `30` or `60` days; use the smallest that covers the date range). Leave `search` empty.
   It returns up to 50 cards, newest first (url, title, company, location, remote, level, years, posted).
   - If `more` is true (more than 50 results), run it again once per profile title word (`search` =
     `Python`, `Backend`, `AI`...). The site's word search matches the whole posting, not just the title.
   - In a country with `needsVisa: true`, run it once more with `visa = true` and once with
     `relocation = true`, and keep any job they return as a strong signal. `0` is the usual answer: the
     filters work, but few or no jobs use them.
   - The site cannot sort by date; the snippet sorts by `posted` itself.
2. **Shortlist from the cards** with the Shortlist rules, plus: drop "Senior Code Cracker" and any other job
   from the company `Landing.Jobs` itself (a talent-pool ad shown in every country, not a job); drop cards
   whose `years` start above `yearsExperience + 2`; for `remote` cards, read the job and apply the Location
   fit rule to its `remoteFrom`. Consultancies (e.g. "We are META", Damia) post for unnamed clients: keep
   them if the role fits.
3. **Read each shortlisted job** with the **Site job** snippet (it is in `site-job.md` next to this file; set `urls`, at
   most 3 per call), run in your tab while it is on landing.jobs. The job's text is the only visa or
   relocation signal: look for "visa", "relocation", "work permit", "EU citizenship". A posting in
   Portuguese means Portuguese is required (Language fit rule).
4. **Save each fit** as Saving a job says, with `url` exactly as returned and `location` = the card's
   `location` when it names a city (e.g. `Lisbon, Portugal`), otherwise the Site job's `location`
   (e.g. `Porto, PT`; for a "Multiple Locations" card it is the first office), or `Remote (Portugal)` for a
   remote job.

**Limits.** At most 6 cards calls per country and about 10 jobs read per country (the whole board is small).
The Site job snippet pauses 1.5–3 seconds between jobs; wait a few seconds between snippet calls. Use only
`/jobs?...` and job pages: robots.txt disallows `/api/` and `/jobs/search` (the page's own "load more"),
so never fetch those.

Landing.jobs cards (one search, first 50 results; set `country`, `search`, `posted`, `visa`, `relocation`;
runs on landing.jobs):

```js
await (async () => {
  const country = 'PT', search = '', posted = '30', visa = false, relocation = false;
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const params = new URLSearchParams({ country });
  if (search) params.set('query', search);
  if (posted) params.set('posted', posted); // 7, 15, 30 or 60 days; '' = any time
  if (visa) params.set('visa_support', 'true');
  if (relocation) params.set('relocation', 'true');
  // /jobs renders its first 50 results into the page as JSON (robots.txt disallows /jobs/search and /api/).
  const res = await fetch('/jobs?' + params).catch(() => null);
  if (!res || !res.ok) return { error: res ? `HTTP ${res.status}` : 'network error' };
  const el = new DOMParser().parseFromString(await res.text(), 'text/html').getElementById('initial-search-results');
  if (!el) return { error: 'no search results data on the page' };
  const j = JSON.parse(el.textContent);
  const cards = (j.offers ?? []).map((o) => ({
    url: String(o.url ?? '').split(/[?#]/)[0], title: clean(o.title), company: clean(o.display_company_name || o.company_name),
    location: clean(o.location) || (o.global_remote ? 'Remote (anywhere)' : o.remote ? 'Remote' : ''),
    remote: !!o.remote, level: clean(o.experience_level), years: [o.experience_min, o.experience_max].filter((x) => x != null).join('-'),
    posted: String(o.published_at ?? '').slice(0, 10),
  })).filter((c) => c.url && c.title).sort((a, b) => b.posted.localeCompare(a.posted)); // the site has no newest-first sort
  const total = Number(String(j.criteria ?? '').match(/\d+/)?.[0] ?? cards.length);
  return { total, shown: cards.length, more: total > cards.length, cards };
})();
```

Never save a job that came back `missing` or with empty `descriptionParts`. If the cards snippet returns an
`error`, or `total: 0` with no filters while the page shows jobs, the site changed: stop and say in `stopped`
that the Landing.jobs snippets need updating.
