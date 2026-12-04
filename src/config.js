// -----------------------------------------------------------------------------
// Integration configuration (the `config_schema` of the manifest), normalized
// so the rest of the code never deals with `undefined`, stray spaces, a zone
// id pasted with its "/hostedzone/" prefix or a name with a final dot.
//
// An IAM access key (id + secret), one hosted zone, and the full names to keep
// pointed at the home: "home.example.com", "example.com", "*.example.com".
// Whether a name belongs to the zone is only known from Route 53 (src/app.js).
// -----------------------------------------------------------------------------

import { createHash } from 'node:crypto';

export const LANGUAGES = ['en', 'fr', 'de', 'es'];

// How often the public address is read, in seconds (select of the manifest).
export const INTERVALS = [60, 300, 900, 1800, 3600];

// The widget shows 10 rows (one status list): the public IPv4 and IPv6, and 8 names.
export const MAX_NAMES = 8;

// TTL of the records, in seconds (number field of the manifest).
export const TTL_MIN = 60;
export const TTL_MAX = 86400;

export const FAMILIES = { ipv4: 'A', ipv6: 'AAAA' };

// Defaults: they MUST stay consistent with the `default` values declared in the
// `config_schema` of the manifest (test/manifest.test.js).
export const DEFAULT_CONFIG = {
  access_key_id: '',
  secret_access_key: '',
  zone_id: '',
  names: '',
  ttl: 300,
  ipv4: true,
  ipv6: false,
  interval: '300',
  language: 'fr',
};

const LABEL = '[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?';
const NAME = new RegExp(`^(?=.{3,253}$)(?:\\*\\.)?${LABEL}(?:\\.${LABEL})+$`);
const ACCESS_KEY_ID = /^[A-Z0-9]{16,128}$/;
const ZONE_ID = /^[A-Z0-9]{1,32}$/;

const trimmed = (value) => (typeof value === 'string' ? value.trim() : '');
const flag = (value, fallback) =>
  value === undefined || value === null || value === ''
    ? fallback
    : value !== false && value !== 'false';

/**
 * The zone id, "Z0123456789ABCDEFGHIJ", from what the console shows; null if invalid.
 * @param {unknown} value
 */
export function parseZoneId(value) {
  const id = trimmed(value)
    .replace(/^\/?hostedzone\//i, '')
    .toUpperCase();
  return ZONE_ID.test(id) ? id : null;
}

/**
 * One full record name, lower case, without scheme or final dot; null if invalid.
 * @param {unknown} value
 */
export function parseName(value) {
  let name = trimmed(value)
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/\.$/, '')
    .replace(/^\\052\./, '*.');
  // An internationalized name, in the ASCII form Route 53 expects.
  if (/[^\x20-\x7e]/.test(name)) {
    try {
      const wildcard = name.startsWith('*.');
      name = new URL(`http://${wildcard ? name.slice(2) : name}`).hostname;
      name = wildcard ? `*.${name}` : name;
    } catch {
      return null;
    }
  }
  return NAME.test(name) && !/(?:^|\.)_wildcard(?:\.|$)/.test(name) ? name : null;
}

/** The stable id of a name (its device): a wildcard spelled out, no "*" in an external id. */
export const nameId = (name) => name.replace(/\*/g, '_wildcard');

/** A short hash of what a record depends on: a new key, zone or TTL checks every name again. */
export const settingsHash = (...parts) =>
  createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 12);

/**
 * The names of the field: separated by commas, semicolons, spaces or new
 * lines. Duplicates are dropped; the order is kept.
 * @param {unknown} value
 * @returns {{ names: string[], malformed: number }}
 */
export function parseNames(value) {
  const names = [];
  let malformed = 0;
  for (const part of trimmed(value)
    .split(/[\s,;]+/)
    .filter(Boolean)) {
    const name = parseName(part);
    if (!name) {
      malformed += 1;
    } else if (!names.includes(name)) {
      names.push(name);
    }
  }
  return { names, malformed };
}

/** The TTL in seconds: an integer in [TTL_MIN, TTL_MAX], the default otherwise. */
export function parseTtl(value) {
  const ttl = Number(String(value ?? '').trim());
  if (!Number.isFinite(ttl) || String(value ?? '').trim() === '') {
    return DEFAULT_CONFIG.ttl;
  }
  return Math.min(TTL_MAX, Math.max(TTL_MIN, Math.round(ttl)));
}

/**
 * Merge the user config with the defaults.
 * @param {Record<string, unknown>} [raw] config returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  const config = raw ?? {};
  const accessKeyId = trimmed(config.access_key_id).toUpperCase();
  const secretAccessKey = trimmed(config.secret_access_key);
  const zoneText = trimmed(config.zone_id);
  const zoneId = parseZoneId(zoneText);
  const parsed = parseNames(config.names);
  const ttl = parseTtl(config.ttl);
  const families = Object.keys(FAMILIES).filter((family) =>
    flag(config[family], DEFAULT_CONFIG[family]),
  );
  const missing = !accessKeyId
    ? 'noAccessKey'
    : !ACCESS_KEY_ID.test(accessKeyId)
      ? 'badAccessKey'
      : !secretAccessKey
        ? 'noSecret'
        : !zoneText
          ? 'noZone'
          : !zoneId
            ? 'badZone'
            : families.length === 0
              ? 'noFamily'
              : null;
  const hash = missing ? null : settingsHash(accessKeyId, secretAccessKey, zoneId, ttl);
  const entries = missing
    ? []
    : parsed.names.slice(0, MAX_NAMES).map((name) => ({ name, id: nameId(name), hash }));
  const interval = Number(config.interval);
  return {
    accessKeyId,
    secretAccessKey,
    zoneId,
    ttl,
    families,
    missing,
    entries,
    malformed: parsed.malformed + Math.max(0, parsed.names.length - MAX_NAMES),
    noName: !missing && parsed.names.length === 0,
    interval_ms: (INTERVALS.includes(interval) ? interval : Number(DEFAULT_CONFIG.interval)) * 1000,
    language: LANGUAGES.includes(config.language) ? config.language : DEFAULT_CONFIG.language,
  };
}
