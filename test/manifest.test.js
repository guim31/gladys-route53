// -----------------------------------------------------------------------------
// Consistency checks between `gladys-assistant-integration.json` and the code.
// The manifest is validated by the store indexer, but nothing there can know
// which handlers the code actually registers — these tests keep both in sync.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DEFAULT_CONFIG, INTERVALS, LANGUAGES, TTL_MAX, TTL_MIN } from '../src/config.js';
import { ACTION_KEY, FAILURE_REASONS, SCENE_ACTION_KEY, TRIGGERS } from '../src/app.js';
import { WIDGET_KEY } from '../src/widgets.js';
import { IPV4_NEW } from './helpers/fakeRoute53.js';
import { BASE_CONFIG, createWorld } from './helpers/world.js';

const manifest = JSON.parse(
  await readFile(new URL('../gladys-assistant-integration.json', import.meta.url), 'utf8'),
);
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

const allFields = [
  ...(manifest.config_schema ?? []),
  ...[
    ...(manifest.actions ?? []),
    ...(manifest.scene_triggers ?? []),
    ...(manifest.scene_actions ?? []),
  ].flatMap((item) => item.fields ?? []),
  ...(manifest.widgets ?? []).flatMap((widget) => widget.settings ?? []),
];

const keysOf = (list) => (list ?? []).map((entry) => entry.key);

function minGladysVersion() {
  const match = manifest.gladys_version.match(/>=\s*(\d+)\.(\d+)\.(\d+)/);
  assert.ok(match, 'gladys_version must declare a minimum version');
  return match.slice(1).map(Number);
}

function isAtLeast(version, required) {
  for (let i = 0; i < required.length; i += 1) {
    if (version[i] !== required[i]) {
      return version[i] > required[i];
    }
  }
  return true;
}

test('identity: a cloud device integration, in the network category', () => {
  assert.equal(manifest.name, 'Route 53 Dynamic DNS');
  assert.equal(manifest.type, 'device');
  assert.match(manifest.docker_image, /^ghcr\.io\/guim31\/gladys-route53:/);
  assert.equal(
    manifest.cover_image,
    'https://raw.githubusercontent.com/guim31/gladys-route53/main/cover.png',
  );
  // Every update goes to AWS, and the address is read from the internet.
  assert.deepEqual(manifest.transports, ['cloud']);
  assert.deepEqual(manifest.categories, ['network']);
  assert.equal(manifest.gladys_version, '>=5.1.0');
});

test('the secret access key is a secret, and nothing is required', () => {
  // A required secret would block saving the form again: Gladys never sends
  // a secret back to the browser. The connection status says what is missing.
  const fields = manifest.config_schema.filter((field) => field.type !== 'section');
  assert.deepEqual(
    fields.map((field) => [field.key, field.type, field.required]),
    [
      ['access_key_id', 'string', false],
      ['secret_access_key', 'secret', false],
      ['zone_id', 'string', false],
      ['names', 'string', false],
      ['ttl', 'number', false],
      ['ipv4', 'boolean', false],
      ['ipv6', 'boolean', false],
      ['interval', 'select', false],
      ['language', 'select', false],
    ],
  );
});

test('the selects offer the values of the code', () => {
  const field = (key) => manifest.config_schema.find((entry) => entry.key === key);
  assert.deepEqual(
    field('language').options.map((option) => option.value),
    LANGUAGES,
  );
  assert.deepEqual(
    field('interval').options.map((option) => Number(option.value)),
    INTERVALS,
  );
});

test('the TTL field has the bounds of the code, in whole seconds', () => {
  const ttl = manifest.config_schema.find((entry) => entry.key === 'ttl');
  assert.equal(ttl.min, TTL_MIN);
  assert.equal(ttl.max, TTL_MAX);
  assert.ok(Number.isInteger(ttl.default) && (ttl.default - TTL_MIN) % 1 === 0);
});

