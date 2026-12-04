// -----------------------------------------------------------------------------
// The Route 53 client: the Signature Version 4 against the official AWS test
// vectors, and the answers captured from motoserver/moto.
// -----------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import { NetworkError } from '../src/http.js';
import {
  ERROR_KINDS,
  PERMANENT_KINDS,
  Route53Error,
  createClient,
  encode,
  parseError,
  plainName,
  sanitize,
  signRequest,
} from '../src/route53.js';
import { ZONE_ID, fixture } from './helpers/fakeRoute53.js';

// aws-sig-v4-test-suite (AWS documentation): get-vanilla and
// get-vanilla-query-order-key-case.
const VECTOR_CREDENTIALS = {
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
};
const VECTOR_DATE = new Date('2015-08-30T12:36:00Z');

test('SigV4: the official AWS test vectors', () => {
  const vanilla = signRequest(
    { method: 'GET', url: 'https://example.amazonaws.com/' },
    VECTOR_CREDENTIALS,
    VECTOR_DATE,
    { service: 'service' },
  );
  assert.equal(vanilla['x-amz-date'], '20150830T123600Z');
  assert.equal(
    vanilla.authorization,
    'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, ' +
      'SignedHeaders=host;x-amz-date, ' +
      'Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31',
  );
  const query = signRequest(
    { method: 'GET', url: 'https://example.amazonaws.com/?Param2=value2&Param1=value1' },
    VECTOR_CREDENTIALS,
    VECTOR_DATE,
    { service: 'service' },
  );
  assert.match(
    query.authorization,
    /Signature=b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500$/,
  );
  assert.equal(encode("a*b!c'(d)"), 'a%2Ab%21c%27%28d%29');
});

/** A client whose requests are recorded and answered from a list. */
function clientWith(answers) {
  const sent = [];
  const client = createClient({
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    now: () => new Date('2026-12-03T10:00:00Z'),
    request: async (url, options) => {
      sent.push({ url, ...options });
      const answer = answers.shift();
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    },
  });
  return { client, sent };
}

test('GetHostedZone: the zone name, signed for route53 in us-east-1', async () => {
  const { client, sent } = clientWith([{ status: 200, text: fixture('get-hosted-zone') }]);
  assert.equal(await client.getZoneName(ZONE_ID), 'example.com');
  assert.equal(sent[0].url, `https://route53.amazonaws.com/2013-04-01/hostedzone/${ZONE_ID}`);
  assert.match(sent[0].headers.authorization, /\/20261203\/us-east-1\/route53\/aws4_request, /);
  assert.equal(sent[0].headers['x-amz-date'], '20261203T100000Z');
});

test('ListResourceRecordSets: A and AAAA of the name only', async () => {
  const { client, sent } = clientWith([{ status: 200, text: fixture('list-a-aaaa') }]);
  const records = await client.getRecords(ZONE_ID, 'home.example.com');
  assert.deepEqual(records, {
    A: { ttl: 300, values: ['203.0.113.5'], alias: false, routed: false },
    AAAA: { ttl: 300, values: ['2001:db8::5'], alias: false, routed: false },
  });
  assert.match(sent[0].url, /\/rrset\?name=home\.example\.com&maxitems=20$/);
  const empty = clientWith([{ status: 200, text: fixture('list-empty') }]);
  assert.deepEqual(await empty.client.getRecords(ZONE_ID, 'home.example.com'), {});
});

test('ListResourceRecordSets: a wildcard, an alias, a weighted set, the next name', async () => {
  const set = (name, inner) =>
    `<ResourceRecordSet><Name>${name}</Name><Type>A</Type>${inner}</ResourceRecordSet>`;
  const text = fixture('list-empty').replace(
    '<ResourceRecordSets></ResourceRecordSets>',
    '<ResourceRecordSets>' +
      set(
        '\\052.example.com.',
        '<TTL>60</TTL><ResourceRecords><ResourceRecord><Value>192.0.2.1</Value></ResourceRecord></ResourceRecords>',
      ) +
      set('\\052.example.com.', '<SetIdentifier>b</SetIdentifier><Weight>1</Weight><TTL>60</TTL>') +
      set('home.example.com.', '<AliasTarget><DNSName>x.</DNSName></AliasTarget>') +
      '</ResourceRecordSets>',
  );
  const wildcard = clientWith([{ status: 200, text }]);
  const found = await wildcard.client.getRecords(ZONE_ID, '*.example.com');
  assert.equal(found.A.routed, true);
  const home = clientWith([{ status: 200, text }]);
  assert.equal((await home.client.getRecords(ZONE_ID, 'home.example.com')).A.alias, true);
  assert.equal(plainName('\\052.Example.com.'), '*.example.com');
});

test('ChangeResourceRecordSets: one UPSERT batch, escaped', async () => {
  const { client, sent } = clientWith([{ status: 200, text: fixture('change') }]);
  const id = await client.upsert(ZONE_ID, [
    { name: 'home.example.com', type: 'A', ttl: 300, value: '203.0.113.5' },
    { name: 'home.example.com', type: 'AAAA', ttl: 300, value: '2001:db8::5' },
  ]);
  assert.equal(id, '/change/C2682N5HXP0BZ4');
  assert.equal(sent[0].method, 'POST');
  assert.match(sent[0].url, /\/hostedzone\/Z0EXAMPLE1ZONE2ID3456\/rrset\/$/);
  assert.equal(sent[0].headers['content-type'], 'application/xml');
  assert.equal(sent[0].body.match(/<Action>UPSERT<\/Action>/g).length, 2);
  assert.match(sent[0].body, /<Type>AAAA<\/Type><TTL>300<\/TTL>/);
});

test('the errors captured on moto, by kind', () => {
  const cases = [
    ['no-such-hosted-zone', 404, ERROR_KINDS.ZONE, /^NoSuchHostedZone: /],
    ['invalid-change-batch', 400, ERROR_KINDS.INVALID, /^InvalidChangeBatch: RRSet/],
    ['access-denied', 403, ERROR_KINDS.DENIED, /^AccessDenied: /],
    ['signature-does-not-match', 403, ERROR_KINDS.CREDENTIALS, /^SignatureDoesNotMatch: /],
    ['invalid-client-token-id', 403, ERROR_KINDS.CREDENTIALS, /^InvalidClientTokenId: /],
  ];
  for (const [name, status, kind, answer] of cases) {
    const err = parseError(status, fixture(name));
    assert.equal(err.kind, kind, name);
    assert.match(err.answer, answer, name);
    assert.ok(PERMANENT_KINDS.includes(err.kind));
  }
  assert.equal(parseError(400, '<Error><Code>Throttling</Code></Error>').kind, ERROR_KINDS.SERVER);
  assert.equal(parseError(503, '<html>down</html>').answer, 'HTTP 503');
});

test('a network failure is "unreachable"; an answer never shows the secret', async () => {
  const down = clientWith([new NetworkError('ECONNREFUSED')]);
  await assert.rejects(down.client.getZoneName(ZONE_ID), (err) => {
    assert.ok(err instanceof Route53Error);
    assert.equal(err.kind, ERROR_KINDS.UNREACHABLE);
    return true;
  });
  const echo = clientWith([
    {
      status: 400,
      text: '<Error><Code>InvalidInput</Code><Message>wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY</Message></Error>',
    },
  ]);
  await assert.rejects(echo.client.getZoneName(ZONE_ID), (err) => {
    assert.ok(!err.message.includes('EXAMPLEKEY'));
    return true;
  });
  assert.equal(sanitize('key AKIAIOSFODNN7EXAMPLE here'), 'key … here');
});
