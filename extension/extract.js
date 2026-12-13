// Reads a job posting from a page. Pure: takes a Document and a Location, returns strings ('' when unknown).
// Classic script: injected into the page by the popup, and required by Node tests.
function extractJob(doc, loc) {
  const MAX_DESCRIPTION = 20000;
  const BLOCK = /^(P|DIV|LI|UL|OL|BR|H[1-6]|TR|SECTION|ARTICLE|HEADER|FOOTER|TABLE)$/;

  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

  function toText(root) {
    let out = '';
    const walk = (node) => {
      if (node.nodeType === 3) { out += node.nodeValue; return; }
      if (node.nodeType !== 1 && node.nodeType !== 11) return;
      const tag = node.nodeName;
      if (tag === 'SCRIPT' || tag === 'STYLE') return;
      const block = BLOCK.test(tag);
      if (block) out += '\n';
      if (tag === 'LI') out += '• ';
      for (const child of node.childNodes) walk(child);
      if (block) out += '\n';
    };
    walk(root);
    return out
      .split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').trim()).join('\n')
      .replace(/\n{3,}/g, '\n\n').trim();
  }

  function htmlToText(html) {
    const t = doc.createElement('template');
    t.innerHTML = html;
    return toText(t.content);
  }

  const text = (sel) => {
    const el = doc.querySelector(sel);
    return el ? clean(el.textContent) : '';
  };
  const meta = (prop) => {
    const el = doc.querySelector(`meta[property="${prop}"], meta[name="${prop}"]`);
    return el ? clean(el.getAttribute('content')) : '';
  };

  function findPosting() {
    const isPosting = (n) => n && typeof n === 'object' &&
      [].concat(n['@type'] || []).some((t) => String(t).toLowerCase() === 'jobposting');
    const search = (n) => {
      if (!n || typeof n !== 'object') return null;
      if (Array.isArray(n)) { for (const x of n) { const r = search(x); if (r) return r; } return null; }
      if (isPosting(n)) return n;
      return search(n['@graph']);
    };
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const found = search(JSON.parse(s.textContent));
        if (found) return found;
      } catch (_) { /* broken JSON-LD: ignore */ }
    }
    return null;
  }

  function postingLocation(p) {
    const place = [].concat(p.jobLocation || [])[0];
    const a = place && place.address;
    if (!a) return '';
    if (typeof a === 'string') return clean(a);
    const country = typeof a.addressCountry === 'object' ? a.addressCountry.name : a.addressCountry;
    return [a.addressLocality, a.addressRegion !== a.addressLocality ? a.addressRegion : '', country]
      .filter(Boolean).map(clean).join(', ');
  }

  const host = (loc.hostname || '').toLowerCase();
  const isLinkedIn = host === 'linkedin.com' || host.endsWith('.linkedin.com');
  const job = { title: '', company: '', location: '', description: '', url: loc.href, source: isLinkedIn ? 'linkedin' : host };

  const p = findPosting();
  if (p) {
    job.title = clean(p.title);
    const org = p.hiringOrganization;
    job.company = clean(typeof org === 'string' ? org : org && org.name);
    job.location = postingLocation(p);
    job.description = p.description ? htmlToText(String(p.description)) : '';
  }

  if (isLinkedIn) {
    job.title = job.title || text('.job-details-jobs-unified-top-card__job-title') || text('.jobs-unified-top-card__job-title');
    job.company = job.company || text('.job-details-jobs-unified-top-card__company-name') || text('.jobs-unified-top-card__company-name');
    if (!job.location) {
      const line = text('.job-details-jobs-unified-top-card__primary-description-container') ||
        text('.job-details-jobs-unified-top-card__tertiary-description-container');
      job.location = clean(line.split('·')[0]);
    }
    if (!job.description) {
      const el = doc.querySelector('#job-details') || doc.querySelector('.jobs-description__content');
      if (el) job.description = toText(el).replace(/^About the job\s*/i, '');
    }
  }

  job.title = job.title || text('h1') || meta('og:title');
  job.company = job.company || meta('og:site_name');
  job.description = job.description.slice(0, MAX_DESCRIPTION);
  return job;
}

if (typeof module !== 'undefined') module.exports = { extractJob };
