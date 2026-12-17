import { COUNTRIES } from './countries.ts';

/**
 * The job sites the job-search skill searches. `id` is the `source` the skill saves jobs with; `covers` is where
 * the site has jobs: every country in countries.ts, or a list of their codes. `via` says how it is searched:
 * `browser` sites each get their own agent, `jobspy` boards go through the search_jobspy tool (the id is its
 * `site`). LinkedIn through JobSpy shares the `linkedin` row.
 * Adding a browser site: add it here and add its section to .claude/skills/job-search/SKILL.md. Adding a JobSpy
 * board: add it here, to querySchema in jobspy.ts, and to the Boards table in .claude/skills/job-search/jobspy.md.
 */
export type Site = { id: string; name: string; covers: 'all' | readonly string[]; via: 'browser' | 'jobspy' };

const except = (...codes: string[]) => COUNTRIES.map((c) => c.code).filter((c) => !codes.includes(c));

export const SITES: readonly Site[] = [
  { id: 'linkedin', name: 'LinkedIn', covers: 'all', via: 'browser' },
  { id: 'google', name: 'Google Careers', covers: 'all', via: 'browser' },
  { id: 'arbeitnow', name: 'Arbeitnow', covers: ['DE', 'GB', 'FR', 'CH'], via: 'browser' },
  { id: 'relocate.me', name: 'Relocate.me', covers: 'all', via: 'browser' },
  { id: 'hn', name: 'Hacker News', covers: 'all', via: 'browser' },
  { id: 'workable', name: 'Workable', covers: 'all', via: 'browser' },
  { id: 'arbeitsagentur', name: 'Arbeitsagentur', covers: ['DE'], via: 'browser' },
  { id: 'mycareersfuture', name: 'MyCareersFuture', covers: ['SG'], via: 'browser' },
  { id: 'sponsoredjobs.uk', name: 'Sponsored Jobs UK', covers: ['GB'], via: 'browser' },
  { id: 'landing.jobs', name: 'Landing.jobs', covers: ['PT', 'PL'], via: 'browser' },
  { id: 'dice', name: 'Dice', covers: ['US'], via: 'browser' },
  // JobSpy 1.5: Indeed has no Estonian site; Glassdoor's country sites are its `domains`; SEEK is AU and NZ, JobsDB HK and TH,
  // JobStreet SG, ID, MY and PH; Bayt is the Gulf and North Africa.
  { id: 'indeed', name: 'Indeed', covers: except('EE'), via: 'jobspy' },
  { id: 'glassdoor', name: 'Glassdoor', covers: ['NL', 'IE', 'CA', 'DE', 'GB', 'BE', 'CH', 'AT', 'FR', 'ES', 'US', 'AU', 'NZ', 'SG', 'IT', 'IN', 'HK', 'MX', 'AR', 'BR'], via: 'jobspy' },
  { id: 'ziprecruiter', name: 'ZipRecruiter', covers: ['US', 'CA'], via: 'jobspy' },
  { id: 'bayt', name: 'Bayt', covers: ['AE', 'SA', 'QA', 'BH', 'KW', 'OM', 'EG', 'MA'], via: 'jobspy' },
  { id: 'google_jobs', name: 'Google Jobs', covers: 'all', via: 'jobspy' },
  { id: 'hellowork', name: 'HelloWork', covers: ['FR'], via: 'jobspy' },
  { id: 'seek', name: 'SEEK', covers: ['AU', 'NZ', 'SG', 'HK', 'TH', 'ID', 'MY', 'PH'], via: 'jobspy' },
];

/** Whether the site has jobs in the country with this code. */
export function siteCovers(site: Site, code: string): boolean {
  return site.covers === 'all' || site.covers.includes(code);
}
