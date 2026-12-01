/**
 * Apply curated landing visibility + card order once per browser profile.
 * No-ops when there is no curated system-key set (user-created graphs only).
 */

import { buildCustomGraphWidgetKey } from './customGraphStorage';
import {
  CURATED_ENERGY_SYSTEM_KEYS,
  CURATED_SPACE_SYSTEM_KEYS,
  CURATED_SYSTEM_KEYS,
  PHASE9_CURATED_DEFAULTS_FLAG,
} from './curatedDashboardDefaults';
import { syncSharedCustomGraphVisibility } from './customGraphVisibility';
import {
  DASHBOARD_ORDER_STORAGE_KEY,
  readDashboardPageOrder,
  writeDashboardPageOrder,
} from '../../dashboard/container/dashboardLayoutResolvers';

function readWidgetVisibility() {
  try {
    const raw = localStorage.getItem('widgetVisibility');
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeWidgetVisibility(next) {
  localStorage.setItem('widgetVisibility', JSON.stringify(next));
}

function normalizePage(page) {
  const p = String(page || '').toLowerCase();
  return p === 'space' ? 'space' : 'energy';
}

/**
 * @param {Array<object>} widgets — normalized custom graph list from API
 * @returns {boolean} true when defaults were applied
 */
export function applyCuratedDashboardDefaults(widgets) {
  if (!Array.isArray(widgets) || widgets.length === 0) return false;
  // Nothing to curate — do not rewrite visibility (would hide user graphs).
  if (CURATED_SYSTEM_KEYS.size === 0) return false;

  try {
    if (localStorage.getItem(PHASE9_CURATED_DEFAULTS_FLAG) === 'true') {
      return false;
    }
  } catch {
    return false;
  }

  const systemWidgets = widgets.filter((w) => w?.is_system && w?.system_key);
  if (systemWidgets.length === 0) return false;

  const visibility = readWidgetVisibility();
  const energy = { ...(visibility.energy || {}) };
  const space = { ...(visibility.space || {}) };

  for (const widget of systemWidgets) {
    const page = normalizePage(widget.page);
    const key = buildCustomGraphWidgetKey(widget.id);
    if (!key || key === 'custom_graph:') continue;
    const curated =
      page === 'space'
        ? CURATED_SPACE_SYSTEM_KEYS.includes(widget.system_key)
        : CURATED_ENERGY_SYSTEM_KEYS.includes(widget.system_key);
    if (page === 'space') {
      space[key] = curated;
    } else {
      energy[key] = curated;
    }
  }

  const nextVisibility = { ...visibility, energy, space };
  writeWidgetVisibility(nextVisibility);
  syncSharedCustomGraphVisibility(energy, space);

  const curatedEnergyKeys = CURATED_ENERGY_SYSTEM_KEYS.map((systemKey) => {
    const match = systemWidgets.find((w) => w.system_key === systemKey);
    return match ? buildCustomGraphWidgetKey(match.id) : null;
  }).filter(Boolean);

  const curatedSpaceKeys = CURATED_SPACE_SYSTEM_KEYS.map((systemKey) => {
    const match = systemWidgets.find((w) => w.system_key === systemKey);
    return match ? buildCustomGraphWidgetKey(match.id) : null;
  }).filter(Boolean);

  const mergeOrder = (page, curatedKeys) => {
    const existing = readDashboardPageOrder(page, DASHBOARD_ORDER_STORAGE_KEY);
    const tail = existing.filter((key) => !curatedKeys.includes(key));
    writeDashboardPageOrder(page, [...curatedKeys, ...tail], DASHBOARD_ORDER_STORAGE_KEY);
  };

  if (curatedEnergyKeys.length) mergeOrder('energy', curatedEnergyKeys);
  if (curatedSpaceKeys.length) mergeOrder('space', curatedSpaceKeys);

  try {
    localStorage.setItem(PHASE9_CURATED_DEFAULTS_FLAG, 'true');
  } catch {
    /* ignore */
  }

  window.dispatchEvent(new CustomEvent('widgetVisibilityUpdated'));
  return true;
}
