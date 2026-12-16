# MyCareersFuture

Singapore's government job portal (Workforce Singapore). Employers who want to hire a foreigner on an
Employment Pass must first advertise the job here for 14 days and consider locals fairly (the Fair
Consideration Framework). So many jobs here do hire foreigners, but locals come first, and many postings say
"no visa sponsorship". The site has no visa filter. Searching and reading need no account. Applying on the site
needs Singpass, which people living abroad don't have, so the user will apply on the employer's own site. One
agent and one tab. It covers Singapore (SG) only.

1. **Search.** Navigate your tab to `https://www.mycareersfuture.gov.sg/`. For each keyword, run the
   **MyCareersFuture cards** snippet with `search` = the keyword, `days` = posted within in days (today 1,
   this week 7, this month 30), and `page = 0`. It asks the site's own API, newest first, and returns up to 50
   cards from within `days` (url, title, company, recruiter, area, posted, level, type, salary, locals). Read
   the next page (`page = 1, 2`) only while `next` is true. Matching is loose ("Backend Engineer" also finds
   "Python Developer"), so the shortlist does the real matching on titles.
2. **Shortlist from the cards** with the Shortlist rules, plus:
   - Drop cards with `locals` set when Singapore has `needsVisa: true`. Those jobs use government schemes
     (e.g. Career Conversion Programme) that are for Singapore citizens and PRs only.
   - Drop `overseas` cards.
   - Drop the level `Senior Management`, and `Middle Management` / `Manager` when `yearsExperience` is under 5.
   - When the same company posts the same title twice with different salary bands (TikTok does), keep the one
     whose band fits the user's level.
   - Recruiter postings (company like Recruit Express, Adecco, or a `recruiter` set) are fine when the
     description names the kind of employer. Drop them when nothing about the employer is known.
3. **Read each shortlisted job** with the **MyCareersFuture job** snippet (set `urls` to the cards' `url`, at
   most 3 per call). It reads the job from the API, so the tab doesn't move.
   - Judge experience by `minYears` and the text.
   - When Singapore has `needsVisa: true`, the Visa fit rule applies to the text: "do not require
     sponsorship", "authorized to work in Singapore", "Singaporeans only", "Singapore Citizens / PR" all mean
     skip.
   - A job with `locals` set is skipped the same way.
   - A monthly salary far below the user's level is a soft "watch out": EP holders must meet a minimum salary.
4. **Save each fit** as Saving a job says:
   - `url` exactly as the snippet returns it.
   - `location` = `Singapore`, plus the card's `area` when it is a region (e.g. `Central, Singapore`).
   - In the note, add: "Apply on the employer's site: applying on MyCareersFuture needs Singpass."
   - Add "Re-advertised" when `firstPosted` is earlier than `posted`.

**Limits.** At most 3 search pages per keyword and about 15 jobs read in total. The job snippet already pauses
1.5–3 seconds between jobs; wait a few seconds between snippet calls. The API now and then answers 504: both
snippets retry by themselves.

MyCareersFuture cards (one search page; set `search`, `days`, `page`; runs on www.mycareersfuture.gov.sg):

