import { render, screen, within } from '@testing-library/react';
import UnifiedMessageRenderer from './UnifiedMessageRenderer';

describe('UnifiedMessageRenderer', () => {
  it('renders Markdown structure and every cell in a scrollable table', () => {
    render(
      <UnifiedMessageRenderer content={[
        '## Energy report',
        '',
        '**Highest consumption:** WS_1',
        '',
        '| Area | Power | Energy |',
        '| --- | ---: | :---: |',
        '| WS_1 | 80 W | 480 Wh |',
        '| Long workstation name | 20 W | 100 Wh |',
      ].join('\n')} />,
    );

    expect(screen.getByRole('heading', { name: 'Energy report' })).toBeInTheDocument();
    expect(screen.getByText('Highest consumption:').tagName).toBe('STRONG');
    const table = screen.getByRole('table');
    expect(table.querySelectorAll('th')).toHaveLength(3);
    expect(table.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(table).toHaveTextContent('Long workstation name');
    expect(table).toHaveTextContent('480 Wh');
    expect(table.closest('[role="region"]')).toHaveAttribute('tabindex', '0');
  });

  it('renders lists, code, and safe links without interpreting HTML', () => {
    const { container } = render(
      <UnifiedMessageRenderer content={[
        '- **Fresh** reading',
        '- Use `Wh` units',
        '',
        '[Dashboard](https://example.com/report) [unsafe](javascript:alert(1))',
        '',
        '<img src=x onerror=alert(1)>',
      ].join('\n')} />,
    );

    expect(screen.getByRole('list').querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByText('Wh').tagName).toBe('CODE');
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByRole('link', { name: 'unsafe' })).not.toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('renders citations and explicit error content', () => {
    const { rerender } = render(
      <UnifiedMessageRenderer
        content="Snapshot"
        sources={[{ source: 'area_occupancy_stats', captured_at: '2026-10-30T06:00:00Z' }]}
      />,
    );
    expect(screen.getByRole('list', { name: 'Message sources' })).toHaveTextContent('area_occupancy_stats');

    rerender(<UnifiedMessageRenderer content="Unavailable" contentType="error" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Unavailable');
  });

  it('shows an explicit empty response state', () => {
    render(<UnifiedMessageRenderer content="" />);
    expect(screen.getByRole('status')).toHaveTextContent('No response content is available.');
  });

  it('formats live device health data and preserves the response payload and source links', () => {
    const responseData = {
      intent: 'devices',
      answer: [
        'Live controller scan captured at 2026-10-30T06:00:00Z.',
        'Verified live device readings: 1.',
        '- Lobby Sensor (serial AB12; Sensor; controller Main Processor; floor Ground Floor; area Lobby): unavailable.',
        'Controller status: Main Processor: complete (24 devices checked).',
        'Observation: The sensor is not responding.',
        'Recommended Action: Check device power and controller connectivity.',
      ].join('\n'),
      evidence: [],
    };
    const originalAnswer = responseData.answer;

    render(
      <UnifiedMessageRenderer
        content=""
        question="Which devices are offline?"
        responseData={responseData}
        sources={[{ source: 'Live controller scan', url: 'https://example.com/scan' }]}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Offline Device Status' })).toBeInTheDocument();
    expect(screen.getByText('Offline / unavailable').parentElement).toHaveTextContent('1');
    expect(screen.getByRole('table', { name: 'Device details table' })).toHaveTextContent('AB12');
    expect(screen.getByRole('table', { name: 'Controller scan summary table' })).toHaveTextContent('24');
    expect(screen.getByText('The sensor is not responding.')).toBeInTheDocument();
    expect(screen.getByText('Check device power and controller connectivity.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Live controller scan' })).toHaveAttribute('href', 'https://example.com/scan');
    expect(responseData.answer).toBe(originalAnswer);
  });

  it('does not render a serial lookup as a device-health summary', () => {
    render(
      <UnifiedMessageRenderer
        content="No floor and area match was found in the authorized floor scope."
        question="Where is device with serial 8FFFB73?"
        responseData={{
          intent: 'device_serial_lookup',
          answer: 'No floor and area match was found in the authorized floor scope.',
          evidence: [],
        }}
      />,
    );

    expect(screen.queryByRole('region', { name: 'Device health response' })).not.toBeInTheDocument();
    expect(screen.getByText('No floor and area match was found in the authorized floor scope.')).toBeInTheDocument();
  });

  it('renders floor and area occupancy data with validation warnings', () => {
    render(
      <UnifiedMessageRenderer
        content=""
        responseData={{
          intent: 'occupancy',
          answer: 'Live occupancy snapshot.',
          evidence: [{
            floor_summary: {
              summary: { occupied: 1, unoccupied: 1, unknown: 1 },
              floors: [{
                floor_name: 'Ground Floor',
                summary: { occupied: 1, unoccupied: 1, unknown: 1 },
                areas: [
                  { area_name: 'Lobby', status: 'occupied' },
                  { area_name: 'Meeting Room', status: 'unoccupied' },
                  { area_name: 'Store', status: 'unknown' },
                ],
              }],
            },
          }],
          validation_warnings: ['One area has no current occupancy reading.'],
        }}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Occupancy Summary' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Floor occupancy summary table' })).toHaveTextContent('Ground Floor');
    const areaTable = screen.getByRole('table', { name: 'Area occupancy status table' });
    expect(areaTable).toHaveTextContent('Lobby');
    expect(areaTable).toHaveTextContent('Meeting Room');
    expect(screen.getByRole('region', { name: 'Data validation warnings' })).toHaveTextContent(
      'One area has no current occupancy reading.',
    );
  });

  it('shows verified leaves from a partial live area-group report', () => {
    const responseData = {
      intent: 'occupancy',
      answer: 'PARTIAL: live area-group mapping did not resolve.',
      report: {
        module: 'occupancy',
        title: 'Current occupancy',
        availability: 'partial',
        summary: {
          total_leaf_areas: null,
          occupied: null,
          unoccupied: null,
          occupancy_percent: null,
        },
        groups: [{
          floor_id: 3,
          floor_name: '3rd Floor',
          summary: { occupied: null, unoccupied: null, unknown: null },
          records: [{
            area_id: 10,
            area_name: 'CABIN',
            is_group: true,
            children: [
              { area_id: 119, area_name: 'CONFERENCE ROOM OS-01/02', status: 'unoccupied' },
              { area_id: 122, area_name: 'LOBBY AREA', status: 'no_reading' },
              { area_id: 123, area_name: 'PASSAGE AREA', status: 'no_reading' },
              { area_id: 124, area_name: 'TANAYA CABIN', status: 'unoccupied' },
              { area_id: 127, area_name: 'PRAJWAL CABIN', status: 'occupied' },
            ],
          }],
        }],
        data_quality: {
          status: 'partial',
          note: 'The requested area-group mapping did not resolve to live hierarchy leaves.',
          coverage: {
            basis: 'discovered live hierarchy leaf areas',
            expected_area_count: 5,
            verified_reading_count: 3,
            unknown_area_count: 2,
          },
        },
        sources: ['Live LEAP area tree'],
      },
    };

    render(
      <UnifiedMessageRenderer
        content=""
        question="What is the current occupancy on the CABIN 3rd Floor?"
        responseData={responseData}
        sources={[{ source: 'Live LEAP area tree' }]}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Current occupancy' })).toBeInTheDocument();
    expect(screen.getByText('PARTIAL · verified / expected')).toBeInTheDocument();
    expect(screen.getByText('3 / 5')).toBeInTheDocument();
    expect(screen.getByText('Unknown / no reading').parentElement).toHaveTextContent('2');
    const areaTable = screen.getByRole('table', { name: 'Area occupancy status table' });
    expect(areaTable.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(areaTable).toHaveTextContent('CONFERENCE ROOM OS-01/02');
    expect(areaTable).toHaveTextContent('LOBBY AREA');
    expect(areaTable).toHaveTextContent('PASSAGE AREA');
    expect(areaTable).toHaveTextContent('TANAYA CABIN');
    expect(areaTable).toHaveTextContent('PRAJWAL CABIN');
    expect(areaTable).toHaveTextContent('no reading');
    expect(screen.getByRole('list', { name: 'Message sources' })).toHaveTextContent('Live LEAP area tree');
    expect(responseData.report.groups[0].records[0].children).toHaveLength(5);
  });

  it('handles incomplete occupancy hierarchies without inventing area records', () => {
    render(
      <UnifiedMessageRenderer
        content=""
        responseData={{ intent: 'occupancy', evidence: [{ occupied: 0, unoccupied: 0 }] }}
      />,
    );

    expect(screen.getByText('Floor hierarchy was not included in this response.')).toBeInTheDocument();
    expect(screen.getByText('No area-level occupancy readings were returned.')).toBeInTheDocument();
  });

  it('shows unavailable metrics instead of zero when structured readings are missing', () => {
    render(
      <UnifiedMessageRenderer
        content="raw answer"
        responseData={{ intent: 'occupancy' }}
      />,
    );

    expect(screen.getByText('raw answer')).toBeInTheDocument();
    expect(screen.queryByText('Occupancy Summary')).not.toBeInTheDocument();
  });

  it('renders complete whole-building occupancy data and preserves a valid zero-percent result', () => {
    const { container } = render(
      <UnifiedMessageRenderer
        content="Occupancy is 0%."
        question="What is the current occupancy percentage for the whole building?"
        responseData={{
          intent: 'occupancy',
          captured_at: '2026-11-23T12:00:00Z',
          scope: {
            floors: [{ id: 20, name: 'North' }, { id: 21, name: 'South' }],
            area_count: 3,
          },
          report: {
            module: 'occupancy',
            availability: 'available',
            captured_at: '2026-11-23T12:00:00Z',
            summary: {
              occupancy_percent: 0,
              total_leaf_areas: 3,
              occupied: 0,
              unoccupied: 3,
              unknown: 0,
            },
            groups: [
              {
                floor_id: 20,
                floor_name: 'North',
                summary: { total_areas: 2, occupied: 0, unoccupied: 2, unknown: 0, occupancy_percent: 0 },
                records: [
                  { area_name: 'Lobby', status: 'unoccupied' },
                  { area_name: 'Office', status: 'unoccupied' },
                ],
              },
              {
                floor_id: 21,
                floor_name: 'South',
                summary: { total_areas: 1, occupied: 0, unoccupied: 1, unknown: 0, occupancy_percent: 0 },
                records: [{ area_name: 'Meeting Room', status: 'unoccupied' }],
              },
            ],
            data_quality: { status: 'available' },
          },
        }}
        sources={[{ source: 'Live occupancy hierarchy', captured_at: '2026-11-23T12:00:00Z' }]}
      >
        <span>Focused occupancy fallback</span>
      </UnifiedMessageRenderer>,
    );

    const response = screen.getByRole('region', { name: 'Building occupancy report' });
    expect(within(response).getByText('0%', { selector: 'strong' })).toBeInTheDocument();
    expect(response).toHaveTextContent('Total leaf areas: 3');
    expect(response).toHaveTextContent('Occupied: 0');
    expect(response).toHaveTextContent('Unoccupied: 3');
    expect(response).toHaveTextContent('Unknown: 0');
    const table = within(response).getByRole('table', { name: 'Building occupancy by floor table' });
    expect(table.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(table).toHaveTextContent('North');
    expect(table).toHaveTextContent('South');
    expect(table).toHaveTextContent('Available');
    expect(screen.getByRole('list', { name: 'Message sources' })).toHaveTextContent('Live occupancy hierarchy');
    expect(screen.queryByText('Focused occupancy fallback')).not.toBeInTheDocument();
    expect(container.querySelector('.unified-building-warning')).toBeNull();
    expect(within(response).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps unavailable whole-building summaries as N/A when the hierarchy is incomplete', () => {
    render(
      <UnifiedMessageRenderer
        content="A verified whole-building occupancy percentage is unavailable."
        question="What is the current occupancy percentage for the whole building?"
        responseData={{
          intent: 'occupancy',
          captured_at: '2026-11-23T12:00:00Z',
          scope: {
            floors: [{ id: 20, name: '2nd floor' }, { id: 21, name: '1st Floor' }],
            area_count: 51,
            unassigned_areas: { total: 146, active_today: 88 },
          },
          evidence: [{
            domain: 'occupancy',
            selection: { not_found: true },
            summary: { occupancy_percent: null, total_leaf_areas: null, occupied: null, unoccupied: null },
            data_quality: {
              status: 'insufficient_hierarchy',
              issues: { unmapped_tree_leaves: 186, unknown_area_ids: 171 },
              coverage: {
                basis: 'discovered live hierarchy leaf areas',
                expected_area_count: 5,
                verified_reading_count: 4,
                unknown_area_count: 1,
              },
            },
            records: [
              { area_id: 104, area_name: 'Washroom 1', floor_name: '2nd floor', status: 'unoccupied' },
              { area_id: 105, area_name: 'Washroom 2', floor_name: '2nd floor', status: 'occupied' },
              { area_id: 106, area_name: 'Washroom 3', floor_name: '2nd floor', status: 'unoccupied' },
              { area_id: 107, area_name: 'Washroom 4', floor_name: '2nd floor', status: 'unoccupied' },
              { area_id: 108, area_name: 'Lobby', floor_name: '2nd floor', status: 'no_reading' },
            ],
          }],
          report: {
            module: 'occupancy',
            availability: 'unavailable',
            summary: {
              occupancy_percent: null,
              total_leaf_areas: null,
              occupied: null,
              unoccupied: null,
              unknown: null,
            },
            groups: [
              { floor_id: 20, floor_name: '2nd floor', summary: {}, records: [] },
              { floor_id: 21, floor_name: '1st Floor', summary: {}, records: [] },
            ],
            data_quality: {
              status: 'insufficient_hierarchy',
              note: 'The live LEAP hierarchy is incomplete. No aggregate total is reported.',
              issues: { unmapped_tree_leaves: 186, unknown_area_ids: 171 },
            },
          },
        }}
      />,
    );

    const response = screen.getByRole('region', { name: 'Building occupancy report' });
    expect(response).toHaveTextContent('Building occupancy percentage unavailable');
    expect(response).toHaveTextContent('unknown areas are not counted as unoccupied');
    expect(response).toHaveTextContent('N/A');
    expect(response).toHaveTextContent('Area Records in Scope');
    expect(response).toHaveTextContent('51');
    expect(response).toHaveTextContent('146 (88 active today)');
    expect(response).toHaveTextContent('186');
    expect(response).toHaveTextContent('171');
    expect(within(response).getByRole('region', { name: 'Live occupancy coverage' }))
      .toHaveTextContent('PARTIAL');
    expect(within(response).getByRole('region', { name: 'Live occupancy coverage' }))
      .toHaveTextContent('Verified readings4Expected areas5Unknown areas1');
    const areaTable = within(response).getByRole('table', { name: 'Live area status table' });
    expect(areaTable).toHaveTextContent('Washroom 1');
    expect(areaTable).toHaveTextContent('occupied');
    expect(areaTable).toHaveTextContent('Lobby');
    expect(areaTable).toHaveTextContent('no reading');
    expect(response).toHaveTextContent('Total leaf areas: Not Available');
    expect(response).not.toHaveTextContent(/0%/);
    const table = within(response).getByRole('table', { name: 'Building occupancy by floor table' });
    expect(table.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(table).toHaveTextContent('Not Available');
    expect(response).toHaveTextContent('Data Captured At: 2026-11-23T12:00:00Z');
  });

  it('handles empty floor groups and missing floor assignments without inventing totals', () => {
    render(
      <UnifiedMessageRenderer
        content=""
        question="What is the current occupancy percentage for the whole building?"
        responseData={{
          intent: 'occupancy',
          scope: { floors: [{ id: 3, name: 'Assigned Floor' }] },
          report: {
            module: 'occupancy',
            summary: { occupancy_percent: null, total_leaf_areas: null },
            groups: [
              { floor_name: 'Unassigned group', summary: {}, records: [] },
              { summary: {}, records: [] },
            ],
            data_quality: { status: 'insufficient_hierarchy' },
          },
        }}
      />,
    );

    const table = screen.getByRole('table', { name: 'Building occupancy by floor table' });
    expect(table.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(table).toHaveTextContent('Assigned Floor');
    expect(table).toHaveTextContent('Unassigned group');
    expect(table).toHaveTextContent('Floor unavailable');
    expect(table).toHaveTextContent('Not Available');
  });

  it('does not infer an occupancy percentage from counts when live readings are unavailable', () => {
    render(
      <UnifiedMessageRenderer
        content=""
        question="What is the current occupancy percentage for the whole building?"
        responseData={{
          intent: 'occupancy',
          scope: { floors: [{ id: 8, name: 'East' }] },
          report: {
            module: 'occupancy',
            availability: 'partial',
            summary: {
              occupancy_percent: null,
              total_leaf_areas: 1,
              occupied: 0,
              unoccupied: 0,
              unknown: 1,
            },
            groups: [{
              floor_id: 8,
              floor_name: 'East',
              summary: {},
              records: [{ area_name: 'Sensor Area', status: 'no_reading' }],
            }],
            data_quality: { status: 'partial' },
          },
        }}
      />,
    );

    const response = screen.getByRole('region', { name: 'Building occupancy report' });
    expect(response).toHaveTextContent('Occupancy Data Not Available');
    expect(response).toHaveTextContent('Total leaf areas: 1');
    expect(response).toHaveTextContent('Occupied: 0');
    expect(response).toHaveTextContent('Unoccupied: 0');
    expect(response).toHaveTextContent('Unknown: 1');
    expect(response).not.toHaveTextContent(/1%/);
  });

  it('keeps other occupancy questions on the existing response renderer', () => {
    render(
      <UnifiedMessageRenderer
        content=""
        question="Show occupancy by floor right now."
        responseData={{
          intent: 'occupancy',
          evidence: [{ floor_summary: { summary: { occupied: 0 }, floors: [] } }],
        }}
      />,
    );

    expect(screen.queryByRole('region', { name: 'Building occupancy report' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Occupancy Summary' })).toBeInTheDocument();
  });

  it('renders long-pending alerts from live records, sorts oldest first, and preserves citations', () => {
    const records = [
      {
        alert_id: 'driver:3:2026-10-15T08:00:00+00:00',
        alert_type: 'Lamp Failure',
        status: 'active',
        severity: 'Low',
        device_name: 'Desk Lamp',
        area_name: 'Open Office',
        floor_names: ['3rd Floor'],
        event_time: '2026-10-15T08:00:00+00:00',
        elapsed_hours: 72,
      },
      {
        alert_id: 'processor:1:2026-10-07T02:16:02.456789+00:00',
        alert_type: 'Processor Not Responding',
        status: 'acknowledged',
        severity: 'Critical',
        device_name: 'Main Processor',
        area_name: null,
        floor_names: ['Ground Floor'],
        event_time: '2026-10-07T02:16:02.456789+00:00',
        elapsed_seconds: 100.5 * 3600,
      },
      {
        alert_id: 'device:9:2026-10-12T10:00:00+00:00',
        alert_type: 'Device Not Responding',
        status: 'active',
        severity: 'High',
        device_name: 'Ceiling Sensor',
        area_name: 'Meeting Room',
        floor_names: ['1st Floor'],
        event_time: '2026-10-12T10:00:00+00:00',
        elapsed_hours: 24,
      },
    ];
    const originalOrder = records.map((record) => record.alert_id);

    const { container } = render(
      <UnifiedMessageRenderer
        content="Long-pending alert summary"
        question="What are the long-pending alerts?"
        responseData={{
          intent: 'alarm_history',
          captured_at: '2026-11-23T12:00:00+00:00',
          answer: 'Long-pending alerts (oldest first).',
          evidence: [{
            domain: 'alerts',
            summary: { count: 3 },
            source: [{ source: 'Live alert records', captured_at: '2026-11-23T12:00:00Z' }],
            records,
          }],
        }}
        sources={[{ source: 'Live alert records', captured_at: '2026-11-23T12:00:00Z' }]}
      >
        <span>Unrelated model explanation</span>
      </UnifiedMessageRenderer>,
    );

    expect(screen.getByRole('heading', { name: 'Long-Pending Alerts (Oldest First)' })).toBeInTheDocument();
    const metricCards = [...container.querySelectorAll('.unified-alert-metric')];
    expect(metricCards.map((card) => card.textContent)).toEqual(expect.arrayContaining([
      expect.stringContaining('3Long-Pending Alerts'),
      expect.stringContaining('1Acknowledged'),
      expect.stringContaining('2Active'),
    ]));
    expect(screen.getAllByText('100.50 h')).toHaveLength(3);
    expect(screen.getAllByText('24.00 h')).toHaveLength(3);

    const table = screen.getByRole('table', { name: 'Long-pending alerts table' });
    expect(table.querySelectorAll('thead th')).toHaveLength(9);
    const rows = [...table.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('1');
    expect(rows[0].querySelector('td[title="processor:1:2026-10-07T02:16:02.456789+00:00"]')).toHaveTextContent('1');
    expect(rows[0]).toHaveTextContent('2026-10-07 02:16:02.456789');
    expect(rows[0].querySelector('.unified-alert-status')).toHaveClass('unified-alert-status--neutral');
    expect(rows[1].querySelector('.unified-alert-status')).toHaveClass('unified-alert-status--danger');
    expect(screen.getByRole('note')).toHaveTextContent('Acknowledged alerts remain unresolved until solved.');
    expect(screen.getByText('View Sources (1)')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Message sources' })).toHaveTextContent('Live alert records');
    expect(screen.queryByText('Unrelated model explanation')).not.toBeInTheDocument();
    expect(records.map((record) => record.alert_id)).toEqual(originalOrder);
  });

  it('handles empty long-pending alert results and unavailable durations', () => {
    const { container } = render(
      <UnifiedMessageRenderer
        content="No long-pending alerts were found."
        question="What are the long-pending alerts?"
        responseData={{
          intent: 'alarm_history',
          evidence: [{ domain: 'alerts', summary: { count: 0 }, records: [] }],
        }}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Long-Pending Alerts (Oldest First)' })).toBeInTheDocument();
    expect(screen.getByText('No long-pending alerts were returned for this authorized scope.')).toBeInTheDocument();
    expect(container.querySelector('.unified-alert-metric')).toHaveTextContent('0Long-Pending Alerts');
    expect(screen.getAllByText('Unavailable')).toHaveLength(2);
    expect(screen.getByRole('note')).toHaveTextContent('Acknowledged alerts remain unresolved until solved.');
  });

  it('renders recent alert history as a structured, responsive report and preserves citations', () => {
    render(
      <UnifiedMessageRenderer
        content="Most recent alerts: two records."
        question="Show the most recent alerts."
        responseData={{
          intent: 'alarm_history',
          scope: { floors: [{ id: 8, name: 'Third Floor' }] },
          report: {
            module: 'alerts',
            title: 'Most recent alerts',
            captured_at: '2026-11-23T12:00:00Z',
            availability: 'available',
            summary: { count: 3, truncated: true },
            records: [
              {
                alert_id: 'driver:7:2026-11-23T10:00:00Z',
                device_name: 'Desk Luminaire',
                alert_type: 'Lamp Failure',
                status: 'active',
                severity: 'High',
                area_name: 'Meeting Room',
                floor_names: ['Third Floor'],
                event_time: '2026-11-23T10:00:00Z',
                source: 'driver',
              },
              {
                alert_id: 'processor:3:2026-11-22T09:00:00Z',
                alert_type: 'Processor Not Responding',
                status: 'resolved',
                severity: 'Critical',
                area_name: null,
                floor_names: [],
                event_time: '2026-11-22T09:00:00Z',
                solved_at: '2026-11-22T09:15:00Z',
              },
            ],
            data_quality: { note: 'Some records may not include an area mapping.' },
            sources: [{ source: 'Alert database', captured_at: '2026-11-23T12:00:00Z' }],
          },
        }}
        sources={[{ source: 'Alert database', captured_at: '2026-11-23T12:00:00Z' }]}
      />,
    );

    expect(screen.getByRole('region', { name: 'Alert history report' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Most recent alerts' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Alert records table' })).toHaveTextContent('Desk Luminaire');
    expect(screen.getByRole('table', { name: 'Alert records table' })).toHaveTextContent('2026-11-22 09:15:00');
    expect(screen.getByText('1 authorized floor: Third Floor')).toBeInTheDocument();
    expect(screen.getByText('The alert list is truncated; additional matching alerts were omitted from this response.')).toBeInTheDocument();
    expect(screen.getByText('Some records may not include an area mapping.')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Message sources' })).toHaveTextContent('Alert database');
    expect(screen.getByLabelText('Alert 2: Processor Not Responding')).toBeInTheDocument();
  });

  it('handles empty alert reports and missing scope gracefully', () => {
    render(
      <UnifiedMessageRenderer
        content="No alert records are currently available."
        question="Show the most recent alerts."
        responseData={{
          intent: 'alarm_history',
          evidence: [{ domain: 'alerts', records: [] }],
        }}
      />,
    );

    expect(screen.getByRole('region', { name: 'Alert history report' })).toBeInTheDocument();
    expect(screen.getByText('No alerts were returned for this authorized scope.')).toBeInTheDocument();
    expect(screen.getByText('Authorized scope')).toBeInTheDocument();
    expect(screen.getByText('Unavailable')).toBeInTheDocument();
  });

  it('renders the live device card when chat placeholder children are false or null', () => {
    render(
      <UnifiedMessageRenderer
        content=""
        question="Which devices are offline?"
        responseData={{
          intent: 'live_device_status',
          captured_at: '2026-11-23T06:54:45Z',
          answer: [
            'Live controller scan captured at 2026-11-23T06:54:45Z.',
            'Verified live device readings: 1.',
            '- Device 1 (serial 8FFFB73; Sensor; controller AthenaProcessor (processor 8); floor 1st Floor; area GENTS WASHROOM OS-01): Unavailable.',
            'Controller status: AthenaProcessor (processor 8): complete (300 devices checked)',
          ].join('\n'),
          evidence: [],
        }}
      >
        {false}
        {null}
      </UnifiedMessageRenderer>,
    );

    expect(screen.getByRole('heading', { name: 'Offline Device Status' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Device details table' })).toHaveTextContent('8FFFB73');
    expect(screen.getByRole('table', { name: 'Controller scan summary table' })).toHaveTextContent('300');
  });

  it('limits offline-question details to unavailable records when evidence includes general inventory', () => {
    render(
      <UnifiedMessageRenderer
        content=""
        question="Which devices are offline?"
        responseData={{
          intent: 'live_device_status',
          captured_at: '2026-11-23T06:54:45Z',
          answer: [
            'Live controller scan captured at 2026-11-23T06:54:45Z.',
            'Verified live device readings: 1.',
            '- Offline Sensor (serial OFF123; Sensor; controller Processor 1; floor Ground Floor; area Lobby): Unavailable.',
            'Controller status: Processor 1: complete (2 devices checked).',
          ].join('\n'),
          evidence: [
            {
              name: 'Available Sensor',
              serial: 'AVL123',
              type: 'Sensor',
              controller: 'Processor 1',
              floor_names: ['Ground Floor'],
              area_name: 'Office',
              status: 'Available',
              source: 'Live Lutron controller',
            },
            {
              name: 'Offline Sensor',
              serial: 'OFF123',
              type: 'Sensor',
              controller: 'Processor 1',
              floor_names: ['Ground Floor'],
              area_name: 'Lobby',
              status: 'Unavailable',
              source: 'Live Lutron controller',
            },
          ],
        }}
      />,
    );

    const table = screen.getByRole('table', { name: 'Device details table' });
    expect(table).toHaveTextContent('Offline Sensor');
    expect(table).not.toHaveTextContent('Available Sensor');
    expect(table.querySelectorAll('tbody tr')).toHaveLength(1);
  });
});
