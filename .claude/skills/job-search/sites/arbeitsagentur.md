# Arbeitsagentur

The German Federal Employment Agency's job search (Jobsuche, the source behind Make it in Germany): the
biggest job list for Germany, Germany only. Most postings are in German, even under English titles, and it has
no visa filter, so for a user without German expect only a few English jobs a week. One agent and one tab,
on `https://www.arbeitsagentur.de/jobsuche/` the whole time (the snippets only work from that site).

1. **Search.** Navigate your tab to `https://www.arbeitsagentur.de/jobsuche/` and run the **Arbeitsagentur
   cards** snippet for each keyword, with `days` = 1 / 7 / 30 for today / this week / this month. Use one or two
   short words per title (`Software Engineer`, `Backend`, `Python`, `AI Engineer`), not the whole title: the
   search matches titles, occupations and skills, and long titles find little. English words work; German ones
   (`Softwareentwickler`, `Entwickler`) find more, but those jobs are in German, so use them only when German is
   in `profile.languages`. It returns up to 50 cards per page (url, title, company, location, posted,
   `englishTag`), best matches first, without staffing agencies and private recruiters; read page 2 only when
   page 1 gave fewer than 3 possible fits. When German isn't in `profile.languages`, also run it once with
   `was` = `m/f/d` and once with `f/m/d`: that lists the postings tagged in English, of every field (about 170
   each a week), where most English tech jobs turn up.
2. **Shortlist from the cards** with the Shortlist rules, plus: when German isn't in `profile.languages`, drop
   cards with German titles (`Entwickler`, `Softwareentwickler:in`, `Mitarbeiter`, `Werkstudent`...) and keep
   English titles; if more than 10 are left, check them first with the **Arbeitsagentur language** snippet
   (`urls`, up to 8 per call) and open only `lang: 'en'` ones. Cards with `englishTag: true` are almost always
   in English. Drop jobs already tracked (the card's `url` is the tracked URL).
3. **Read each shortlisted job** with the **Site job** snippet (it is in `site-job.md` next to this file; set `urls`, at
   most 3 per call), run in your tab on www.arbeitsagentur.de. There is no visa tag: look in the text for
   "visa", "sponsor", "relocation", "Blue Card" / "Blaue Karte", "Umzug" (a strong keep signal in a country with
   `needsVisa: true`), and for "Deutschkenntnisse", "fließend Deutsch", "German C1" (German required). The BA
   cuts long postings at about 6000 characters, so a description can end mid-sentence: save it as it is.
   `missing` with `HTTP 410` means the job was taken down.
4. **Save each fit** as Saving a job says, with `url` exactly as returned
   (`https://www.arbeitsagentur.de/jobsuche/jobdetail/<id>`) and `location` = the snippet's `location` with `DE`
   written out (e.g. `Berlin, Germany`), or the card's first place plus `, Germany` when it is blank.

**Limits.** At most 2 cards pages per keyword, the 2 English-tag searches at most 2 pages each, and about 15
jobs read. The Site job snippet pauses 1.5–3 seconds between jobs and the language snippet 1–2 seconds; wait a
few seconds between snippet calls.

Arbeitsagentur cards (one search page; set `was`, `days`, `page`; runs on www.arbeitsagentur.de):

```js
await (async () => {
  const was = 'Software Engineer', days = 7, page = 1;
  const clean = (s) => new DOMParser().parseFromString(s || '', 'text/html').body.textContent.replace(/\s+/g, ' ').trim();
  // The BA's own search API; it answers only pages on www.arbeitsagentur.de. zeitarbeit/pav=false drop staffing agencies and recruiters.
  const res = await fetch('https://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs?' + new URLSearchParams({ was, wo: 'Deutschland',
    angebotsart: 1, veroeffentlichtseit: days, zeitarbeit: false, pav: false, page, size: 50 }), { headers: { 'X-API-Key': 'jobboerse-jobsuche' } }).catch(() => null);
  if (!res || !res.ok) return { error: res ? `HTTP ${res.status}` : 'network error (is the tab on www.arbeitsagentur.de?)' };
  const j = await res.json();
  const cards = (j.ergebnisliste ?? []).map((e) => {
    const title = clean(e.stellenangebotsTitel);
    return { url: 'https://www.arbeitsagentur.de/jobsuche/jobdetail/' + e.referenznummer, title, company: clean(e.firma),
      location: [...new Set((e.stellenlokationen ?? []).map((l) => clean(l.adresse?.ort)).filter(Boolean))].join('; '),
      posted: e.datumErsteVeroeffentlichung ?? e.veroeffentlichungszeitraum?.von ?? '',
      // English postings usually tag the title (m/f/d), (f/m/x) or "all genders"; German ones use (m/w/d).
      englishTag: /\b(?:m\/f|f\/m)\/(?:d|x|div)\b|all genders/i.test(title) };
  });
  return { total: j.maxErgebnisse ?? cards.length, page, next: page * 50 < (j.maxErgebnisse ?? 0), cards };
})();
```

Arbeitsagentur language (up to 8 jobs; set `urls`; runs on www.arbeitsagentur.de):

```js
await (async () => {
  const urls = ['https://www.arbeitsagentur.de/jobsuche/jobdetail/10001-1004156941-S'];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const words = (s, list) => (s.toLowerCase().match(/[a-zäöüß]+/g) ?? []).filter((w) => list.includes(w)).length;
  const out = [];
  for (const url of urls) {
    const res = await fetch(new URL(url).pathname).catch(() => null);
    if (!res || !res.ok) { out.push({ url, missing: res ? `HTTP ${res.status}` : 'network error' }); continue; }
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    let job = null;
    try { job = JSON.parse(doc.querySelector('#jsonld-schema-jobdetail')?.textContent ?? 'null'); } catch {}
    if (!job?.description) { out.push({ url, missing: 'no job on this page' }); continue; }
    const d = job.description;
    // Count common German and English words to tell the posting's language.
    const de = words(d, ['und', 'der', 'die', 'das', 'mit', 'für', 'wir', 'sie', 'du', 'ihre', 'deine', 'eine', 'von', 'zu', 'bei', 'auf']);
    const en = words(d, ['and', 'the', 'with', 'for', 'we', 'you', 'your', 'our', 'to', 'of', 'a']);
    out.push({ url, lang: de > en ? 'de' : 'en',
      signals: ['visa', 'sponsor', 'relocation', 'blue card', 'blaue karte', 'umzug', 'deutschkenntnisse', 'german', 'english', 'englisch'].filter((k) => d.toLowerCase().includes(k)) });
    await sleep(1000 + Math.random() * 1000);
  }
  return out;
})();
```

Never save a job that came back `missing` or with empty `descriptionParts`. If the cards snippet returns an
`error`, or no cards for `Software Engineer` this week (normally 100+), the BA changed its API: stop and say in
`stopped` that the Arbeitsagentur snippets need updating.
