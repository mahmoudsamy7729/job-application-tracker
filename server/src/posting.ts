// Reading job postings cheaply: short hints from the text, and the text without boilerplate.
// The hints are found with patterns, so they can be wrong: they decide what to read, not what to save.

const LANGUAGES: Record<string, string> = {
  German: 'german|deutsch', Dutch: 'dutch|nederlands', French: 'french|francais', Spanish: 'spanish|espanol',
  Italian: 'italian|italiano', Polish: 'polish|polski', Swedish: 'swedish|svenska', Danish: 'danish|dansk',
  Norwegian: 'norwegian|norsk', Finnish: 'finnish|suomi', Portuguese: 'portuguese', Estonian: 'estonian|eesti',
  Japanese: 'japanese', Arabic: 'arabic',
};
const LEVEL = String.raw`fluent|fluency|native|business[- ]level|business fluent|proficien\w*|excellent|very good|good|strong|`
  + String.raw`working knowledge|c1|c2|b2|verhandlungssicher|fließend|flie(?:ss|ß)end|sehr gute?|gute?|vloeiend|uitstekende?`;
const NEEDED = String.raw`c1|c2|b2|fluent|fluency|required|mandatory|a must|must|native|essential|verhandlungssicher|fließend|vloeiend|vereist`;
const OPTIONAL = /\b(?:plus|nice|advantage|asset|bonus|preferred|desirable|beneficial|wünschenswert|von vorteil|pré)/i;

const NO_VISA = new RegExp([
  String.raw`\b(?:not|unable to|cannot|can't|can not|won't|will not|do not|don't|does not|doesn't)\b[^.\n]{0,25}\bsponsor\w*`,
  String.raw`\bno (?:visa |work permit |immigration )?sponsorship`,
  String.raw`\bsponsorship\b[^.\n]{0,25}\b(?:not|unavailable|cannot|can't)\b`,
  String.raw`without (?:visa |work permit )?sponsorship`,
  String.raw`must (?:already )?(?:have|hold|possess|be)[^.\n]{0,30}\b(?:right to work|work permit|authori[sz]ed to work|eligible to work|work authori[sz]ation|residen\w+)`,
  String.raw`(?:eu|eea) (?:citizens?|passport|nationals?)(?: holders?)? only`, String.raw`stamp 4`,
  String.raw`(?:permanent residents?|citizens?) only`, String.raw`security clearance`,
].join('|'), 'i');
const VISA = new RegExp([
  String.raw`visa (?:sponsorship|support|assistance)(?:(?!\bnot\b)[^.\n]){0,20}\b(?:available|provided|offered|possible|included)`,
  String.raw`\b(?:we|can|will|do)\s+(?:\w+\s+){0,2}sponsor\w*`, String.raw`relocation (?:support|package|assistance|bonus|budget)`,
  String.raw`kennismigrant|highly skilled migrant|blue card|blaue karte|visa (?:assistance|support)`,
].join('|'), 'i');
const YEARS = /(\d{1,2})\s*\+?\s*(?:(?:-|–|to|bis)\s*\d{1,2}\s*)?\+?\s*(?:years?|yrs|jahre?n?|jaar)\b[^.\n]{0,40}?(?:experience|erfahrung|ervaring|berufserfahrung)/gi;

const WORDS: Record<string, string[]> = {
  English: ['and', 'the', 'we', 'for', 'with', 'you', 'our', 'to'],
  German: ['und', 'der', 'die', 'wir', 'für', 'mit', 'sie', 'das', 'ist', 'bei'],
  Dutch: ['en', 'het', 'wij', 'voor', 'je', 'van', 'een', 'bij', 'ons', 'zijn'],
  French: ['et', 'les', 'des', 'pour', 'nous', 'vous', 'une', 'avec'],
};

const clip = (s: string, n = 40) => (s.length > n ? s.slice(0, n - 1) + '…' : s).replace(/\s+/g, ' ').trim();

/** The language most of the text is written in, from common small words; '' when too short to tell. */
export function writtenIn(text: string) {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  if (words.length < 40) return '';
  const counts = Object.entries(WORDS).map(([lang, list]) => [lang, words.filter(w => list.includes(w)).length] as const);
  return counts.sort((a, b) => b[1] - a[1])[0]![0];
}

/**
 * Short hints for deciding whether a posting is worth reading: visa wording, required languages, the language the
 * posting is written in, and the most years of experience it asks. '' when the text says none of these.
 */
export function signals(text: string) {
  if (!text.trim()) return 'no text';
  const out: string[] = [];
  const noVisa = text.match(NO_VISA);
  const visa = text.match(VISA);
  if (noVisa) out.push(`no-visa "${clip(noVisa[0])}"`);
  else if (visa) out.push(`visa+ "${clip(visa[0])}"`);
  for (const [lang, names] of Object.entries(LANGUAGES)) {
    const re = new RegExp(String.raw`(?:\b(?:${LEVEL})\W+(?:[\p{L}-]+\W+){0,3}(?:${names})\b|\b(?:${names})\W+(?:[\p{L}-]+\W+){0,3}(?:${NEEDED})\b)`, 'iu');
    const m = re.exec(text);
    if (!m) continue;
    const after = text.slice(m.index, m.index + m[0].length + 40);
    out.push(OPTIONAL.test(after) ? `${lang} (plus)` : lang);
  }
  const written = writtenIn(text);
  if (written && written !== 'English') out.push(`written in ${written}`);
  const years = [...text.matchAll(YEARS)].map(m => Number(m[1])).filter(n => n > 0 && n <= 15);
  if (years.length) out.push(`${Math.max(...years)}y`);
  return out.join('; ');
}

const BOILERPLATE = /equal (?:employment )?opportunit|regardless of (?:race|gender|age|religion)|reasonable accommodation|privacy (?:policy|notice|statement)|data protection|datenschutz|\bgdpr\b|recruitment agenc|unsolicited|chancengleichheit|gleichstellung/i;
export const READ_MAX = 6000;

/** The posting without blank and repeated lines or equal-opportunity and privacy boilerplate, cut at READ_MAX characters. */
export function trimPosting(text: string, max = READ_MAX) {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.replace(/[ \t ]+/g, ' ').trim();
    if (!line || seen.has(line.toLowerCase())) continue;
    if (BOILERPLATE.test(line)) {
      // A short line is all boilerplate; a long one (a whole posting on one line) loses only its boilerplate sentences.
      if (line.length <= 300) continue;
      const rest = line.split(/(?<=[.!?])\s+/).filter(sentence => !BOILERPLATE.test(sentence)).join(' ');
      if (rest) lines.push(rest);
      seen.add(line.toLowerCase());
      continue;
    }
    seen.add(line.toLowerCase());
    lines.push(line);
  }
  const all = lines.join('\n');
  if (all.length <= max) return { text: all, cut: 0 };
  let end = all.lastIndexOf('\n', max);
  if (end < max / 2) end = max; // One very long line: cut inside it.
  return { text: all.slice(0, end), cut: all.length - end };
}
