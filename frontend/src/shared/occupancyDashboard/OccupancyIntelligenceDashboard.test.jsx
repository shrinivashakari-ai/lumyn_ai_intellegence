import { fireEvent, render, screen, within } from '@testing-library/react';
import OccupancyIntelligenceDashboard from './OccupancyIntelligenceDashboard';

jest.mock('recharts', () => ({
  Bar: () => null,
  BarChart: () => null,
  CartesianGrid: () => null,
  Legend: () => null,
  ResponsiveContainer: () => null,
  Tooltip: () => null,
  XAxis: () => null,
  YAxis: () => null,
}));

const response = {
  captured_at: '2026-11-19T12:03:01.332818Z',
  scope: {
    area_count: 5,
    floors: [{ id: 20, name: 'Lower Level' }, { id: 21, name: 'Sky Deck' }],
    unassigned_areas: {
      visible: true,
      total: 14,
      active_today: 8,
      note: 'Unassigned areas are excluded from floor-scoped totals.',
    },
  },
  evidence: [{
    domain: 'occupancy',
    source: 'live processor LEAP /area/status and live LEAP area hierarchy',
    data_quality: {
      status: 'insufficient_hierarchy',
      issues: { unmapped_tree_leaves: 12, unknown_area_ids: 9 },
    },
    records: [
      {
        area_id: 91,
        area_name: 'Quiet Room',
        area_code: 'Q-1',
        floor_id: 20,
        floor_name: 'Lower Level',
        status: 'occupied',
        path: 'Sample Org > Building A > Level One > Offices > Quiet Room',
        observed_at: '2026-11-19T12:00:00Z',
        last_reading_freshness: 'fresh',
        processor_reachable: true,
      },
      {
        area_id: 92,
        area_name: 'Open Office',
        area_code: 'O-2',
        floor_id: 20,
        floor_name: 'Lower Level',
        status: 'no_reading',
        path: 'Sample Org > Building A > Level One > Offices > Open Office',
        observed_at: null,
        last_reading_freshness: 'unknown',
        processor_reachable: true,
      },
    ],
  }],
  report: {
    availability: 'unavailable',
    summary: { occupied: null, unoccupied: null, no_reading: null },
  },
};

describe('OccupancyIntelligenceDashboard', () => {
  it('shows dynamic floor rows, area hierarchy, and status filters from the raw response', () => {
    render(<OccupancyIntelligenceDashboard response={response} />);

    expect(screen.getByRole('heading', { name: 'Lumyn – Occupancy Intelligence Dashboard' })).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Floor-wise occupancy records' });
    expect(within(table).getByRole('row', { name: /Lower Level 1 0 1 2/ })).toBeInTheDocument();
    expect(within(table).getByRole('row', { name: /Sky Deck/ })).toHaveTextContent('—');

    fireEvent.click(screen.getByRole('button', { name: 'Lower Level' }));
    expect(screen.getByRole('heading', { name: 'Building A' })).toBeInTheDocument();
    expect(screen.getByText('Quiet Room')).toBeInTheDocument();
    expect(screen.getByText('Open Office')).toBeInTheDocument();
    expect(screen.getByText('Verified occupancy totals are currently unavailable because the live LEAP hierarchy does not completely map to authorized leaf areas.')).toBeInTheDocument();
    expect(screen.getByText('Unassigned areas are excluded from floor-scoped totals.')).toBeInTheDocument();
    expect(screen.getByText('14')).toBeInTheDocument();
    expect(screen.getByText('8')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search area name, code, or ID' }), {
      target: { value: 'Open Office' },
    });
    expect(screen.getByText('Open Office')).toBeInTheDocument();
    expect(screen.queryByText('Quiet Room')).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole('combobox', { name: 'Filter areas by occupancy status' }), {
      target: { value: 'occupied' },
    });
    expect(screen.getByText('No area records match these filters.')).toBeInTheDocument();
  });

  it('uses unavailable values instead of zero when evidence records are missing', () => {
    render(
      <OccupancyIntelligenceDashboard
        response={{ scope: { floors: [{ id: 5, name: 'Annex' }] }, evidence: [] }}
      />,
    );

    expect(screen.getByText('Floor comparison is unavailable because no area-level evidence records were returned.')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Floor-wise occupancy records' })).toHaveTextContent('—');
  });

  it('shows a loading skeleton while the occupancy report is being fetched', () => {
    render(<OccupancyIntelligenceDashboard loading />);
    expect(screen.getByRole('status', { name: 'Loading occupancy report' })).toBeInTheDocument();
  });
});
