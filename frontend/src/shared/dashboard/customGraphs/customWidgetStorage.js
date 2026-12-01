/**
 * Custom widget storage abstraction (Phase 5).
 * Primary: backend API. Fallback: browser localStorage.
 *
 * Widgets are shared across basic / advanced / customized: listing returns every
 * variant's widgets, and localStorage fallback merges all variant keys.
 */

import { BaseUrl as CustomizedBaseUrl } from '../../../variants/customized/BaseUrl';
import { BaseUrl as BasicBaseUrl } from '../../../variants/basic/BaseUrl';
import { BaseUrl as AdvancedBaseUrl } from '../../../variants/advanced/BaseUrl';
import {
  createDashboard,
  createDashboardWidget,
  deleteDashboardWidget,
  importLocalCustomGraphs,
  listDashboards,
  listWidgets,
  updateDashboardWidget,
} from '../../customDashboard/customDashboardPersistenceApi';
import {
  buildCustomGraphStorageItem,
  resolveCustomGraphApiPath,
} from './buildCustomGraphStorageItem';
import { CUSTOM_GRAPH_VARIANTS, CUSTOM_GRAPHS_UPDATED_EVENT } from './customGraphConstants';
import {
  createCustomGraphId,
  readCustomGraphsFromStorage,
  writeCustomGraphsToStorage,
} from './customGraphStorage';
import { normalizeCustomGraphApiPath } from './customGraphApiPaths';
import { normalizeSemanticWidgetConfig } from '../../customDashboard/queryWidgetModel';
import { applyCuratedDashboardDefaults } from './applyCuratedDashboardDefaults';
import { mergeCustomGraphsAcrossVariants } from './mergeCustomGraphs';

const VARIANT_CLIENTS = {
  customized: CustomizedBaseUrl,
  basic: BasicBaseUrl,
  advanced: AdvancedBaseUrl,
};

// Ordering is intentional: localStorage fallback uses the first definition for
// duplicate logical graph names, and Customized is the canonical editor.
const ALL_VARIANTS = [
  CUSTOM_GRAPH_VARIANTS.customized,
  CUSTOM_GRAPH_VARIANTS.basic,
  CUSTOM_GRAPH_VARIANTS.advanced,
];

const MIGRATION_FLAG_PREFIX = 'customDashboardServerMigrated_';

function getClientForVariant(variant) {
  return VARIANT_CLIENTS[String(variant || '').toLowerCase()] || CustomizedBaseUrl;
}

function migrationFlagKey(variant) {
  return `${MIGRATION_FLAG_PREFIX}${String(variant || 'customized').toLowerCase()}`;
}

export function isServerMigrationComplete(variant) {
  try {
    return localStorage.getItem(migrationFlagKey(variant)) === 'true';
  } catch {
    return false;
  }
}

export function markServerMigrationComplete(variant) {
  try {
    localStorage.setItem(migrationFlagKey(variant), 'true');
  } catch {
    /* ignore */
  }
}

function isAnyServerMigrationComplete() {
  return ALL_VARIANTS.some((v) => isServerMigrationComplete(v));
}

function apiErrorIsRecoverable(error) {
  const status = error?.response?.status;
  return !status || status >= 500 || status === 404;
}

function widgetResponseToGraph(widget) {
  const graph = {
    id: widget.id,
    widget_db_id: widget.widget_db_id,
    name: widget.name || widget.title,
    title: widget.title,
    page: widget.page,
    graph_type: widget.graph_type || widget.visualization || 'bar',
    visualization: widget.visualization || widget.graph_type || 'bar',
    type: widget.widget_type,
    query_config: widget.query_config || undefined,
    chart_config: widget.chart_config || undefined,
    playback_config:
      widget.playback_config || widget.legacy_config?.playback_config || undefined,
    legacy_config: widget.legacy_config || undefined,
    layout: widget.layout || undefined,
    api_path: widget.api_path || undefined,
    floor_ids: widget.floor_ids || undefined,
    area_ids: widget.area_ids || undefined,
    group_scope: widget.group_scope || undefined,
    scoped_group_ids: widget.scoped_group_ids || undefined,
    is_area_group_widget: widget.is_area_group_widget || undefined,
    custom_area_group_ids: widget.custom_area_group_ids || undefined,
    is_system: widget.is_system || undefined,
    system_key: widget.system_key || undefined,
  };
  const cleaned = Object.fromEntries(
    Object.entries(graph).filter(([, value]) => value !== undefined)
  );
  return normalizeSemanticWidgetConfig(cleaned);
}

