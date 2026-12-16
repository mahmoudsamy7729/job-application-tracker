# Site job snippet

Shared by Arbeitnow, Relocate.me, Workable, Arbeitsagentur, MyCareersFuture, Sponsored Jobs UK, Landing.jobs and Dice.

Site job (up to 3 jobs; set `urls`; runs in a tab on the site the jobs are on: Arbeitnow, Relocate.me, Workable,
Arbeitsagentur, Landing.jobs, Dice or jobs.ac.uk):

```js
await (async () => {
  const urls = ['https://www.arbeitnow.com/jobs/companies/otherworldly/senior-ai-engineer-berlin-27903'];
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
    return out.split('\n').map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  };
  const out = [];
  for (const url of urls) {
    if (new URL(url).hostname !== location.hostname) { out.push({ url, missing: `open ${new URL(url).hostname} in the tab first` }); continue; }
    const res = await fetch(new URL(url).pathname).catch(() => null);
    if (!res || !res.ok) { out.push({ url, missing: res ? `HTTP ${res.status}` : 'network error' }); continue; }
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    // Both sites describe the job in the page's JobPosting data (schema.org).
    const job = [...doc.querySelectorAll('script[type="application/ld+json"]')]
      .flatMap((s) => { try { const d = JSON.parse(s.textContent); return d['@graph'] ?? [d]; } catch { return []; } })
      .find((d) => d && d['@type'] === 'JobPosting');
    if (!job) { out.push({ url, missing: 'no job on this page' }); continue; }
    const name = (p) => clean(typeof p === 'string' ? p : p?.name);
    const addr = [job.jobLocation].flat()[0]?.address ?? {};
    const description = toText(job.description || '');
    out.push({
      url: url.split(/[?#]/)[0], title: clean(job.title), company: clean(job.hiringOrganization?.name),
      // Blank when the job gives no place: use the card's location then.
      location: [addr.addressLocality, addr.addressCountry].map(name).filter(Boolean).join(', '),
      remote: job.jobLocationType === 'TELECOMMUTE', remoteFrom: [job.applicantLocationRequirements ?? []].flat().map(name).filter(Boolean).join(', '),
      posted: String(job.datePosted ?? '').slice(0, 10), benefits: clean([job.jobBenefits ?? []].flat().join(', ')),
      // Relocate.me lists the relocation package (visa, flights, housing help...) on the page, outside the job data.
      relocation: [...doc.querySelectorAll('.job-package__item')].map((e) => clean(e.textContent)).filter(Boolean),
      // The browser tool cuts any string longer than ~1500 characters, so the text comes back in parts.
      descriptionParts: description.match(/[\s\S]{1,1000}/g) ?? [],
    });
    await sleep(1500 + Math.random() * 1500);
  }
  return out;
})();
```
