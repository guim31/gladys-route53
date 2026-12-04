// -----------------------------------------------------------------------------
// Reading the public address of the home from IP-echo services, as
// LM1LC3N7/gladys-public-ip does: three operators per family, asked one after
// the other from a rotating start. An address is adopted when it confirms the
// one already known, or when two services agree on it: one broken or lying
// service never moves a DNS record. One request per family in the steady
// state, two or three on a change. Shared with guim31/gladys-freedns and gladys-namecheap-dns; both
// families are used here (A and AAAA records).
// -----------------------------------------------------------------------------

import { isIP } from 'node:net';
import { httpGet } from './http.js';

// Family-specific host names: the request itself goes out over IPv4 or IPv6.
export const SOURCES = {
  ipv4: [
    { name: 'ipify', url: 'https://api.ipify.org' },
    { name: 'icanhazip', url: 'https://ipv4.icanhazip.com' },
    { name: 'ident.me', url: 'https://4.ident.me' },
  ],
  ipv6: [
    { name: 'ipify', url: 'https://api6.ipify.org' },
    { name: 'icanhazip', url: 'https://ipv6.icanhazip.com' },
    { name: 'ident.me', url: 'https://6.ident.me' },
  ],
};

export const SOURCE_TIMEOUT_MS = 8000;

/**
 * Whether a DNS record can point at this address: a public unicast address of
 * the family, not a private, CGNAT, loopback or documentation one.
 * @param {string} address
 * @param {'ipv4'|'ipv6'} family
 */
export function isPublicAddress(address, family) {
  if (family === 'ipv4') {
    if (isIP(address) !== 4) {
      return false;
    }
    const [a, b] = address.split('.').map(Number);
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  if (isIP(address) !== 6) {
    return false;
  }
  // Global unicast is 2000::/3; the rest (ULA, link-local, loopback...) is not.
  return /^[23][0-9a-f]{0,3}:/i.test(address);
}

/** One source → the address it answered, or null. */
export async function askSource(source, family, request = httpGet) {
  try {
    const { status, text } = await request(source.url, { timeout: SOURCE_TIMEOUT_MS });
    let address = String(text).trim().toLowerCase();
    if (family === 'ipv6' && isIP(address) === 6) {
      // One writing per address, so that two services agree on it.
      address = new URL(`http://[${address}]/`).hostname.slice(1, -1);
    }
    return status === 200 && isPublicAddress(address, family) ? address : null;
  } catch {
    return null;
  }
}

/**
 * Detect the address of one family.
 * @param {object} options
 * @param {'ipv4'|'ipv6'} options.family
 * @param {string|null} [options.current] the address believed so far
 * @param {number} [options.start] rotation index (spreads the load)
 * @param {typeof httpGet} [options.request]
 * @returns {Promise<{ reachable: boolean, address: string|null, confirmed: boolean }>}
 *   `reachable`: a source answered an address; `address`: the one to believe
 *   now (the current one when undecided); `confirmed`: the decision was made.
 */
export async function detectAddress({ family, current = null, start = 0, request = httpGet }) {
  const list = SOURCES[family];
  const offset = ((start % list.length) + list.length) % list.length;
  const votes = new Map();
  let reachable = false;
  for (const source of [...list.slice(offset), ...list.slice(0, offset)]) {
    const address = await askSource(source, family, request);
    if (!address) {
      continue;
    }
    reachable = true;
    if (address === current) {
      return { reachable, address, confirmed: true };
    }
    const count = (votes.get(address) ?? 0) + 1;
    votes.set(address, count);
    if (count >= 2) {
      return { reachable, address, confirmed: true };
    }
  }
  return { reachable, address: current, confirmed: false };
}
