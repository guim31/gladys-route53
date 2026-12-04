// -----------------------------------------------------------------------------
// The "Route 53 dynamic DNS" dashboard widget: the public address of the
// home, one row per name (its address when up to date, the error otherwise),
// the time of the last check, and an "Update now" button. Each optional block
// has a setting to hide it.
// -----------------------------------------------------------------------------

import { WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { ERROR_KINDS, RESULTS } from './route53.js';
import { recordIds, resultOf } from './devices.js';
import { NAMES, RESULT_TEXT, STATUS_TEXT, formatDate, pick } from './texts.js';

export const WIDGET_KEY = 'status';
export const WIDGET_ACTION = 'update_now';
export const MAX_ROWS = 10;

export const TEXT = {
  unknown: { en: 'Unknown', fr: 'Inconnue', de: 'Unbekannt', es: 'Desconocida' },
  update: {
    en: 'Update now',
    fr: 'Mettre à jour',
    de: 'Jetzt aktualisieren',
    es: 'Actualizar ahora',
  },
  checked: {
    en: 'Last check: {time}',
    fr: 'Dernier contrôle : {time}',
    de: 'Letzte Prüfung: {time}',
    es: 'Última comprobación: {time}',
  },
};

const COLORS = {
  [RESULTS.UPDATED]: WIDGET_COLORS.SUCCESS,
  pending: WIDGET_COLORS.NEUTRAL,
  [ERROR_KINDS.SERVER]: WIDGET_COLORS.WARNING,
  [ERROR_KINDS.UNREACHABLE]: WIDGET_COLORS.WARNING,
};

const enabled = (value) => value !== false && value !== 'false';

/**
 * @param {object} gladys
 * @param {object} config normalized
 * @param {object} state persisted state
 * @param {{ settings?: object, language?: string }} request
 */
export function buildWidgetContent(gladys, config, state, { settings = {}, language } = {}) {
  const lang = language ?? config.language;
  if (config.entries.length === 0) {
    return {
      ttl_seconds: 300,
      components: [{ type: 'text', text: pick(STATUS_TEXT[config.missing ?? 'noName'], lang) }],
    };
  }
  const items = [];
  if (enabled(settings.show_public_ip)) {
    for (const family of config.families) {
      const address = state.public[family];
      items.push({
        label: pick(NAMES.public[family], lang),
        value: address ?? pick(TEXT.unknown, lang),
        icon: 'globe',
        color: address ? WIDGET_COLORS.INFO : WIDGET_COLORS.WARNING,
      });
    }
  }
  const names = new Map((gladys.devices ?? []).map((device) => [device.external_id, device.name]));
  for (const entry of config.entries) {
    const record = state.records[entry.id];
    const result = resultOf(record);
    const ok = result === RESULTS.UPDATED;
    const address = config.families.map((family) => record?.[family]).find(Boolean);
    items.push({
      label: names.get(recordIds(gladys, entry).device) ?? entry.name,
      value: ok && address ? address : pick(RESULT_TEXT[result], lang),
      color: COLORS[result] ?? WIDGET_COLORS.DANGER,
    });
  }
  // One status list of 10 rows at most: the two public addresses and the 8
  // names of the configuration (MAX_NAMES).
  const components = [{ type: 'status', items: items.slice(0, MAX_ROWS) }];
  if (state.last_check) {
    components.unshift({
      type: 'text',
      variant: 'caption',
      text: pick(TEXT.checked, lang).replace('{time}', formatDate(new Date(state.last_check))),
    });
  }
  if (enabled(settings.show_update_button)) {
    components.push({
      type: 'button',
      label: pick(TEXT.update, lang),
      icon: 'refresh-cw',
      style: 'secondary',
      action: { key: WIDGET_ACTION },
    });
  }
  return { ttl_seconds: 60, components };
}
