import { COUNTRIES } from './countries.ts';

// Telling whether two postings are the same role: by company and title, in the same place when both name one.
export type Role = { company: string; title: string; location?: string | null };
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const pair = (j: Role) => JSON.stringify([norm(j.company), norm(j.title)]);
// A country or "remote" alone says nothing about which office, so it matches any place.
const VAGUE = new Set(['', 'remote', 'hybrid', ...COUNTRIES.map(c => norm(c.name))]);
/** The first part of a location ("berlin" in "Berlin, BE, DE"), or '' when it names no place. */
const place = (j: Role) => {
  const first = norm((j.location ?? '').split(',')[0]!);
  return VAGUE.has(first) ? '' : first;
};
/** Same company and title in the same place. A big company posts the same title in several cities. */
export const sameRole = (a: Role, b: Role) => pair(a) === pair(b) && (!place(a) || !place(b) || place(a) === place(b));
/** Roles grouped by company and title, to look up with sameRole. */
export function roleIndex(roles: Role[] = []) {
  const index = new Map<string, Role[]>();
  const has = (job: Role) => !!index.get(pair(job))?.some(r => sameRole(r, job));
  const add = (job: Role) => { index.set(pair(job), [...(index.get(pair(job)) ?? []), job]); };
  roles.forEach(add);
  return { has, add };
}
