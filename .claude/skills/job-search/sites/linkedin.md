# LinkedIn

LinkedIn's normal job search, read in the user's signed-in session. There is **one LinkedIn agent per
country**, all at the same time on the same account: search only the country in your prompt, in **one tab** of
your own, and slowly (see Limits): LinkedIn may block the user's account if it looks like a bot, and a block
stops every LinkedIn agent.

1. **Search.** Open your tab on the search page for your country × the first keyword (URL below). If LinkedIn shows a
   login page, a checkpoint, or a captcha, stop: set `stopped` and never try to get past it yourself.
   For each keyword, navigate your tab to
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
jobs opened per country, and about `limits.openPerRun` jobs opened per run, shared by the LinkedIn agents: open
at most the share your prompt gives you. A number the user gives in the
request ("save 20 per country this time") counts for that run only. Never go above these on your own: they keep
the run close to how a person browses. If `limits` is missing (an older server), use 2 pages, 25 per country,
80 per run, 10 saved per country, past week. Stop at once on `blocked`, a login wall, checkpoint, captcha, or an
"unusual activity" message: save nothing more, don't retry, and say in `stopped` what you got through. A block
is on the account, so the other LinkedIn agents meet it on their next page and stop too.

## LinkedIn snippets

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
