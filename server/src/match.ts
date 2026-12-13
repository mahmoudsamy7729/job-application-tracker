import type { Job } from './jobs.ts';

/** Senders that send mail on behalf of many companies: their domain says nothing about the company. */
const ATS_DOMAINS = [
  'greenhouse.io', 'lever.co', 'myworkdayjobs.com', 'workday.com', 'smartrecruiters.com', 'ashbyhq.com',
  'linkedin.com', 'icims.com', 'bamboohr.com', 'workable.com', 'teamtailor.com',
];
const COMPANY_SUFFIXES = new Set(['inc', 'llc', 'ltd', 'gmbh', 'co', 'corp', 'corporation', 'company', 'group', 'sa', 'plc']);
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu']);

function words(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function normalizeCompany(company: string): string {
  return words(company).split(' ').filter((w) => w && !COMPANY_SUFFIXES.has(w)).join(' ');
}

function parseSender(sender: string): { name: string; domain: string } {
  const email = sender.match(/<([^>]+)>/)?.[1] ?? sender.match(/[^\s<>"]+@[^\s<>"]+/)?.[0] ?? '';
  const name = sender.replace(/<[^>]*>/, '').replace(email, '').replace(/"/g, '').trim();
  const domain = email.split('@')[1]?.toLowerCase().trim() ?? '';
  return { name, domain };
}

function isAts(domain: string): boolean {
  return ATS_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}

/** The label that names the organisation: acme in jobs.acme.com, mail.acme.co.uk. */
function mainLabel(domain: string): string {
  const labels = domain.split('.').filter(Boolean);
  if (labels.length < 2) return labels[0] ?? '';
  const last = labels.at(-1)!;
  const second = labels.at(-2)!;
  if (labels.length >= 3 && last.length === 2 && SECOND_LEVEL.has(second)) return labels.at(-3)!;
  return second;
}

export function matchJobsForEmail(jobs: Job[], sender: string, subject: string): Job[] {
  const { name, domain } = parseSender(sender);
  const label = domain && !isAts(domain) ? mainLabel(domain) : '';
  const text = ` ${words(`${name} ${subject}`)} `;

  return jobs
    .filter((job) => {
      const company = normalizeCompany(job.company);
      if (!company) return false;
      if (label && label.replace(/-/g, '') === company.replace(/ /g, '')) return true;
      return text.includes(` ${company} `);
    })
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}
