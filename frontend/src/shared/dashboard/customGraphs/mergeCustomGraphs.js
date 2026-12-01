/**
 * Merge graph lists read from the per-variant localStorage fallback.
 *
 * Callers must pass Customized first, followed by Basic and Advanced. Customized
 * is the graph-authoring source of truth, so its definition wins when older
 * variants contain a stale copy with a different ID or different title casing.
 */
function normalizePage(page) {
  const value = String(page || 'energy').trim().toLowerCase().replace(/_/g, '-');
  if (value === 'space' || value.startsWith('space-')) return 'space';
  if (value === 'custom' || value.startsWith('custom-')) return 'custom';
  return 'energy';
}

function logicalTitleKey(graph) {
  if (graph?.is_system || graph?.system_key) return null;
  const title = String(graph?.title || graph?.name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('en-US');
  if (!title) return null;
  return `${normalizePage(graph?.page)}\u0000${title}`;
}

export function mergeCustomGraphsAcrossVariants(lists) {
  const seenIds = new Set();
  const seenLogicalTitles = new Set();
  const merged = [];

  for (const list of Array.isArray(lists) ? lists : []) {
    for (const graph of Array.isArray(list) ? list : []) {
      if (!graph || typeof graph !== 'object') continue;
      const id = String(graph.id ?? '').trim();
      if (id && seenIds.has(id)) continue;

      const logicalTitle = logicalTitleKey(graph);
      if (logicalTitle && seenLogicalTitles.has(logicalTitle)) continue;

      merged.push(graph);
      if (id) seenIds.add(id);
      if (logicalTitle) seenLogicalTitles.add(logicalTitle);
    }
  }

  return merged;
}
