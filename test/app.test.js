// -----------------------------------------------------------------------------
// The integration end to end, against the fake Gladys of the SDK and the fake
// internet: Route 53 is read first, and only what differs is changed.
// -----------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import {
  ACTION_KEY,
  FORCE_COOLDOWN_MS,
  RETRY_FIRST_MS,
  SCENE_ACTION_KEY,
  TRIGGERS,
  VERIFY_MS,
  retryDelay,
  sameAddress,
} from '../src/app.js';
import { WIDGET_ACTION, WIDGET_KEY } from '../src/widgets.js';
import { IPV4, IPV4_NEW, IPV6, SECRET, createFakeInternet } from './helpers/fakeRoute53.js';
import { BASE_CONFIG, createWorld } from './helpers/world.js';

const APEX = 'ext:test-integration:record:example.com';
const HOME = 'ext:test-integration:record:home.example.com';
const PUBLIC = 'ext:test-integration:public:home';
const events = (world, key) => world.fake.sceneEvents.filter((event) => event.key === key);
const actions = (world) => world.internet.calls.map((call) => call.action);

test('the first check reads the zone and each name, then UPSERTs the A records', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  assert.deepEqual(actions(world), ['zone', 'list', 'change', 'list', 'change']);
  assert.deepEqual(world.internet.changes[0].changes, [
    { action: 'UPSERT', name: 'example.com', type: 'A', ttl: 300, value: IPV4 },
  ]);
  assert.equal(world.fake.lastState(`${APEX}:ipv4`), IPV4);
  assert.equal(world.fake.lastState(`${APEX}:result`), 'Up to date');
  assert.equal(world.fake.lastState(`${APEX}:last_update`), '2026-12-03 10:00');
  assert.equal(world.fake.lastState(`${HOME}:ipv4`), IPV4);
  assert.equal(world.fake.lastState(`${PUBLIC}:ipv4`), IPV4);
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
  assert.deepEqual(
    world.fake.discoveredDevices.map((device) => device.name),
    ['example.com (Route 53)', 'home.example.com (Route 53)', 'Public address (Route 53)'],
  );
  assert.equal(events(world, TRIGGERS.RECORD_UPDATED).length, 2);
  assert.equal(world.timers.pending.at(-1).delay, 300000, 'next check after the interval');
});

test('a record already right is read, not changed, and fires nothing', async (t) => {
  const internet = createFakeInternet();
  internet.records['home.example.com'] = { A: { ttl: 300, values: [IPV4] } };
  const world = await createWorld({
    internet,
    config: { ...BASE_CONFIG, names: 'home.example.com' },
  });
  t.after(() => world.app.stop());
  assert.deepEqual(actions(world), ['zone', 'list']);
  assert.equal(world.fake.lastState(`${HOME}:result`), 'Up to date');
  assert.equal(events(world, TRIGGERS.RECORD_UPDATED).length, 0);
});

test('a different TTL is corrected', async (t) => {
  const internet = createFakeInternet();
  internet.records['home.example.com'] = { A: { ttl: 3600, values: [IPV4] } };
  const world = await createWorld({
    internet,
    config: { ...BASE_CONFIG, names: 'home.example.com', ttl: 120 },
  });
  t.after(() => world.app.stop());
  assert.equal(world.internet.changes[0].changes[0].ttl, 120);
});

test('an unchanged address calls no Route 53, one IP-echo service only', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  const calls = world.internet.calls.length;
  const sources = world.internet.sourceCalls;
  world.advance(300000);
  await world.timers.runAll();
  assert.equal(world.internet.calls.length, calls);
  assert.equal(world.internet.sourceCalls - sources, 1);
});

test('the records are read again once a day, and a change by hand corrected', async (t) => {
  const world = await createWorld({ config: { ...BASE_CONFIG, names: 'home.example.com' } });
  t.after(() => world.app.stop());
  world.internet.records['home.example.com'].A.values = ['192.0.2.1'];
  world.advance(VERIFY_MS);
  await world.timers.runAll();
  assert.deepEqual(actions(world), ['zone', 'list', 'change', 'list', 'change']);
  assert.deepEqual(world.internet.records['home.example.com'].A.values, [IPV4]);
});

