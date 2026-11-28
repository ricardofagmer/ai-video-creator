import { BRIEFING_URL_MAX_CHARS } from './briefing';

export type PublicUrlProblem = 'invalid' | 'not-https' | 'port' | 'credentials' | 'ip-literal' | 'local-host';

const LOCAL_HOST_NAMES = new Set(['localhost', 'localhost.localdomain', 'ip6-localhost', 'ip6-loopback']);
const LOCAL_SUFFIXES = ['.localhost', '.local', '.internal', '.intranet', '.lan', '.home', '.corp', '.home.arpa', '.test', '.invalid', '.example'];

function isIpLiteral(hostname: string): boolean {
  if (hostname.startsWith('[')) return true;
  if (/^[0-9.]+$/.test(hostname)) return true;
  // Hex and octal-ish forms (0x7f.1) that WHATWG URL may still pass through as names.
  return /^0x[0-9a-f]/i.test(hostname);
}

/**
 * Why a briefing source URL may not be fetched, or null when it may. Name checks only; the node
 * side also resolves the name and refuses private addresses (`resolvesToPublicAddresses`).
 */
export function publicUrlProblem(raw: string): PublicUrlProblem | null {
  if (raw.length > BRIEFING_URL_MAX_CHARS) return 'invalid';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'invalid';
  }
  if (url.protocol !== 'https:') return 'not-https';
  if (url.port !== '' && url.port !== '443') return 'port';
  if (url.username !== '' || url.password !== '') return 'credentials';
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  if (isIpLiteral(hostname)) return 'ip-literal';
  if (!hostname.includes('.') || LOCAL_HOST_NAMES.has(hostname)) return 'local-host';
  if (LOCAL_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) return 'local-host';
  return null;
}
