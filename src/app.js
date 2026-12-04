// -----------------------------------------------------------------------------
// The integration: keeps A (and AAAA) records of an Amazon Route 53 hosted
// zone pointed at the public address of the home (dynamic DNS).
//
// - A timer (the "Check of the public address" setting, 5 minutes by default)
//   reads the public IPv4 and/or IPv6 from IP-echo services (src/publicIp.js).
//   Route 53 is only called when a name must change: an address different
//   from the one in place, a new name, key, zone or TTL, a forced update, a
//   daily check of the records, or the retry of a failed update (2, 4, 8...
//   minutes, one hour at most). Each time, the record sets are read first and
//   only what differs is sent (one UPSERT change batch per name). A refusal
//   (key, permission, zone, name outside the zone...) is not retried before
//   the address or the configuration changes.
// - What Route 53 holds is kept under /data, so a restart sends nothing.
// - Devices: one per name and one "Public address" (src/devices.js); the
//   states are published when they change, and every 12 hours.
// - "Update now" (action, widget button, scene action): every name, now, at
//   most once a minute.
// - Scene triggers: public address changed, record updated, update failed
//   (once per error until the name works again).
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { FAMILIES, normalizeConfig } from './config.js';
import { buildDevices, buildStates, recordIds } from './devices.js';
import { ENDPOINT, ERROR_KINDS, PERMANENT_KINDS, Route53Error, createClient } from './route53.js';
import { httpRequest } from './http.js';
import { createFailureLog } from './log.js';
import { detectAddress } from './publicIp.js';
import { Store } from './store.js';
import { REPORT_TEXT, RESULT_TEXT, STATUS_TEXT, all } from './texts.js';
import { WIDGET_ACTION, WIDGET_KEY, buildWidgetContent } from './widgets.js';

const logger = createLogger({ name: 'route53' });
const LABELS = { ipv4: 'IPv4', ipv6: 'IPv6' };

/**
 * A failed user action: Gladys shows in red what a handler throws, in green
 * what it returns. The message is the multi-language object of the report.
 */
export class ActionFailure extends Error {
  constructor(text) {
    super(text.en);
    this.message = text;
  }
}

export const ACTION_KEY = 'update_now';
export const SCENE_ACTION_KEY = 'update_now';
export const TRIGGERS = {
  PUBLIC_IP_CHANGED: 'public_ip_changed',
  RECORD_UPDATED: 'record_updated',
  UPDATE_FAILED: 'update_failed',
};
export const FAILURE_REASONS = Object.values(ERROR_KINDS);
// Report only: nothing was sent, the public address is not known.
const NO_ADDRESS = 'no_address';
// Errors that hold for every name of the zone: the next names are not sent.
const ZONE_WIDE_KINDS = [ERROR_KINDS.CREDENTIALS, ERROR_KINDS.ZONE, ERROR_KINDS.UNREACHABLE];

export const RETRY_FIRST_MS = 2 * 60 * 1000;
export const RETRY_MAX_MS = 60 * 60 * 1000;
export const FORCE_COOLDOWN_MS = 60 * 1000;
export const HEARTBEAT_MS = 12 * 60 * 60 * 1000;
// The records are read again once a day: a change made by hand in the
// console is corrected without waiting for a new public address.
export const VERIFY_MS = 24 * 60 * 60 * 1000;

const emptyState = () => ({ public: { ipv4: null, ipv6: null }, records: {}, last_check: null });

/** The persisted state, whatever the file holds. */
function restoreState(data) {
  const state = emptyState();
  for (const family of Object.keys(FAMILIES)) {
    const value = data?.public?.[family];
    state.public[family] = typeof value === 'string' ? value : null;
  }
  if (data?.records && typeof data.records === 'object') {
    state.records = { ...data.records };
  }
  state.last_check = typeof data?.last_check === 'string' ? data.last_check : null;
  return state;
}

