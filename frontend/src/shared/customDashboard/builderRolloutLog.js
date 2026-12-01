/**
 * Rollout-safe builder logging (Phase 9).
 * Uses console only — no new telemetry system.
 * Verbose logs when localStorage CUSTOM_WIDGET_BUILDER_DEBUG=true.
 */

function isDebugEnabled() {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem('CUSTOM_WIDGET_BUILDER_DEBUG') === 'true';
    }
  } catch {
    // ignore
  }
  return process.env.NODE_ENV !== 'production';
}

/**
 * @param {string} event
 * @param {object} [detail]
 */
export function logBuilderRollout(event, detail = {}) {
  const payload = {
    event,
    ts: new Date().toISOString(),
    ...detail,
  };
  try {
    if (isDebugEnabled()) {
      // eslint-disable-next-line no-console
      console.info('[custom-widget-builder]', payload);
    } else {
      // eslint-disable-next-line no-console
      console.debug('[custom-widget-builder]', payload);
    }
  } catch {
    // ignore
  }
}
