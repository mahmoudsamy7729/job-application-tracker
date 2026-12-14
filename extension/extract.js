// Reads a job posting from a page. Pure: takes a Document and a Location, returns strings ('' when unknown).
// Classic script: injected into the page by the popup, and required by Node tests.
// Only function declarations at the top level: the popup injects this file again each time it opens.

// Google Careers: '' when loc is not on it, else 'job' (one posting open) or 'results' (a list of cards).
function googleCareersPage(loc) {
  const host = (loc.hostname || '').toLowerCase();
  const path = loc.pathname || '';
  if ((host !== 'www.google.com' && host !== 'google.com') || !path.startsWith('/about/careers/applications/jobs/results')) return '';
  return /\/jobs\/results\/\d+/.test(path) ? 'job' : 'results';
}

// Google writes Material icon names as text: "corporate_fare" marks the company, "place" the location.
function googleIconText(root, name) {
  const icon = Array.from(root.querySelectorAll('i')).find((i) => i.textContent.trim() === name);
  if (!icon || !icon.parentElement) return '';
  return icon.parentElement.textContent.replace(name, '').replace(/\s+/g, ' ').replace(/\s+;/g, ';').trim();
}

// A Google Careers job link without the search filters, so the same job is always the same URL.
function googleJobUrl(href) {
  const u = new URL(href);
  return u.origin + u.pathname;
}

// The job cards on a Google Careers results page; [] anywhere else.
function listJobs(doc, loc) {
  if (googleCareersPage(loc) !== 'results') return [];
  const jobs = [];
  const seen = new Set();
  for (const a of doc.querySelectorAll('a[href*="jobs/results/"]')) {
    const href = new URL(a.getAttribute('href'), doc.baseURI);
    if (googleCareersPage(href) !== 'job') continue;
    const url = googleJobUrl(href.href);
    if (seen.has(url)) continue;
    let card = a.closest('li') || a;
    while (!card.querySelector('h3') && card.parentElement) card = card.parentElement;
    const h3 = card.querySelector('h3');
    const title = (h3 ? h3.textContent : (a.getAttribute('aria-label') || '').replace(/^Learn more about /, ''))
      .replace(/\s+/g, ' ').trim();
    if (!title) continue;
    seen.add(url);
    jobs.push({ title, company: googleIconText(card, 'corporate_fare'), location: googleIconText(card, 'place'), url, source: 'google' });
  }
  return jobs;
}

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
    // Older layout, still served to some accounts: exact class names.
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

    // Current layout (2026): scrambled class names, no h1, no JSON-LD. Read it by structure instead.
    // Tab title: "(3) Job title | Company | LinkedIn".
    const parts = clean(doc.title).replace(/^\(\d+\)\s*/, '').split(' | ');
    if (parts.length >= 3 && parts[parts.length - 1] === 'LinkedIn') {
      job.title = job.title || parts.slice(0, -2).join(' | ');
      job.company = job.company || parts[parts.length - 2];
    }

    const about = Array.from(doc.querySelectorAll('h2')).find((h) => clean(h.textContent) === 'About the job');
    if (about) {
      // Description: the smallest block around the heading that has more than the heading in it.
      let section = about;
      while (section.parentElement && clean(section.textContent).length < 60) section = section.parentElement;
      if (!job.description) {
        job.description = toText(section)
          .replace(/^About the job\s*/, '')
          .split('\n').filter((l) => !/^…\s*(more|see more)$/i.test(l.trim())).join('\n').trim();
      }

      // Top card: the first "Place · posted … · applicants" line above "About the job";
      // the line above it is the job title, and the one above that the company.
      for (let pane = section.parentElement; pane; pane = pane.parentElement) {
        const head = toText(pane).split('About the job')[0];
        const lines = head.split('\n').map((l) => l.trim()).filter(Boolean);
        const i = lines.findIndex((l) => l.includes(' · '));
        if (i >= 1) {
          job.location = job.location || clean(lines[i].split(' · ')[0]);
          job.title = job.title || lines[i - 1];
          job.company = job.company || (i >= 2 ? lines[i - 2] : '');
          break;
        }
      }
    }
  }

  if (googleCareersPage(loc) === 'job') {
    // No JSON-LD and scrambled class names. The open posting is the block that holds both
    // its "Minimum qualifications" / "About the job" headings and an h2 (the job title).
    job.source = 'google';
    job.url = googleJobUrl(loc.href);
    const heading = Array.from(doc.querySelectorAll('h3'))
      .find((h) => /^(Minimum qualifications|About the job)/.test(clean(h.textContent)));
    let pane = heading;
    while (pane && !pane.querySelector('h2')) pane = pane.parentElement;
    if (pane) {
      job.title = clean(pane.querySelector('h2').textContent);
      job.company = googleIconText(pane, 'corporate_fare');
      job.location = googleIconText(pane, 'place');
      const all = toText(pane);
      const start = all.search(/Minimum qualifications|Preferred qualifications|About the job/);
      const end = all.indexOf('Information collected and processed');
      job.description = all.slice(Math.max(start, 0), end < 0 ? undefined : end).trim();
    }
    job.title = job.title || clean(doc.title).replace(/\s+—\s+Google Careers$/, '');
    job.company = job.company || 'Google';
  }

  job.title = job.title || text('h1') || meta('og:title');
  job.company = job.company || meta('og:site_name');
  job.description = job.description.slice(0, MAX_DESCRIPTION);
  return job;
}

if (typeof module !== 'undefined') module.exports = { extractJob, listJobs };