test('a restart with the stored state sends nothing to Route 53', async (t) => {
  const first = await createWorld();
  await first.app.stop();
  assert.ok(!JSON.stringify(first.store.data).includes(SECRET), 'no secret under /data');
  const calls = first.internet.calls.length;
  const world = await createWorld({ stored: first.store.data, internet: first.internet });
  t.after(() => world.app.stop());
  assert.equal(world.internet.calls.length, calls);
  assert.equal(world.fake.lastState(`${APEX}:result`), 'Up to date');
});

test('a new public address: one trigger, one change per name', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  world.internet.ipv4 = IPV4_NEW;
  world.advance(300000);
  await world.timers.runAll();
  assert.deepEqual(
    world.internet.changes.slice(2).map((call) => call.changes[0].value),
    [IPV4_NEW, IPV4_NEW],
  );
  assert.equal(world.internet.calls.filter((call) => call.action === 'zone').length, 1);
  assert.deepEqual(events(world, TRIGGERS.PUBLIC_IP_CHANGED), [
    {
      key: TRIGGERS.PUBLIC_IP_CHANGED,
      data: { family: 'ipv4', ip: IPV4_NEW, previous_ip: IPV4 },
    },
  ]);
  assert.deepEqual(events(world, TRIGGERS.RECORD_UPDATED).at(-1).data, {
    device: HOME,
    name: 'home.example.com',
    ipv4: IPV4_NEW,
    ipv6: '',
  });
  assert.equal(world.fake.lastState(`${APEX}:ipv4`), IPV4_NEW);
  assert.equal(world.fake.lastState(`${APEX}:last_update`), '2026-12-03 10:05');
});

test('one lying IP-echo service never moves a record', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  world.internet.liar = '192.0.2.66';
  for (let i = 0; i < 3; i += 1) {
    world.advance(300000);
    await world.timers.runAll();
  }
  assert.equal(world.internet.changes.length, 2);
  assert.equal(events(world, TRIGGERS.PUBLIC_IP_CHANGED).length, 0);
});

test('IPv4 and IPv6: one change batch with A and AAAA, IPv6 features', async (t) => {
  const internet = createFakeInternet();
  internet.ipv6 = IPV6;
  const world = await createWorld({
    internet,
    config: { ...BASE_CONFIG, names: 'home.example.com', ipv6: true },
  });
  t.after(() => world.app.stop());
  assert.deepEqual(
    world.internet.changes[0].changes.map((change) => [change.type, change.value]),
    [
      ['A', IPV4],
      ['AAAA', IPV6],
    ],
  );
  assert.equal(world.fake.lastState(`${HOME}:ipv6`), IPV6);
  assert.equal(world.fake.lastState(`${PUBLIC}:ipv6`), IPV6);
  assert.ok(world.fake.discoveredDevices[0].features.some((f) => f.external_id.endsWith(':ipv6')));
  // Route 53 writes IPv6 its own way: the same address is not changed again.
  internet.records['home.example.com'].AAAA.values = ['2001:DB8:0::5'];
  assert.ok(sameAddress('2001:DB8:0::5', IPV6));
  world.advance(VERIFY_MS);
  await world.timers.runAll();
  assert.equal(world.internet.changes.length, 1);
});

test('IPv6 only, unreadable: nothing sent, said in the status', async (t) => {
  const world = await createWorld({
    config: { ...BASE_CONFIG, ipv4: false, ipv6: true },
  });
  t.after(() => world.app.stop());
  assert.deepEqual(actions(world), []);
  assert.match(world.fake.connectionStatus.message.en, /IPv6 cannot be read/);
  assert.ok(!world.fake.discoveredDevices[0].features.some((f) => f.external_id.endsWith(':ipv4')));
});

test('IPv6 turned on but unreadable: the A records still follow', async (t) => {
  const world = await createWorld({ config: { ...BASE_CONFIG, ipv6: true } });
  t.after(() => world.app.stop());
  assert.equal(world.internet.changes.length, 2);
  assert.equal(world.fake.lastState(`${APEX}:ipv4`), IPV4);
  assert.match(world.fake.connectionStatus.message.fr, /IPv6 publique/);
});