test('every manifest action, scene action and widget has a handler', async (t) => {
  assert.deepEqual(keysOf(manifest.actions), [ACTION_KEY]);
  assert.deepEqual(keysOf(manifest.scene_actions), [SCENE_ACTION_KEY]);
  assert.deepEqual(keysOf(manifest.widgets), [WIDGET_KEY]);
  const world = await createWorld();
  t.after(() => world.app.stop());
  assert.equal((await world.fake.action(ACTION_KEY, {})).success, true);
  world.advance(60000);
  const ack = await world.fake.sceneAction(SCENE_ACTION_KEY, {});
  assert.equal(ack.success, true);
  assert.deepEqual(
    Object.keys(ack.data.outputs).sort(),
    keysOf(manifest.scene_actions[0].outputs).sort(),
  );
  const widget = await world.fake.widgetGet(WIDGET_KEY, { settings: {}, language: 'en' });
  assert.equal(widget.success, true);
});

test('the triggers fired by the code are the declared ones, with their variables', async (t) => {
  assert.deepEqual(keysOf(manifest.scene_triggers).sort(), Object.values(TRIGGERS).sort());
  const declared = (key) => manifest.scene_triggers.find((trigger) => trigger.key === key);
  const failed = declared(TRIGGERS.UPDATE_FAILED);
  assert.deepEqual(
    failed.fields.find((field) => field.key === 'reason').options.map((option) => option.value),
    FAILURE_REASONS,
  );
  const world = await createWorld({
    config: { ...BASE_CONFIG, names: 'example.com, nas.example.org' },
  });
  t.after(() => world.app.stop());
  world.internet.ipv4 = IPV4_NEW;
  world.advance(300000);
  await world.timers.runAll();
  for (const trigger of manifest.scene_triggers) {
    const event = world.fake.sceneEvents.find((entry) => entry.key === trigger.key);
    assert.ok(event, `${trigger.key} fired`);
    const keys = [...keysOf(trigger.variables), ...keysOf(trigger.fields)];
    assert.deepEqual(Object.keys(event.data).sort(), [...new Set(keys)].sort(), trigger.key);
  }
});

test('scene triggers, scene actions and widgets require Gladys >= 5.1.0', () => {
  assert.ok(isAtLeast(minGladysVersion(), [5, 1, 0]));
  assert.ok(manifest.categories.length >= 1 && manifest.categories.length <= 3);
});

test('config_schema defaults stay consistent with DEFAULT_CONFIG', () => {
  for (const field of manifest.config_schema) {
    if (field.type !== 'section') {
      assert.ok(field.key in DEFAULT_CONFIG, `DEFAULT_CONFIG.${field.key} is missing`);
    }
    if (field.default !== undefined) {
      assert.equal(DEFAULT_CONFIG[field.key], field.default, field.key);
    }
  }
});

test('section fields are purely presentational', () => {
  const sections = manifest.config_schema.filter((f) => f.type === 'section');
  assert.ok(sections.length > 0);
  for (const section of sections) {
    assert.equal(section.required, undefined);
    assert.equal(section.default, undefined);
    assert.equal(section.placeholder, undefined);
    assert.ok(!(section.key in DEFAULT_CONFIG));
    for (const link of section.links ?? []) {
      assert.match(link.url, /^https:\/\//, 'section links must be https');
    }
  }
});

test('the manifest version is the package version, and the image is tagged with it', () => {
  assert.equal(manifest.version, pkg.version, 'manifest version must match package.json');
  assert.ok(manifest.docker_image.endsWith(`:${manifest.version}`));
});

test('the catalog description holds 10 to 100 characters per language', () => {
  for (const [lang, text] of Object.entries(manifest.description)) {
    assert.ok(text.length >= 10 && text.length <= 100, `description.${lang}: ${text.length}`);
  }
});

test('no action field is a secret, nor required without a default', () => {
  // Gladys#3154 and #3155: impossible to fill, and no default applied.
  for (const action of manifest.actions) {
    for (const field of action.fields ?? []) {
      assert.notEqual(field.type, 'secret');
      assert.notEqual(field.required, true);
    }
  }
  assert.ok(allFields.every((field) => typeof field.label?.en === 'string'));
});
