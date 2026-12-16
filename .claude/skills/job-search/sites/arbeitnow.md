# Arbeitnow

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

The **Site job** snippet is in `site-job.md` next to this file.


Never save a job that came back `missing` or with empty `descriptionParts`. If the cards snippet returns an
`error`, or no cards on a site that shows jobs for the same search, the site changed: stop and say in
`stopped` that the Arbeitnow snippets need updating.