test('a wrong secret: refused once, not retried until the address changes', async (t) => {
  const world = await createWorld({
    config: { ...BASE_CONFIG, secret_access_key: 'wrong/secret/key', language: 'fr' },
  });
  t.after(() => world.app.stop());
  assert.deepEqual(actions(world), ['zone'], 'the zone-wide error stops at the first call');
  assert.equal(world.fake.lastState(`${APEX}:result`), "Clé d'accès refusée");
  assert.equal(world.fake.lastState(`${HOME}:result`), "Clé d'accès refusée");
  assert.equal(world.fake.connectionStatus.connected, false);
  assert.match(world.fake.connectionStatus.message.fr, /AWS refuse la clé/);
  const [event] = events(world, TRIGGERS.UPDATE_FAILED);
  assert.equal(event.data.reason, 'credentials');
  assert.match(event.data.error, /^SignatureDoesNotMatch: /);
  assert.equal(events(world, TRIGGERS.UPDATE_FAILED).length, 2, 'one per name');
  world.advance(3 * 3600 * 1000);
  await world.timers.runAll();
  assert.equal(world.internet.calls.length, 1, 'not retried');
  // The right secret: checked at once.
  await world.fake.configUpdated(BASE_CONFIG);
  await world.timers.runAll();
  assert.equal(world.internet.changes.length, 2);
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
});

test('an unknown zone, and a name outside the zone', async (t) => {
  const world = await createWorld({
    config: { ...BASE_CONFIG, names: 'home.example.com, nas.example.org' },
  });
  t.after(() => world.app.stop());
  const outside = 'ext:test-integration:record:nas.example.org';
  assert.equal(world.fake.lastState(`${outside}:result`), 'Name outside the zone');
  assert.equal(world.fake.lastState(`${HOME}:result`), 'Up to date');
  assert.match(world.fake.connectionStatus.message.en, /does not belong to the hosted zone/);
  const other = await createWorld({ config: { ...BASE_CONFIG, zone_id: 'Z9UNKNOWN' } });
  t.after(() => other.app.stop());
  assert.equal(other.fake.lastState(`${APEX}:result`), 'Hosted zone not found');
  assert.match(other.fake.connectionStatus.message.en, /does not find the hosted zone/);
});

test('permission denied on the change: per name, said in the status', async (t) => {
  const internet = createFakeInternet();
  internet.denied = true;
  const world = await createWorld({ internet });
  t.after(() => world.app.stop());
  assert.deepEqual(actions(world), ['zone', 'list', 'change', 'list', 'change']);
  assert.equal(world.fake.lastState(`${HOME}:result`), 'Permission denied');
  assert.match(world.fake.connectionStatus.message.en, /lacks a permission/);
});

test('an alias record is left untouched', async (t) => {
  const internet = createFakeInternet();
  internet.records['example.com'] = { A: { alias: true } };
  const world = await createWorld({ internet });
  t.after(() => world.app.stop());
  assert.equal(world.internet.changes.length, 1, 'only home.example.com');
  assert.equal(world.fake.lastState(`${APEX}:result`), 'Alias or routing record in place');
});

test('Route 53 unreachable: retried with a growing delay, then recovers', async (t) => {
  const internet = createFakeInternet();
  internet.down = 'ECONNREFUSED';
  const world = await createWorld({ internet });
  t.after(() => world.app.stop());
  assert.equal(world.internet.calls.length, 1);
  assert.equal(world.fake.connectionStatus.connected, false);
  world.advance(RETRY_FIRST_MS - 1000);
  await world.timers.runAll();
  assert.equal(world.internet.calls.length, 1, 'not before the delay');
  world.advance(1000);
  await world.timers.runAll();
  assert.equal(world.internet.calls.length, 2);
  assert.equal(retryDelay(2), 2 * RETRY_FIRST_MS);
  assert.equal(retryDelay(20), 3600 * 1000);
  internet.down = null;
  world.advance(retryDelay(2));
  await world.timers.runAll();
  assert.equal(world.internet.changes.length, 2);
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
  assert.equal(events(world, TRIGGERS.UPDATE_FAILED).length, 2, 'once per name');
});