export const retryDelay = (failures) =>
  Math.min(RETRY_FIRST_MS * 2 ** Math.max(0, failures - 1), RETRY_MAX_MS);

/** The same address, whatever its writing ("2001:DB8::1" and "2001:db8:0::1"). */
export function sameAddress(a, b) {
  const canonical = (address) => {
    const text = String(address ?? '').toLowerCase();
    if (!text.includes(':')) {
      return text;
    }
    try {
      return new URL(`http://[${text}]/`).hostname;
    } catch {
      return text;
    }
  };
  return canonical(a) === canonical(b);
}

/** Whether a name belongs to the zone (the apex, or below it). */
export const inZone = (name, zone) => name === zone || name.endsWith(`.${zone}`);

/**
 * @param {import('@gladysassistant/integration-sdk').GladysIntegration} gladys
 * @param {object} [options] replaced by the tests
 * @param {typeof httpRequest} [options.request]
 * @param {string} [options.endpoint] the Route 53 endpoint (an emulator in the tests)
 * @param {{ load(): Promise<object>, save(data: object): Promise<void>, flush(): Promise<void> }} [options.store]
 * @param {() => Date} [options.now]
 * @param {typeof setTimeout} [options.setTimer]
 * @param {typeof clearTimeout} [options.clearTimer]
 */