```js
await (async () => {
  const search = 'AI Engineer', days = 7, page = 0;
  const limit = 50;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  // The API sometimes answers 502/504 or 429: try up to 4 times, waiting 2, 4 and 8 seconds.
  let res, why = '';
  for (let t = 0; t < 4; t++) {
    if (t) await sleep(2000 * 2 ** (t - 1));
    res = await fetch(`https://api.mycareersfuture.gov.sg/v2/search?limit=${limit}&page=${page}`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ search, sortBy: ['new_posting_date'] }) }).catch(() => null);
    if (res?.ok) break;
    why = res ? `HTTP ${res.status}` : 'network error';
    if (res && res.status < 500 && res.status !== 429) break;
  }
  if (!res?.ok) return { error: why };
  const j = await res.json();
  const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const all = (j.results ?? []).map((x) => {
    const m = x.metadata ?? {};
    return {
      url: (m.jobDetailsUrl ?? '').split(/[?#]/)[0], title: clean(x.title),
      // A recruiter posting for a client names the client in hiringCompany, unless it hides it.
      company: (!m.isHideHiringEmployerName && clean(x.hiringCompany?.name)) || clean(x.postedCompany?.name),
      recruiter: m.isPostedOnBehalf ? clean(x.postedCompany?.name) : '',
      overseas: !!x.address?.isOverseas,
      area: [...new Set((x.address?.districts ?? []).map((d) => d.region).filter(Boolean))].join(', '),
      posted: m.newPostingDate ?? '', level: (x.positionLevels ?? []).map((p) => p.position).join(', '),
      type: (x.employmentTypes ?? []).map((e) => e.employmentType).join(', '),
      salary: x.salary && !m.isHideSalary ? `${x.salary.minimum}-${x.salary.maximum} SGD ${x.salary.type?.salaryType ?? ''}`.trim() : '',
      // Government schemes such as the Career Conversion Programme are for Singapore citizens and PRs only.
      locals: (x.schemes ?? []).map((s) => s.scheme?.scheme).filter(Boolean).join(', '),
    };
  });
  // Newest first, so the page ends once cards are older than `days`.
  const cards = all.filter((c) => c.url && c.posted >= since);
  return { total: j.total ?? 0, page, next: cards.length === all.length && (page + 1) * limit < (j.total ?? 0), cards };
})();
```

MyCareersFuture job (up to 3 jobs; set `urls`; runs on www.mycareersfuture.gov.sg):

```js
await (async () => {
  const urls = ['https://www.mycareersfuture.gov.sg/job/information-technology/backend-engineer-h2-games-688958e4241ba0a6998ee25195d530bb'];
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
  // The API sometimes answers 502/504 or 429: try up to 3 times, waiting 2 and 4 seconds.
  const get = async (url) => {
    let why = '';
    for (let t = 0; t < 3; t++) {
      if (t) await sleep(2000 * t);
      const res = await fetch(url).catch(() => null);
      if (res?.ok) return { job: await res.json() };
      why = res ? `HTTP ${res.status}` : 'network error';
      if (res && res.status < 500 && res.status !== 429) break;
    }
    return { why };
  };
  const out = [];
  for (const url of urls) {
    // The job's id is the 32 hex characters at the end of its URL.
    const id = url.split(/[?#]/)[0].match(/([0-9a-f]{32})\/?$/)?.[1];
    if (!id) { out.push({ url, missing: 'no job id in this URL' }); continue; }
    const { job, why } = await get(`https://api.mycareersfuture.gov.sg/v2/jobs/${id}`);
    if (!job) { out.push({ url, missing: why === 'HTTP 404' ? 'job removed' : why }); continue; }
    const m = job.metadata ?? {};
    const description = toText(job.description || '');
    out.push({
      url: (m.jobDetailsUrl || url).split(/[?#]/)[0], title: clean(job.title),
      company: (!m.isHideHiringEmployerName && clean(job.hiringCompany?.name)) || clean(job.postedCompany?.name),
      recruiter: m.isPostedOnBehalf ? clean(job.postedCompany?.name) : '',
      location: job.address?.isOverseas ? clean(`${job.address.overseasCountry ?? ''} (overseas)`) : 'Singapore',
      // "Open", or "Re-open" for a job advertised again; "Closed" once filled.
      status: job.status?.jobStatus ?? '', posted: m.newPostingDate ?? '', firstPosted: m.originalPostingDate ?? '', expires: m.expiryDate ?? '',
      minYears: job.minimumYearsExperience ?? null, level: (job.positionLevels ?? []).map((p) => p.position).join(', '),
      type: (job.employmentTypes ?? []).map((e) => e.employmentType).join(', '),
      salary: job.salary && !m.isHideSalary ? `${job.salary.minimum}-${job.salary.maximum} SGD ${job.salary.type?.salaryType ?? ''}`.trim() : '',
      // Government schemes such as the Career Conversion Programme are for Singapore citizens and PRs only.
      locals: (job.schemes ?? []).map((s) => s.scheme?.scheme).filter(Boolean).join(', '),
      skills: (job.skills ?? []).map((s) => s.skill).slice(0, 20).join(', '),
      // The browser tool cuts any string longer than ~1500 characters, so the text comes back in parts.
      descriptionParts: description.match(/[\s\S]{1,1000}/g) ?? [],
    });
    await sleep(1500 + Math.random() * 1500);
  }
  return out;
})();
```

Never save a job that came back `missing`, with empty `descriptionParts`, or with a `status` that is neither
`Open` nor `Re-open`. If the cards snippet returns an `error` after its retries, or no cards for a keyword the
site's own search box finds jobs for, stop and say so in `stopped`: the API is down or MyCareersFuture
changed, and the snippets need updating.