test('throttling is retried, not taken as a refusal', async (t) => {
  const internet = createFakeInternet();
  internet.answer = {
    status: 400,
    text: '<ErrorResponse><Error><Type>Sender</Type><Code>Throttling</Code><Message>Rate exceeded</Message></Error></ErrorResponse>',
  };
  const world = await createWorld({ internet, config: { ...BASE_CONFIG, names: 'example.com' } });
  t.after(() => world.app.stop());
  assert.equal(world.fake.lastState(`${APEX}:result`), 'Route 53 error');
  assert.match(world.fake.connectionStatus.message.en, /will be retried/);
});

test('the public address unreadable: nothing sent, said in the status', async (t) => {
  const internet = createFakeInternet();
  internet.ipv4 = null;
  const world = await createWorld({ internet });
  t.after(() => world.app.stop());
  assert.equal(internet.calls.length, 0);
  assert.match(world.fake.connectionStatus.message.en, /public address cannot be read/);
  assert.equal(world.fake.lastState(`${APEX}:result`), 'Waiting');
  const ack = await world.fake.action(ACTION_KEY, {});
  assert.equal(ack.success, false);
  assert.match(ack.error.en, /Public address unknown/);
});

test('the "Update now" action: green on success, red on failure, once a minute', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  const ok = await world.fake.action(ACTION_KEY, {});
  assert.equal(ok.success, true);
  assert.equal(ok.data.message.fr, 'Route 53 : 2 nom(s) sur 2 à jour.');
  assert.equal(world.internet.calls.filter((c) => c.action === 'list').length, 4, 'read again');
  assert.equal(world.internet.changes.length, 2, 'nothing to change');
  const busy = await world.fake.action(ACTION_KEY, {});
  assert.equal(busy.success, false);
  assert.match(busy.error.fr, /réessayez dans une minute/);
  world.advance(FORCE_COOLDOWN_MS);
  world.internet.down = 'ETIMEDOUT';
  const failed = await world.fake.action(ACTION_KEY, {});
  assert.equal(failed.success, false);
  assert.equal(failed.error.fr, 'Route 53 : 2 nom(s) non mis à jour : Route 53 injoignable.');
});

test('the action without configuration fails in red, saying what is missing', async (t) => {
  const world = await createWorld({ config: {} });
  t.after(() => world.app.stop());
  const ack = await world.fake.action(ACTION_KEY, {});
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /Aucune clé d'accès/);
  assert.equal(world.fake.connectionStatus.connected, false);
  assert.deepEqual(world.fake.discoveredDevices, []);
  const steps = [
    [{ access_key_id: 'nope' }, /access key ID is not valid/],
    [{ access_key_id: BASE_CONFIG.access_key_id }, /No secret access key/],
    [{ ...BASE_CONFIG, zone_id: '' }, /No hosted zone ID/],
    [{ ...BASE_CONFIG, zone_id: 'not a zone' }, /hosted zone ID is not valid/],
    [{ ...BASE_CONFIG, ipv4: false }, /Neither IPv4 nor IPv6/],
    [{ ...BASE_CONFIG, names: '!!' }, /No valid name/],
  ];
  for (const [config, message] of steps) {
    await world.fake.configUpdated(config);
    assert.match(world.fake.connectionStatus.message.en, message);
  }
  assert.equal(world.internet.calls.length, 0);
});

test('the scene action returns its outputs, and fails when a name was not updated', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  const ack = await world.fake.sceneAction(SCENE_ACTION_KEY, {});
  assert.equal(ack.success, true);
  assert.deepEqual(ack.data.outputs, { updated: 2, ipv4: IPV4, ipv6: '' });
  world.advance(FORCE_COOLDOWN_MS);
  world.internet.answer = { status: 503, text: '<html>Service Unavailable</html>' };
  const failed = await world.fake.sceneAction(SCENE_ACTION_KEY, {});
  assert.equal(failed.success, false);
  assert.match(failed.error.en, /Route 53 error/);
});

