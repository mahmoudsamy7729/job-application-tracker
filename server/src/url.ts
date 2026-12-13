/** Canonical form of a job URL, so the same job saved twice is recognised. Throws `invalid url`. */
export function normalizeUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('invalid url');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('invalid url');

  const host = url.hostname.toLowerCase();
  if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) {
    const id = linkedinJobId(url);
    if (id) return `https://www.linkedin.com/jobs/view/${id}/`;
  }

  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (key.toLowerCase().startsWith('utm_')) url.searchParams.delete(key);
  }
  return url.toString();
}

function linkedinJobId(url: URL): string | null {
  const fromParam = url.searchParams.get('currentJobId');
  if (fromParam && /^\d+$/.test(fromParam)) return fromParam;
  const m = url.pathname.match(/\/jobs\/view\/(?:[^/]*?-)?(\d+)(?:\/|$)/);
  return m ? m[1]! : null;
}
