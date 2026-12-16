# Workable

Workable's public job search (jobs.workable.com). It lists the open jobs of every company that hires through
the Workable ATS, worldwide, mostly in English, with many startups and scale-ups. It needs no sign-in, and it
has no visa filter, so the cards show the sentences that mention visas or relocation. One agent and one tab,
kept on `https://jobs.workable.com/`.

1. **Search.** Navigate your tab to `https://jobs.workable.com/` once. For each country × keyword, run the
   **Workable cards** snippet with `keyword` = a profile title (e.g. `Backend Engineer`), `country` = the
   country's English name as `available` gives it, and `dayRange` = `1` / `7` / `30` for today / this week /
   this month. It asks the site's own job API and returns up to 20 cards per page: url, title, company,
   location, workplace, posted, language, type, visaText. With `pages` = 2 it follows the next page itself.
   Matching is loose and wordy titles find little: if a title gives fewer than 5 cards, search again with one
   short word from it (`Backend`, `Python`, `AI`). In the US and the UK, where one title brings hundreds, use
   `dayRange` `7` and `pages` 3. `total: 0` is a normal answer for small countries (Estonia, Qatar,
   Luxembourg): move on.
2. **Shortlist from the cards** with the Shortlist rules, plus:
   - Drop cards whose `language` isn't `en` (or another language in `profile.languages`).
   - A card's country is where the job is posted, not always where the work is. Drop cards whose title or
     `visaText` puts the job in another country (e.g. "Relocation to Cyprus" listed under Germany).
   - `visaText` is a strong early signal when the job's country has `needsVisa: true`. Drop the card on "not
     able to provide visa sponsorship", "must have the right to work", "authorized to work … in the United
     States", "citizenship required". Keep it gladly on "visa sponsorship", "relocation package / support".
     An empty `visaText` says nothing: judge after reading.
   - The same job often shows up under several keywords: dedupe by `url`.
3. **Read each shortlisted job** with the **Site job** snippet (it is in `site-job.md` next to this file; set `urls` to the
   cards' `url`, at most 3 per call) while your tab is on jobs.workable.com. Workable's job data marks every
   hybrid job as remote, so ignore the snippet's `remote` and use the card's `workplace`. A remote job's
   `remoteFrom` is the country it hires from: apply the Location fit rule to it. `benefits` stays empty
   because the benefits are inside the description. Read the visa and relocation lines there.
4. **Save each fit** as Saving a job says, with `url` exactly as returned (the long
   `https://jobs.workable.com/view/<code>/<slug>` link, the same one the MY-Tracker extension saves) and
   `location` = the snippet's `location` (e.g. `Eindhoven, Netherlands`), or the card's when that is blank.
   Add `(hybrid)` or `(remote)` from the card's `workplace` when it isn't `on_site`.

**Limits.** At most 3 pages per country × keyword and about 15 jobs read per country. The cards snippet
waits 1 second between pages, and the Site job snippet pauses 1.5–3 seconds between jobs. Wait a few seconds
between snippet calls. Never open `jobs.workable.com/search?…` pages: robots.txt disallows them, and the API
gives the same results.

Workable cards (one search, `pages` pages of 20; set `keyword`, `country`, `dayRange`, `workplace`, `pages`;
runs on jobs.workable.com):

```js
await (async () => {
  const keyword = 'Backend Engineer', country = 'Netherlands', dayRange = '7', workplace = '', pages = 2; // workplace: '' | 'on_site' | 'hybrid' | 'remote'
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const text = (html) => clean(new DOMParser().parseFromString((html || '').replace(/</g, ' <'), 'text/html').body.textContent);
  // Workable has no visa filter: show the sentences that mention visas, sponsorship, relocation or the right to work.
  const signal = /[^.!?]{0,90}\b(visa|sponsorship|right to work|work permit|relocat\w*|authori[sz]ed to work|eligible to work|permanent resident|citizenship)\b[^.!?]{0,90}/gi;
  const cards = [];
  let token = '', total = 0, read = 0;
  while (read < pages) {
    const p = { query: keyword, location: country, day_range: dayRange };
    if (workplace) p.workplace = workplace;
    // The browser tool hides the page token in results, so the snippet follows it itself.
    if (token) p.pageToken = token;
    const res = await fetch('/api/v1/jobs?' + new URLSearchParams(p)).catch(() => null);
    if (!res || !res.ok) return { error: res ? `HTTP ${res.status}` : 'network error', total, pagesRead: read, cards };
    const j = await res.json();
    read++;
    total = j.totalSize ?? total;
    for (const x of j.jobs ?? []) {
      const body = text([x.description, x.requirementsSection, x.benefitsSection].join(' '));
      cards.push({ url: x.url, title: clean(x.title), company: clean(x.company?.title),
        location: [x.location?.city, x.location?.countryName].filter(Boolean).join(', '), workplace: x.workplace ?? '',
        posted: String(x.created ?? '').slice(0, 10), language: x.language ?? '', type: x.employmentType ?? '',
        visaText: [...new Set((body.match(signal) ?? []).map(clean).filter((s) => !/regard to|discriminat/i.test(s)))].slice(0, 2) });
    }
    token = j.nextPageToken;
    if (!token) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return { total, pagesRead: read, more: !!token, cards };
})();
```

Never save a Workable job that came back `missing` or with empty `descriptionParts`. If the cards snippet
returns an `error`, or the Site job snippet says `no job on this page` for jobs the cards just listed, Workable
changed its site: stop and say in `stopped` that the Workable snippets need updating.
