// -----------------------------------------------------------------------------
// The Amazon Route 53 API, the three calls the integration needs, signed with
// AWS Signature Version 4 by hand (node:crypto) rather than with the AWS SDK:
// a few dozen lines instead of megabytes of dependencies in a 256 MB sandbox.
//
//   GET  /2013-04-01/hostedzone/<zone>                      GetHostedZone
//   GET  /2013-04-01/hostedzone/<zone>/rrset?name=..&...     ListResourceRecordSets
//   POST /2013-04-01/hostedzone/<zone>/rrset/                ChangeResourceRecordSets
//
// Route 53 is a global service: one endpoint, signed for us-east-1. Answers
// are XML; an error is `<ErrorResponse><Error><Code>` (or, for a refused
// change batch, `<InvalidChangeBatch><Messages>`). test/fixtures/route53 holds
// answers captured from motoserver/moto, an AWS emulator.
// -----------------------------------------------------------------------------

import { createHash, createHmac } from 'node:crypto';
import { NetworkError, httpRequest } from './http.js';

export const ENDPOINT = 'https://route53.amazonaws.com';
export const REGION = 'us-east-1';
export const SERVICE = 'route53';
export const API_VERSION = '2013-04-01';
export const XMLNS = `https://route53.amazonaws.com/doc/${API_VERSION}/`;
export const REQUEST_TIMEOUT_MS = 15000;

export const RESULTS = {
  UPDATED: 'updated',
};

// Why an update failed. All but `server` and `unreachable` wait for a change
// (a new address, a new configuration, a forced update): retrying cannot help.
export const ERROR_KINDS = {
  CREDENTIALS: 'credentials',
  DENIED: 'denied',
  ZONE: 'zone',
  OUTSIDE: 'outside',
  CONFLICT: 'conflict',
  INVALID: 'invalid',
  SERVER: 'server',
  UNREACHABLE: 'unreachable',
};
export const PERMANENT_KINDS = [
  ERROR_KINDS.CREDENTIALS,
  ERROR_KINDS.DENIED,
  ERROR_KINDS.ZONE,
  ERROR_KINDS.OUTSIDE,
  ERROR_KINDS.CONFLICT,
  ERROR_KINDS.INVALID,
];

// AWS error codes of a key that does not exist or a wrong secret.
const CREDENTIAL_CODES = new Set([
  'InvalidClientTokenId',
  'SignatureDoesNotMatch',
  'UnrecognizedClientException',
  'IncompleteSignature',
  'InvalidSignatureException',
  'MissingAuthenticationToken',
  'AuthFailure',
]);

export class Route53Error extends Error {
  constructor(kind, answer = '') {
    super(`Route 53 request failed (${kind})${answer ? `: ${answer}` : ''}`);
    this.name = 'Route53Error';
    this.kind = kind;
    this.answer = answer;
  }
}

// --- Signature Version 4 ------------------------------------------------------

const sha256 = (data) => createHash('sha256').update(data, 'utf8').digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data, 'utf8').digest();

/** RFC 3986 encoding, as SigV4 wants it (encodeURIComponent leaves !'()*). */
export const encode = (text) =>
  encodeURIComponent(text).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/** "20261203T100000Z" */
export const amzDate = (date) =>
  date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');

/**
 * Signs a request (AWS Signature Version 4, header form).
 * @param {object} request
 * @param {string} request.method
 * @param {string} request.url absolute
 * @param {Record<string, string>} [request.headers] extra headers to sign
 * @param {string} [request.body]
 * @param {{ accessKeyId: string, secretAccessKey: string }} credentials
 * @param {Date} date
 * @param {{ region?: string, service?: string }} [scope]
 * @returns {Record<string, string>} the headers to send (host excluded: fetch sets it)
 */
