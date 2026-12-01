const AREA_STATUSES = new Set([
  'occupied',
  'unoccupied',
  'no_reading',
  'offline',
  'stale',
  'unknown',
]);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function firstNonEmptyString(...values) {
  return values.find((value) => typeof value === 'string' && value.trim())?.trim() || null;
}

function getOccupancyEvidence(response) {
  const evidence = Array.isArray(response?.evidence) ? response.evidence.filter(isRecord) : [];
  return evidence.find((item) => item.domain === 'occupancy' && Array.isArray(item.records))
    || evidence.find((item) => Array.isArray(item.records))
    || null;
}

function normalizeStatus(value) {
  const normalized = typeof value === 'string'
    ? value.trim().toLowerCase().replace(/[\s-]+/g, '_')
    : '';
  return AREA_STATUSES.has(normalized) ? normalized : 'unknown';
}

function getOrganizationName(response, records) {
  const explicitName = firstNonEmptyString(
    response?.organization_name,
    response?.organization,
    response?.scope?.organization_name,
    response?.scope?.organization,
  );
  if (explicitName) return explicitName;

  const groupName = firstNonEmptyString(
    response?.report?.groups?.[0]?.records?.[0]?.area_name,
  );
  if (groupName) return groupName;

  const firstPath = records
    .map((record) => record.path)
    .find((path) => typeof path === 'string' && path.trim());
  if (!firstPath) return null;

  const pathParts = firstPath.split('>').map((part) => part.trim()).filter(Boolean);
  const organizationIndex = pathParts[0]?.toLowerCase() === 'floor areas' ? 1 : 0;
  return pathParts[organizationIndex] || null;
}

function getUniqueAreaRecords(rawRecords) {
  const seenAreaIds = new Set();
  const records = [];
  let excludedRecords = 0;
  let duplicateRecords = 0;

  rawRecords.forEach((record) => {
    if (!isRecord(record) || record.is_group === true || record.area_id === null || record.area_id === undefined) {
      excludedRecords += 1;
      return;
    }

    const areaId = String(record.area_id);
    if (seenAreaIds.has(areaId)) {
      duplicateRecords += 1;
      return;
    }
    seenAreaIds.add(areaId);
    records.push({
      areaId: record.area_id,
      areaName: firstNonEmptyString(record.area_name, record.name),
      areaCode: firstNonEmptyString(record.area_code),
      floorId: record.floor_id ?? null,
      floorName: firstNonEmptyString(record.floor_name),
      status: normalizeStatus(record.status),
      rawStatus: firstNonEmptyString(record.status),
      observedAt: record.observed_at ?? record.last_reading_observed_at ?? null,
      freshness: firstNonEmptyString(record.last_reading_freshness, record.freshness),
      processorReachable: typeof record.processor_reachable === 'boolean'
        ? record.processor_reachable
        : null,
      path: firstNonEmptyString(record.path),
    });
  });

  return { records, excludedRecords, duplicateRecords };
}

function countStatus(records, status) {
  return records.filter((record) => record.status === status).length;
}

export function adaptOccupancyDashboardResponse(response) {
  const evidence = getOccupancyEvidence(response);
  const hasRecordList = Array.isArray(evidence?.records);
  const { records, excludedRecords, duplicateRecords } = getUniqueAreaRecords(
    hasRecordList ? evidence.records : [],
  );
  const floors = (Array.isArray(response?.scope?.floors) ? response.scope.floors : [])
    .filter((floor) => isRecord(floor) && floor.id !== null && floor.id !== undefined)
    .map((floor) => ({
      id: floor.id,
      name: firstNonEmptyString(floor.name) || `Floor ${floor.id}`,
    }));
  const floorIds = new Set(floors.map((floor) => String(floor.id)));
  const quality = isRecord(evidence?.data_quality)
    ? evidence.data_quality
    : isRecord(response?.report?.data_quality)
      ? response.report.data_quality
      : {};
  const issues = isRecord(quality.issues) ? quality.issues : {};
  const dataQualityStatus = firstNonEmptyString(
    quality.status,
    response?.report?.availability,
  ) || 'unknown';
  const qualityNote = firstNonEmptyString(
    quality.note,
    response?.report?.data_quality?.note,
  );
  const unassignedAreas = isRecord(response?.scope?.unassigned_areas)
    ? response.scope.unassigned_areas
    : {};
  const unassignedRecordCount = hasRecordList
    ? records.filter((record) => record.floorId === null || !floorIds.has(String(record.floorId))).length
    : null;
  const floorSummaries = floors.map((floor) => {
    const floorRecords = records.filter((record) => String(record.floorId) === String(floor.id));
    return {
      ...floor,
      records: floorRecords,
      totalRecords: hasRecordList ? floorRecords.length : null,
      occupied: hasRecordList && floorRecords.length ? countStatus(floorRecords, 'occupied') : null,
      unoccupied: hasRecordList && floorRecords.length ? countStatus(floorRecords, 'unoccupied') : null,
      noReading: hasRecordList && floorRecords.length ? countStatus(floorRecords, 'no_reading') : null,
    };
  });
  const allStatuses = hasRecordList
    ? {
      occupied: countStatus(records, 'occupied'),
      unoccupied: countStatus(records, 'unoccupied'),
      noReading: countStatus(records, 'no_reading'),
      offline: countStatus(records, 'offline'),
      stale: countStatus(records, 'stale'),
      unknown: countStatus(records, 'unknown'),
    }
    : null;
  const qualityIncomplete = response?.report?.availability === 'unavailable'
    || (dataQualityStatus !== 'complete' && dataQualityStatus !== 'verified' && dataQualityStatus !== 'unknown')
    || (typeof issues.unmapped_tree_leaves === 'number' && issues.unmapped_tree_leaves > 0)
    || (typeof issues.unknown_area_ids === 'number' && issues.unknown_area_ids > 0);

  return {
    organizationName: getOrganizationName(response, records),
    capturedAt: response?.captured_at ?? evidence?.captured_at ?? null,
    source: firstNonEmptyString(evidence?.source),
    answer: firstNonEmptyString(response?.answer),
    scopeAreaCount: response?.scope?.area_count ?? null,
    aggregateAvailability: response?.report?.availability ?? null,
    floors: floorSummaries,
    records,
    hasRecordList,
    totalRecords: hasRecordList ? records.length : null,
    statuses: allStatuses,
    quality: {
      status: dataQualityStatus,
      note: qualityNote,
      issues: {
        unmappedTreeLeaves: issues.unmapped_tree_leaves ?? null,
        unknownAreaIds: issues.unknown_area_ids ?? null,
      },
      unassignedAreas: unassignedAreas.visible === false ? null : unassignedAreas.total ?? null,
      activeUnassignedAreas: unassignedAreas.visible === false
        ? null
        : unassignedAreas.active_today ?? null,
      unassignedNote: firstNonEmptyString(unassignedAreas.note),
      unassignedRecordCount,
      excludedRecords,
      duplicateRecords,
      incomplete: qualityIncomplete,
    },
  };
}