function payloadToWidgetCreate(payload, { id, apiPath }) {
  const item = buildCustomGraphStorageItem(payload, { id, apiPath });
  const page = String(item.page || 'energy').toLowerCase();
  const hasPlayback = Boolean(item.playback_config);
  const hasQuery = Boolean(item.query_config?.dataset);

  if (hasPlayback) {
    return {
      title: item.title || item.name,
      widget_type: 'floor_plan_playback',
      visualization: 'floor_plan_playback',
      query_config: null,
      chart_config: null,
      playback_config: item.playback_config,
      legacy_config: {
        playback_config: item.playback_config,
        graph_type: 'floor_plan_playback',
      },
      layout: item.layout,
      external_id: id,
      page,
    };
  }

  return {
    title: item.title || item.name,
    widget_type: hasQuery ? 'custom_chart' : 'legacy_api',
    visualization: item.visualization || item.graph_type || 'bar',
    query_config: item.query_config,
    chart_config: item.chart_config,
    // Semantic charts previously sent legacy_config: null, which dropped
    // group_scope / scoped_group_ids. Area ≤4 separate series still worked via
    // query_config.filters; Special/User group ≤4 separate series did not.
    legacy_config: hasQuery
      ? (() => {
          const scope = {};
          if (Array.isArray(item.floor_ids) && item.floor_ids.length > 0) {
            scope.floor_ids = item.floor_ids;
          }
          if (Array.isArray(item.area_ids) && item.area_ids.length > 0) {
            scope.area_ids = item.area_ids;
          }
          if (item.group_scope) scope.group_scope = item.group_scope;
          if (Array.isArray(item.scoped_group_ids) && item.scoped_group_ids.length > 0) {
            scope.scoped_group_ids = item.scoped_group_ids;
          }
          return Object.keys(scope).length > 0 ? scope : null;
        })()
      : {
          api_path: item.api_path,
          graph_type: item.graph_type,
          ...(item.floor_ids ? { floor_ids: item.floor_ids } : {}),
          ...(item.area_ids ? { area_ids: item.area_ids } : {}),
          ...(item.group_scope ? { group_scope: item.group_scope } : {}),
          ...(item.scoped_group_ids ? { scoped_group_ids: item.scoped_group_ids } : {}),
          ...(item.is_area_group_widget
            ? {
                is_area_group_widget: true,
                custom_area_group_ids: item.custom_area_group_ids || [],
              }
            : {}),
        },
    layout: item.layout,
    external_id: id,
    page,
  };
}

/** Fields allowed by backend WidgetUpdateRequest (extra=forbid). */
function payloadToWidgetUpdate(payload, { id, apiPath }) {
  const created = payloadToWidgetCreate(payload, { id, apiPath });
  const update = {
    title: created.title,
    visualization: created.visualization,
    query_config: created.query_config,
    chart_config: created.chart_config,
    legacy_config: created.legacy_config,
  };
  if (created.playback_config != null) {
    update.playback_config = created.playback_config;
  }
  if (created.layout != null) {
    update.layout = created.layout;
  }
  return update;
}

async function ensureDashboardForPage(client, variant, page) {
  const dashboardType = String(page || 'energy').toLowerCase();
  const dashboards = await listDashboards(client, variant);
  const existing = (dashboards.dashboards || []).find(
    (row) => row.dashboard_type === dashboardType
  );
  if (existing) return existing;

  const names = {
    energy: 'Energy Dashboard',
    space: 'Space Dashboard',
    custom: 'Custom Dashboard',
  };
  return createDashboard(client, {
    name: names[dashboardType] || 'Custom Dashboard',
    dashboard_type: dashboardType,
    variant_slug: variant,
  });
}

async function tryMigrateLocalGraphs(variant, client) {
  const localGraphs = readCustomGraphsFromStorage(variant);
  if (!localGraphs.length || isServerMigrationComplete(variant)) {
    return false;
  }

  await importLocalCustomGraphs(client, {
    variant_slug: variant,
    graphs: localGraphs,
  });
  markServerMigrationComplete(variant);
  return true;
}

async function tryMigrateAllLocalGraphs(client) {
  let migrated = false;
  for (const variant of ALL_VARIANTS) {
    try {
      if (await tryMigrateLocalGraphs(variant, client)) {
        migrated = true;
      }
    } catch {
      /* continue other variants */
    }
  }
  return migrated;
}

async function fetchWidgetsFromApi(variant, client) {
  const widgets = await listWidgets(client, variant);
  const graphs = (Array.isArray(widgets) ? widgets : []).map(widgetResponseToGraph);
  applyCuratedDashboardDefaults(graphs);
  return graphs;
}

function normalizeLocalGraph(graph) {
  return normalizeSemanticWidgetConfig({
    ...graph,
    api_path: graph?.query_config?.dataset
      ? graph.api_path
      : graph?.api_path?.trim?.()
        ? graph.api_path
        : normalizeCustomGraphApiPath('', graph?.name),
  });
}

/** Local fallback: merge graphs from every variant storage key. */
function fetchWidgetsFromAllLocalStorage() {
  return mergeCustomGraphsAcrossVariants(
    ALL_VARIANTS.map((v) => readCustomGraphsFromStorage(v))
  ).map(
    normalizeLocalGraph
  );
}

function graphNameExists(graphs, name) {
  const target = String(name || '')
    .trim()
    .toLowerCase();
  if (!target) return false;
  return graphs.some(
    (graph) =>
      String(graph?.name ?? graph?.title ?? '')
        .trim()
        .toLowerCase() === target
  );
}

function writeGraphToAllLocalVariants(item) {
  for (const variant of ALL_VARIANTS) {
    const list = readCustomGraphsFromStorage(variant);
    const without = list.filter((graph) => String(graph?.id ?? '') !== String(item.id));
    writeCustomGraphsToStorage(variant, [...without, item]);
  }
}