test('the widget: valid content, rows per name, its button forces an update', async (t) => {
  const world = await createWorld({
    devices: [{ external_id: HOME, name: 'My home', features: [] }],
  });
  t.after(() => world.app.stop());
  const ack = await world.fake.widgetGet(WIDGET_KEY, { settings: {}, language: 'de' });
  const content = ack.data.content;
  assert.deepEqual(validateWidgetContent(content), []);
  const status = content.components.find((component) => component.type === 'status');
  assert.deepEqual(
    status.items.map((item) => [item.label, item.value]),
    [
      ['Öffentliche IPv4', IPV4],
      ['example.com', IPV4],
      ['My home', IPV4],
    ],
  );
  const hidden = await world.fake.widgetGet(WIDGET_KEY, {
    settings: { show_public_ip: false, show_update_button: false },
    language: 'en',
  });
  assert.ok(!hidden.data.content.components.some((component) => component.type === 'button'));
  assert.equal(hidden.data.content.components.find((c) => c.type === 'status').items.length, 2);
  const tap = await world.fake.widgetAction(WIDGET_KEY, WIDGET_ACTION, {}, { settings: {} });
  assert.equal(tap.success, true);
  assert.equal(world.internet.calls.filter((c) => c.action === 'list').length, 4);
});

test('the widget without configuration says what to do', async (t) => {
  const world = await createWorld({ config: {} });
  t.after(() => world.app.stop());
  const ack = await world.fake.widgetGet(WIDGET_KEY, { settings: {}, language: 'en' });
  assert.deepEqual(validateWidgetContent(ack.data.content), []);
  assert.match(ack.data.content.components[0].text, /No access key/);
});

test('the widget shows 8 names and both public addresses in 10 rows', async (t) => {
  const names = Array.from({ length: 8 }, (_, i) => `h${i}.example.com`);
  const internet = createFakeInternet();
  internet.ipv6 = IPV6;
  const world = await createWorld({
    internet,
    config: { ...BASE_CONFIG, names: names.join(','), ipv6: true },
  });
  t.after(() => world.app.stop());
  const ack = await world.fake.widgetGet(WIDGET_KEY, { settings: {}, language: 'en' });
  assert.deepEqual(validateWidgetContent(ack.data.content), []);
  const rows = ack.data.content.components.find((c) => c.type === 'status').items;
  assert.equal(rows.length, 10);
});

test('a device added in Gladys gets every state again, and the widget a refresh', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  const device = world.fake.discoveredDevices[0];
  const before = world.fake.states.length;
  const refreshes = world.fake.widgetRefreshes.length;
  await world.fake.deviceCreated(device);
  const sent = world.fake.states.slice(before).map((state) => state.device_feature_external_id);
  assert.ok(sent.includes(`${APEX}:ipv4`));
  assert.ok(sent.includes(`${APEX}:result`));
  assert.ok(sent.includes(`${APEX}:last_update`));
  assert.ok(world.fake.widgetRefreshes.length > refreshes);
});

test('a new configuration checks at once; a removed name is forgotten', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  await world.fake.configUpdated({ ...BASE_CONFIG, names: 'example.com, *.example.com' });
  await world.timers.runAll();
  assert.deepEqual(Object.keys(world.store.data.records).sort(), [
    '_wildcard.example.com',
    'example.com',
  ]);
  assert.equal(world.internet.changes.length, 3, 'only the new name is changed');
  assert.equal(world.internet.changes[2].changes[0].name, '*.example.com');
  assert.equal(world.fake.discoveredDevices[1].name, '*.example.com (Route 53)');
  // The wildcard, as Route 53 lists it (\052), is recognized: no change a day later.
  world.advance(VERIFY_MS);
  await world.timers.runAll();
  assert.equal(world.internet.changes.length, 3);
});

test('"Update now" without a public address read now: red, nothing sent', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  const calls = world.internet.calls.length;
  world.internet.ipv4 = null;
  const ack = await world.fake.action(ACTION_KEY, {});
  assert.equal(ack.success, false);
  assert.match(ack.error.en, /Public address unknown/);
  assert.equal(world.internet.calls.length, calls, 'the old address is not sent again');
});

