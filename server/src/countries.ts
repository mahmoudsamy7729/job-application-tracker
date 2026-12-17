/**
 * Countries the job search can target, with LinkedIn's location id for each (LinkedIn ignores a typed
 * country name in a search link, so the id is what makes the search land in the right place).
 * Every geoId was checked against LinkedIn's job search (the first 26 on 2026-12-13).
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
  // The other countries JobSpy 1.5 knows; geoIds checked against LinkedIn's job search on 2026-12-17.
  { code: 'IT', name: 'Italy', geoId: 103350119 },
  { code: 'GR', name: 'Greece', geoId: 104677530 },
  { code: 'CZ', name: 'Czechia', geoId: 104508036 },
  { code: 'HU', name: 'Hungary', geoId: 100288700 },
  { code: 'RO', name: 'Romania', geoId: 106670623 },
  { code: 'UA', name: 'Ukraine', geoId: 102264497 },
  { code: 'TR', name: 'Türkiye', geoId: 102105699 },
  { code: 'BH', name: 'Bahrain', geoId: 100425729 },
  { code: 'KW', name: 'Kuwait', geoId: 103239229 },
  { code: 'OM', name: 'Oman', geoId: 103619019 },
  { code: 'IL', name: 'Israel', geoId: 101620260 },
  { code: 'EG', name: 'Egypt', geoId: 106155005 },
  { code: 'MA', name: 'Morocco', geoId: 102787409 },
  { code: 'NG', name: 'Nigeria', geoId: 105365761 },
  { code: 'ZA', name: 'South Africa', geoId: 104035573 },
  { code: 'IN', name: 'India', geoId: 102713980 },
  { code: 'PK', name: 'Pakistan', geoId: 101022442 },
  { code: 'CN', name: 'China', geoId: 102890883 },
  { code: 'HK', name: 'Hong Kong', geoId: 103291313 },
  { code: 'TW', name: 'Taiwan', geoId: 104187078 },
  { code: 'KR', name: 'South Korea', geoId: 105149562 },
  { code: 'MY', name: 'Malaysia', geoId: 106808692 },
  { code: 'TH', name: 'Thailand', geoId: 105146118 },
  { code: 'VN', name: 'Vietnam', geoId: 104195383 },
  { code: 'ID', name: 'Indonesia', geoId: 102478259 },
  { code: 'PH', name: 'Philippines', geoId: 103121230 },
  { code: 'MX', name: 'Mexico', geoId: 103323778 },
  { code: 'CR', name: 'Costa Rica', geoId: 101739942 },
  { code: 'PA', name: 'Panama', geoId: 100808673 },
  { code: 'CO', name: 'Colombia', geoId: 100876405 },
  { code: 'EC', name: 'Ecuador', geoId: 106373116 },
  { code: 'PE', name: 'Peru', geoId: 102927786 },
  { code: 'CL', name: 'Chile', geoId: 104621616 },
  { code: 'AR', name: 'Argentina', geoId: 100446943 },
  { code: 'UY', name: 'Uruguay', geoId: 100867946 },
  { code: 'VE', name: 'Venezuela', geoId: 101490751 },
  { code: 'BR', name: 'Brazil', geoId: 106057199 },
];

export const DEFAULT_COUNTRIES: readonly string[] = [];

/** Other names people write for a country, lower case. */
const ALIASES: Readonly<Record<string, readonly string[]>> = {
  NL: ['the netherlands', 'holland'],
  GB: ['uk', 'great britain', 'britain', 'england', 'scotland', 'wales'],
  AE: ['uae', 'emirates', 'the uae', 'the united arab emirates'],
  US: ['usa', 'us', 'america', 'united states of america', 'the united states'],
  SA: ['ksa'],
  CZ: ['czech republic'],
  TR: ['turkey', 'turkiye'],
  KR: ['korea', 'republic of korea'],
  HK: ['hong kong sar'],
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
