import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  MAX_NAMES,
  nameId,
  normalizeConfig,
  parseName,
  parseNames,
  parseTtl,
  parseZoneId,
} from '../src/config.js';

const VALID = {
  access_key_id: 'AKIAIOSFODNN7EXAMPLE',
  secret_access_key: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  zone_id: 'Z0EXAMPLE1ZONE2ID3456',
  names: 'home.example.com',
};

test('the zone id, as the console or the API shows it', () => {
  assert.equal(parseZoneId('Z0EXAMPLE1ZONE2ID3456'), 'Z0EXAMPLE1ZONE2ID3456');
  assert.equal(parseZoneId(' /hostedzone/z0example1zone2id3456 '), 'Z0EXAMPLE1ZONE2ID3456');
  assert.equal(parseZoneId('hostedzone/Z123'), 'Z123');
  assert.equal(parseZoneId('example.com'), null);
  assert.equal(parseZoneId(''), null);
});

test('names: full names, cleaned; wildcard and IDN accepted', () => {
  assert.equal(parseName(' Home.Example.COM. '), 'home.example.com');
  assert.equal(parseName('https://home.example.com/path'), 'home.example.com');
  assert.equal(parseName('*.example.com'), '*.example.com');
  assert.equal(parseName('\\052.example.com'), '*.example.com');
  assert.equal(parseName('maison.café.fr'), 'maison.xn--caf-dma.fr');
  assert.equal(parseName('home'), null, 'a bare label is not a full name');
  assert.equal(parseName('a.*.example.com'), null);
  assert.equal(parseName('_wildcard.example.com'), null);
  assert.equal(nameId('*.example.com'), '_wildcard.example.com');
});

test('the names field: separators, duplicates, malformed', () => {
  assert.deepEqual(parseNames('a.example.com, b.example.com;a.example.com\n!!'), {
    names: ['a.example.com', 'b.example.com'],
    malformed: 1,
  });
});

test('the TTL: an integer in bounds, the default otherwise', () => {
  assert.equal(parseTtl(undefined), 300);
  assert.equal(parseTtl(''), 300);
  assert.equal(parseTtl('abc'), 300);
  assert.equal(parseTtl(10), 60);
  assert.equal(parseTtl('120'), 120);
  assert.equal(parseTtl(10 ** 9), 86400);
});

test('defaults: nothing configured, IPv4 only, French, 5 minutes', () => {
  const config = normalizeConfig({});
  assert.equal(config.missing, 'noAccessKey');
  assert.deepEqual(config.entries, []);
  assert.deepEqual(config.families, ['ipv4']);
  assert.equal(config.language, 'fr');
  assert.equal(config.interval_ms, 300000);
  assert.equal(config.ttl, DEFAULT_CONFIG.ttl);
});

test('a complete configuration gives one entry per name, sharing one hash', () => {
  const config = normalizeConfig({ ...VALID, names: 'a.example.com, *.example.com', ipv6: true });
  assert.equal(config.missing, null);
  assert.deepEqual(config.families, ['ipv4', 'ipv6']);
  assert.deepEqual(
    config.entries.map((entry) => [entry.name, entry.id]),
    [
      ['a.example.com', 'a.example.com'],
      ['*.example.com', '_wildcard.example.com'],
    ],
  );
  assert.equal(config.entries[0].hash, config.entries[1].hash);
  assert.ok(!config.entries[0].hash.includes(VALID.secret_access_key));
  const other = normalizeConfig({ ...VALID, names: 'a.example.com', ttl: 60 });
  assert.notEqual(other.entries[0].hash, config.entries[0].hash, 'a new TTL checks again');
});

test('booleans as Gladys may send them', () => {
  assert.deepEqual(normalizeConfig({ ...VALID, ipv4: 'false', ipv6: 'true' }).families, ['ipv6']);
  assert.equal(normalizeConfig({ ...VALID, ipv4: false }).missing, 'noFamily');
});

test('beyond the limit, names are ignored and counted', () => {
  const names = Array.from({ length: MAX_NAMES + 2 }, (_, i) => `h${i}.example.com`).join(',');
  const config = normalizeConfig({ ...VALID, names });
  assert.equal(config.entries.length, MAX_NAMES);
  assert.equal(config.malformed, 2);
});

test('what is missing, in the order of the form', () => {
  assert.equal(normalizeConfig({ access_key_id: 'short' }).missing, 'badAccessKey');
  assert.equal(normalizeConfig({ access_key_id: VALID.access_key_id }).missing, 'noSecret');
  assert.equal(normalizeConfig({ ...VALID, zone_id: '' }).missing, 'noZone');
  assert.equal(normalizeConfig({ ...VALID, zone_id: 'a b' }).missing, 'badZone');
  assert.equal(normalizeConfig({ ...VALID, names: '' }).noName, true);
});
