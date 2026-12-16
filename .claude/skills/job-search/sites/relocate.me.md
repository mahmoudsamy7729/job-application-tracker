# Relocate.me

Tech jobs from companies that help with relocation (visa, flights, housing). The free board is small (about 20
jobs across all countries); the rest needs a paid account, which you never sign up for. Read only the public
job list and job pages: its `/api/` and `/mcp` paths need an account. One agent and one tab.

1. **List.** Navigate your tab to `https://relocate.me/international-jobs` and run the **Relocate.me list**
   snippet with `countries` = the target countries' English names in lowercase, spaces as `-` (e.g.
   `netherlands`, `united-kingdom`). It returns every free job in those countries plus remote ones (url,
   country, city, company, slug, updated).
2. **Shortlist** from the slugs (they hold the job title) with the Shortlist rules. Drop ads that aren't one
   job (e.g. a paid list of jobs from another site).
3. **Read each shortlisted job** with the **Site job** snippet (it is in `site-job.md` next to this file; set `urls`, at
   most 3 per call).
   `relocation` lists the help on offer; "Visa services" counts as sponsorship. `missing` with `HTTP 404`
   means the job was taken down.
4. **Save each fit** as Saving a job says, with `url` exactly as returned. Add the relocation help to the
   note: `Relocation: <relocation list>`.

**Limits.** Every free job in the target countries is fine (there are few). The Site job snippet pauses 1.5–3
seconds between jobs; wait a few seconds between snippet calls.

Relocate.me list (all free jobs in `countries`, plus remote ones; runs on relocate.me):

```js
await (async () => {
  const countries = ['netherlands', 'germany', 'ireland', 'canada', 'estonia'];
  const res = await fetch('/sitemap-jobs.xml').catch(() => null);
  if (!res || !res.ok) return { error: res ? `HTTP ${res.status}` : 'network error' };
  const xml = new DOMParser().parseFromString(await res.text(), 'application/xml');
  const all = [...xml.getElementsByTagName('url')].map((u) => ({
    url: u.getElementsByTagName('loc')[0]?.textContent.trim() ?? '', updated: u.getElementsByTagName('lastmod')[0]?.textContent.trim() ?? '' }));
  const jobs = all.map((j) => {
    const [country, city, company, slug] = new URL(j.url).pathname.split('/').filter(Boolean);
    return { ...j, country, city, company, slug };
  }).filter((j) => j.slug && (countries.includes(j.country) || j.country === 'remote'));
  return { onBoard: all.length, jobs };
})();
```

If the list snippet returns an `error`, stop and say so in `stopped`.
