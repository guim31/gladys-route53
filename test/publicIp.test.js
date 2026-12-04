import test from 'node:test';
import assert from 'node:assert/strict';
import { NetworkError } from '../src/http.js';
import { SOURCES, detectAddress, isPublicAddress } from '../src/publicIp.js';

test('only a public unicast address can be a DNS record', () => {
  for (const address of ['203.0.113.5', '198.51.100.7', '81.2.69.160']) {
    assert.equal(isPublicAddress(address, 'ipv4'), true, address);
  }
  for (const address of [
    '10.0.0.1',
    '172.16.4.2',
    '192.168.1.1',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.1.1',
    '224.0.0.1',
    '0.0.0.0',
    '2001:db8::1',
    '<html>',
    '',
  ]) {
    assert.equal(isPublicAddress(address, 'ipv4'), false, address);
  }
  assert.equal(isPublicAddress('2001:db8::1', 'ipv6'), true);
  for (const address of ['fd00::1', 'fe80::1', '::1', '203.0.113.5']) {
    assert.equal(isPublicAddress(address, 'ipv6'), false, address);
  }
});

/** IP-echo services answering from a table url → address (null: down). */
const services = (answers) => {
  const calls = [];
  const request = async (url) => {
    calls.push(url);
    const answer = answers[url];
    if (!answer) {
      throw new NetworkError('ENETUNREACH');
    }
    return { status: 200, text: `${answer}\n` };
  };
  return { calls, request };
};
const [A, B, C] = SOURCES.ipv4.map((source) => source.url);

test('the known address confirmed by one service: one request', async () => {
  const { calls, request } = services({ [A]: '203.0.113.5', [B]: '203.0.113.5' });
  assert.deepEqual(await detectAddress({ family: 'ipv4', current: '203.0.113.5', request }), {
    reachable: true,
    address: '203.0.113.5',
    confirmed: true,
  });
  assert.deepEqual(calls, [A]);
});

test('a new address needs two services; the rotation spreads the load', async () => {
  const { calls, request } = services({
    [A]: '192.0.2.9',
    [B]: '198.51.100.7',
    [C]: '198.51.100.7',
  });
  const result = await detectAddress({ family: 'ipv4', current: '203.0.113.5', request });
  assert.deepEqual(result, { reachable: true, address: '198.51.100.7', confirmed: true });
  assert.deepEqual(calls, [A, B, C]);
  const second = services({ [B]: '198.51.100.7', [C]: '198.51.100.7' });
  await detectAddress({ family: 'ipv4', start: 1, request: second.request });
  assert.deepEqual(second.calls, [B, C]);
});

test('undecided: one service only, or none', async () => {
  const one = services({ [B]: '198.51.100.7' });
  assert.deepEqual(await detectAddress({ family: 'ipv4', current: null, request: one.request }), {
    reachable: true,
    address: null,
    confirmed: false,
  });
  const none = services({ [A]: '10.0.0.1' });
  assert.deepEqual(
    await detectAddress({ family: 'ipv4', current: '203.0.113.5', request: none.request }),
    { reachable: false, address: '203.0.113.5', confirmed: false },
  );
});
