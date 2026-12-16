# Sponsored Jobs UK

UK jobs from employers on the Home Office register of licensed visa sponsors (big tech, AI labs, fintech,
universities, NHS). It is an index: its own job pages have no real description, so the **SponsoredJobs job**
snippet reads each job from the employer's job board (Greenhouse, Ashby or Lever). Every employer here holds a
sponsor licence. That is a keep signal for the United Kingdom when it has `needsVisa: true`, but not a promise
for the role, so the Fit rules still apply to the description. United Kingdom only. One agent and one tab.

1. **Search.** Navigate your tab to `https://sponsoredjobs.uk/jobs` and run the **SponsoredJobs cards** snippet
   once per keyword: up to 50 cards per page, newest first (url, title, company, brand, location, city, posted,
   routes, ats, board, atsId). The search matches a phrase in the title, so use short phrases from the profile
   titles (`software engineer`, `backend`, `AI engineer`, `machine learning`, `full stack`), not whole titles. A
   bare `AI` matches any title containing those two letters. Read the next page (`page` + 1) while `next` is true
   and the last card's `posted` is still inside the posted-within window. The site has no date filter, so this
   is how you stop.
2. **Shortlist from the cards** with the Shortlist rules, plus these:
   - Drop cards whose `location` names no UK place (e.g. `Cambridge, MA`). Keep lists that include the United
     Kingdom.
   - Drop academic posts (Lecturer, Research Fellow, PhD) unless the profile titles are academic.
   - Drop `ats` other than `greenhouse`, `ashby`, `lever`, `jobsacuk` (the description can't be read).
   - Read only one copy of a job posted in several cities (same title and company), and say the other cities
     in the note.
   - Already tracked: `company` is the legal name (`Elasticsearch Limited`), so check `list_jobs` with `brand`
     (`elastic`) too.
3. **Read each shortlisted job** with the **SponsoredJobs job** snippet (set `jobs` to the cards' `{ url, ats,
   board, atsId }`, at most 3 per call), in your tab on sponsoredjobs.uk. For `jobsacuk` cards the snippet
   returns `missing: "open https://www.jobs.ac.uk/job/<id> ..."`: navigate your tab there, run the **Site job**
   snippet (in `site-job.md` next to this file) with `urls` = that address, then navigate back to `https://sponsoredjobs.uk/jobs`.
   `missing: "HTTP 404"` means the job closed or the employer's board has another name: skip it with reason
   `could not read the description`. Check the description for "no visa sponsorship" and "right to work in
   the UK" wording, as the Fit rules say.
4. **Save each fit** as Saving a job says:
   - `url` = the card's `url` exactly (`https://sponsoredjobs.uk/jobs/<slug>`).
   - `company` = the card's `company`.
   - `location` = the snippet's `location` when it is a UK place, else the card's `city` + `, United Kingdom`
     (`London, United Kingdom`).
   - Add to the note: `Licensed UK sponsor (Home Office register): <routes>`.

**Limits.** At most 3 pages per keyword and about 15 jobs read per run. The job snippet pauses 1.5–3 seconds
between jobs; wait a few seconds between snippet calls.

SponsoredJobs cards (one search page; set `q`, `page`; runs on sponsoredjobs.uk):

```js
await (async () => {
  const q = 'software engineer', page = 1;
  const res = await fetch('/jobs/search?' + new URLSearchParams({ q, page })).catch(() => null);
  if (!res || !res.ok) return { error: res ? `HTTP ${res.status}` : 'network error' };
  const j = await res.json();
  // Where the job is really described: the employer's job board and the job's id there.
  const board = (x) => {
    const u = new URL(x.url);
    if (x.source === 'greenhouse') return /(^|\.)greenhouse\.io$/.test(u.hostname) ? u.pathname.split('/')[1] : x.companySlug;
    if (x.source === 'lever' || x.source === 'ashby') return u.pathname.split('/')[1];
    return '';
  };
  const cards = (j.jobs ?? []).map((x) => ({
    url: `https://sponsoredjobs.uk/jobs/${x.slug}`, title: x.title, company: x.company, brand: x.companySlug, location: x.location,
    city: x.city, posted: String(x.publishedAt ?? '').slice(0, 10), routes: (x.routes ?? []).join(', '),
    ats: x.source, board: board(x), atsId: String(x.sourceId ?? ''),
  }));
  return { total: j.total ?? cards.length, page, next: page * 50 < (j.total ?? 0), cards };
})();
```

SponsoredJobs job (up to 3 jobs; set `jobs` from the cards; runs on sponsoredjobs.uk):

```js
await (async () => {
  const jobs = [{ url: 'https://sponsoredjobs.uk/jobs/trust-tech-software-engineer-ii-at-trustpilot-london', ats: 'greenhouse', board: 'trustpilot', atsId: '8402143' }];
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
    return out.split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  };
  // The employers' job-board APIs answer pages on other sites (CORS), so this runs from sponsoredjobs.uk.
  const getJson = async (u) => { const r = await fetch(u).catch(() => null); return r && r.ok ? r.json() : { httpError: r ? `HTTP ${r.status}` : 'network error' }; };
  const ashbyBoards = {};
  const out = [];
  for (const { url, ats, board, atsId } of jobs) {
    let title = '', location = '', html = '', missing = '';
    if (ats === 'greenhouse') {
      const j = await getJson(`https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${atsId}`);
      if (j.httpError) missing = j.httpError;
      // Greenhouse sends the description as escaped HTML.
      else { title = j.title; location = j.location?.name ?? ''; html = new DOMParser().parseFromString(j.content ?? '', 'text/html').documentElement.textContent; }
    } else if (ats === 'lever') {
      const j = await getJson(`https://api.lever.co/v0/postings/${board}/${atsId}`);
      if (j.httpError) missing = j.httpError;
      else { title = j.text; location = j.categories?.allLocations?.join('; ') || j.categories?.location || '';
        html = [j.description, ...(j.lists ?? []).map((l) => `<h3>${l.text}</h3><ul>${l.content}</ul>`), j.additional].filter(Boolean).join(''); }
    } else if (ats === 'ashby') {
      // Ashby only lists a whole company board, so fetch it once per company.
      ashbyBoards[board] ??= await getJson(`https://api.ashbyhq.com/posting-api/job-board/${board}`);
      const b = ashbyBoards[board], j = (b.jobs ?? []).find((x) => x.id === atsId);
      if (b.httpError) missing = b.httpError; else if (!j) missing = 'HTTP 404';
      else { title = j.title; location = [j.location, ...(j.secondaryLocations ?? []).map((l) => l.location)].filter(Boolean).join('; '); html = j.descriptionHtml ?? ''; }
    } else if (ats === 'jobsacuk') missing = `open https://www.jobs.ac.uk/job/${atsId} and use the Site job snippet`;
    else missing = 'open the job page and follow its Apply link';
    if (missing) { out.push({ url, missing }); continue; }
    const description = toText(html);
    // The browser tool cuts any string longer than ~1500 characters, so the text comes back in parts.
    out.push({ url, title: clean(title), location: clean(location), descriptionParts: description.match(/[\s\S]{1,1000}/g) ?? [] });
    await sleep(1500 + Math.random() * 1500);
  }
  return out;
})();
```

Never save a job that came back `missing` or with empty `descriptionParts`. If the cards snippet returns an
`error`, or no cards for `software engineer`, the site changed: stop and say in `stopped` that the Sponsored
Jobs UK snippets need updating.
