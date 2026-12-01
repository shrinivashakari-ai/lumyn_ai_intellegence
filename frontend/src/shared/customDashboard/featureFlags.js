/**
 * Custom Dashboard feature flags.
 *
 * Emergency kill for the whole semantic platform:
 *   REACT_APP_CUSTOM_DASHBOARD_ENABLED=false
 */

export const ENABLE_CUSTOM_DASHBOARD =
  process.env.REACT_APP_CUSTOM_DASHBOARD_ENABLED !== 'false';

export const ENABLE_CUSTOM_WIDGET_BUILDER_V2 = true;
