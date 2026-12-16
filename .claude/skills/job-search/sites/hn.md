# Hacker News

The monthly "Ask HN: Who is hiring?" thread on Hacker News: every top-level comment is one company's post,
mostly US startups, with some in Europe and Canada and many remote. Posts are free text, usually opening with a
line like `Company | Role | Location | REMOTE/ONSITE | VISA`, and one post often lists several roles. Read
through Algolia's public HN API, no sign-in. One agent and one tab on `https://hn.algolia.com/`, for all its
countries at once.

1. **Search.** Navigate your tab to `https://hn.algolia.com/` and run the **HN cards** snippet once for all your
   countries:
   - `words`: the distinctive words of the profile titles plus the main skills, as whole words (`AI`, `LLM`,
     `Backend`, `Python`, `Django`). Leave out words every post has (`Engineer`, `Developer`, `Software`,
     `Senior`). A post is a card when its text has any of the words.
   - `places`: for each of your countries, its English name, other names people write (`UK`, `United Kingdom`,
     `England`; `USA`, `US`), and its 3–6 main tech cities (`Berlin`, `Munich`, `Hamburg`...). Don't use
     two-letter codes that mean something else (`CA` is also California, `DE` is also Delaware).
   - `anywhere = true` also keeps posts whose first line says remote worldwide / anywhere / global.
   - `months = 1` (the latest thread); `2` when the latest thread started less than 7 days ago (the snippet
     returns `threads[].started`), to add last month's thread. Ignore "posted within": the thread is monthly.
     A company that posted in both months comes back once, from the newest post.
   - If `next` is true, run it again with `from = 30`, `60`...
   Each card has `id`, `posted`, `company`, `head` (the post's first line), `where` (`head`: a place is in the
   first line; `anywhere`: remote worldwide; `text`: a place is only further down), `places`, `remote`,
   `onsite`, `visa` (`yes` / `no` / blank, a hint from the text) and the `words` it matched.
2. **Shortlist from the cards** with the Shortlist rules (judge the roles in `head`), plus:
   - Look at `head` cards first. A `text` card is weak (the place may be an office, a customer, or a past job):
     keep it only if `head` names several roles or "multiple locations".
   - Drop posts that aren't an engineering job (sales, commission-only, market research testers) and
     contracts of a few hours a week.
   - A card whose `head` says remote limited to countries ("Remote (US/Canada)", "REMOTE (EU)") follows the
     Location fit rule. `anywhere` cards are remote from any country: count them in `looked` under the country
     `Remote (anywhere)`. Count the other cards under each country their `places` belong to.
   - `visa: 'no'` in a country where `needsVisa` is true: read it to check, and skip it if it says so.
3. **Read each shortlisted post** with the **HN job** snippet (set `ids`, at most 3 per call). The post is the
   whole description. When it lists several roles, pick the one that fits the CV best; when none fits, skip it.
   Apply the Fit rules to the post text, and the Location rule to the role's place.
