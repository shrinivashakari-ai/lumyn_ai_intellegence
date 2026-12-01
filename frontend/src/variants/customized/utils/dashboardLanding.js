/** Customized variant: default dashboard landing (overview optional). */
export const DASHBOARD_OVERVIEW_ENABLED = false;
export const DASHBOARD_DEFAULT_PATH = '/dashboard/energy';

export const getDashboardTabFromPath = (pathname) => {
  switch (pathname) {
    case '/dashboard/alerts':
      return 'alerts';
    case '/dashboard/space-utilization':
      return 'space-utilization';
    case '/dashboard/energy':
      return 'energy';
    case '/dashboard':
    default:
      return DASHBOARD_OVERVIEW_ENABLED ? 'overview' : 'energy';
  }
};

/**
 * Customized Charts tab must match Advanced: Utilization line chart is not on Charts.
 * Keep false so Space Charts does not show Utilization + Occupancy as a duplicate pair.
 */
export const SHOW_SPACE_UTILIZATION_LINE_CHART = false;
