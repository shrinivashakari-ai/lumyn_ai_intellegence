import {
  CUSTOM_GRAPH_VISIBILITY_UPDATED_EVENT,
  CUSTOM_GRAPH_VARIANTS,
} from './customGraphConstants';
import { buildCustomGraphWidgetKey } from './customGraphStorage';
import {
  CUSTOMIZED_WIDGET_VISIBILITY_STORAGE_KEY,
  migrateCustomizedWidgetVisibilityStorageIfNeeded,
} from '../../../variants/customized/utils/customizedOverviewWidgetVisibility';

function visibilityStorageKey(variant) {
  const v = String(variant || '').toLowerCase();
  if (v === CUSTOM_GRAPH_VARIANTS.customized) {
    migrateCustomizedWidgetVisibilityStorageIfNeeded();
    return CUSTOMIZED_WIDGET_VISIBILITY_STORAGE_KEY;
  }
  return `customGraphVisibility_${v}`;
}

function normalizePage(page) {
  const lower = String(page || '')
    .toLowerCase()
    .replace(/_/g, '-')
    .replace(/\s+/g, '-');
  if (lower === 'space' || lower === 'space-utilization' || lower.startsWith('space-')) {
    return 'space';
  }
  return 'energy';
}

function normalizeVisibilityState(parsed) {
  return {
    energy:
      parsed?.energy && typeof parsed.energy === 'object' ? { ...parsed.energy } : {},
    space:
      parsed?.space && typeof parsed.space === 'object' ? { ...parsed.space } : {},
  };
}

function readVariantVisibilityState(variant) {
  try {
    const raw = localStorage.getItem(visibilityStorageKey(variant));
    return normalizeVisibilityState(raw ? JSON.parse(raw) : {});
  } catch {
    return { energy: {}, space: {} };
  }
}

function readSharedVisibilityState() {
  try {
    const raw = localStorage.getItem('customGraphVisibility_shared');
    return normalizeVisibilityState(raw ? JSON.parse(raw) : {});
  } catch {
    return { energy: {}, space: {} };
  }
}

function writeSharedVisibilityState(state) {
  try {
    const customGraphEntries = (value) =>
      Object.fromEntries(
        Object.entries(value || {}).filter(([key]) => key.startsWith('custom_graph:'))
      );
    localStorage.setItem(
      'customGraphVisibility_shared',
      JSON.stringify({
        energy: customGraphEntries(state?.energy),
        space: customGraphEntries(state?.space),
      })
    );
  } catch {
    /* ignore unavailable browser storage */
  }
}

/**
 * Migrate legacy per-variant custom-graph visibility to a single shared map.
 * Customized values win conflicts because that is the existing graph-authoring
 * experience; Basic/Advanced values fill entries absent from Customized.
 */
function ensureSharedVisibilityState() {
  try {
    if (localStorage.getItem('customGraphVisibility_shared') !== null) {
      return readSharedVisibilityState();
    }
    const merged = { energy: {}, space: {} };
    for (const variant of [
      CUSTOM_GRAPH_VARIANTS.basic,
      CUSTOM_GRAPH_VARIANTS.advanced,
      CUSTOM_GRAPH_VARIANTS.customized,
    ]) {
      const state = readVariantVisibilityState(variant);
      for (const section of ['energy', 'space']) {
        for (const [key, value] of Object.entries(state[section])) {
          if (key.startsWith('custom_graph:')) merged[section][key] = value;
        }
      }
    }
    writeSharedVisibilityState(merged);
    return merged;
  } catch {
    return { energy: {}, space: {} };
  }
}

export function readCustomGraphVisibilityState(variant) {
  const localState = readVariantVisibilityState(variant);
  const sharedState = ensureSharedVisibilityState();
  return {
    energy: { ...localState.energy, ...sharedState.energy },
    space: { ...localState.space, ...sharedState.space },
  };
}

