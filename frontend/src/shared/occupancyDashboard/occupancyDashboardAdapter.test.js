import { adaptOccupancyDashboardResponse } from './occupancyDashboardAdapter';

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  Object.values(value).forEach(deepFreeze);
  return value;
}

describe('adaptOccupancyDashboardResponse', () => {
  it('derives unique area counts from evidence records without mutating raw API data', () => {
    const response = deepFreeze({
      captured_at: '2026-11-19T12:03:01.332818Z',
      scope: {
        floors: [{ id: 20, name: 'Lower Level' }, { id: 21, name: 'Sky Deck' }],
        unassigned_areas: { visible: true, total: 14, active_today: 8, note: 'No authoritative floor assignment.' },
      },
      evidence: [{
        domain: 'occupancy',
        data_quality: {
          status: 'insufficient_hierarchy',
          issues: { unmapped_tree_leaves: 12, unknown_area_ids: 9 },
          note: 'Hierarchy is incomplete.',
        },
        records: [
          {
            area_id: 91,
            area_name: 'Focus Room',
            area_code: 'A-1',
            floor_id: 20,
            floor_name: 'Lower Level',
            status: 'occupied',
            path: 'Sample Org > Building A > Lower Level > Office > Focus Room',
            processor_reachable: true,
          },
          {
            area_id: 92,
            area_name: 'Open Office',
            area_code: 'A-2',
            floor_id: 20,
            floor_name: 'Lower Level',
            status: 'unoccupied',
            path: 'Sample Org > Building A > Lower Level > Office > Open Office',
            processor_reachable: false,
          },
          {
            area_id: 93,
            area_name: 'Lobby',
            floor_id: 21,
            floor_name: 'Sky Deck',
            status: 'no_reading',
            path: 'Sample Org > Building B > Sky Deck > Lobby',
          },
          {
            area_id: 94,
            area_name: 'Plant Room',
            floor_id: null,
            status: 'offline',
          },
          { area_id: 91, area_name: 'Duplicate', floor_id: 21, status: 'occupied' },
          { area_id: null, area_name: 'Parent Group', is_group: true, status: 'occupied' },
        ],
        summary: { occupied: null, unoccupied: null, total_leaf_areas: null },
      }],
      report: {
        availability: 'unavailable',
        groups: [{ records: [{ area_name: 'Sample Org' }] }],
      },
    });

    const dashboard = adaptOccupancyDashboardResponse(response);

    expect(dashboard.organizationName).toBe('Sample Org');
    expect(dashboard.totalRecords).toBe(4);
    expect(dashboard.statuses).toEqual({
      occupied: 1,
      unoccupied: 1,
      noReading: 1,
      offline: 1,
      stale: 0,
      unknown: 0,
    });
    expect(dashboard.floors.map((floor) => ({
      name: floor.name,
      total: floor.totalRecords,
      occupied: floor.occupied,
      unoccupied: floor.unoccupied,
      noReading: floor.noReading,
    }))).toEqual([
      { name: 'Lower Level', total: 2, occupied: 1, unoccupied: 1, noReading: 0 },
      { name: 'Sky Deck', total: 1, occupied: 0, unoccupied: 0, noReading: 1 },
    ]);
    expect(dashboard.quality).toMatchObject({
      status: 'insufficient_hierarchy',
      unassignedAreas: 14,
      activeUnassignedAreas: 8,
      unassignedRecordCount: 1,
      excludedRecords: 1,
      duplicateRecords: 1,
      incomplete: true,
    });
    expect(response.evidence[0].summary.occupied).toBeNull();
  });

  it('keeps unavailable values null when the response has no area evidence list', () => {
    const dashboard = adaptOccupancyDashboardResponse({
      scope: { floors: [{ id: 4, name: 'North Wing' }] },
      evidence: [{ domain: 'occupancy', summary: { occupied: null } }],
    });

    expect(dashboard.totalRecords).toBeNull();
    expect(dashboard.statuses).toBeNull();
    expect(dashboard.floors).toEqual([
      expect.objectContaining({
        name: 'North Wing',
        occupied: null,
        unoccupied: null,
        noReading: null,
        totalRecords: null,
      }),
    ]);
    expect(dashboard.quality.issues).toEqual({
      unmappedTreeLeaves: null,
      unknownAreaIds: null,
    });
  });

  it('does not present a zero reading count for floors without returned records', () => {
    const dashboard = adaptOccupancyDashboardResponse({
      scope: { floors: [{ id: 1, name: 'North Wing' }, { id: 2, name: 'South Wing' }] },
      evidence: [{
        domain: 'occupancy',
        records: [{ area_id: 5, floor_id: 1, status: 'occupied' }],
      }],
    });

    expect(dashboard.floors[1]).toMatchObject({
      totalRecords: 0,
      occupied: null,
      unoccupied: null,
      noReading: null,
    });
  });
});