test('saving the configuration again retries a refused name once', async (t) => {
  const internet = createFakeInternet();
  internet.denied = true;
  const world = await createWorld({ internet, config: { ...BASE_CONFIG, names: 'example.com' } });
  t.after(() => world.app.stop());
  assert.equal(world.internet.changes.length, 1);
  internet.denied = false; // the user fixed the policy
  await world.fake.configUpdated({ ...BASE_CONFIG, names: 'example.com' });
  await world.timers.runAll();
  assert.equal(world.internet.changes.length, 2);
  assert.equal(world.fake.lastState(`${APEX}:result`), 'Up to date');
});

test('a restart does not retry a refused name', async (t) => {
  const internet = createFakeInternet();
  internet.denied = true;
  const config = { ...BASE_CONFIG, names: 'example.com' };
  const first = await createWorld({ internet, config });
  await first.app.stop();
  const calls = internet.calls.length;
  const world = await createWorld({ config, stored: first.store.data, internet });
  t.after(() => world.app.stop());
  assert.equal(internet.calls.length, calls, 'nothing sent at the restart');
});

test('a name removed during a check is forgotten', async (t) => {
  const world = await createWorld({ check: false });
  t.after(() => world.app.stop());
  const original = world.internet.request;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  world.internet.request = async (url, options) => {
    if (url.includes('route53')) {
      await gate;
    }
    return original(url, options);
  };
  const first = world.timers.runAll();
  await new Promise((resolve) => setImmediate(resolve));
  await world.fake.configUpdated({ ...BASE_CONFIG, names: 'example.com' });
  release();
  await first;
  await world.timers.runAll();
  assert.deepEqual(Object.keys(world.store.data.records), ['example.com']);
});

test('IPv6 turned off then on again sends no address it cannot confirm now', async (t) => {
  const internet = createFakeInternet();
  internet.ipv6 = IPV6;
  const config = { ...BASE_CONFIG, names: 'home.example.com', ipv6: true };
  const world = await createWorld({ internet, config });
  t.after(() => world.app.stop());
  await world.fake.configUpdated({ ...config, ipv6: false });
  await world.timers.runAll();
  internet.ipv6 = null;
  internet.records['home.example.com'].AAAA.values = ['2001:db8::99'];
  await world.fake.configUpdated(config);
  await world.timers.runAll();
  assert.deepEqual(internet.records['home.example.com'].AAAA.values, ['2001:db8::99']);
  assert.match(world.fake.connectionStatus.message.en, /IPv6 cannot be read/);
});

test('the public address lost after a success is said in the status, then recovers', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  world.internet.ipv4 = null;
  world.advance(300000);
  await world.timers.runAll();
  assert.match(world.fake.connectionStatus.message.en, /public address cannot be read/);
  world.internet.ipv4 = IPV4;
  world.advance(300000);
  await world.timers.runAll();
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
});

test('a failed update arms the timer for its retry, before the interval', async (t) => {
  const internet = createFakeInternet();
  internet.down = 'ECONNREFUSED';
  const world = await createWorld({ internet, config: { ...BASE_CONFIG, interval: '3600' } });
  t.after(() => world.app.stop());
  assert.equal(world.timers.pending.at(-1).delay, RETRY_FIRST_MS);
});

test('a retry already due without an address to send never loops the timer', async (t) => {
  const internet = createFakeInternet();
  internet.answer = { status: 500, text: '<html>error</html>' };
  const world = await createWorld({ internet, config: { ...BASE_CONFIG, names: 'example.com' } });
  t.after(() => world.app.stop());
  await world.fake.configUpdated({ ...BASE_CONFIG, names: 'example.com', ipv4: false, ipv6: true });
  world.advance(RETRY_FIRST_MS * 2);
  for (let i = 0; i < 3; i += 1) {
    await world.timers.runAll();
    assert.equal(world.timers.pending.at(-1).delay, 300000);
  }
});
