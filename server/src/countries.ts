/**
 * Countries the job search can target, with LinkedIn's location id for each (LinkedIn ignores a typed
 * country name in a search link, so the id is what makes the search land in the right place).
 * Every geoId was checked against LinkedIn's job search on 2026-12-13.
 */
export type Country = { code: string; name: string; geoId: number };

export const COUNTRIES: readonly Country[] = [
  { code: 'NL', name: 'Netherlands', geoId: 102890719 },
  { code: 'IE', name: 'Ireland', geoId: 104738515 },
  { code: 'CA', name: 'Canada', geoId: 101174742 },
  { code: 'DE', name: 'Germany', geoId: 101282230 },
  { code: 'GB', name: 'United Kingdom', geoId: 101165590 },
  { code: 'SE', name: 'Sweden', geoId: 105117694 },
  { code: 'DK', name: 'Denmark', geoId: 104514075 },
  { code: 'FI', name: 'Finland', geoId: 100456013 },
  { code: 'NO', name: 'Norway', geoId: 103819153 },
  { code: 'BE', name: 'Belgium', geoId: 100565514 },
  { code: 'LU', name: 'Luxembourg', geoId: 104042105 },
  { code: 'CH', name: 'Switzerland', geoId: 106693272 },
  { code: 'AT', name: 'Austria', geoId: 103883259 },
  { code: 'FR', name: 'France', geoId: 105015875 },
  { code: 'ES', name: 'Spain', geoId: 105646813 },
  { code: 'PT', name: 'Portugal', geoId: 100364837 },
  { code: 'PL', name: 'Poland', geoId: 105072130 },
  { code: 'EE', name: 'Estonia', geoId: 102974008 },
  { code: 'AE', name: 'United Arab Emirates', geoId: 104305776 },
  { code: 'SA', name: 'Saudi Arabia', geoId: 100459316 },
  { code: 'QA', name: 'Qatar', geoId: 104170880 },
  { code: 'US', name: 'United States', geoId: 103644278 },
  { code: 'AU', name: 'Australia', geoId: 101452733 },
  { code: 'NZ', name: 'New Zealand', geoId: 105490917 },
  { code: 'SG', name: 'Singapore', geoId: 102454443 },
  { code: 'JP', name: 'Japan', geoId: 101355337 },
];

export const DEFAULT_COUNTRIES: readonly string[] = [];

/** Other names people write for a country, lower case. */
const ALIASES: Readonly<Record<string, readonly string[]>> = {
  NL: ['the netherlands', 'holland'],
  GB: ['uk', 'great britain', 'britain', 'england', 'scotland', 'wales'],
  AE: ['uae', 'emirates', 'the uae', 'the united arab emirates'],
  US: ['usa', 'us', 'america', 'united states of america', 'the united states'],
  SA: ['ksa'],
};

/** The code of the country a free-text place names ("Germany", "UK", "de"), or null when it is none of ours. */
export function countryCodeOf(place: string): string | null {
  const p = place.trim().toLowerCase();
  if (!p) return null;
  const c = COUNTRIES.find((k) => k.code.toLowerCase() === p || k.name.toLowerCase() === p || ALIASES[k.code]?.includes(p));
  return c?.code ?? null;
}

/** The known codes among `codes`, once each, in COUNTRIES order. */
export function knownCodes(codes: readonly string[]): string[] {
  const wanted = new Set(codes);
  return COUNTRIES.filter((c) => wanted.has(c.code)).map((c) => c.code);
}