export function signRequest(
  { method, url, headers = {}, body = '' },
  credentials,
  date,
  { region = REGION, service = SERVICE } = {},
) {
  const parsed = new URL(url);
  const stamp = amzDate(date);
  const day = stamp.slice(0, 8);
  const all = { ...headers, host: parsed.host, 'x-amz-date': stamp };
  const names = Object.keys(all)
    .map((name) => name.toLowerCase())
    .sort();
  const lower = Object.fromEntries(
    Object.entries(all).map(([name, value]) => [name.toLowerCase(), value]),
  );
  const canonicalHeaders = names
    .map((name) => `${name}:${String(lower[name]).trim().replace(/\s+/g, ' ')}\n`)
    .join('');
  const signedHeaders = names.join(';');
  const query = [...parsed.searchParams.entries()]
    .map(([key, value]) => [encode(key), encode(value)])
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  const path = parsed.pathname
    .split('/')
    .map((segment) => encode(decodeURIComponent(segment)))
    .join('/');
  const canonical = [method, path, query, canonicalHeaders, signedHeaders, sha256(body)].join('\n');
  const credentialScope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', stamp, credentialScope, sha256(canonical)].join('\n');
  let key = hmac(`AWS4${credentials.secretAccessKey}`, day);
  for (const part of [region, service, 'aws4_request']) {
    key = hmac(key, part);
  }
  const signature = createHmac('sha256', key).update(toSign, 'utf8').digest('hex');
  const sent = Object.fromEntries(Object.entries(all).filter(([name]) => name !== 'host'));
  sent.authorization =
    `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return sent;
}

// --- XML ------------------------------------------------------------------------

const unescape = (text) =>
  text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');

export const escapeXml = (text) =>
  String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** The inner XML of every `<tag>` (not nested in itself), in order. */
export function tagBlocks(xml, tag) {
  const blocks = [];
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g');
  for (const match of String(xml).matchAll(re)) {
    blocks.push(match[1]);
  }
  return blocks;
}

/** The text of the first `<tag>`, or null. */
export function tagText(xml, tag) {
  const [block] = tagBlocks(xml, tag);
  return block === undefined ? null : unescape(block).trim();
}

/** One line, short, without anything that looks like a key or a secret. */
export const sanitize = (text) =>
  String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[A-Za-z0-9/+=]{20,}/g, '…')
    .slice(0, 160);

/** A record name as Route 53 writes it, back to the user's form. */
export const plainName = (name) =>
  String(name).toLowerCase().replace(/\.$/, '').replace(/\\052/g, '*');

/**
 * The error of an answer that is not a success.
 * @param {number} status
 * @param {string} text
 */
export function parseError(status, text) {
  const body = String(text ?? '');
  const code =
    tagText(body, 'Code') ?? (/<InvalidChangeBatch[\s>]/.test(body) ? 'InvalidChangeBatch' : '');
  const message = sanitize(tagText(body, 'Message') ?? '');
  const answer = [code, message].filter(Boolean).join(': ').slice(0, 160) || `HTTP ${status}`;
  if (CREDENTIAL_CODES.has(code)) {
    return new Route53Error(ERROR_KINDS.CREDENTIALS, answer);
  }
  if (code === 'AccessDenied' || code === 'AccessDeniedException') {
    return new Route53Error(ERROR_KINDS.DENIED, answer);
  }
  if (code === 'NoSuchHostedZone') {
    return new Route53Error(ERROR_KINDS.ZONE, answer);
  }
  if (code === 'InvalidChangeBatch' || code === 'InvalidInput') {
    return new Route53Error(ERROR_KINDS.INVALID, answer);
  }
  // Throttling, PriorRequestNotComplete, RequestExpired (clock), 5xx, a proxy
  // page: worth a retry.
  return new Route53Error(ERROR_KINDS.SERVER, answer);
}

// --- The client -------------------------------------------------------------------

/**
 * @param {object} options
 * @param {string} options.accessKeyId
 * @param {string} options.secretAccessKey
 * @param {string} [options.endpoint] the Route 53 endpoint (an emulator in the tests)
 * @param {typeof httpRequest} [options.request]
 * @param {() => Date} [options.now]
 */
export function createClient({
  accessKeyId,
  secretAccessKey,
  endpoint = ENDPOINT,
  request = httpRequest,
  now = () => new Date(),
}) {
  const base = endpoint.replace(/\/+$/, '');

  async function call(method, path, body = '') {
    const url = `${base}${path}`;
    const headers = body ? { 'content-type': 'application/xml' } : {};
    const signed = signRequest(
      { method, url, headers, body },
      { accessKeyId, secretAccessKey },
      now(),
    );
    let response;
    try {
      response = await request(url, {
        method,
        headers: signed,
        body: body || undefined,
        timeout: REQUEST_TIMEOUT_MS,
      });
    } catch (err) {
      if (err instanceof NetworkError) {
        throw new Route53Error(ERROR_KINDS.UNREACHABLE, err.code);
      }
      throw err;
    }
    // An answer never shows the secret, even if something echoed it.
    const text = String(response.text ?? '').replaceAll(secretAccessKey, '…');
    if (response.status < 200 || response.status >= 300) {
      throw parseError(response.status, text);
    }
    return text;
  }

  const zonePath = (zoneId) => `/${API_VERSION}/hostedzone/${encode(zoneId)}`;

  return {
    /** The name of the zone, "example.com" (lower case, no final dot). */
    async getZoneName(zoneId) {
      const text = await call('GET', zonePath(zoneId));
      const name = tagText(tagBlocks(text, 'HostedZone')[0] ?? '', 'Name');
      if (!name) {
        throw new Route53Error(ERROR_KINDS.SERVER, 'no zone name in the answer');
      }
      return plainName(name);
    },

    /**
     * The A and AAAA record sets of one name.
     * @returns {Promise<Record<string, { ttl: number|null, values: string[], alias: boolean, routed: boolean }>>}
     */
    async getRecords(zoneId, name) {
      const query = new URLSearchParams({ name, maxitems: '20' });
      const text = await call('GET', `${zonePath(zoneId)}/rrset?${query}`);
      const found = {};
      for (const block of tagBlocks(text, 'ResourceRecordSet')) {
        const type = tagText(block, 'Type');
        if (plainName(tagText(block, 'Name') ?? '') !== name || !['A', 'AAAA'].includes(type)) {
          continue;
        }
        const ttl = tagText(block, 'TTL');
        const previous = found[type];
        found[type] = {
          ttl: ttl === null ? null : Number(ttl),
          values: tagBlocks(block, 'Value').map((value) => unescape(value).trim()),
          alias: block.includes('<AliasTarget'),
          // A weighted, latency, failover... set: several sets share the name.
          routed: Boolean(previous) || block.includes('<SetIdentifier'),
        };
      }
      return found;
    },

    /**
     * UPSERTs record sets in one atomic change batch.
     * @param {string} zoneId
     * @param {{ name: string, type: string, ttl: number, value: string }[]} changes
     * @returns {Promise<string|null>} the change id
     */
    async upsert(zoneId, changes) {
      const items = changes
        .map(
          (change) =>
            '<Change><Action>UPSERT</Action><ResourceRecordSet>' +
            `<Name>${escapeXml(change.name)}</Name><Type>${change.type}</Type>` +
            `<TTL>${change.ttl}</TTL><ResourceRecords><ResourceRecord>` +
            `<Value>${escapeXml(change.value)}</Value>` +
            '</ResourceRecord></ResourceRecords></ResourceRecordSet></Change>',
        )
        .join('');
      const body =
        '<?xml version="1.0" encoding="UTF-8"?>' +
        `<ChangeResourceRecordSetsRequest xmlns="${XMLNS}"><ChangeBatch>` +
        '<Comment>Gladys Assistant dynamic DNS</Comment>' +
        `<Changes>${items}</Changes></ChangeBatch></ChangeResourceRecordSetsRequest>`;
      const text = await call('POST', `${zonePath(zoneId)}/rrset/`, body);
      return tagText(tagBlocks(text, 'ChangeInfo')[0] ?? '', 'Id');
    },
  };
}
