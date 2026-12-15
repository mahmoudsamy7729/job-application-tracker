/**
 * The job sites the job-search skill searches, each run by its own agent. `id` is the `source` the skill saves
 * jobs with; `covers` is where the site has jobs: every country in countries.ts, or a list of their codes.
 * Adding a site: add it here and add its section to .claude/skills/job-search/SKILL.md.
 */
export type Site = { id: string; name: string; covers: 'all' | readonly string[] };

export const SITES: readonly Site[] = [
  { id: 'linkedin', name: 'LinkedIn', covers: 'all' },
  { id: 'google', name: 'Google Careers', covers: 'all' },
  { id: 'arbeitnow', name: 'Arbeitnow', covers: ['DE', 'GB', 'FR', 'CH'] },
  { id: 'relocate.me', name: 'Relocate.me', covers: 'all' },
  { id: 'hn', name: 'Hacker News', covers: 'all' },
  { id: 'workable', name: 'Workable', covers: 'all' },
  { id: 'arbeitsagentur', name: 'Arbeitsagentur', covers: ['DE'] },
  { id: 'mycareersfuture', name: 'MyCareersFuture', covers: ['SG'] },
  { id: 'sponsoredjobs.uk', name: 'Sponsored Jobs UK', covers: ['GB'] },
  { id: 'landing.jobs', name: 'Landing.jobs', covers: ['PT', 'PL'] },
  { id: 'dice', name: 'Dice', covers: ['US'] },
];

/** Whether the site has jobs in the country with this code. */
export function siteCovers(site: Site, code: string): boolean {
  return site.covers === 'all' || site.covers.includes(code);
}