export function registerHandlers(gladys, options = {}) {
  const {
    request = httpRequest,
    endpoint = process.env.ROUTE53_ENDPOINT || ENDPOINT,
    store = new Store(),
    now = () => new Date(),
    setTimer = setTimeout,
    clearTimer = clearTimeout,
  } = options;

  let config = normalizeConfig({});
  let state = emptyState();
  const loaded = store.load().then((data) => {
    state = restoreState(data);
  });
  let configured = false; // a configuration was applied at least once
  let timer = null;
  let running = null;
  let stopped = false;
  let rotation = 0; // start index of the IP-echo services, spread the load
  let lastForce = 0;
  let lastStatus = null;
  let lastDevices = null;
  let lastShown = null;
  let zoneCache = null; // { hash, name }: the zone name of the current key and zone
  // Per family: no IP-echo service answered at the last check (not persisted).
  const unreadable = { ipv4: false, ipv6: false };

  const statusLog = createFailureLog(logger, { recovered: 'Connection status published again' });
  const publishLog = createFailureLog(logger, { recovered: 'States published again' });
  const eventLog = createFailureLog(logger, { recovered: 'Scene events published again' });
  const zoneLog = createFailureLog(logger, { recovered: 'The hosted zone can be read again' });
  const publicLogs = Object.fromEntries(
    Object.keys(FAMILIES).map((family) => [
      family,
      createFailureLog(logger, {
        recovered: `The public ${LABELS[family]} address can be read again`,
      }),
    ]),
  );
  const nameLogs = new Map();
  const nameLog = (entry) => {
    if (!nameLogs.has(entry.id)) {
      nameLogs.set(
        entry.id,
        createFailureLog(logger, { recovered: `${entry.name}: Route 53 accepts the update again` }),
      );
    }
    return nameLogs.get(entry.id);
  };

  /** The message of the connection status, null when everything works. */
  function statusMessage() {
    if (config.missing) {
      return STATUS_TEXT[config.missing];
    }
    if (config.noName) {
      return STATUS_TEXT.noName;
    }
    const records = config.entries.map((entry) => state.records[entry.id] ?? {});
    const permanent = PERMANENT_KINDS.find((kind) => records.some((r) => r.error === kind));
    if (permanent) {
      return STATUS_TEXT[permanent];
    }
    if (config.malformed > 0) {
      return STATUS_TEXT.malformed;
    }
    if (state.last_check) {
      const unread = (family) =>
        config.families.includes(family) && (unreadable[family] || !state.public[family]);
      if (unread('ipv4')) {
        return STATUS_TEXT.noAddress;
      }
      if (unread('ipv6')) {
        return STATUS_TEXT.noAddress6;
      }
    }
    if (records.some((record) => record.error)) {
      return STATUS_TEXT.failing;
    }
    return null;
  }

  // --- Gladys side effects, never fatal --------------------------------------

  async function publishStatus() {
    const message = statusMessage();
    const key = JSON.stringify(message);
    if (key === lastStatus || !gladys.connected) {
      return;
    }
    try {
      await (message
        ? gladys.setConnectionStatus(false, message)
        : gladys.setConnectionStatus(true));
      lastStatus = key;
      statusLog.ok();
    } catch (err) {
      statusLog.fail(`Cannot publish the connection status: ${err.message}`);
    }
  }

  async function publishDevices() {
    if (!gladys.connected) {
      return;
    }
    const devices = buildDevices(gladys, config);
    const key = JSON.stringify(devices);
    if (key === lastDevices) {
      return;
    }
    try {
      await gladys.publishDiscoveredDevices(devices);
      lastDevices = key;
    } catch (err) {
      logger.error(`Cannot publish the discovered devices: ${err.message}`);
    }
  }

  async function publishStates() {
    if (!gladys.connected) {
      return;
    }
    try {
      await gladys.publishChangedStates(buildStates(gladys, config, state), {
        heartbeat: HEARTBEAT_MS,
      });
      publishLog.ok();
    } catch (err) {
      publishLog.fail(`Cannot publish the states: ${err.message}`);
    }
  }

  async function fire(key, data) {
    if (!gladys.connected) {
      return;
    }
    try {
      await gladys.publishSceneEvent(key, data);
      eventLog.ok();
    } catch (err) {
      eventLog.fail(`Cannot publish the scene event ${key}: ${err.message}`);
    }
  }

  function refreshWidget() {
    if (gladys.connected) {
      gladys.requestWidgetRefresh(WIDGET_KEY);
    }
  }

  async function publishAll() {
    await publishDevices();
    await publishStates();
    await publishStatus();
  }

  // --- The check -------------------------------------------------------------

  /**
   * Whether a name must be checked at Route 53 now.
   * @param {object} entry
   * @param {object} record
   * @param {Record<string, string>} wanted family → address to put in place
   * @param {string} target the same, as one string
   * @param {Date} at
   */
  function isDue(entry, record, wanted, target, at) {
    if (record.key !== entry.hash) {
      return true; // a new name, key, zone or TTL
    }
    if (!record.error) {
      return (
        Object.entries(wanted).some(([family, address]) => record[family] !== address) ||
        at.getTime() - Date.parse(record.synced_at ?? 0) >= VERIFY_MS
      );
    }
    if (record.error_address !== target) {
      return true; // the address moved since the failure
    }
    if (PERMANENT_KINDS.includes(record.error)) {
      return false; // refused: wait for a change
    }
    return at.getTime() >= (record.retry_at ?? 0);
  }

  /** Records a failed update of a name (sent, or skipped after a zone-wide error). */
  async function recordFailure(entry, record, target, at, report, err, log) {
    const kind = err instanceof Route53Error ? err.kind : ERROR_KINDS.SERVER;
    const answer = err instanceof Route53Error ? err.answer : '';
    const failures = (record.key === entry.hash ? (record.failures ?? 0) : 0) + 1;
    if (record.key !== entry.hash) {
      record.notified = null; // a new name, key or zone: a new error is news
    }
    Object.assign(record, {
      key: entry.hash,
      error: kind,
      error_text: answer,
      error_address: target,
      failures,
      retry_at: PERMANENT_KINDS.includes(kind) ? null : at.getTime() + retryDelay(failures),
    });
    log(`${entry.name}: ${err.message}`);
    report.failed.push(kind);
    if (record.notified !== kind) {
      record.notified = kind;
      await fire(TRIGGERS.UPDATE_FAILED, {
        device: recordIds(gladys, entry).device,
        name: entry.name,
        reason: kind,
        error: answer,
      });
    }
  }

  /** The zone name, read once per key and zone. */
  async function zoneName(client, cfg) {
    const hash = cfg.entries[0]?.hash;
    if (zoneCache?.hash === hash) {
      return zoneCache.name;
    }
    const name = await client.getZoneName(cfg.zoneId);
    zoneCache = { hash, name };
    return name;
  }

  /**
   * @param {object} entry
   * @param {Record<string, string>} wanted family → address, the known ones only
   * @param {boolean} force
   * @param {Date} at
   * @param {object} report
   * @param {{ cfg: object, client: object, zone: string|null, error: Error|null }} shared
   *   what holds for every name: the configuration the check started with (a
   *   new one may arrive meanwhile), its client, the zone name once read, and an
   *   error of the whole zone (key, zone, Route 53 unreachable).
   */
  async function syncName(entry, wanted, force, at, report, shared) {
    const record = state.records[entry.id] ?? {};
    state.records[entry.id] = record;
    const target = Object.entries(wanted)
      .map(([family, address]) => `${family}=${address}`)
      .join(' ');
    if (!target && force) {
      report.failed.push(NO_ADDRESS);
      return;
    }
    if (!target || (!force && !isDue(entry, record, wanted, target, at))) {
      if (record.error && record.key === entry.hash) {
        report.failed.push(record.error);
      } else if (record.result && record.key === entry.hash) {
        report.ok += 1;
      }
      return;
    }
    const log = nameLog(entry);
    const device = recordIds(gladys, entry).device;
    if (!shared.zone && !shared.error) {
      try {
        shared.zone = await zoneName(shared.client, shared.cfg);
        zoneLog.ok();
      } catch (err) {
        shared.error = err;
        zoneLog.fail(`Cannot read the hosted zone: ${err.message}`);
      }
    }
    if (shared.error) {
      await recordFailure(entry, record, target, at, report, shared.error, (text) =>
        logger.debug(text),
      );
      return;
    }
    if (!inZone(entry.name, shared.zone)) {
      const err = new Route53Error(ERROR_KINDS.OUTSIDE, `not in the zone ${shared.zone}`);
      await recordFailure(entry, record, target, at, report, err, (text) => log.fail(text));
      return;
    }
    try {
      const { cfg } = shared;
      const existing = await shared.client.getRecords(cfg.zoneId, entry.name);
      const changes = [];
      for (const [family, address] of Object.entries(wanted)) {
        const type = FAMILIES[family];
        const current = existing[type];
        if (current && (current.alias || current.routed)) {
          throw new Route53Error(ERROR_KINDS.CONFLICT, `${type} alias or routing policy record`);
        }
        if (
          current &&
          current.values.length === 1 &&
          sameAddress(current.values[0], address) &&
          current.ttl === cfg.ttl
        ) {
          continue;
        }
        changes.push({ name: entry.name, type, ttl: cfg.ttl, value: address });
      }
      if (changes.length > 0) {
        await shared.client.upsert(cfg.zoneId, changes);
      }
      Object.assign(record, {
        ...wanted,
        result: 'updated',
        synced_at: at.toISOString(),
        key: entry.hash,
        error: null,
        error_text: null,
        error_address: null,
        failures: 0,
        retry_at: null,
        notified: null,
      });
      log.ok();
      report.ok += 1;
      if (changes.length > 0) {
        logger.info(
          `${entry.name}: Route 53 updated (${changes.map((change) => change.type).join(', ')})`,
        );
        await fire(TRIGGERS.RECORD_UPDATED, {
          device,
          name: entry.name,
          ipv4: record.ipv4 ?? '',
          ipv6: record.ipv6 ?? '',
        });
      } else {
        logger.debug(`${entry.name}: already up to date at Route 53`);
      }
    } catch (err) {
      if (err instanceof Route53Error && ZONE_WIDE_KINDS.includes(err.kind)) {
        shared.error = err;
      }
      await recordFailure(entry, record, target, at, report, err, (text) => log.fail(text));
    }
  }

  /** Forgets the names no longer in the configuration, and the families turned off. */
  function purgeRecords() {
    const ids = new Set(config.entries.map((entry) => entry.id));
    for (const [id, record] of Object.entries(state.records)) {
      if (!ids.has(id)) {
        delete state.records[id];
        continue;
      }
      for (const family of Object.keys(FAMILIES)) {
        if (!config.families.includes(family)) {
          delete record[family];
        }
      }
    }
    // A family turned off forgets its public address: turned on again, it
    // sends only an address confirmed anew.
    for (const family of Object.keys(FAMILIES)) {
      if (!config.families.includes(family)) {
        state.public[family] = null;
        unreadable[family] = false;
      }
    }
  }

  async function check(force) {
    await loaded;
    const at = now();
    const cfg = config;
    const report = { ok: 0, failed: [], total: cfg.entries.length };
    if (cfg.entries.length > 0) {
      const wanted = {};
      for (const family of cfg.families) {
        const previous = state.public[family];
        const detected = await detectAddress({
          family,
          current: previous,
          start: rotation,
          request,
        });
        unreadable[family] = !detected.reachable;
        if (detected.reachable) {
          publicLogs[family].ok();
        } else {
          publicLogs[family].fail(
            `Cannot read the public ${LABELS[family]} address (no service answered)`,
          );
        }
        if (detected.confirmed && detected.address !== previous) {
          state.public[family] = detected.address;
          if (previous) {
            logger.info(`The public ${LABELS[family]} address changed`);
            await fire(TRIGGERS.PUBLIC_IP_CHANGED, {
              family,
              ip: detected.address,
              previous_ip: previous,
            });
          } else {
            logger.info(`Public ${LABELS[family]} address found`);
          }
        }
        // A forced update never sends an address it could not confirm now.
        const address = force && !detected.confirmed ? null : state.public[family];
        if (address) {
          wanted[family] = address;
        }
      }
      rotation += 1;
      const shared = {
        cfg,
        client: createClient({
          accessKeyId: cfg.accessKeyId,
          secretAccessKey: cfg.secretAccessKey,
          endpoint,
          request,
          now,
        }),
        zone: null,
        error: null,
      };
      for (const entry of cfg.entries) {
        await syncName(entry, wanted, force, at, report, shared);
      }
      state.last_check = at.toISOString();
    }
    // The configuration may have changed during the check.
    purgeRecords();
    await store.save(state);
    await publishAll();
    // The widget shows the time of the last check, but its TTL covers that:
    // a refresh only when something else changed.
    const shown = JSON.stringify({ ...state, last_check: null });
    if (force || shown !== lastShown) {
      lastShown = shown;
      refreshWidget();
    }
    return report;
  }

  function run(force = false) {
    // One check at a time: a second one waits for the first.
    const next = (running ?? Promise.resolve()).then(() => check(force));
    const tracked = next
      .catch(() => {})
      .finally(() => {
        if (running === tracked) {
          running = null;
        }
      });
    running = tracked;
    return next;
  }

  function schedule(delay) {
    if (timer) {
      clearTimer(timer);
    }
    timer = null;
    if (stopped) {
      return;
    }
    timer = setTimer(async () => {
      timer = null;
      try {
        await run();
      } catch (err) {
        logger.error(`Check failed: ${err.message}`);
      }
      schedule(nextDelay());
    }, delay);
  }

  /** The interval, or sooner when a failed update is due for a retry. */
  function nextDelay() {
    const at = now().getTime();
    let delay = config.interval_ms;
    for (const entry of config.entries) {
      const record = state.records[entry.id];
      // A retry already due (a name waiting for an address, say) is left to
      // the next check: never a timer of a second in a loop.
      if (record?.error && record.key === entry.hash && record.retry_at > at) {
        delay = Math.min(delay, record.retry_at - at);
      }
    }
    return delay;
  }

  async function applyConfig(raw) {
    await loaded;
    const previous = JSON.stringify(config);
    config = normalizeConfig(raw);
    purgeRecords();
    // Saving the configuration (not a restart) retries the refused names
    // once: the user may have fixed the policy or the zone at AWS.
    if (configured) {
      zoneCache = null;
      for (const record of Object.values(state.records)) {
        if (PERMANENT_KINDS.includes(record.error)) {
          record.error_address = null;
        }
      }
    }
    if (!configured || JSON.stringify(config) !== previous) {
      logger.info(
        `${config.entries.length} Route 53 name(s) configured` +
          (config.malformed ? `, ${config.malformed} name(s) ignored` : ''),
      );
    }
    configured = true;
    await publishAll();
    refreshWidget();
    schedule(0);
  }

  /** "Update now": every name, at most once a minute. */
  async function forceUpdate() {
    await loaded;
    const missing = statusMessage();
    if (config.entries.length === 0) {
      throw new ActionFailure(missing ?? STATUS_TEXT.noName);
    }
    const at = now().getTime();
    if (at - lastForce < FORCE_COOLDOWN_MS) {
      throw new ActionFailure(all((lang) => REPORT_TEXT[lang].busy));
    }
    lastForce = at;
    logger.info('Update requested');
    try {
      return await run(true);
    } catch (err) {
      logger.error(`Update failed: ${err.message}`);
      throw new ActionFailure(STATUS_TEXT.unexpected);
    } finally {
      schedule(nextDelay());
    }
  }

  function reportText(report) {
    if (report.failed.length > 0) {
      const reason = report.failed[0];
      return {
        ok: false,
        text: all((lang) =>
          REPORT_TEXT[lang].failed(report.failed.length, RESULT_TEXT[reason][lang]),
        ),
      };
    }
    return { ok: true, text: all((lang) => REPORT_TEXT[lang].done(report.ok, report.total)) };
  }

  async function updateAction() {
    const { ok, text } = reportText(await forceUpdate());
    if (!ok) {
      throw new ActionFailure(text);
    }
    return text;
  }

  // --- Handlers --------------------------------------------------------------

  gladys.on('connected', async () => {
    if (!configured) {
      await applyConfig(gladys.config);
      return;
    }
    lastStatus = null;
    lastDevices = null;
    await publishAll();
  });

  gladys.onConfigUpdated((raw) => applyConfig(raw));

  gladys.onDeviceCreated(async () => {
    await publishStates();
    refreshWidget();
  });
  gladys.onDeviceUpdated(async () => refreshWidget());
  gladys.onDeviceDeleted(async () => refreshWidget());

  gladys.onAction(ACTION_KEY, () => updateAction());

  gladys.onSceneAction(SCENE_ACTION_KEY, async () => {
    const report = await forceUpdate();
    if (report.failed.length > 0) {
      throw new ActionFailure(reportText(report).text);
    }
    return { updated: report.ok, ipv4: state.public.ipv4 ?? '', ipv6: state.public.ipv6 ?? '' };
  });

  gladys.onWidgetGet(WIDGET_KEY, async ({ settings, language }) => {
    await loaded;
    return buildWidgetContent(gladys, config, state, { settings, language });
  });

  gladys.onWidgetAction(WIDGET_KEY, async (actionKey) => {
    if (actionKey !== WIDGET_ACTION) {
      throw new Error(`Unknown widget action ${actionKey}`);
    }
    return updateAction();
  });

  return {
    /** Runs one check now (tests). */
    check: () => run(),
    get state() {
      return state;
    },
    get config() {
      return config;
    },
    async stop() {
      stopped = true;
      if (timer) {
        clearTimer(timer);
        timer = null;
      }
      await running?.catch(() => {});
      await store.flush();
    },
  };
}
