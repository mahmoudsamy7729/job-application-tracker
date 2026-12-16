# Google Careers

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
