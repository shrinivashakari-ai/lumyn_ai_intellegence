/**
 * API client for custom dashboard persistence (Phase 5 + Phase 6).
 */

const BASE = '/custom-dashboard';

export async function listDashboards(client, variantSlug) {
  const response = await client.get(`${BASE}/dashboards`, {
    params: variantSlug ? { variant_slug: variantSlug } : undefined,
  });
  return response.data;
}

export async function getDashboardManager(client, variantSlug) {
  const response = await client.get(`${BASE}/dashboard-manager`, {
    params: variantSlug ? { variant_slug: variantSlug } : undefined,
  });
  return response.data;
}

export async function listTemplates(client) {
  const response = await client.get(`${BASE}/templates`);
  return response.data;
}

export async function getWritableDashboards(client, variantSlug) {
  const response = await client.get(`${BASE}/writable-dashboards`, {
    params: { variant_slug: variantSlug },
  });
  return response.data;
}

/**
 * Resolve the user's Energy or Space dashboard for builder save (find or create).
 * Does not replace Dashboard Manager / templates / sharing flows.
 *
 * @param {object} client — axios-like client
 * @param {'energy'|'space'|string} category — builder category
 * @param {string} [variantSlug]
 * @returns {Promise<{ id: number, dashboard_type?: string, name?: string }>}
 */
export async function resolveDashboardTarget(client, category, variantSlug = 'customized') {
  const page = String(category || '').toLowerCase() === 'space' ? 'space' : 'energy';
  const names = {
    energy: 'Energy Dashboard',
    space: 'Space Dashboard',
  };

  const listed = await listDashboards(client, variantSlug);
  const rows = Array.isArray(listed?.dashboards)
    ? listed.dashboards
    : Array.isArray(listed)
      ? listed
      : [];
  const existing = rows.find(
    (row) => String(row?.dashboard_type || '').toLowerCase() === page
  );
  if (existing) {
    return existing;
  }

  return createDashboard(client, {
    name: names[page],
    dashboard_type: page,
    variant_slug: variantSlug,
  });
}

export async function getDashboard(client, dashboardId) {
  const response = await client.get(`${BASE}/dashboards/${dashboardId}`);
  return response.data;
}

export async function listWidgets(client, variantSlug) {
  const response = await client.get(`${BASE}/widgets`, {
    params: { variant_slug: variantSlug },
  });
  return response.data;
}

export async function createDashboard(client, payload) {
  const response = await client.post(`${BASE}/dashboards`, payload);
  return response.data;
}

export async function duplicateDashboard(client, dashboardId) {
  const response = await client.post(`${BASE}/dashboards/${dashboardId}/duplicate`);
  return response.data;
}

export async function deleteDashboard(client, dashboardId) {
  const response = await client.delete(`${BASE}/dashboards/${dashboardId}`);
  return response.data;
}

export async function restoreDashboard(client, dashboardId) {
  const response = await client.post(`${BASE}/dashboards/${dashboardId}/restore`);
  return response.data;
}

export async function saveDashboardAsTemplate(client, dashboardId, payload) {
  const response = await client.post(`${BASE}/dashboards/${dashboardId}/save-as-template`, payload);
  return response.data;
}

export async function cloneTemplate(client, templateId, payload = {}) {
  const response = await client.post(`${BASE}/templates/${templateId}/clone`, payload);
  return response.data;
}

export async function listDashboardShares(client, dashboardId) {
  const response = await client.get(`${BASE}/dashboards/${dashboardId}/shares`);
  return response.data;
}

export async function createDashboardShare(client, dashboardId, payload) {
  const response = await client.post(`${BASE}/dashboards/${dashboardId}/shares`, payload);
  return response.data;
}

export async function deleteDashboardShare(client, dashboardId, shareId) {
  await client.delete(`${BASE}/dashboards/${dashboardId}/shares/${shareId}`);
}

export async function createDashboardWidget(client, dashboardId, payload) {
  const response = await client.post(`${BASE}/dashboards/${dashboardId}/widgets`, payload);
  return response.data;
}

export async function updateDashboardWidget(client, widgetId, payload) {
  const response = await client.put(`${BASE}/widgets/${widgetId}`, payload);
  return response.data;
}

export async function deleteDashboardWidget(client, widgetId) {
  const response = await client.delete(`${BASE}/widgets/${widgetId}`);
  return response.data;
}

export async function importLocalCustomGraphs(client, payload) {
  const response = await client.post(`${BASE}/import-local`, payload);
  return response.data;
}