function writeCustomGraphVisibilityState(variant, state) {
  const key = visibilityStorageKey(variant);
  localStorage.setItem(
    key,
    JSON.stringify({
      energy: state?.energy && typeof state.energy === 'object' ? state.energy : {},
      space: state?.space && typeof state.space === 'object' ? state.space : {},
    })
  );
  window.dispatchEvent(new CustomEvent(CUSTOM_GRAPH_VISIBILITY_UPDATED_EVENT));
}

export function isCustomGraphVisible(variant, page, graphId, defaultVisible = true) {
  const widgetKey = buildCustomGraphWidgetKey(graphId);
  if (!widgetKey || widgetKey === 'custom_graph:') return false;
  const section = normalizePage(page);
  const shared = ensureSharedVisibilityState();
  const sharedMap = section === 'space' ? shared.space : shared.energy;
  if (sharedMap[widgetKey] !== undefined) return sharedMap[widgetKey] !== false;
  const state = readVariantVisibilityState(variant);
  const map = section === 'space' ? state.space : state.energy;
  if (map[widgetKey] === undefined) return defaultVisible;
  return map[widgetKey] !== false;
}

export function setCustomGraphVisible(variant, page, graphId, visible) {
  const widgetKey = buildCustomGraphWidgetKey(graphId);
  if (!widgetKey || widgetKey === 'custom_graph:') return;
  const section = normalizePage(page);
  const state = readCustomGraphVisibilityState(variant);
  const next = {
    energy: { ...state.energy },
    space: { ...state.space },
  };
  if (section === 'space') {
    delete next.energy[widgetKey];
    next.space[widgetKey] = Boolean(visible);
  } else {
    delete next.space[widgetKey];
    next.energy[widgetKey] = Boolean(visible);
  }
  writeCustomGraphVisibilityState(variant, next);
  const shared = ensureSharedVisibilityState();
  const sharedNext = {
    energy: { ...shared.energy },
    space: { ...shared.space },
  };
  if (section === 'space') {
    delete sharedNext.energy[widgetKey];
    sharedNext.space[widgetKey] = Boolean(visible);
  } else {
    delete sharedNext.space[widgetKey];
    sharedNext.energy[widgetKey] = Boolean(visible);
  }
  writeSharedVisibilityState(sharedNext);
  window.dispatchEvent(new CustomEvent(CUSTOM_GRAPH_VISIBILITY_UPDATED_EVENT));
}

export function enableCustomGraphOnCreate(variant, page, graphId) {
  setCustomGraphVisible(variant, page, graphId, true);
}

export function deleteCustomGraphVisibility(variant, graphId) {
  const widgetKey = buildCustomGraphWidgetKey(graphId);
  if (!widgetKey || widgetKey === 'custom_graph:') return;
  const state = readCustomGraphVisibilityState(variant);
  const next = {
    energy: { ...state.energy },
    space: { ...state.space },
  };
  delete next.energy[widgetKey];
  delete next.space[widgetKey];
  writeCustomGraphVisibilityState(variant, next);
  const shared = ensureSharedVisibilityState();
  const sharedNext = {
    energy: { ...shared.energy },
    space: { ...shared.space },
  };
  delete sharedNext.energy[widgetKey];
  delete sharedNext.space[widgetKey];
  writeSharedVisibilityState(sharedNext);
  window.dispatchEvent(new CustomEvent(CUSTOM_GRAPH_VISIBILITY_UPDATED_EVENT));
}

export function syncSharedCustomGraphVisibility(energy, space) {
  const customGraphEntries = (value) =>
    Object.fromEntries(
      Object.entries(value || {}).filter(([key]) => key.startsWith('custom_graph:'))
    );
  const visibility = {
    energy: customGraphEntries(energy),
    space: customGraphEntries(space),
  };

  [
    'customGraphVisibility_shared',
    `customGraphVisibility_${CUSTOM_GRAPH_VARIANTS.basic}`,
    `customGraphVisibility_${CUSTOM_GRAPH_VARIANTS.advanced}`,
  ].forEach((key) => localStorage.setItem(key, JSON.stringify(visibility)));

  window.dispatchEvent(new CustomEvent(CUSTOM_GRAPH_VISIBILITY_UPDATED_EVENT));
}
