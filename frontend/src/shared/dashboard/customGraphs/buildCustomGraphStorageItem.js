import { pickCustomGraphScopeForStorage } from '../../../variants/customized/utils/mergeCustomGraphScopeIntoApiParams';
import { isCustomGraphGroupScope } from '../../../variants/customized/utils/filterGroupIdsByAreaGroupScope';
import { normalizeCustomGraphApiPath } from './customGraphApiPaths';
import { QUERY_WIDGET_TYPE } from '../../customDashboard/queryWidgetModel';

/**
 * Build a localStorage custom graph record supporting legacy api_path, semantic query_config,
 * and floor playback_config.
 */
export function buildCustomGraphStorageItem(payload, { id, apiPath }) {
  const name = String(payload?.name ?? '').trim();
  const scopeFields = pickCustomGraphScopeForStorage(payload);
  const hasQueryConfig = Boolean(payload?.query_config?.dataset);
  const hasPlaybackConfig = Boolean(
    payload?.playback_config && typeof payload.playback_config === 'object'
  );

  return {
    id,
    page: payload?.page,
    graph_type: payload?.graph_type || payload?.visualization || 'bar',
    name,
    ...(payload?.title ? { title: payload.title } : {}),
    ...(hasPlaybackConfig
      ? {
          type: 'floor_plan_playback',
          widget_type: 'floor_plan_playback',
          visualization: 'floor_plan_playback',
          graph_type: 'floor_plan_playback',
          playback_config: payload.playback_config,
          query_config: null,
          chart_config: null,
          legacy_config: {
            playback_config: payload.playback_config,
            graph_type: 'floor_plan_playback',
          },
        }
      : hasQueryConfig
        ? {
            type: payload?.type || QUERY_WIDGET_TYPE,
            query_config: payload.query_config,
            chart_config: payload.chart_config || {},
            visualization: payload?.visualization || payload?.graph_type || 'bar',
          }
        : {}),
    ...(apiPath && !hasPlaybackConfig && !hasQueryConfig ? { api_path: apiPath } : {}),
    ...scopeFields,
    ...(isCustomGraphGroupScope(payload?.group_scope)
      ? { group_scope: payload.group_scope }
      : {}),
    ...(Array.isArray(payload?.scoped_group_ids) && payload.scoped_group_ids.length > 0
      ? { scoped_group_ids: payload.scoped_group_ids.slice() }
      : {}),
    ...(payload?.is_area_group_widget
      ? {
          is_area_group_widget: true,
          custom_area_group_ids: Array.isArray(payload.custom_area_group_ids)
            ? payload.custom_area_group_ids.slice()
            : [],
        }
      : {}),
  };
}

export function resolveCustomGraphApiPath(payload, name) {
  if (payload?.playback_config) {
    return '';
  }
  if (payload?.query_config?.dataset) {
    return '';
  }
  return normalizeCustomGraphApiPath(payload?.api_path, name);
}