4. **Save each fit** as Saving a job says, with:
   - `url`: `https://news.ycombinator.com/item?id=<id>` (build it from the `id`; the snippet can't return it).
   - `title`: the role you picked, as the post words it (e.g. `ML Engineer, Cloud Platform`), not the whole
     first line.
   - `company`: the snippet's `company` without tags like `(YC S22)` or `(Series B)`.
   - `location`: the role's place from the post in your country (e.g. `Berlin, Germany`), or `Remote
     (worldwide)`.
   - In the note, add `Apply: <the apply or careers link from the post>` when the post has one: HN posts
     point there.

**Limits.** The cards snippet downloads each thread once (about 430 KB): run it once per run, plus once per
extra page. Read about 15 posts per run. The HN job snippet pauses 1.5–3 seconds between posts; wait a few
seconds between snippet calls. Don't open news.ycombinator.com pages (its robots.txt asks for 30 s between
requests); everything comes from the API.

HN cards (the latest "Who is hiring?" thread(s); set `words`, `places`, `anywhere`, `months`, `from`; runs on
hn.algolia.com):

```js
await (async () => {
  const words = ['Python', 'Backend', 'AI', 'LLM'];
  const places = ['Netherlands', 'Amsterdam', 'Rotterdam', 'Germany', 'Berlin', 'Munich', 'Hamburg'];
  const anywhere = true, months = 1, from = 0;
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Whole words only, so "AI" doesn't match "maintain" and "Java" doesn't match "JavaScript".
  const hit = (list, text) => list.filter((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${esc(w)}($|[^\\p{L}\\p{N}])`, 'iu').test(text));
  const plain = (html) => new DOMParser().parseFromString((html || '').replace(/<p>/g, '\n'), 'text/html').body.textContent;
  const res = await fetch('/api/v1/search_by_date?' + new URLSearchParams({ tags: 'story,author_whoishiring', hitsPerPage: 12 })).catch(() => null);
  if (!res || !res.ok) return { error: res ? `HTTP ${res.status}` : 'network error' };
  const threads = (await res.json()).hits.filter((h) => /^Ask HN: Who is hiring\?/i.test(h.title)).slice(0, months);
  if (!threads.length) return { error: 'no "Who is hiring?" thread found' };
  const cards = [], seen = new Set();
  let posts = 0;
  for (const t of threads) {
    const r = await fetch(`/api/v1/items/${t.objectID}`).catch(() => null);
    if (!r || !r.ok) return { error: r ? `HTTP ${r.status} on thread ${t.objectID}` : 'network error' };
    // Each top-level comment is one company's post; replies under it are ignored.
    for (const c of (await r.json()).children ?? []) {
      if (!c.text) continue;
      posts++;
      const text = plain(c.text), head = clean(text.split('\n')[0]), body = clean(text);
      const company = clean(head.split('|')[0]).slice(0, 80);
      // Many companies post every month: keep only their newest post.
      if (seen.has(company.toLowerCase())) continue;
      const matched = hit(words, body);
      if (!matched.length) continue;
      const inHead = hit(places, head), inText = hit(places, body);
      const isAnywhere = /remote[^|]{0,30}\b(world-?wide|anywhere|global(ly)?)\b|\b(world-?wide|anywhere)\b[^|]{0,20}remote/i.test(head);
      const where = inHead.length ? 'head' : isAnywhere && anywhere ? 'anywhere' : inText.length ? 'text' : '';
      if (!where) continue;
      seen.add(company.toLowerCase());
      cards.push({ id: c.id, posted: String(c.created_at).slice(0, 10), company, head: head.slice(0, 240), where, places: inHead.length ? inHead : inText,
        remote: /\bremote\b/i.test(head), onsite: /\b(on-?site|hybrid|in[- ]office)\b/i.test(head),
        visa: /\b(no|not|cannot|can't|unable to|don't|do not|won't)\b[^.\n]{0,30}\b(visa|sponsor)/i.test(body) ? 'no' : /\bvisas?\b|sponsor|relocat/i.test(body) ? 'yes' : '',
        words: matched });
    }
  }
  const rank = { head: 0, anywhere: 1, text: 2 };
  cards.sort((a, b) => rank[a.where] - rank[b.where]);
  return { threads: threads.map((t) => ({ id: t.objectID, title: t.title, started: t.created_at.slice(0, 10) })), posts, matches: cards.length,
    from, next: cards.length > from + 30, cards: cards.slice(from, from + 30) };
})();
```

HN job (up to 3 posts; set `ids`; runs on hn.algolia.com):

```js
await (async () => {
  const ids = [50722054, 50729361, 50740032];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const toText = (html) => {
    let out = '';
    const walk = (n) => {
      if (n.nodeType === 3) { out += n.nodeValue; return; }
      if (n.nodeType !== 1) return;
      if (n.nodeName === 'P') out += '\n\n';
      // HN shortens long link text with "...": keep the real address.
      if (n.nodeName === 'A' && n.textContent.endsWith('...')) { out += n.getAttribute('href'); return; }
      n.childNodes.forEach(walk);
    };
    walk(new DOMParser().parseFromString(html, 'text/html').body);
    return out.split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  };
  const out = [];
  for (const id of ids) {
    const res = await fetch(`/api/v1/items/${id}`).catch(() => null);
    if (!res || !res.ok) { out.push({ id, missing: res ? `HTTP ${res.status}` : 'network error' }); continue; }
    const c = await res.json();
    if (!c.text) { out.push({ id, missing: 'deleted' }); continue; }
    const description = toText(c.text);
    const head = clean(description.split('\n')[0]);
    out.push({ id, posted: String(c.created_at).slice(0, 10), company: clean(head.split('|')[0]).slice(0, 80), head: head.slice(0, 300),
      visa: /\b(no|not|cannot|can't|unable to|don't|do not|won't)\b[^.\n]{0,30}\b(visa|sponsor)/i.test(description) ? 'no' : /\bvisas?\b|sponsor|relocat/i.test(description) ? 'yes' : '',
      // The browser tool cuts any string longer than ~1500 characters, so the text comes back in parts.
      descriptionParts: description.match(/[\s\S]{1,1000}/g) ?? [] });
    await sleep(1500 + Math.random() * 1500);
  }
  return out;
})();
```

Never save a post that came back `missing` or with empty `descriptionParts`. If the cards snippet returns an
`error`, or `posts` is 0, the API or the thread changed: stop and say in `stopped` that the Hacker News snippets
need updating.
