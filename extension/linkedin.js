// Reading LinkedIn's signed-in job search, for the collector (collector.js). Injected into the collector's own
// tab with chrome.scripting; the plain readers are also loaded by the Node tests. Ported from the snippets in
// .claude/skills/job-search/sites/linkedin.md.

const CARD_SELECTOR = 'div[role="button"][componentkey^="job-card-component-ref-"]';
const BLOCK_PATH = /\/(checkpoint|authwall|login|uas)\b/;
const BLOCK_TEXT = /unusual activity|security verification|let's do a quick security check/i;
const HEADER_NOISE = /^(Apply|Save|Easy Apply|Share|Show more options|Show match details)$|^Your profile/i;
const PANE_END = /^(Benefits found in job post|Set alert for similar jobs|See more jobs like this)/;

/** The element's visible lines: innerText in the browser; text nodes where there is no layout (jsdom). */
function textLines(el) {
  let raw = el.innerText;
  if (typeof raw !== 'string') {
    const parts = [];
    const walker = el.ownerDocument.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) parts.push(n.nodeValue);
    raw = parts.join('\n');
  }
  // LinkedIn double-escapes ampersands in some names ("Acme &amp; Co").
  return raw.replace(/&amp;/g, '&').split('\n').map((s) => s.trim()).filter(Boolean);
}

/** Where LinkedIn put up a login wall, checkpoint or security check (the path or the text found), else null. */
function isBlocked(doc, loc) {
  const path = (loc && loc.pathname) || '';
  if (BLOCK_PATH.test(path)) return path;
  const found = ((doc.body && doc.body.textContent) || '').slice(0, 3000).match(BLOCK_TEXT);
  return found ? found[0] : null;
}

/** The lines of a card without its hidden "<title> (Verified job)" label line. */
function cardLines(el) {
  let lines = textLines(el);
  if (lines.length > 2 && lines[0].includes(lines[1])) lines = lines.slice(1);
  return lines;
}

/** The job cards on a results page as rendered now (no scrolling). */
function readCards(doc) {
  const cards = new Map();
  for (const el of doc.querySelectorAll(CARD_SELECTOR)) {
    const lines = cardLines(el);
    if (lines.length < 3) continue;
    const id = el.getAttribute('componentkey').replace('job-card-component-ref-', '');
    cards.set(id, {
      id, title: lines[0], company: lines[1], location: lines[2],
      posted: lines.find((l) => /\bago$/.test(l) && !/^Posted/.test(l)) || '',
      notes: lines.slice(3).filter((l) => /Easy Apply|Promoted|Viewed|Applied|applicants?|connection/i.test(l)).join(', '),
    });
  }
  return [...cards.values()];
}

/** The open job pane: its header lines and whole description, or why it can't be read for this card. */
function readJobPane(doc, id, title) {
  const heading = [...doc.querySelectorAll('h2, h3')].find((e) => /^About the job$/i.test(e.textContent.trim()));
  if (!heading) return { id, missing: 'job pane did not load' };
  let section = heading.parentElement;
  while (section && textLines(section).join('\n').length < 300) section = section.parentElement;
  if (!section) return { id, missing: 'job pane did not load' };
  const before = (el) => {
    const lines = textLines(el);
    const at = lines.findIndex((l) => /^About the job$/i.test(l));
    return at < 0 ? lines : lines.slice(0, at);
  };
  let pane = section;
  while (pane.parentElement && !before(pane).some((l) => /\bApply\b|\bSave\b/.test(l))) pane = pane.parentElement;
  const header = before(pane).filter((l) => !HEADER_NOISE.test(l)).slice(0, 6);
  if (!header.some((l) => l.includes(title))) return { id, missing: 'job pane shows another job' };
  const lines = [];
  for (const line of textLines(section)) {
    if (PANE_END.test(line)) break;
    if (/^About the job$/i.test(line) || /^…?\s*more$/i.test(line)) continue;
    lines.push(line);
  }
  return { id, header, description: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() };
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** In the tab: waits for the cards, scrolls the list so every card renders, and returns them all. */
async function collectCardsInPage() {
  for (let t = 0; t < 20 && !document.querySelector(CARD_SELECTOR); t++) {
    if (isBlocked(document, location)) break;
    await pause(500);
  }
  const blocked = isBlocked(document, location);
  if (blocked) return { blocked, cards: [] };
  const first = document.querySelector(CARD_SELECTOR);
  if (!first) return { cards: [] };
  const cards = new Map();
  const grab = () => readCards(document).forEach((c) => cards.set(c.id, c));
  let box = first;
  while (box && !(box.scrollHeight > box.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  for (let i = 0; i < 14; i++) {
    grab();
    if (box) box.scrollTop += 450;
    await pause(700);
  }
  grab();
  return { cards: [...cards.values()] };
}

/** In the tab: clicks the card, waits for its job pane (up to 12 s), expands it and reads it. */
async function openJobInPage(id) {
  const blocked = isBlocked(document, location);
  if (blocked) return { id, blocked };
  const card = document.querySelector(`div[role="button"][componentkey="job-card-component-ref-${id}"]`);
  if (!card) return { id, missing: 'not on this results page' };
  const title = cardLines(card)[0];
  card.scrollIntoView({ block: 'center' });
  await pause(600);
  card.click();
  let heading;
  for (let t = 0; t < 24 && !heading; t++) {
    await pause(500);
    const now = isBlocked(document, location);
    if (now) return { id, blocked: now };
    if (new URLSearchParams(location.search).get('currentJobId') !== id) continue; // the pane lags behind the click
    heading = [...document.querySelectorAll('h2, h3')].find((e) => /^About the job$/i.test(e.innerText.trim()));
  }
  if (!heading) return { id, missing: 'job pane did not load' };
  let section = heading.parentElement;
  while (section && section.innerText.length < 300) section = section.parentElement;
  const more = section && [...section.querySelectorAll('button')].find((b) => /more$/i.test(b.innerText.trim()));
  if (more) {
    more.click();
    await pause(500);
  }
  return readJobPane(document, id, title);
}

if (typeof module !== 'undefined') module.exports = { readCards, readJobPane, isBlocked, textLines };
