// -----------------------------------------------------------------------------
// A fake internet for the tests: the IP-echo services and Amazon Route 53,
// behind the `request(url, options)` the integration is given. Route 53
// answers with the XML documents of test/fixtures/route53, captured from
// motoserver/moto (README.md there), and keeps its record sets in memory.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';
import { NetworkError } from '../../src/http.js';
import { SOURCES } from '../../src/publicIp.js';
import { signRequest, tagBlocks, tagText } from '../../src/route53.js';

/** Signs the request again with the secret Route 53 knows, as AWS does. */
function validSignature(url, options, secret) {
  const stamp = options.headers['x-amz-date'];
  const date = new Date(
    `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`,
  );
  const headers = options.body ? { 'content-type': options.headers['content-type'] } : {};
  const expected = signRequest(
    { method: options.method, url, headers, body: options.body ?? '' },
    { accessKeyId: ACCESS_KEY_ID, secretAccessKey: secret },
    date,
  );
  return expected.authorization === options.headers.authorization;
}

export const fixture = (name) =>
  readFileSync(new URL(`../fixtures/route53/${name}.xml`, import.meta.url), 'utf8');

export const ZONE_ID = 'Z0EXAMPLE1ZONE2ID3456';
export const ZONE = 'example.com';
export const ACCESS_KEY_ID = 'AKIAIOSFODNN7EXAMPLE';
export const SECRET = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
export const IPV4 = '203.0.113.5';
export const IPV4_NEW = '198.51.100.7';
export const IPV6 = '2001:db8::5';
export const ENDPOINT = 'https://route53.amazonaws.com';

const rrset = (name, type, set) =>
  `<ResourceRecordSet><Name>${name.replace('*', '\\052')}.</Name><Type>${type}</Type>` +
  (set.alias
    ? '<AliasTarget><HostedZoneId>Z2FDTNDATAQYW2</HostedZoneId><DNSName>d111.cloudfront.net.</DNSName><EvaluateTargetHealth>false</EvaluateTargetHealth></AliasTarget>'
    : `<TTL>${set.ttl}</TTL><ResourceRecords>${set.values
        .map((value) => `<ResourceRecord><Value>${value}</Value></ResourceRecord>`)
        .join('')}</ResourceRecords>`) +
  '</ResourceRecordSet>';

export function createFakeInternet() {
  const fake = {
    ipv4: IPV4,
    ipv6: null, // the Docker bridge of the tests has no IPv6 by default
    liar: null, // one IP-echo service answering this instead
    down: null, // a NetworkError code for Route 53
    answer: null, // { status, text } forced for every Route 53 request
    secret: SECRET,
    denied: false, // the key has no permission on ChangeResourceRecordSets
    // name → { A: { ttl, values, alias? }, AAAA: ... }
    records: {},
    sourceCalls: 0,
    calls: [], // { action, ... }
    get changes() {
      return fake.calls.filter((call) => call.action === 'change');
    },
    async request(url, options = {}) {
      for (const family of ['ipv4', 'ipv6']) {
        const index = SOURCES[family].findIndex((source) => source.url === url);
        if (index >= 0) {
          fake.sourceCalls += 1;
          const value = family === 'ipv4' && index === 0 && fake.liar ? fake.liar : fake[family];
          if (!value) {
            throw new NetworkError('ENETUNREACH');
          }
          return { status: 200, text: `${value}\n` };
        }
      }
      const parsed = new URL(url);
      if (parsed.origin !== ENDPOINT) {
        throw new Error(`unexpected request to ${parsed.hostname}`);
      }
      const auth = options.headers?.authorization ?? '';
      if (!auth.startsWith(`AWS4-HMAC-SHA256 Credential=${ACCESS_KEY_ID}/`)) {
        throw new Error('unsigned request');
      }
      const match = /^\/2013-04-01\/hostedzone\/([^/]+)(\/rrset\/?)?$/.exec(parsed.pathname);
      const action = !match[2] ? 'zone' : options.method === 'POST' ? 'change' : 'list';
      const call = { action, zone: match[1] };
      fake.calls.push(call);
      if (fake.down) {
        throw new NetworkError(fake.down);
      }
      if (fake.answer) {
        return fake.answer;
      }
      if (!validSignature(url, options, fake.secret)) {
        return { status: 403, text: fixture('signature-does-not-match') };
      }
      if (match[1] !== ZONE_ID) {
        return { status: 404, text: fixture('no-such-hosted-zone') };
      }
      if (action === 'zone') {
        return { status: 200, text: fixture('get-hosted-zone') };
      }
      if (action === 'list') {
        const name = parsed.searchParams.get('name');
        call.name = name;
        const sets = fake.records[name] ?? {};
        const body = Object.entries(sets)
          .map(([type, set]) => rrset(name, type, set))
          .join('');
        return {
          status: 200,
          text: fixture('list-empty').replace(
            '<ResourceRecordSets></ResourceRecordSets>',
            `<ResourceRecordSets>${body}</ResourceRecordSets>`,
          ),
        };
      }
      if (fake.denied) {
        return { status: 403, text: fixture('access-denied') };
      }
      call.changes = tagBlocks(options.body, 'Change').map((change) => ({
        action: tagText(change, 'Action'),
        name: tagText(change, 'Name'),
        type: tagText(change, 'Type'),
        ttl: Number(tagText(change, 'TTL')),
        value: tagText(change, 'Value'),
      }));
      for (const change of call.changes) {
        if (change.name !== ZONE && !change.name.endsWith(`.${ZONE}`)) {
          return { status: 400, text: fixture('invalid-change-batch') };
        }
      }
      for (const change of call.changes) {
        fake.records[change.name] ??= {};
        fake.records[change.name][change.type] = { ttl: change.ttl, values: [change.value] };
      }
      return { status: 200, text: fixture('change') };
    },
  };
  return fake;
}

export function createMemoryStore(initial = {}) {
  return {
    data: structuredClone(initial),
    saves: 0,
    async load() {
      return structuredClone(this.data);
    },
    save(data) {
      this.data = structuredClone(data);
      this.saves += 1;
      return Promise.resolve();
    },
    flush() {
      return Promise.resolve();
    },
  };
}

/** Timers run by hand: `timers.pending` lists them, `timers.runAll()` fires them. */
export function createManualTimers() {
  const timers = {
    pending: [],
    set(callback, delay) {
      const timer = { callback, delay };
      timers.pending.push(timer);
      return timer;
    },
    clear(timer) {
      timers.pending = timers.pending.filter((entry) => entry !== timer);
    },
    /** Fires every pending timer once; resolves once the callbacks settled. */
    async runAll() {
      const due = timers.pending;
      timers.pending = [];
      await Promise.all(due.map((timer) => timer.callback()));
    },
  };
  return timers;
}
