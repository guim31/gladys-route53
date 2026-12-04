// -----------------------------------------------------------------------------
// The devices offered on the Discovery screen:
//
// - one per name of the configuration, "<name> (Route 53)", with read-only
//   texts: `ipv4` and `ipv6` (the A and AAAA values in place at Route 53,
//   for the families turned on), `result` (up to date, or the last error) and
//   `last_update` (when the record was last checked or changed, in the time
//   zone of Gladys);
// - one "Public address (Route 53)" device with the public IPv4 and/or IPv6
//   of the home.
//
// External ids: `record:<name>` (wildcard spelled `_wildcard`) and
// `public:home`, stable for life. `should_poll` stays false: the integration
// reads the public address on its own timer (CLAUDE.md, "Polling").
// -----------------------------------------------------------------------------

import { DEVICE_FEATURE_CATEGORIES, DEVICE_FEATURE_TYPES } from '@gladysassistant/integration-sdk';
import { NAMES, RESULT_TEXT, formatDate, pick } from './texts.js';

export const DEVICE_TYPES = { RECORD: 'record', PUBLIC: 'public' };
export const PUBLIC_ID = 'home';
export const MODEL = 'Amazon Route 53';
export const FEATURES = {
  IPV4: 'ipv4',
  IPV6: 'ipv6',
  RESULT: 'result',
  LAST_UPDATE: 'last_update',
};

const text = (name, externalId) => ({
  name,
  external_id: externalId,
  category: DEVICE_FEATURE_CATEGORIES.TEXT,
  type: DEVICE_FEATURE_TYPES.TEXT.TEXT,
  read_only: true,
  has_feedback: false,
  keep_history: true,
  min: 0,
  max: 0,
});

export const recordIds = (gladys, entry) => gladys.externalIds(DEVICE_TYPES.RECORD, entry.id);
export const publicIds = (gladys) => gladys.externalIds(DEVICE_TYPES.PUBLIC, PUBLIC_ID);

/** The result code of a name: an error kind, a result, or pending. */
export const resultOf = (record) => record?.error ?? record?.result ?? 'pending';

/**
 * @param {object} gladys
 * @param {object} config normalized (src/config.js)
 */
export function buildDevices(gladys, config) {
  const { language, families } = config;
  const devices = config.entries.map((entry) => {
    const ids = recordIds(gladys, entry);
    return {
      name: `${entry.name} (Route 53)`,
      external_id: ids.device,
      model: MODEL,
      should_poll: false,
      features: [
        ...families.map((family) => text(pick(NAMES[family], language), ids.feature(family))),
        text(pick(NAMES.result, language), ids.feature(FEATURES.RESULT)),
        text(pick(NAMES.lastUpdate, language), ids.feature(FEATURES.LAST_UPDATE)),
      ],
    };
  });
  if (devices.length > 0) {
    const ids = publicIds(gladys);
    devices.push({
      name: pick(NAMES.publicDevice, language),
      external_id: ids.device,
      model: MODEL,
      should_poll: false,
      features: families.map((family) =>
        text(pick(NAMES.public[family], language), ids.feature(family)),
      ),
    });
  }
  return devices;
}

/** The states of every device; a value not known yet is left out. */
export function buildStates(gladys, config, state) {
  const { language, families } = config;
  const states = [];
  const add = (id, value) => {
    if (value) {
      states.push({ device_feature_external_id: id, text: String(value) });
    }
  };
  for (const entry of config.entries) {
    const ids = recordIds(gladys, entry);
    const record = state.records[entry.id];
    for (const family of families) {
      add(ids.feature(family), record?.[family]);
    }
    add(ids.feature(FEATURES.RESULT), pick(RESULT_TEXT[resultOf(record)], language));
    add(
      ids.feature(FEATURES.LAST_UPDATE),
      record?.synced_at ? formatDate(new Date(record.synced_at)) : null,
    );
  }
  if (config.entries.length > 0) {
    for (const family of families) {
      add(publicIds(gladys).feature(family), state.public[family]);
    }
  }
  return states;
}
