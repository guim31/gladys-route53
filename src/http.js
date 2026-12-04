// -----------------------------------------------------------------------------
// A small HTTP client over the global fetch: a timeout, a bounded body, and
// one error type for "nothing usable came back" (network down, DNS, timeout).
// The URL and headers are never part of an error message.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export const USER_AGENT = `gladys-route53/${version} (+https://github.com/guim31/gladys-route53)`;
// A Route 53 listing of 20 record sets stays far below this.
export const MAX_BODY = 65536;

export class NetworkError extends Error {
  constructor(code) {
    super(`network error (${code})`);
    this.name = 'NetworkError';
    this.code = code;
  }
}

/**
 * @param {string} url
 * @param {{ method?: string, headers?: Record<string, string>, body?: string, timeout?: number }} [options]
 * @returns {Promise<{ status: number, text: string }>}
 */
export async function httpRequest(
  url,
  { method = 'GET', headers = {}, body, timeout = 10000 } = {},
) {
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: { 'User-Agent': USER_AGENT, ...headers },
      body,
      signal: AbortSignal.timeout(timeout),
    });
  } catch (err) {
    const code =
      err?.name === 'TimeoutError' ? 'timeout' : (err?.cause?.code ?? err?.code ?? 'unreachable');
    throw new NetworkError(String(code));
  }
  let text;
  try {
    text = await response.text();
  } catch {
    throw new NetworkError('body');
  }
  return { status: response.status, text: text.slice(0, MAX_BODY) };
}

/** A plain GET (the IP-echo services). */
export const httpGet = (url, options = {}) => httpRequest(url, options);
