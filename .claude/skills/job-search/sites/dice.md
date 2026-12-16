# Dice

A US tech job board (about 110,000 jobs, 3,000 new a day). It has a "Willing to sponsor" filter, but only about
1% of jobs have it, and most of those are US staffing firms (contract, C2C) placing people already in the US.
It has jobs in the United States only. One agent and one tab. Dice's terms forbid robots and agents it hasn't
approved; the user chose to search it anyway on 2026-12-15, knowing that. So be gentle: few pages, pauses,
read only.

1. **Search.** Navigate your tab to `https://www.dice.com/jobs`, then for each keyword run the **Dice cards**
   snippet with `sponsor` = the United States' `needsVisa`, and `datePosted` = `ONE` (today), `THREE` (3 days)
   or `SEVEN` (a week); for a longer window leave it empty and judge age from `posted`. It reads the site's own
   keyword page (`/jobs/q-<keyword>-jobs`; never use `/jobs?q=`, which robots.txt disallows) and returns up to
   20 cards (url, title, company, location, remote, workplace, posted, type, employer). Results come by
   relevance, not by date: Dice has no newest-first sort, so the date filter is what keeps them recent.
   - **Sponsor filter on:** few jobs (a week of "Python" is about 150, "Backend Engineer" about 10). Use the
     profile titles as keywords and read every page while `next` is true, up to the limit. If the first pages
     are all contract work, run once more with `fullTime = true`.
   - **Sponsor filter off:** many jobs (a week of "Python" is about 5,000), so use the whole title and keep
     `datePosted` short.
   Dice matches keywords loosely, so the shortlist does the real matching on titles. Use plain words: no `/`,
   `#` or quotes in a keyword.
2. **Shortlist from the cards** with the Shortlist rules, plus: drop titles that name a stack outside
   `profile.skills` (Dice titles often do, e.g. ".NET Developer with Python"), and titles that say "only local",
   "W2 only", "C2C", "USC/GC" or "no H1B" when `needsVisa` is true. With `needsVisa` true, prefer
   `type` containing `Full-time`; a `Contract` or `Third Party` job is mostly a staffing firm placing people
   already in the US: keep one only when the title and company look like a real employer.
3. **Read each shortlisted job** with the **Site job** snippet (it is in `site-job.md` next to this file; set `urls` to the
   cards' `url`, at most 3 per call), run in your tab while it is on `www.dice.com`. Jobs found with the sponsor
   filter on carry Dice's "Able to Sponsor" tick, a keep signal, but it is the employer's own tick: the text still
   decides. Skip when it says "W2 only", "no sponsorship", "GC/USC", "H1B transfer only" or "must be local", as
   the Visa and Location fit rules say.
4. **Save each fit** as Saving a job says, with `url` exactly as returned and `location` = the card's
   `location` (e.g. `Minneapolis, Minnesota, USA`), or `Remote, USA` when the card has `remote` true and no
   location. Add `Dice: willing to sponsor` to the note when the search had the sponsor filter on.

**Limits.** At most 3 search pages per keyword and about 15 jobs read per run. The Site job snippet pauses
1.5–3 seconds between jobs; wait a few seconds between snippet calls.

Dice cards (one search page; set `keyword`, `sponsor`, `datePosted`, `fullTime`, `page`; runs on `https://www.dice.com`):

```js
await (async () => {
  const keyword = 'Backend Engineer', sponsor = true, datePosted = 'SEVEN', fullTime = false, page = 1;
  const params = new URLSearchParams({ page });
  if (sponsor) params.set('filters.willingToSponsor', 'true');
  if (datePosted) params.set('filters.postedDate', datePosted);
  if (fullTime) params.set('filters.employmentType', 'FULLTIME');
  // Keyword searches live under /jobs/q-<keyword>-jobs: robots.txt disallows /jobs?q=...
  const res = await fetch(`/jobs/q-${encodeURIComponent(keyword.trim()).replace(/%20/g, '+')}-jobs?${params}`).catch(() => null);
  if (!res || !res.ok) return { error: res ? `HTTP ${res.status}` : 'network error' };
  const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
  // The page carries the search result as JSON inside its Next.js data scripts: cut out the {"data":[...],"meta":{...}} object.
  const flight = [...doc.scripts].map((s) => s.textContent).filter((t) => t.startsWith('self.__next_f.push'))
    .map((t) => { try { return JSON.parse(t.slice(t.indexOf('['), t.lastIndexOf(')')))[1] || ''; } catch { return ''; } }).join('');
  const start = flight.indexOf('{"data":[');
  if (start < 0) return { error: 'no search data on the page' };
  let depth = 0, inStr = false, esc = false, end = start;
  for (; end < flight.length; end++) {
    const c = flight[end];
    if (inStr) { if (esc) esc = false; else if (c === '\x5c') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === '{') depth++; else if (c === '}' && !--depth) break;
  }
  const r = JSON.parse(flight.slice(start, end + 1));
  const cards = (r.data ?? []).map((j) => ({
    url: String(j.detailsPageUrl ?? '').split(/[?#]/)[0], title: j.title ?? '', company: j.companyName ?? '',
    location: j.jobLocation?.displayName ?? '', remote: !!j.isRemote, workplace: (j.workplaceTypes ?? []).join(', '),
    posted: String(j.postedDate ?? '').slice(0, 10), type: j.employmentType ?? '', employer: j.employerType ?? '',
  })).filter((c) => c.url && c.title);
  return { total: r.meta?.totalResults ?? cards.length, page: r.meta?.currentPage ?? page, next: (r.meta?.currentPage ?? page) < (r.meta?.pageCount ?? 0), cards };
})();
```

Never save a job that came back `missing` or with empty `descriptionParts`. If the cards snippet returns an
`error`, or no cards for a search the site shows jobs for, Dice changed its page: stop and say in `stopped` that
the Dice snippets need updating. If Dice shows a captcha or a block page, stop and say so in `stopped`.