function updateGraphInAllLocalVariants(widgetId, storageItem) {
  let found = null;
  for (const variant of ALL_VARIANTS) {
    const list = readCustomGraphsFromStorage(variant);
    const existing = list.find((graph) => String(graph.id) === String(widgetId));
    if (existing) {
      found = { ...existing, ...storageItem, id: existing.id };
      break;
    }
  }
  if (!found) {
    found = { ...storageItem, id: widgetId };
  }
  writeGraphToAllLocalVariants(found);
  return found;
}

function deleteGraphFromAllLocalVariants(widgetId) {
  for (const variant of ALL_VARIANTS) {
    const list = readCustomGraphsFromStorage(variant);
    writeCustomGraphsToStorage(
      variant,
      list.filter((graph) => String(graph?.id ?? '') !== String(widgetId))
    );
  }
}

function notifyUpdated() {
  window.dispatchEvent(new CustomEvent(CUSTOM_GRAPHS_UPDATED_EVENT));
}

export async function getWidgets(variant) {
  const variantKey = String(variant || 'customized').toLowerCase();
  const client = getClientForVariant(variantKey);

  try {
    await tryMigrateAllLocalGraphs(client);
    const widgets = await fetchWidgetsFromApi(variantKey, client);
    if (widgets.length > 0 || isAnyServerMigrationComplete()) {
      return widgets;
    }
  } catch (error) {
    if (!apiErrorIsRecoverable(error)) {
      throw error;
    }
  }

  return fetchWidgetsFromAllLocalStorage();
}

export async function createWidget(variant, payload) {
  const variantKey = String(variant || 'customized').toLowerCase();
  const name = String(payload?.name ?? '').trim();
  if (!name) throw new Error('Widget name is required');
  if (!payload?.query_config?.dataset && !payload?.playback_config) {
    throw new Error('Only semantic charts and floor-plan playback widgets can be created.');
  }

  const client = getClientForVariant(variantKey);
  if (graphNameExists(fetchWidgetsFromAllLocalStorage(), name)) {
    throw new Error('Name already exists. Change the widget name.');
  }

  try {
    const remote = await fetchWidgetsFromApi(variantKey, client);
    if (graphNameExists(remote, name)) {
      throw new Error('Name already exists. Change the widget name.');
    }
  } catch (error) {
    if (String(error?.message || '').includes('Name already exists')) {
      throw error;
    }
    if (!apiErrorIsRecoverable(error)) {
      throw error;
    }
  }

  const id = createCustomGraphId();
  const apiPath = resolveCustomGraphApiPath(payload, name);
  const widgetPayload = payloadToWidgetCreate(payload, { id, apiPath });

  try {
    const dashboard = payload.dashboard_id
      ? { id: payload.dashboard_id }
      : await ensureDashboardForPage(client, variantKey, widgetPayload.page);
    const created = await createDashboardWidget(client, dashboard.id, widgetPayload);
    markServerMigrationComplete(variantKey);
    notifyUpdated();
    return widgetResponseToGraph(created);
  } catch (error) {
    if (!apiErrorIsRecoverable(error)) {
      throw error;
    }
  }

  const item = buildCustomGraphStorageItem(payload, { id, apiPath });
  writeGraphToAllLocalVariants(item);
  notifyUpdated();
  return item;
}

export async function updateWidget(variant, widgetId, payload) {
  const variantKey = String(variant || 'customized').toLowerCase();
  const client = getClientForVariant(variantKey);
  const name = String(payload?.name ?? '').trim();
  const apiPath = resolveCustomGraphApiPath(payload, name || 'Widget');
  // Must not send create-only fields (widget_type, external_id, page) — backend forbids extras.
  const widgetPayload = payloadToWidgetUpdate(payload, {
    id: String(widgetId),
    apiPath,
  });
  const storageItem = buildCustomGraphStorageItem(payload, {
    id: String(widgetId),
    apiPath,
  });

  try {
    const updated = await updateDashboardWidget(client, widgetId, widgetPayload);
    notifyUpdated();
    return widgetResponseToGraph(updated);
  } catch (error) {
    if (!apiErrorIsRecoverable(error)) {
      throw error;
    }
  }

  const found = updateGraphInAllLocalVariants(widgetId, storageItem);
  notifyUpdated();
  return found;
}

export async function deleteWidget(variant, widgetId) {
  const variantKey = String(variant || 'customized').toLowerCase();
  const client = getClientForVariant(variantKey);

  try {
    await deleteDashboardWidget(client, widgetId);
    markServerMigrationComplete(variantKey);
    deleteGraphFromAllLocalVariants(widgetId);
    notifyUpdated();
    return widgetId;
  } catch (error) {
    if (!apiErrorIsRecoverable(error)) {
      throw error;
    }
  }

  deleteGraphFromAllLocalVariants(widgetId);
  notifyUpdated();
  return widgetId;
}

export async function updateWidgetLayout(variant, widgetId, layout) {
  return updateWidget(variant, widgetId, { layout });
}
