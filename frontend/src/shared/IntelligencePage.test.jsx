import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import IntelligencePage from './IntelligencePage';
import { downloadCsv } from './utils/csvExport';
import {
  getLiveOccupancyByFloor,
  getIntelligenceOverview,
  listLocalDocuments,
  postIntelligenceQuestion,
  resolveDriverError,
  uploadLocalDocument,
} from './intelligenceApi';

jest.mock('./intelligenceApi', () => ({
  deleteLocalDocument: jest.fn(),
  getIntelligenceOverview: jest.fn(),
  getLiveOccupancyByFloor: jest.fn(),
  listLocalDocuments: jest.fn(),
  postIntelligenceQuestion: jest.fn(),
  resolveDriverError: jest.fn(),
  readIntelligenceError: jest.fn((error) => error?.message || 'Request failed'),
  searchLocalDocuments: jest.fn(),
  uploadLocalDocument: jest.fn(),
}));

jest.mock('./utils/csvExport', () => ({
  downloadCsv: jest.fn(),
}));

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

async function sendChatQuestion(question) {
  await openAssistant();
  const input = await screen.findByRole('textbox', { name: 'Question' });
  fireEvent.change(input, {
    target: { value: question },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
}

async function openAssistant() {
  if (screen.queryByRole('textbox', { name: 'Question' })) return;
  fireEvent.click(await screen.findByRole('button', { name: 'Open Lumyn AI' }));
}

async function openLocalDocuments() {
  await openAssistant();
  fireEvent.click(await screen.findByRole('button', { name: 'Local documents' }));
}

const overview = {
  captured_at: '2026-10-30T06:00:00Z',
  stale_after_seconds: 1800,
  scope: {
    floors: [{ id: 7, name: 'North' }],
    available_floors: [{ id: 7, name: 'North' }, { id: 8, name: 'South' }],
    area_count: 2,
  },
  occupancy: {
    source: 'area_occupancy_stats',
    summary: {
      occupied: 1,
      unoccupied: 1,
      stale: 0,
      unknown: 0,
      areas_without_observation: 0,
      occupancy_percent: 50,
    },
    areas: [{
      area_id: 14,
      area_name: 'Conf Room',
      floor_id: 7,
      floor_name: 'North',
      status: 'occupied',
      observed_at: '2026-10-30T05:59:00Z',
    }],
  },
  energy: {
    source: 'area_energy_stats',
    month_to_date: {
      period_start: '2026-10-01',
      period_end: '2026-10-29',
      complete_days_in_period: 29,
      recorded_days: 28,
      estimated_rows: 2,
      estimated_energy_wh: 500,
      total_energy_kwh: 12.5,
    },
    summary: {
      current_power_w: 80,
      fresh_area_power_readings: 1,
      stale_area_readings: 0,
      unknown_area_readings: 0,
      power_aggregation: 'sum of fresh per-area instantaneous power samples',
    },
    areas: [],
  },
  devices: {
    source: 'devices',
    summary: { online: 1, offline: 0, stale: 0, unknown: 0 },
    items: [],
    processors: [],
  },
  alarms: {
    active_source_alert_count: 0,
    items: [],
    acknowledgement_lifecycle_available: false,
  },
  shades: {
    summary: { message: 'Shade positions are unavailable.' },
    items: [],
  },
};

const occupancyDashboardResponse = {
  answer: 'A verified current occupancy total is unavailable.',
  intent: 'occupancy',
  captured_at: '2026-11-19T12:03:01.332818Z',
  scope: {
    floors: [{ id: 7, name: 'North' }],
  },
  evidence: [{
    domain: 'occupancy',
    source: 'live processor LEAP /area/status and live LEAP area hierarchy',
    data_quality: {
      status: 'insufficient_hierarchy',
      issues: { unmapped_tree_leaves: 3, unknown_area_ids: 2 },
    },
    records: [
      { area_id: 14, area_name: 'Conf Room', floor_id: 7, status: 'occupied', path: 'Sample Org > North > Office > Conf Room' },
      { area_id: 15, area_name: 'Lobby', floor_id: 7, status: 'unoccupied', path: 'Sample Org > North > Lobby' },
      { area_id: 16, area_name: 'Hall', floor_id: 7, status: 'no_reading', path: 'Sample Org > North > Hall' },
      { area_id: 17, area_name: 'Store', floor_id: 7, status: 'offline', path: 'Sample Org > North > Store' },
    ],
  }],
  report: {
    module: 'occupancy',
    availability: 'unavailable',
    summary: { occupied: null, unoccupied: null, no_reading: null },
  },
};

const unavailableWholeBuildingPercentageResponse = {
  answer: 'No authorized area or group matching the requested area was found in the verified live LEAP hierarchy.',
  intent: 'occupancy',
  content_type: 'structured_report',
  captured_at: '2026-11-19T12:24:20.794341Z',
  scope: {
    floors: [
      { id: 20, name: '2nd floor' },
      { id: 21, name: '1st Floor' },
      { id: 22, name: 'ground Floor' },
      { id: 23, name: 'Terrace' },
      { id: 24, name: '3rd FLoor' },
    ],
    area_count: 51,
    unassigned_areas: {
      visible: true,
      total: 146,
      active_today: 88,
      note: 'These areas have no authoritative floor assignment.',
    },
  },
  evidence: [{
    domain: 'occupancy',
    source: 'live processor LEAP /area/status and live LEAP area hierarchy',
    captured_at: '2026-11-19T12:24:20.794341+00:00',
    selection: {
      kind: 'floor',
      name: null,
      floor_ids: [20, 21, 22, 23, 24],
      area_ids: [],
      not_found: true,
    },
    summary: {
      total_leaf_areas: null,
      occupied: null,
      unoccupied: null,
      occupancy_percent: null,
    },
    data_quality: {
      status: 'insufficient_hierarchy',
      issues: { unmapped_tree_leaves: 186, unknown_area_ids: 171 },
      note: 'The live LEAP hierarchy or requested comparison scope does not fully resolve to authorized leaf areas. No aggregate total is reported.',
    },
    records: [],
  }],
  report: {
    module: 'occupancy',
    title: 'Occupancy report',
    captured_at: '2026-11-19T12:24:20.794341Z',
    filters: {
      selection: { kind: 'floor', floor_ids: [20, 21, 22, 23, 24], area_ids: [], not_found: true },
    },
    summary: {
      total_leaf_areas: null,
      occupied: null,
      unoccupied: null,
      occupancy_percent: null,
    },
    groups: [
      { floor_id: 20, floor_name: '2nd floor', records: [] },
      { floor_id: 21, floor_name: '1st Floor', records: [] },
      { floor_id: 22, floor_name: 'ground Floor', records: [] },
      { floor_id: 23, floor_name: 'Terrace', records: [] },
      { floor_id: 24, floor_name: '3rd FLoor', records: [] },
    ],
    data_quality: {
      status: 'insufficient_hierarchy',
      issues: { unmapped_tree_leaves: 186, unknown_area_ids: 171 },
      note: 'The live LEAP hierarchy or requested comparison scope does not fully resolve to authorized leaf areas. No aggregate total is reported.',
    },
    availability: 'unavailable',
  },
};

const structuredReportCases = [
  {
    module: 'occupancy',
    title: 'Occupancy report',
    record: { area_name: 'CONFERENCE ROOM OS-01/02', status: 'unoccupied', observed_at: '2026-11-02T07:45:00Z' },
  },
  {
    module: 'energy',
    title: 'Energy report',
    record: { area_name: 'Conference Room', instantaneous_power_w: 80, freshness: 'fresh' },
  },
  {
    module: 'alarms',
    title: 'Active alarm report',
    record: { name: 'North Driver', status: 'active', severity: null },
  },
  {
    module: 'device_health',
    title: 'Device health report',
    record: { name: 'Occupancy Sensor', status: 'offline', device_type: 'Occupancy sensor' },
  },
  {
    module: 'shades',
    title: 'Shade report',
    record: { name: 'North Shade', communication_status: 'online', position_percent: null },
  },
  {
    module: 'schedules',
    title: 'Schedule report',
    record: { schedule_id: 31, name: 'Morning workstation lights', status: 'active', configured_time: '08:00:00' },
  },
  {
    module: 'system_health',
    title: 'System health report',
    record: { name: 'North Processor', status: 'stale', last_communication: '2026-11-02T07:00:00Z' },
  },
];

const historicalWholeBuildingQuestion = (
  'What was the whole-building occupancy percentage from 1 October 2026 through 23 November 2026?'
);
const historicalAuthorizedFloors = [
  { id: 20, name: '2nd floor' },
  { id: 21, name: '1st Floor' },
  { id: 22, name: 'ground Floor' },
  { id: 23, name: 'Terrace' },
  { id: 24, name: '3rd FLoor' },
];

function historicalUtilizationResponse({
  startDate = '2026-10-01',
  endDate = '2026-11-23',
  periodKind = 'measured',
  capturedAt = '2026-11-23T10:42:19Z',
  floors = historicalAuthorizedFloors,
  groups = [],
  summary = {
    selected_areas: 51,
    duration_weighted: {
      utilization_percent: null,
      occupied_seconds: 0,
      available_seconds: 0,
      coverage_percent: 0,
      areas_with_valid_data: 0,
      areas_unknown: 51,
    },
    valid_sample_counts: {
      utilization_percent: 44.63,
      non_utilization_percent: 55.37,
      occupied_samples: 241,
      valid_samples: 540,
      coverage_percent: 35.29,
      areas_with_valid_data: 18,
      areas_unknown: 33,
    },
  },
  dataQuality = {
    unassigned_or_unresolved_area_ids: 51,
  },
  areaIds = Array.from({ length: 51 }, (_, index) => index + 1),
  sources = [
    { source: 'space_utilization_daily_fact' },
    { source: 'area_occupancy_stats valid Occupied/Unoccupied samples' },
  ],
} = {}) {
  return {
    answer: 'Structured historical utilization report.',
    intent: 'area_utilisation',
    content_type: 'structured_report',
    scope: { floors },
    sources,
    report: {
      module: 'area_utilisation',
      title: 'Space utilization',
      captured_at: capturedAt,
      availability: 'partial',
      filters: {
        area_ids: areaIds,
        reporting_period: {
          start_date: startDate,
          end_date: endDate,
          label: startDate && endDate ? `${startDate} through ${endDate}` : 'Historical period',
          timezone: 'Asia/Kolkata',
          kind: periodKind,
        },
      },
      summary,
      groups,
      data_quality: dataQuality,
      sources,
    },
  };
}

describe('IntelligencePage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    downloadCsv.mockResolvedValue(undefined);
    getIntelligenceOverview.mockResolvedValue(overview);
    getLiveOccupancyByFloor.mockResolvedValue({
      status: 'success',
      areas: [{
        id: 14,
        name: 'Conf Room',
        floor_id: 7,
        occupancy_status: 'Occupied',
        processor_reachable: true,
      }],
    });
    listLocalDocuments.mockResolvedValue({ documents: [] });
  });

  it('opens the dashboard first and can navigate every Lumyn section', async () => {
    render(<IntelligencePage />);

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Sites & Floors' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Occupancy' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Devices' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Shades' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Lumyn AI' })).not.toBeInTheDocument();
    expect(await screen.findByText('Conf Room')).toBeInTheDocument();
    expect(screen.getByText('80 W')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Permitted floor' }));
    expect(screen.getByRole('option', { name: 'North' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'South' })).toBeInTheDocument();
    await openAssistant();
    expect(await screen.findByText('Ask your building anything.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Hi there! How can I help you today?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'What is the current power?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'How many sensors are available?' })).toBeInTheDocument();
  });

  it('renders the floor-wise occupancy dashboard from the chat API response', async () => {
    getLiveOccupancyByFloor.mockResolvedValue({
      status: 'success',
      areas: [
        { id: 14, name: 'Conf Room', floor_id: 7, occupancy_status: 'Occupied', processor_reachable: true },
        { id: 15, name: 'Lobby', floor_id: 7, occupancy_status: 'Unoccupied', processor_reachable: true },
        { id: 16, name: 'Hall', floor_id: 7, occupancy_status: null, processor_reachable: true },
        { id: 17, name: 'Office', floor_id: 7, occupancy_status: 'Occupied', processor_reachable: false },
      ],
    });
    postIntelligenceQuestion.mockResolvedValue(occupancyDashboardResponse);
    render(<IntelligencePage />);

    expect(await screen.findByText('1/4')).toBeInTheDocument();
    expect(screen.getByText('1 unoccupied · 0 stale · 2 unknown')).toBeInTheDocument();
    expect(getLiveOccupancyByFloor).toHaveBeenCalledWith(7);
    fireEvent.click(screen.getByRole('tab', { name: 'Occupancy' }));
    expect(await screen.findByRole('heading', { name: 'Lumyn – Occupancy Intelligence Dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /North 1 1 1 4/ })).toBeInTheDocument();
    expect(screen.getByText('Additional returned statuses not included in the three-series chart: 1 offline.')).toBeInTheDocument();
    expect(postIntelligenceQuestion).toHaveBeenCalledWith({
      question: 'Show occupancy by floor right now',
    });
  });

  it('renders the floor-wise dashboard inline for the broad occupancy chat question', async () => {
    postIntelligenceQuestion.mockResolvedValue(occupancyDashboardResponse);
    render(<IntelligencePage />);

    await sendChatQuestion('Show occupancy by floor right now');

    expect(await screen.findByRole('heading', {
      name: 'Lumyn – Occupancy Intelligence Dashboard',
    })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Floor-wise occupancy records' })).toHaveTextContent('North');
    expect(screen.getByText('A verified current occupancy total is unavailable.')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Observed area records' })).getAllByText('1')).toHaveLength(3);
    expect(screen.queryByText('View detailed report')).not.toBeInTheDocument();
    expect(postIntelligenceQuestion).toHaveBeenCalledWith({
      question: 'Show occupancy by floor right now',
    });
  });

  it('respects the selected authorized floor in the existing occupancy request scope', async () => {
    postIntelligenceQuestion.mockResolvedValue(occupancyDashboardResponse);
    render(<IntelligencePage />);

    await screen.findByRole('heading', { name: 'Dashboard' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Permitted floor' }), {
      target: { value: '7' },
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Occupancy' }));

    expect(await screen.findByRole('heading', { name: 'Lumyn – Occupancy Intelligence Dashboard' })).toBeInTheDocument();
    expect(postIntelligenceQuestion).toHaveBeenCalledWith({
      question: 'Show occupancy by floor right now',
      floor_id: 7,
    });
  });

  it('shows an explicit error when the occupancy dashboard request fails', async () => {
    getLiveOccupancyByFloor.mockRejectedValue(new Error('Processor unavailable.'));
    postIntelligenceQuestion.mockRejectedValue(new Error('Occupancy report unavailable.'));
    render(<IntelligencePage />);

    expect(await screen.findByText('Unavailable')).toBeInTheDocument();
    expect(screen.getByText('Live processor data unavailable; no database snapshot substituted')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Occupancy' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Occupancy report unavailable.');
    expect(screen.getByRole('heading', { name: 'Occupancy report unavailable' })).toBeInTheDocument();
    expect(screen.queryByText('1 occupied')).not.toBeInTheDocument();
  });

  it('opens the existing assistant section from the toolbar action', async () => {
    render(<IntelligencePage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Open Lumyn AI' }));

    expect(await screen.findByText('Ask your building anything.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Question' })).toBeInTheDocument();
  });

  it('collapses navigation without changing the active chat', async () => {
    const { container } = render(<IntelligencePage />);
    await openAssistant();

    fireEvent.click(screen.getByRole('button', { name: 'Collapse navigation' }));
    expect(screen.getByRole('button', { name: 'Expand navigation' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('tab', { name: 'Lumyn AI' })).not.toBeInTheDocument();

    expect(screen.queryByRole('button', { name: /conversation history/i })).not.toBeInTheDocument();
    const composer = container.querySelector('.chat-composer');
    const [newChatButton, questionInput, sendButton] = composer.children;
    expect(newChatButton).toHaveAttribute('aria-label', 'Start a new chat');
    expect(newChatButton).toHaveAttribute('title', 'New chat');
    expect(questionInput).toHaveAttribute('aria-label', 'Question');
    expect(sendButton).toHaveAttribute('aria-label', 'Send question');
    expect(within(container.querySelector('.chat-header')).queryByRole('button', {
      name: 'Start a new chat',
    })).not.toBeInTheDocument();
    expect(container.querySelector('.composer-foot')).toHaveTextContent('Enter to send · Shift+Enter for a new line');
    expect(screen.getByRole('button', { name: 'Local documents' })).toBeInTheDocument();
    expect(container.querySelector('.chat-sidebar')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Dashboard' })).toBeInTheDocument();
  });

  it('uses the responsive navigation breakpoints across target viewport widths', async () => {
    const targetViewports = [
      [1024, 768], [1280, 720], [1366, 768], [1440, 900], [1536, 864],
      [1600, 900], [1920, 1080], [2560, 1440], [3840, 2160], [768, 1024],
      [640, 900], [390, 844],
    ];
    const originalMatchMedia = window.matchMedia;

    try {
      for (const [width] of targetViewports) {
        window.matchMedia = jest.fn((query) => ({
          matches: query.includes('1024px') ? width <= 1024 : width <= 760,
          media: query,
          addEventListener: jest.fn(),
          removeEventListener: jest.fn(),
        }));
        const { unmount } = render(<IntelligencePage />);
        await openAssistant();

        expect(screen.getByRole('button', {
          name: width <= 1024 ? 'Expand navigation' : 'Collapse navigation',
        })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /conversation history/i })).not.toBeInTheDocument();
        unmount();
      }
    } finally {
      if (originalMatchMedia) window.matchMedia = originalMatchMedia;
      else delete window.matchMedia;
    }
  });

  it('shows month-to-date energy separately from instantaneous power', async () => {
    render(<IntelligencePage />);

    fireEvent.click(await screen.findByRole('tab', { name: /Energy/i }));
    expect(await screen.findByText('12.5 kWh')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Energy/i }));
    expect(screen.getByText('0.5 kWh')).toBeInTheDocument();
    expect(screen.getByText(/Month-to-date use sums recorded interval energy/)).toBeInTheDocument();
  });

  it('renders a concise count answer and keeps sources collapsed until requested', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: '1 of 2 areas with fresh readings are occupied (50%).',
      evidence: [{
        source: 'area_occupancy_stats',
        captured_at: '2026-10-30T06:00:00Z',
        occupied: 1,
      }],
      model: { status: 'unavailable', explanation: null },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('How many areas are occupied?');

    expect(await screen.findByText('1 occupied area')).toBeInTheDocument();
    const sources = screen.getByText('View sources (1)');
    expect(sources.tagName).toBe('SUMMARY');
    expect(sources.closest('details')).not.toHaveAttribute('open');
    expect(screen.getByText('area_occupancy_stats')).not.toBeVisible();
    sources.focus();
    expect(sources).toHaveFocus();
    fireEvent.click(sources);
    expect(screen.getByText('area_occupancy_stats')).toBeInTheDocument();
  });

  it.each([
    ['preserves an older reading position', 0, 0],
    ['follows the conversation near its latest message', 650, 1000],
  ])('%s when a new response arrives', async (_description, initialScrollTop, expectedScrollTop) => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'A new local answer.',
      evidence: [],
    });
    render(<IntelligencePage />);

    await openAssistant();
    await screen.findByRole('button', { name: 'How many sensors are available?' });
    const chat = document.querySelector('.chat-messages');
    Object.defineProperty(chat, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(chat, 'clientHeight', { configurable: true, value: 300 });
    chat.scrollTop = initialScrollTop;
    fireEvent.change(screen.getByRole('textbox', { name: 'Question' }), {
      target: { value: 'Check the current state' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));

    expect(await screen.findByText('A new local answer.')).toBeInTheDocument();
    await waitFor(() => {
      expect(document.querySelector('.chat-messages').scrollTop).toBe(expectedScrollTop);
    });
    expect(postIntelligenceQuestion).toHaveBeenCalledWith({
      question: 'Check the current state',
    });
  });

  it('renders occupied areas grouped by returned floor without unrelated report metrics', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Occupied: raw comma-separated answer should not render.',
      intent: 'occupancy',
      captured_at: '2026-10-30T06:00:00Z',
      scope: { floors: [{ id: 7, name: 'Ground Floor' }, { id: 8, name: 'Terrace' }] },
      evidence: [{
        source: 'area_occupancy_stats',
        floor_summary: {
          requested_state: 'occupied',
          summary: {
            total_floors: 2,
            floors_with_occupancy: 2,
            total_areas: 4,
            occupied: 3,
            unoccupied: 1,
            stale: 0,
            unknown: 0,
            areas_without_observation: 0,
          },
          floors: [{
            floor_id: 7,
            floor_name: 'Ground Floor',
            occupied_count: 2,
            unoccupied_count: 1,
            stale_count: 0,
            unknown_count: 0,
            areas: [
              { area_name: 'Entry', status: 'occupied', observed_at: '2026-10-30T06:00:00Z' },
              { area_name: 'Lobby', status: 'occupied', observed_at: '2026-10-30T06:00:00Z' },
              { area_name: 'Store', status: 'unoccupied', observed_at: '2026-10-30T06:00:00Z' },
            ],
          }, {
            floor_id: 8,
            floor_name: 'Terrace',
            occupied_count: 1,
            areas: [
              { area_name: 'Conference Room', status: 'occupied', observed_at: '2026-10-30T06:00:00Z' },
            ],
          }],
        },
      }],
      model: { status: 'ready', explanation: 'Untrusted generated summary.' },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('Which areas are occupied?');

    expect(await screen.findByRole('heading', { name: '3 occupied areas' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Ground Floor' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Terrace' })).toBeInTheDocument();
    expect(screen.getByText('Entry')).toBeInTheDocument();
    expect(screen.getByText('Lobby')).toBeInTheDocument();
    expect(screen.getByText('Conference Room')).toBeInTheDocument();
    expect(screen.queryByText('Store')).not.toBeInTheDocument();
    expect(screen.getByText(/Scope: Ground Floor/)).toHaveTextContent(/Snapshot/);
    expect(screen.queryByText('Floors with occupancy')).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByText(/raw comma-separated answer/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Untrusted generated summary/)).not.toBeInTheDocument();
    expect(screen.getByText('area_occupancy_stats')).not.toBeVisible();
  });

  it.each([
    [
      'What is the current occupied monitored-area percentage for Ground Floor?',
      'Occupied monitored-area percentage',
      '66.7%',
    ],
    [
      'What is the current non-utilized percentage for Ground Floor?',
      'Monitored-area non-utilized percentage',
      '33.3%',
    ],
  ])('renders live occupancy percentages and valid coverage for %s', async (
    question,
    title,
    expectedPercentage,
  ) => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Live occupancy percentage.',
      intent: 'occupancy',
      content_type: 'structured_report',
      captured_at: '2026-11-07T10:02:18Z',
      scope: { floors: [{ id: 7, name: 'Ground Floor' }] },
      evidence: [{
        source: 'live processor LEAP /area/status',
        captured_at: '2026-11-07T10:02:18Z',
        occupied: 4,
        unoccupied: 2,
        unknown: 8,
        areas_without_observation: 0,
        valid_area_count: 6,
        total_areas: 14,
        coverage_percent: 42.9,
        occupancy_percent: 66.7,
        non_utilization_percent: 33.3,
        floor_summary: {
          summary: {
            occupied: 4,
            unoccupied: 2,
            unknown: 8,
            total_areas: 14,
            valid_area_count: 6,
          },
          floors: [],
        },
      }],
      report: {
        module: 'occupancy',
        title: 'Occupancy report',
        availability: 'partial',
        groups: [],
        summary: {
          occupied: 4,
          unoccupied: 2,
          unknown: 8,
          areas_without_observation: 0,
          valid_area_count: 6,
          total_areas: 14,
          coverage_percent: 42.9,
          occupancy_percent: 66.7,
          non_utilization_percent: 33.3,
        },
        data_quality: { status: 'partial', unknown_readings: 8 },
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion(question);

    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Current occupancy percentage' }))
        .getByText(expectedPercentage),
    ).toBeInTheDocument();
    expect(screen.getByText('Occupied 66.7% · Non-utilized 33.3%')).toBeInTheDocument();
    expect(screen.getByText(/Occupied 4\/6 valid statuses/)).toBeInTheDocument();
    expect(screen.getByText(/Coverage: 6\/14 areas \(42.9%\)/)).toBeInTheDocument();
    expect(screen.getByText('Data quality: 8 unknown readings.')).toBeInTheDocument();
  });

  it('explains why a whole-building percentage is unavailable without rendering zero', async () => {
    postIntelligenceQuestion.mockResolvedValue(unavailableWholeBuildingPercentageResponse);
    render(<IntelligencePage />);

    await sendChatQuestion('What is the current occupancy percentage for the whole building?');

    const response = await screen.findByRole('region', { name: 'Building occupancy report' });
    expect(within(response).getByRole('heading', { name: 'Building Occupancy – Live Report' })).toBeInTheDocument();
    expect(response).toHaveTextContent('Occupancy Data Not Available');
    expect(response).toHaveTextContent('Area Records in Scope');
    expect(response).toHaveTextContent('Not a verified leaf-area count');
    expect(response).toHaveTextContent('Insufficient Hierarchy');
    expect(response).toHaveTextContent('186');
    expect(response).toHaveTextContent('171');
    expect(response).toHaveTextContent('146 (88 active today)');
    expect(response).toHaveTextContent('Total leaf areas: Not Available');
    expect(response).toHaveTextContent('No authorized area or group matching the requested area was found');
    expect(response).toHaveTextContent('Unassigned areas are excluded from floor-scoped occupancy calculations.');
    expect(response).not.toHaveTextContent(/0%/);
    const floorTable = within(response).getByRole('table', { name: 'Building occupancy by floor table' });
    expect(floorTable.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(floorTable).toHaveTextContent('2nd floor');
    expect(floorTable).toHaveTextContent('3rd FLoor');
    expect(floorTable).toHaveTextContent('Not Available');
    expect(within(response).getByText('Data Captured At:').parentElement)
      .toHaveTextContent('2026-11-19T12:24:20.794341Z');
  });

  it('puts all results behind a clear control when the occupied-area list is long', async () => {
    const areas = Array.from({ length: 10 }, (_, index) => ({
      area_name: `Occupied Area ${index + 1}`,
      status: 'occupied',
      observed_at: '2026-10-30T06:00:00Z',
    }));
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Ten areas are occupied.',
      intent: 'occupancy',
      scope: { floors: [{ id: 7, name: 'North' }] },
      evidence: [{
        source: 'area_occupancy_stats',
        floor_summary: {
          summary: { occupied: 10, unoccupied: 0, stale: 0, unknown: 0, areas_without_observation: 0 },
          floors: [{ floor_id: 7, floor_name: 'North', areas }],
        },
      }],
    });
    render(<IntelligencePage />);

    await sendChatQuestion('Which areas are occupied?');

    expect(await screen.findByText('Occupied Area 8')).toBeInTheDocument();
    expect(screen.getByText('Occupied Area 9')).not.toBeVisible();
    const showMore = screen.getByText('Show 2 more areas on North');
    expect(showMore.closest('details')).not.toHaveAttribute('open');
    fireEvent.click(showMore);
    expect(screen.getByText('Occupied Area 9')).toBeInTheDocument();
    expect(screen.getByText('Occupied Area 10')).toBeInTheDocument();
  });

  describe.each([
    'Which areas are unoccupied and occupied?',
    'WHICH AREAS ARE OCCUPIED AND UNOCCUPIED',
    'Which areas are occupied and unccupied?',
  ])('both-state question: %s', (question) => {
    const bothResponse = (extra = {}) => ({
      answer: 'raw answer',
      intent: 'occupancy',
      captured_at: '2026-10-30T06:00:00Z',
      scope: { floors: [{ id: 7, name: 'Ground Floor' }] },
      evidence: [{
        source: 'area_occupancy_stats',
        floor_summary: {
          summary: { occupied: 1, unoccupied: 2, stale: 1, unknown: 1, areas_without_observation: 3 },
          floors: [{
            floor_id: 7,
            floor_name: 'Ground Floor',
            areas: [
              { area_name: 'Entry', status: 'occupied' },
              { area_name: 'Store', status: 'unoccupied' },
              { area_name: 'Plant', status: 'unoccupied' },
              { area_name: 'Stale Room', status: 'stale' },
              { area_name: 'Unknown Room', status: 'unknown' },
              { area_name: 'No Reading Room', status: 'no_reading' },
            ],
          }],
        },
      }],
      ...extra,
    });

    it('renders separate labeled occupied and unoccupied sections', async () => {
      postIntelligenceQuestion.mockResolvedValue(bothResponse());
      render(<IntelligencePage />);

      await sendChatQuestion(question);

      expect(await screen.findByRole('heading', { name: '1 occupied area' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: '2 unoccupied areas' })).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'occupied areas' })).toHaveTextContent('Entry');
      const unoccupied = screen.getByRole('region', { name: 'unoccupied areas' });
      expect(unoccupied).toHaveTextContent('Store');
      expect(unoccupied).toHaveTextContent('Plant');
      expect(unoccupied).not.toHaveTextContent('Entry');
      ['Stale Room', 'Unknown Room', 'No Reading Room'].forEach((name) => {
        expect(screen.queryByText(name)).not.toBeInTheDocument();
      });
      expect(screen.getByText(/Scope: Ground Floor/)).toHaveTextContent(/Snapshot/);
    });

    it('shows separate live occupied and unoccupied counts for count questions', async () => {
      const response = bothResponse({
        scope: {
          floors: [{ id: 7, name: 'Ground Floor' }],
          unassigned_areas: {
            visible: true,
            total: 105,
            note: 'Unassigned areas are outside floor-scoped answers.',
          },
        },
      });
      response.evidence[0].source = 'live processor LEAP /area/status';
      response.evidence[0].floor_summary.summary = {
        occupied: 2,
        unoccupied: 4,
        unknown: 8,
        areas_without_observation: 0,
      };
      response.evidence[0].floor_summary.floors[0].areas = [
        { area_name: 'Entry', status: 'occupied' },
        { area_name: 'Cabin', status: 'occupied' },
        ...Array.from({ length: 4 }, (_, index) => ({
          area_name: `Quiet ${index + 1}`,
          status: 'unoccupied',
        })),
      ];
      response.report = {
        module: 'occupancy',
        summary: response.evidence[0].floor_summary.summary,
        data_quality: { status: 'partial', unknown_readings: 8 },
      };
      postIntelligenceQuestion.mockResolvedValue(response);
      render(<IntelligencePage />);

      await sendChatQuestion('Ground Floor: how many areas are occupied and unoccupied?');

      expect(await screen.findByRole('heading', { name: '2 occupied areas' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: '4 unoccupied areas' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: '6 occupied or unoccupied areas' })).not.toBeInTheDocument();
      expect(screen.getByText('Data quality: 8 unknown readings.')).toBeInTheDocument();
      expect(screen.queryByText('Unassigned areas are outside floor-scoped answers.')).not.toBeInTheDocument();
    });

    it('does not present zero counts when the live processors return no occupancy data', async () => {
      const response = bothResponse();
      response.answer = 'Live occupancy data is unavailable. No stored database snapshot was substituted.';
      response.evidence[0].source = 'live processor LEAP /area/status';
      response.evidence[0].floor_summary.summary = {
        occupied: 0,
        unoccupied: 0,
        unknown: 0,
        areas_without_observation: 6,
      };
      response.evidence[0].floor_summary.floors[0].areas = [];
      response.report = {
        module: 'occupancy',
        title: 'Occupancy report',
        availability: 'unavailable',
        groups: [],
        summary: response.evidence[0].floor_summary.summary,
        data_quality: {
          status: 'unavailable',
          areas_without_observation: 6,
          note: 'No live occupied or unoccupied statuses were returned.',
        },
      };
      postIntelligenceQuestion.mockResolvedValue(response);
      render(<IntelligencePage />);

      await sendChatQuestion('Ground Floor: how many areas are occupied and unoccupied?');

      expect(await screen.findByText(/No stored database snapshot was substituted/)).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: '0 occupied areas' })).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: '0 unoccupied areas' })).not.toBeInTheDocument();
      expect(screen.getByText('Data quality: 6 areas without observations.')).toBeInTheDocument();
    });

    it('distinguishes a verified empty list from unavailable details', async () => {
      const response = bothResponse();
      response.evidence[0].floor_summary.summary = { occupied: 0, unoccupied: 2 };
      response.evidence[0].floor_summary.floors[0].areas = [
        { area_name: 'Store', status: 'unoccupied' },
        { area_name: 'Plant', status: 'unoccupied' },
      ];
      postIntelligenceQuestion.mockResolvedValue(response);
      render(<IntelligencePage />);

      await sendChatQuestion(question);

      expect(await screen.findByRole('heading', { name: '0 occupied areas' })).toBeInTheDocument();
      expect(screen.getByText('No occupied areas were found in this scope.')).toBeInTheDocument();
    });

    it('does not invent a count or empty result when occupancy counts are absent', async () => {
      const response = bothResponse();
      response.evidence[0].floor_summary.summary = {};
      response.evidence[0].floor_summary.floors[0].areas = [];
      postIntelligenceQuestion.mockResolvedValue(response);
      render(<IntelligencePage />);

      await sendChatQuestion(question);

      expect(await screen.findByText('raw answer')).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: /occupied areas?/i })).not.toBeInTheDocument();
      expect(screen.queryByText(/No occupied areas were found/)).not.toBeInTheDocument();
    });

    it('discloses long lists per section and notes unlisted areas', async () => {
      const response = bothResponse();
      response.evidence[0].floor_summary.summary = { occupied: 1, unoccupied: 12 };
      response.evidence[0].floor_summary.floors[0].areas = [
        { area_name: 'Entry', status: 'occupied' },
        ...Array.from({ length: 10 }, (_, index) => ({
          area_name: `Quiet ${index + 1}`,
          status: 'unoccupied',
        })),
      ];
      postIntelligenceQuestion.mockResolvedValue(response);
      render(<IntelligencePage />);

      await sendChatQuestion(question);

      expect(await screen.findByText('Quiet 8')).toBeInTheDocument();
      expect(screen.getByText('Quiet 9')).not.toBeVisible();
      fireEvent.click(screen.getByText('Show 2 more areas on Ground Floor'));
      expect(screen.getByText('Quiet 10')).toBeVisible();
      expect(screen.getByText('Showing 10 of 12 unoccupied areas; the remainder are outside the returned authorized scope.')).toBeInTheDocument();
    });
  });

  it('keeps unoccupied-only questions to a single unoccupied list', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'raw',
      intent: 'occupancy',
      scope: { floors: [{ id: 7, name: 'Ground Floor' }] },
      evidence: [{
        source: 'area_occupancy_stats',
        floor_summary: {
          summary: { occupied: 1, unoccupied: 1 },
          floors: [{
            floor_id: 7,
            floor_name: 'Ground Floor',
            areas: [
              { area_name: 'Entry', status: 'occupied' },
              { area_name: 'Store', status: 'unoccupied' },
            ],
          }],
        },
      }],
    });
    render(<IntelligencePage />);

    await sendChatQuestion('Which areas are unoccupied?');

    expect(await screen.findByRole('heading', { name: '1 unoccupied area' })).toBeInTheDocument();
    expect(screen.getByText('Store')).toBeInTheDocument();
    expect(screen.queryByText('Entry')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /1 occupied area/ })).not.toBeInTheDocument();
  });

  it('does not derive an occupancy total when the API returns only area records', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Occupied areas are listed below.',
      report: {
        module: 'occupancy',
        title: 'Occupancy report',
        captured_at: '2026-11-02T07:45:00Z',
        summary: {},
        groups: [{
          floor_id: 7,
          floor_name: 'North',
          records: [{ area_name: 'Lobby', status: 'occupied' }],
        }],
        records: [],
        data_quality: { status: 'partial' },
        sources: [],
        availability: 'partial',
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('Which areas are occupied?');

    expect(await screen.findByRole('heading', { name: 'Occupied areas' })).toBeInTheDocument();
    expect(screen.getByText('Lobby', { selector: 'li' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: '1 occupied area' })).not.toBeInTheDocument();
  });

  it('shows missing and stale occupancy observations as a concise quality note', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Some area readings cannot be verified.',
      intent: 'occupancy',
      report: {
        module: 'occupancy',
        title: 'Occupancy report',
        captured_at: '2026-11-02T07:45:00Z',
        summary: { occupied: 1, stale: 2, unknown: 1, areas_without_observation: 3 },
        groups: [{
          floor_id: 7,
          floor_name: 'North',
          records: [
            { area_name: 'Occupied Lobby', status: 'occupied' },
            { area_name: 'Stale Office', status: 'stale' },
            { area_name: 'Unknown Room', status: 'unknown' },
            { area_name: 'Unobserved Store', status: 'no_reading' },
          ],
        }],
        records: [],
        data_quality: {
          status: 'partial',
          stale_readings: 2,
          unknown_readings: 1,
          areas_without_observation: 3,
          note: 'Some readings are not current.',
        },
        sources: [],
        availability: 'partial',
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('Which areas are occupied?');

    expect(await screen.findByText('Occupied Lobby', { selector: 'li' })).toBeVisible();
    expect(screen.getByText('Stale Office')).not.toBeVisible();
    expect(screen.getByText('Unknown Room')).not.toBeVisible();
    expect(screen.getByText(/2 stale readings, 1 unknown reading, 3 areas without observations/)).toBeInTheDocument();
  });

  it('distinguishes an empty occupied result from unavailable occupancy data', async () => {
    const baseReport = {
      module: 'occupancy',
      title: 'Occupancy report',
      captured_at: '2026-11-02T07:45:00Z',
      filters: {},
      summary: { occupied: 0 },
      groups: [],
      records: [],
      data_quality: { status: 'available' },
      sources: [],
      availability: 'available',
    };
    postIntelligenceQuestion
      .mockResolvedValueOnce({ answer: 'No occupied areas were found.', intent: 'occupancy', report: baseReport })
      .mockResolvedValueOnce({
        answer: 'Occupancy data is unavailable.',
        intent: 'occupancy',
        report: { ...baseReport, summary: { occupied: null }, availability: 'unavailable' },
      });
    render(<IntelligencePage />);

    await sendChatQuestion('Which areas are occupied?');
    expect(await screen.findByText('No occupied areas were returned in this scope.')).toBeInTheDocument();
    await sendChatQuestion('Which areas are occupied?');
    expect(await screen.findByText('Occupancy data is unavailable for this request.')).toBeInTheDocument();
  });

  it('shows verified live area states when the LEAP hierarchy is incomplete', async () => {
    const answer = 'Verified live areas in the resolved portion of the requested scope. The live LEAP hierarchy is incomplete. No aggregate total is reported.';
    postIntelligenceQuestion.mockResolvedValue({
      answer,
      intent: 'occupancy',
      scope: { floors: [{ id: 20, name: '2nd floor' }] },
      evidence: [{
        source: 'live processor LEAP /area/status and live LEAP area hierarchy',
        captured_at: '2026-11-17T09:05:55Z',
        data_quality: {
          status: 'insufficient_hierarchy',
          issues: { unmapped_tree_leaves: 37, unknown_area_ids: 9 },
          coverage: {
            basis: 'discovered live hierarchy leaf areas',
            expected_area_count: 5,
            verified_reading_count: 4,
            unknown_area_count: 1,
          },
        },
        records: [
          { area_id: 104, area_name: 'GENTS WASHROOM OS-01', floor_name: '2nd floor', area_code: '4361', status: 'unoccupied' },
          { area_id: 105, area_name: 'WASHROOM ENTRY OS-02', floor_name: '2nd floor', area_code: '4334', status: 'unoccupied' },
          { area_id: 107, area_name: 'LOBBY AREA', floor_name: '2nd floor', area_code: '4286', status: 'no_reading' },
          { area_id: 143, area_name: 'LADIES WASHROOM OS-04', floor_name: '2nd floor', area_code: '43706', status: 'unoccupied' },
          { area_id: 144, area_name: 'BATHROOM OS-03', floor_name: '2nd floor', area_code: '43729', status: 'unoccupied' },
        ],
      }],
      report: {
        module: 'occupancy',
        title: 'Occupancy report',
        captured_at: '2026-11-17T07:42:51Z',
        summary: { occupied: null, unoccupied: null },
        groups: [],
        records: [],
        data_quality: {
          status: 'insufficient_hierarchy',
          note: 'The live LEAP hierarchy is incomplete. No aggregate total is reported.',
        },
        sources: [],
        availability: 'unavailable',
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('Which areas are unoccupied and occupied on the 2nd floor?');

    const occupancy = await screen.findByRole('region', { name: 'Live occupancy response' });
    expect(within(occupancy).getByRole('heading', { name: 'Live Occupancy Status - 2nd floor' })).toBeInTheDocument();
    expect(within(occupancy).getByText('4 Areas Verified')).toBeInTheDocument();
    expect(within(occupancy).getByText('Hierarchy incomplete')).toBeInTheDocument();
    expect(within(occupancy).getByRole('table')).toBeInTheDocument();
    expect(within(occupancy).getByRole('columnheader', { name: 'Sensor ID' })).toBeInTheDocument();
    expect(within(occupancy).getByRole('row', { name: /GENTS WASHROOM OS-01 2nd floor Unoccupied/ })).toBeInTheDocument();
    expect(within(occupancy).getByRole('row', { name: /WASHROOM ENTRY OS-02 2nd floor Unoccupied/ })).toBeInTheDocument();
    expect(within(occupancy).getByRole('row', { name: /LADIES WASHROOM OS-04 2nd floor Unoccupied/ })).toBeInTheDocument();
    expect(within(occupancy).getByRole('row', { name: /BATHROOM OS-03 2nd floor Unoccupied/ })).toBeInTheDocument();
    const summary = within(occupancy).getByRole('group', { name: 'Verified area counts' });
    expect(within(summary).getByText('0')).toBeInTheDocument();
    expect(within(summary).getByText('4')).toBeInTheDocument();
    expect(within(occupancy).getByText(/No current reading for LOBBY AREA/)).toBeInTheDocument();
    expect(within(occupancy).getByLabelText('Live occupancy coverage'))
      .toHaveTextContent('PARTIAL · Verified 4 / Expected 5 · Unknown 1');
    expect(within(occupancy).getByText(/No aggregate total is reported/)).toBeInTheDocument();
    expect(within(occupancy).queryByText(answer)).not.toBeInTheDocument();
    expect(within(occupancy).queryByRole('row', { name: /LOBBY AREA/ })).not.toBeInTheDocument();
  });

  it('does not present stale or unknown devices as offline', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'One offline, one stale, and one unknown device.',
      intent: 'devices',
      report: {
        module: 'device_health',
        title: 'Device health report',
        captured_at: '2026-11-02T07:45:00Z',
        summary: { offline: 1, stale: 1, unknown: 1 },
        groups: [{
          floor_name: 'North',
          records: [
            { id: 1, name: 'Offline Sensor', area_name: 'Lobby', status: 'offline' },
            { id: 2, name: 'Stale Sensor', area_name: 'Office', status: 'stale' },
            { id: 3, name: 'Unknown Sensor', area_name: 'Store', status: 'unknown' },
          ],
        }],
        records: [],
        data_quality: { status: 'partial', stale_devices: 1, unknown_devices: 1 },
        sources: [],
        availability: 'partial',
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('Which devices are offline?');

    expect(await screen.findByRole('heading', { name: '1 offline device' })).toBeInTheDocument();
    expect(screen.getByText('Offline Sensor', { selector: 'li' })).toBeVisible();
    expect(screen.getByText('Stale Sensor')).not.toBeVisible();
    expect(screen.getByText('Unknown Sensor')).not.toBeVisible();
    expect(screen.getByText(/1 stale reading, 1 unknown reading/)).toBeInTheDocument();
  });

  it('answers current power without confusing it with accumulated energy', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Current power is 350 W.',
      intent: 'energy',
      report: {
        module: 'energy',
        title: 'Energy report',
        captured_at: '2026-11-02T07:45:00Z',
        summary: {
          current_power_w: 874,
          fresh_current_power_w: 350,
          stale_current_power_w: 524,
          fresh_area_power_readings: 3,
          stale_area_power_readings: 2,
          areas_without_power_reading: 0,
        },
        groups: [],
        records: [],
        data_quality: { status: 'partial', areas_without_power_reading: 0 },
        sources: [],
        availability: 'partial',
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('What is the current power?');

    expect(await screen.findByRole('heading', { name: '874 W latest reported power' })).toBeInTheDocument();
    expect(screen.getByText(/3 fresh · 2 stale last-known included/)).toBeInTheDocument();
    expect(screen.getByText(/fresh subtotal 350 W, stale subtotal 524 W/)).toBeInTheDocument();
    expect(screen.queryByText(/\b(?:kWh|Wh)\b/)).not.toBeInTheDocument();
    expect(screen.getByText('View detailed report').closest('details')).not.toHaveAttribute('open');
  });

  it('renders utilization as a concise answer and floor-grouped percentage table', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Very long narrative that should not replace the structured percentages.',
      intent: 'area_utilisation',
      content_type: 'structured_report',
      report: {
        module: 'area_utilisation',
        title: 'Space utilization',
        captured_at: '2026-11-06T12:36:21Z',
        filters: {
          reporting_period: {
            label: '2026-11-05',
            start_date: '2026-11-05',
            end_date: '2026-11-05',
            timezone: 'Asia/Kolkata',
            kind: 'measured',
          },
        },
        summary: {
          duration_weighted: {
            utilization_percent: 9.58,
            non_utilization_percent: 90.42,
            occupied_seconds: 646718,
            available_seconds: 6748900,
            areas_with_valid_data: 8,
            areas_unknown: 5,
          },
          valid_sample_counts: {
            utilization_percent: 16.67,
            non_utilization_percent: 83.33,
            occupied_samples: 186,
            valid_samples: 1116,
            unknown_samples: 3,
            areas_with_valid_data: 8,
            areas_unknown: 5,
          },
        },
        groups: [{
          floor_id: 1,
          floor_name: '1st Floor',
          summary: {
            records: 1,
            duration_weighted: {
              utilization_percent: 9.58,
              non_utilization_percent: 90.42,
              occupied_seconds: 646718,
              available_seconds: 6748900,
              areas_with_valid_data: 8,
              areas_unknown: 5,
            },
            valid_sample_counts: {
              utilization_percent: 16.67,
              non_utilization_percent: 83.33,
              occupied_samples: 186,
              valid_samples: 1116,
              areas_with_valid_data: 8,
              areas_unknown: 5,
            },
          },
          records: [{
            area_id: 11,
            area_name: 'WASHROOM ENTRY OS-02',
            area_path: '1st Floor > BUILDING A > TOILET > WASHROOM ENTRY OS-02',
            duration_utilization_percent: 43.2,
            duration_non_utilization_percent: 56.8,
            occupied_seconds: 55507,
            available_seconds: 128487,
            sample_utilization_percent: 67.74,
            sample_non_utilization_percent: 32.26,
            occupied_samples: 21,
            valid_samples: 31,
            unknown_samples: 0,
            latest_observation_at: '2026-11-05T18:30:00Z',
          }],
        }],
        data_quality: {
          unassigned_or_unresolved_area_ids: 4,
          stale_areas: 0,
        },
        sources: [
          { source: 'space_utilization_daily_fact' },
          { source: 'area_occupancy_stats valid Occupied/Unoccupied samples' },
        ],
        availability: 'available',
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('What was yesterday’s utilization on 1st Floor?');

    expect(await screen.findByRole('heading', { name: 'Utilization: 9.58%' })).toBeVisible();
    const table = screen.getByRole('table', { name: '1st Floor area utilization' });
    expect(table).toHaveTextContent('WASHROOM ENTRY OS-02');
    expect(table).toHaveTextContent('43.2%');
    expect(table).toHaveTextContent('56.8%');
    expect(table).toHaveTextContent('67.74%');
    expect(table).toHaveTextContent('55,507 / 1,28,487 seconds');
    expect(screen.getByText(/4 unresolved or inconsistent area mappings excluded/)).toBeVisible();
    expect(screen.queryByText('Very long narrative that should not replace the structured percentages.')).not.toBeInTheDocument();
  });

  it('renders the general utilization percentage as a data-driven building report', async () => {
    const floorRows = [
      ['2nd floor', 2.37],
      ['1st Floor', 4.17],
      ['ground Floor', 42.85],
      ['Terrace', 12.08],
      ['3rd FLoor', 62.08],
    ];
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Utilization data is available.',
      intent: 'area_utilisation',
      content_type: 'structured_report',
      sources: [
        { source: 'space_utilization_hourly_fact', captured_at: '2026-11-23T11:55:06Z' },
        { source: 'area_occupancy_stats valid Occupied/Unoccupied samples', captured_at: '2026-11-23T11:55:06Z' },
      ],
      evidence: [{
        domain: 'utilization',
        floor_summaries: floorRows.map(([floor_name, utilization_percent], index) => ({
          floor_id: index + 1,
          floor_name,
          summary: {
            duration_weighted: { utilization_percent },
            valid_sample_counts: {
              utilization_percent: 28.57,
              occupied: 40,
              valid_denominator: 140,
            },
          },
        })),
      }],
      report: {
        module: 'area_utilisation',
        title: 'Space utilization',
        captured_at: '2026-11-23T11:55:06Z',
        availability: 'partial',
        filters: {
          area_ids: Array.from({ length: 51 }, (_, index) => index + 1),
          reporting_period: {
            label: '23 November 2026',
            start_date: '2026-11-23',
            end_date: '2026-11-23',
            timezone: 'Asia/Kolkata',
            kind: 'observed_to_date',
          },
        },
        summary: {
          selected_areas: 51,
          duration_weighted: {
            utilization_percent: 32.05,
            non_utilization_percent: 67.95,
            occupied_seconds: 578724,
            available_seconds: 1805772,
            areas_with_valid_data: 29,
            areas_unknown: 22,
            coverage_percent: 56.86,
          },
          valid_sample_counts: {
            utilization_percent: 28.57,
            non_utilization_percent: 71.43,
            occupied_samples: 40,
            valid_samples: 140,
            areas_with_valid_data: 28,
            areas_unknown: 23,
            coverage_percent: 54.9,
          },
        },
        groups: [],
        data_quality: {
          unassigned_or_unresolved_area_ids: 51,
        },
        sources: [
          { source: 'space_utilization_hourly_fact', captured_at: '2026-11-23T11:55:06Z' },
          { source: 'area_occupancy_stats valid Occupied/Unoccupied samples', captured_at: '2026-11-23T11:55:06Z' },
        ],
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('What is the utilization percentage?');

    const report = await screen.findByRole('region', {
      name: 'Building utilization report',
    });
    expect(within(report).getByText('Building Utilization Report')).toBeVisible();
    expect(report).toHaveTextContent(
      'Reporting period: Today – 23 November 2026 · Period type: Observed to date · Asia/Kolkata',
    );
    expect(report).toHaveTextContent(
      'Original question: “What is the utilization percentage?”',
    );
    expect(report).toHaveTextContent('32.05%');
    expect(report).toHaveTextContent('67.95%');
    expect(report).toHaveTextContent('5,78,724 seconds');
    expect(report).toHaveTextContent('18,05,772 seconds');
    expect(report).toHaveTextContent('28.57%');
    expect(report).toHaveTextContent('71.43%');
    expect(report).toHaveTextContent('40');
    expect(report).toHaveTextContent('140');
    expect(report).toHaveTextContent('56.86%');
    expect(report).toHaveTextContent('54.9%');
    expect(report).toHaveTextContent(
      '51 area mappings are unassigned or inconsistent and were excluded from floor totals. These areas are unknown, not unoccupied.',
    );
    expect(report).toHaveTextContent('Captured: 23 Nov 2026, 11:55 UTC');
    const floorTable = within(report).getByRole('table', {
      name: 'Floor time-weighted utilization',
    });
    expect(floorTable.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(floorTable).toHaveTextContent('2nd floor');
    expect(floorTable).toHaveTextContent('62.08%');
    expect(floorTable).not.toHaveTextContent('28.57%');
    expect(report.querySelector('.utilization-kpi-grid')).not.toBeInTheDocument();

    const sourceDisclosure = screen.getByText('View sources (2)');
    fireEvent.click(sourceDisclosure);
    expect(within(sourceDisclosure.closest('details')).getByText(
      'space_utilization_hourly_fact',
    )).toBeVisible();
    expect(within(sourceDisclosure.closest('details')).getByText(
      'area_occupancy_stats valid Occupied/Unoccupied samples',
    )).toBeVisible();
  });

  it('renders observed non-utilization metrics and floor rollups from the report', async () => {
    const floorRows = [
      ['2nd floor', 97.76],
      ['1st Floor', 95.36],
      ['ground Floor', 57.62],
      ['Terrace', 87.71],
      ['3rd FLoor', 38.77],
    ];
    const sources = [
      { source: 'space_utilization_hourly_fact', captured_at: '2026-11-23T12:49:52Z' },
      { source: 'area_occupancy_stats valid Occupied/Unoccupied samples', captured_at: '2026-11-23T12:49:52Z' },
    ];
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Structured non-utilization report.',
      intent: 'area_utilisation',
      content_type: 'structured_report',
      sources,
      report: {
        module: 'area_utilisation',
        title: 'Space utilization',
        captured_at: '2026-11-23T12:49:52Z',
        filters: {
          reporting_period: {
            label: 'Today – 23 November 2026',
            start_date: '2026-11-23',
            end_date: '2026-11-23',
            timezone: 'Asia/Kolkata',
            kind: 'observed_to_date',
          },
        },
        summary: {
          duration_weighted: {
            utilization_percent: 31.77,
            non_utilization_percent: 68.23,
            occupied_seconds: 606962,
            available_seconds: 1910201,
            areas_with_valid_data: 29,
            areas_unknown: 22,
            coverage_percent: 56.86,
          },
          valid_sample_counts: {
            utilization_percent: 32.54,
            non_utilization_percent: 67.46,
            occupied_samples: 82,
            valid_samples: 252,
            areas_with_valid_data: 28,
            areas_unknown: 23,
            coverage_percent: 54.9,
          },
        },
        groups: floorRows.map(([floor_name, non_utilization_percent], index) => ({
          floor_id: index + 1,
          floor_name,
          summary: {
            duration_weighted: { non_utilization_percent },
            valid_sample_counts: { non_utilization_percent: 67.46 },
          },
          records: [],
        })),
        data_quality: {
          unassigned_or_unresolved_area_ids: 51,
          stale_duration_areas: 2,
          stale_sample_areas: 1,
        },
        sources,
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('What is the non-utilization percentage?');

    const report = await screen.findByRole('region', {
      name: 'Building non-utilization report',
    });
    expect(report).toHaveTextContent('Non-Utilization Report');
    expect(report).toHaveTextContent('Non-utilization:68.23%');
    expect(report).toHaveTextContent('31.77%');
    expect(report).toHaveTextContent('67.46%');
    expect(report).toHaveTextContent('6,06,962 seconds');
    expect(report).toHaveTextContent('19,10,201 seconds');
    expect(report).toHaveTextContent('82');
    expect(report).toHaveTextContent('252');
    expect(report).toHaveTextContent('Captured: 23 Nov 2026, 12:49:52 UTC');
    expect(report).toHaveTextContent(
      '51 area mappings are unassigned or inconsistent and were excluded from floor totals. These areas are unknown, not unoccupied.',
    );
    expect(report).toHaveTextContent(
      'Stale readings were excluded from this report: 2 time-weighted areas and 1 valid-sample area. These readings are unknown, not unoccupied.',
    );
    const floorTable = within(report).getByRole('table', {
      name: 'Floor time-weighted non-utilization',
    });
    for (const [floor, value] of floorRows) {
      expect(floorTable).toHaveTextContent(floor);
      expect(floorTable).toHaveTextContent(`${value}%`);
    }
    expect(floorTable).not.toHaveTextContent('67.46%');
    expect(screen.getByText('View sources (2)')).toBeInTheDocument();
  });

  it('explains unavailable current utilization when the API excludes stale readings', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Current utilization is unavailable because readings are stale.',
      intent: 'area_utilisation',
      content_type: 'structured_report',
      report: {
        module: 'area_utilisation',
        title: 'Space utilization',
        captured_at: '2026-11-24T06:45:49Z',
        filters: {
          reporting_period: {
            label: 'today',
            start_date: '2026-11-24',
            end_date: '2026-11-24',
            timezone: 'Asia/Kolkata',
            kind: 'observed_to_date',
          },
        },
        summary: {
          selected_areas: 51,
          duration_weighted: {
            utilization_percent: null,
            non_utilization_percent: null,
            occupied_seconds: 0,
            available_seconds: 0,
            areas_with_valid_data: 0,
            areas_unknown: 51,
            coverage_percent: 0,
          },
          valid_sample_counts: {
            utilization_percent: null,
            non_utilization_percent: null,
            occupied_samples: 0,
            valid_samples: 0,
            areas_with_valid_data: 0,
            areas_unknown: 51,
            coverage_percent: 0,
          },
        },
        groups: [],
        data_quality: {
          stale_duration_areas: 29,
          stale_sample_areas: 0,
        },
        sources: [],
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('What is the utilization percentage?');

    const report = await screen.findByRole('region', {
      name: 'Building utilization report',
    });
    expect(report).toHaveTextContent('Unknown');
    expect(report).toHaveTextContent('29 time-weighted areas');
    expect(report).toHaveTextContent(
      'These readings are unknown, not unoccupied.',
    );
    expect(report).not.toHaveTextContent('30.98%');
  });

  it('renders forecast values and per-area unavailable/history states without inventing metrics', async () => {
    const forecastMetric = (values) => ({
      forecast_for: '2026-11-24',
      method: 'arithmetic mean of valid comparable same-weekday daily percentages',
      lookback_days: 28,
      minimum_valid_days: 3,
      ...values,
    });
    const availableDuration = forecastMetric({
      status: 'available',
      predicted_utilization_percent: 34.48,
      predicted_non_utilization_percent: 65.52,
      valid_comparable_day_count: 3,
      valid_measurement_count: 957577,
      measurement_unit: 'seconds',
      comparable_days: ['2026-10-27', '2026-11-03', '2026-11-17'],
    });
    const availableSamples = forecastMetric({
      status: 'available',
      predicted_utilization_percent: 15.77,
      predicted_non_utilization_percent: 84.23,
      valid_comparable_day_count: 3,
      valid_measurement_count: 231,
      measurement_unit: 'valid samples',
      comparable_days: ['2026-10-27', '2026-11-03', '2026-11-17'],
    });
    const areaForecast = (duration, samples) => ({
      duration_weighted_facts: forecastMetric(duration),
      valid_sample_counts: forecastMetric(samples),
    });
    const sources = [
      { source: 'space_utilization_daily_fact and area_occupancy_stats', captured_at: '2026-11-23T12:53:37Z' },
    ];
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Forecast response.',
      intent: 'area_utilisation',
      content_type: 'structured_report',
      sources,
      evidence: [{
        domain: 'utilization',
        sources: ['space_utilization_daily_fact and area_occupancy_stats'],
        coverage_and_caveats: [
          'Forecast values are not measured readings.',
        ],
      }],
      report: {
        module: 'area_utilisation',
        title: 'Space utilization forecast',
        captured_at: '2026-11-23T12:53:37Z',
        filters: {
          area_ids: [1, 2, 3, 4, 5],
          reporting_period: {
            label: 'forecast for 2026-11-24',
            date: '2026-11-24',
            timezone: 'Asia/Kolkata',
            kind: 'predicted',
          },
        },
        summary: {
          forecast: {
            duration_weighted_facts: availableDuration,
            valid_sample_counts: availableSamples,
          },
        },
        groups: [{
          floor_id: 3,
          floor_name: '3rd FLoor',
          summary: {
            forecast: {
              duration_weighted_facts: availableDuration,
              valid_sample_counts: availableSamples,
            },
          },
          records: [
            {
              area_id: 1,
              area_name: 'CONFERENCE ROOM OS-01/02',
              forecast: {
                duration_weighted_facts: forecastMetric({
                  status: 'available',
                  predicted_utilization_percent: 33.41,
                  predicted_non_utilization_percent: 66.59,
                  valid_comparable_day_count: 3,
                }),
                valid_sample_counts: forecastMetric({
                  status: 'available',
                  predicted_utilization_percent: 28.43,
                  predicted_non_utilization_percent: 71.57,
                  valid_comparable_day_count: 3,
                }),
              },
            },
            {
              area_id: 2,
              area_name: 'LOBBY AREA',
              forecast: areaForecast(
                { status: 'no_valid_denominator', predicted_utilization_percent: null, valid_comparable_day_count: 0 },
                { status: 'no_valid_denominator', predicted_utilization_percent: null, valid_comparable_day_count: 0 },
              ),
            },
            {
              area_id: 3,
              area_name: 'PASSAGE AREA',
              forecast: areaForecast(
                { status: 'no_valid_denominator', predicted_utilization_percent: null, valid_comparable_day_count: 0 },
                { status: 'no_valid_denominator', predicted_utilization_percent: null, valid_comparable_day_count: 0 },
              ),
            },
            {
              area_id: 4,
              area_name: 'TANAYA CABIN',
              forecast: {
                duration_weighted_facts: forecastMetric({
                  status: 'available',
                  predicted_utilization_percent: 44.51,
                  valid_comparable_day_count: 3,
                }),
                valid_sample_counts: forecastMetric({
                  status: 'available',
                  predicted_utilization_percent: 12.2,
                  valid_comparable_day_count: 3,
                }),
              },
            },
            {
              area_id: 5,
              area_name: 'PRAJWAL CABIN',
              forecast: {
                duration_weighted_facts: forecastMetric({
                  status: 'insufficient_history',
                  predicted_utilization_percent: null,
                  valid_comparable_day_count: 2,
                }),
                valid_sample_counts: forecastMetric({
                  status: 'available',
                  predicted_utilization_percent: 6.67,
                  valid_comparable_day_count: 3,
                }),
              },
            },
          ],
        }],
        data_quality: {
          unassigned_or_unresolved_area_ids: 51,
          note: 'Forecast values use valid same-weekday daily history from the previous 28 days. Current observed-to-date values are not projected into the forecast.',
        },
        sources,
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('Predict tomorrow’s utilization for the cabin level of the 3rd Floor.');

    const report = await screen.findByRole('region', { name: 'Forecast utilization report' });
    expect(within(report).getByText('Predicted Utilization: 34.48%')).toBeVisible();
    expect(report).toHaveTextContent('FORECAST – NOT MEASURED DATA');
    expect(report).toHaveTextContent('Forecast date: 24 November 2026');
    expect(report).toHaveTextContent('Floor: 3rd FLoor');
    expect(report).toHaveTextContent('Area Category: CABIN');
    expect(report).toHaveTextContent('15.77%');
    expect(report).toHaveTextContent('9,57,577 seconds');
    expect(report).toHaveTextContent('231 valid samples');
    expect(report).toHaveTextContent('27 October 2026 · 3 November 2026 · 17 November 2026');
    expect(report).toHaveTextContent('Forecast values are not measured readings.');
    expect(report).toHaveTextContent(
      '51 area mappings are unassigned or inconsistent and were excluded from floor totals. These areas are unknown, not unoccupied.',
    );
    expect(report).toHaveTextContent('Captured: 23 Nov 2026, 12:53:37 UTC');

    const areaTable = within(report).getByRole('table', {
      name: '3rd FLoor area forecast',
    });
    expect(areaTable.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(areaTable).toHaveTextContent('33.41%');
    expect(areaTable).toHaveTextContent('28.43%');
    expect(areaTable).toHaveTextContent('44.51%');
    expect(areaTable).toHaveTextContent('12.2%');
    expect(areaTable).toHaveTextContent('Insufficient history');
    expect(areaTable).toHaveTextContent('No valid denominator');
    expect(areaTable).toHaveTextContent('6.67%');
    expect(areaTable).not.toHaveTextContent('0%');
    const forecastSources = screen.getByText('View sources (1)');
    fireEvent.click(forecastSources);
    expect(within(forecastSources.closest('details')).getByText(
      'space_utilization_daily_fact and area_occupancy_stats',
    )).toBeVisible();
  });

  it('keeps missing utilization metrics unavailable and handles empty floor data', async () => {
    postIntelligenceQuestion.mockResolvedValue(historicalUtilizationResponse({
      startDate: '2026-11-23',
      endDate: '2026-11-23',
      periodKind: 'observed_to_date',
      capturedAt: null,
      summary: {
        selected_areas: 0,
        duration_weighted: {
          utilization_percent: null,
          occupied_seconds: null,
          available_seconds: null,
          areas_with_valid_data: null,
          areas_unknown: null,
          coverage_percent: null,
        },
        valid_sample_counts: {
          utilization_percent: null,
          non_utilization_percent: null,
          occupied_samples: null,
          valid_samples: null,
          areas_with_valid_data: null,
          areas_unknown: null,
          coverage_percent: null,
        },
      },
      floors: [],
      groups: [],
      dataQuality: {},
      areaIds: [],
      sources: [],
    }));
    render(<IntelligencePage />);

    await sendChatQuestion('What is the utilization percentage?');

    const report = await screen.findByRole('region', {
      name: 'Building utilization report',
    });
    expect(report).toHaveTextContent('Unknown');
    expect(report).toHaveTextContent('Not available');
    expect(within(report).getByRole('table', {
      name: 'Floor time-weighted utilization',
    })).toHaveTextContent('No floor utilization data is available.');
    expect(report).toHaveTextContent('Capture timestamp unavailable');
    expect(screen.queryByText('View sources (0)')).not.toBeInTheDocument();
  });

  it('renders historical whole-building utilization with partial-range and data-quality warnings', async () => {
    const groups = historicalAuthorizedFloors.map((floor) => ({
      floor_id: floor.id,
      floor_name: floor.name,
      summary: {
        duration_weighted: {
          utilization_percent: null,
          coverage_percent: 0,
          areas_with_valid_data: 0,
        },
        valid_sample_counts: {
          utilization_percent: 44.63,
          occupied_samples: 241,
          valid_samples: 540,
          coverage_percent: 120,
          areas_with_valid_data: 18,
          areas_unknown: 33,
        },
      },
      records: [],
    }));
    postIntelligenceQuestion.mockResolvedValue(historicalUtilizationResponse({
      endDate: '2026-10-01',
      groups,
    }));
    render(<IntelligencePage />);

    await sendChatQuestion(historicalWholeBuildingQuestion);

    const response = await screen.findByRole('region', {
      name: 'Historical building occupancy report',
    });
    expect(within(response).getByRole('heading', {
      name: 'Historical Building Occupancy / Utilization – Data Report',
    })).toBeVisible();
    expect(response).toHaveTextContent(
      'Only 1 October 2026 data is present in this response. The requested 1 October–23 November 2026 range is not covered.',
    );
    expect(response).toHaveTextContent('Duration-weighted occupancy');
    expect(response).toHaveTextContent('Valid-sample occupancy (not duration-weighted)');
    expect(response).toHaveTextContent('Occupied seconds');
    expect(response).toHaveTextContent('0 of 51');
    expect(response).toHaveTextContent('44.63%');
    expect(response).toHaveTextContent('241 / 540');
    expect(response).toHaveTextContent('35.29%');
    expect(response).toHaveTextContent('18 of 51');
    expect(response).toHaveTextContent('33');
    expect(response).toHaveTextContent(
      '51 area mappings are unassigned or inconsistent and were excluded from floor totals; they are unknown, not unoccupied.',
    );
    expect(response).toHaveTextContent(
      'Floor-level results are not reliable because the source summaries contain inconsistent aggregate values.',
    );

    const floorTable = within(response).getByRole('table', {
      name: 'Historical occupancy by floor',
    });
    expect(floorTable.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(floorTable).toHaveTextContent('2nd floor');
    expect(floorTable).toHaveTextContent('3rd FLoor');
    expect(floorTable).toHaveTextContent('Data inconsistent');
    expect(within(floorTable).queryByText('44.63%')).not.toBeInTheDocument();
    expect(floorTable.querySelectorAll('thead th')).toHaveLength(6);
    expect(response).toHaveTextContent('Captured At:');

    const sources = screen.getByText('View sources (2)');
    fireEvent.click(sources);
    expect(within(sources.closest('details')).getByText('space_utilization_daily_fact')).toBeVisible();
  });

  it('shows floor percentages when historical range and floor summaries are consistent', async () => {
    const floor = historicalAuthorizedFloors[0];
    postIntelligenceQuestion.mockResolvedValue(historicalUtilizationResponse({
      floors: [floor],
      areaIds: [1],
      startDate: '2026-10-01',
      endDate: '2026-10-31',
      dataQuality: {},
      summary: {
        selected_areas: 1,
        duration_weighted: {
          utilization_percent: 50,
          occupied_seconds: 50,
          available_seconds: 100,
          coverage_percent: 100,
          areas_with_valid_data: 1,
          areas_unknown: 0,
        },
        valid_sample_counts: {
          utilization_percent: 44.63,
          non_utilization_percent: 55.37,
          occupied_samples: 241,
          valid_samples: 540,
          coverage_percent: 35.29,
          areas_with_valid_data: 1,
          areas_unknown: 0,
        },
      },
      groups: [{
        floor_id: floor.id,
        floor_name: floor.name,
        summary: {
          duration_weighted: {
            utilization_percent: 50,
            coverage_percent: 100,
          },
          valid_sample_counts: {
            utilization_percent: 25,
            occupied_samples: 25,
            valid_samples: 100,
            coverage_percent: 75,
          },
        },
        records: [],
      }],
    }));
    render(<IntelligencePage />);

    await sendChatQuestion(
      'What was the whole-building occupancy percentage for October 2026?',
    );

    const response = await screen.findByRole('region', {
      name: 'Historical building occupancy report',
    });
    expect(response).not.toHaveTextContent('range is not covered');
    expect(response).not.toHaveTextContent('Floor-level results are not reliable');
    expect(within(response).getByRole('table', {
      name: 'Historical occupancy by floor',
    })).toHaveTextContent('50%');
    expect(response).toHaveTextContent('Reporting period: 1–31 October 2026');
    expect(response).not.toHaveTextContent('NOT AVAILABLE');
    expect(response).not.toHaveTextContent('diagnostic data');
  });

  it('keeps valid-sample historical data available when duration data is unavailable', async () => {
    postIntelligenceQuestion.mockResolvedValue(historicalUtilizationResponse({
      floors: [historicalAuthorizedFloors[0]],
      areaIds: [1, 2],
      endDate: '2026-10-31',
      summary: {
        selected_areas: 2,
        duration_weighted: {
          utilization_percent: null,
          occupied_seconds: 0,
          available_seconds: 0,
          coverage_percent: 0,
          areas_with_valid_data: 0,
          areas_unknown: 2,
        },
        valid_sample_counts: {
          utilization_percent: 25,
          non_utilization_percent: 75,
          occupied_samples: 14,
          valid_samples: 56,
          coverage_percent: 50,
          areas_with_valid_data: 1,
          areas_unknown: 1,
        },
      },
      dataQuality: { stale_areas: 0 },
      groups: [],
    }));
    render(<IntelligencePage />);

    await sendChatQuestion(
      'What was the whole-building occupancy percentage for October 2026?',
    );

    const response = await screen.findByRole('region', {
      name: 'Historical building occupancy report',
    });
    const requestedMetrics = response.querySelector(
      '.historical-utilization-metrics',
    );
    expect(within(requestedMetrics).getByText('Unknown')).toBeInTheDocument();
    expect(within(requestedMetrics).getByText('25%')).toBeInTheDocument();
    expect(within(requestedMetrics).getByText('75%')).toBeInTheDocument();
    expect(within(requestedMetrics).getByText('14 / 56')).toBeInTheDocument();
    expect(within(requestedMetrics).queryByText('NOT AVAILABLE')).not.toBeInTheDocument();
    expect(response).not.toHaveTextContent('Reporting-period mismatch');
  });

  it('does not present current-day metrics as October occupancy when the API period mismatches', async () => {
    const groups = historicalAuthorizedFloors.map((floor) => ({
      floor_id: floor.id,
      floor_name: floor.name,
      summary: {
        duration_weighted: {
          utilization_percent: null,
          coverage_percent: 0,
          areas_with_valid_data: 0,
        },
        valid_sample_counts: {
          utilization_percent: 25,
          occupied_samples: 14,
          valid_samples: 56,
          coverage_percent: 120,
          areas_with_valid_data: 28,
          areas_unknown: 23,
        },
      },
      records: [],
    }));
    postIntelligenceQuestion.mockResolvedValue(historicalUtilizationResponse({
      startDate: '2026-11-23',
      endDate: '2026-11-23',
      periodKind: 'observed_to_date',
      groups,
      summary: {
        selected_areas: 51,
        duration_weighted: {
          utilization_percent: null,
          occupied_seconds: 0,
          available_seconds: 0,
          coverage_percent: 0,
          areas_with_valid_data: 0,
          areas_unknown: 51,
        },
        valid_sample_counts: {
          utilization_percent: 25,
          non_utilization_percent: 75,
          occupied_samples: 14,
          valid_samples: 56,
          coverage_percent: 54.9,
          areas_with_valid_data: 28,
          areas_unknown: 23,
        },
      },
      dataQuality: {
        unassigned_or_unresolved_area_ids: 51,
        stale_areas: 29,
      },
    }));
    render(<IntelligencePage />);

    await sendChatQuestion(
      'What was the whole-building occupancy percentage for October 2026?',
    );

    const response = await screen.findByRole('region', {
      name: 'Historical building occupancy report',
    });
    expect(response).toHaveTextContent(
      "October 2026 historical data was requested, but the API returned today's data (23 November 2026). The October 2026 occupancy percentage cannot be verified.",
    );
    expect(response).toHaveTextContent(
      'Reporting period: 1–31 October 2026',
    );
    expect(response).toHaveTextContent('API reporting period: 23 November 2026');

    const requestedMetrics = response.querySelector(
      '.historical-utilization-metrics',
    );
    expect(within(requestedMetrics).getAllByText('NOT AVAILABLE')).toHaveLength(2);
    expect(within(requestedMetrics).queryByText('25.00%')).not.toBeInTheDocument();

    const diagnostics = within(response).getByRole('region', {
      name: 'Available measurements',
    });
    expect(diagnostics).toHaveTextContent(
      'Available Measurement – 23 November 2026',
    );
    expect(diagnostics).toHaveTextContent(
      'Current-day measurements, not the requested historical result.',
    );
    expect(diagnostics).toHaveTextContent('25%');
    expect(diagnostics).toHaveTextContent('14 / 56');
    expect(diagnostics).toHaveTextContent('54.9%');

    expect(response).toHaveTextContent(
      '51 area mappings are unassigned or inconsistent and were excluded from floor totals; they are unknown, not unoccupied.',
    );
    expect(response).toHaveTextContent(
      'Latest data is stale for 29 areas. Missing time was not treated as unoccupied.',
    );
    expect(response).toHaveTextContent(
      'Floor-level results are not reliable because the source summaries contain inconsistent aggregate values.',
    );
    const floorTable = within(response).getByRole('table', {
      name: 'Historical occupancy by floor',
    });
    expect(floorTable.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(floorTable).toHaveTextContent('N/A');
    expect(floorTable).toHaveTextContent('Data inconsistent');
    expect(within(floorTable).queryByText('25.00%')).not.toBeInTheDocument();
  });

  it('keeps null diagnostics unavailable and renders an empty measurement state', async () => {
    postIntelligenceQuestion.mockResolvedValue(historicalUtilizationResponse({
      startDate: '2026-11-23',
      endDate: '2026-11-23',
      periodKind: 'observed_to_date',
      summary: {
        selected_areas: 51,
        duration_weighted: {
          utilization_percent: null,
          occupied_seconds: 0,
          available_seconds: 0,
          coverage_percent: 0,
          areas_with_valid_data: 0,
        },
        valid_sample_counts: {
          utilization_percent: null,
          occupied_samples: null,
          valid_samples: 0,
          coverage_percent: 0,
          areas_with_valid_data: 0,
          areas_unknown: 51,
        },
      },
      groups: [],
      dataQuality: {},
    }));
    render(<IntelligencePage />);

    await sendChatQuestion(
      'What was the whole-building occupancy percentage for October 2026?',
    );

    const response = await screen.findByRole('region', {
      name: 'Historical building occupancy report',
    });
    const measurements = within(response).getByRole('region', {
      name: 'Available measurements',
    });
    expect(measurements).toHaveTextContent('Available Measurement – 23 November 2026');
    expect(measurements).toHaveTextContent('Unknown');
    expect(measurements).toHaveTextContent('Unavailable');
    expect(measurements).not.toHaveTextContent('25%');
    expect(response).toHaveTextContent('NOT AVAILABLE');
  });

  it('uses the historical renderer for a single explicitly requested past date', async () => {
    postIntelligenceQuestion.mockResolvedValue(historicalUtilizationResponse({
      startDate: '2026-11-23',
      endDate: '2026-11-23',
      periodKind: 'observed_to_date',
      summary: {
        selected_areas: 2,
        duration_weighted: {
          utilization_percent: null,
          occupied_seconds: 0,
          available_seconds: 0,
          coverage_percent: 0,
          areas_with_valid_data: 0,
          areas_unknown: 2,
        },
        valid_sample_counts: {
          utilization_percent: 25,
          non_utilization_percent: 75,
          occupied_samples: 14,
          valid_samples: 56,
          coverage_percent: 50,
          areas_with_valid_data: 1,
          areas_unknown: 1,
        },
      },
      areaIds: [1, 2],
      dataQuality: {},
    }));
    render(<IntelligencePage />);

    await sendChatQuestion(
      'What was the whole-building occupancy percentage for 20 November 2026?',
    );

    const response = await screen.findByRole('region', {
      name: 'Historical building occupancy report',
    });
    expect(response).toHaveTextContent(
      "Historical data for 20 November 2026 was requested, but the API returned today's data (23 November 2026). The requested-period occupancy percentage cannot be verified.",
    );
    expect(response).toHaveTextContent('Reporting period: 20 November 2026');
    expect(response).toHaveTextContent(
      'Available Measurement – 23 November 2026',
    );
    expect(response).toHaveTextContent('25%');
    expect(response).toHaveTextContent('14 / 56');
    expect(response).not.toHaveTextContent('Observed to date · today (default reporting period)');
  });

  it('handles missing historical metrics and empty floor reports without inventing values', async () => {
    postIntelligenceQuestion.mockResolvedValue(historicalUtilizationResponse({
      startDate: null,
      endDate: null,
      floors: [],
      groups: [],
      summary: {},
      dataQuality: {},
      areaIds: [],
      sources: [],
    }));
    render(<IntelligencePage />);

    await sendChatQuestion(historicalWholeBuildingQuestion);

    const response = await screen.findByRole('region', {
      name: 'Historical building occupancy report',
    });
    expect(response).toHaveTextContent('does not include confirmed reporting dates');
    expect(response).toHaveTextContent('Duration-weighted occupancy');
    expect(response).toHaveTextContent('Valid-sample occupancy (not duration-weighted)');
    expect(response).toHaveTextContent('No authorized floor summaries are available in this response.');
    expect(response).not.toHaveTextContent('44.63%');
  });

  it('shows active alarm status and does not invent severity or cause', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'One active source alert is recorded.',
      intent: 'alarms',
      model: { status: 'ready', explanation: '1' },
      report: {
        module: 'alarms',
        title: 'Active alarm report',
        captured_at: '2026-11-02T07:45:00Z',
        summary: { active_alarms: 1 },
        groups: [{
          floor_name: 'Ground Floor',
          records: [{
            name: 'Lobby Driver',
            alert_type: 'Ballast Failure',
            location: 'North/Conf Room',
            status: 'active',
            severity: null,
            acknowledged: false,
            hidden_for_current_user: true,
          }],
        }],
        records: [],
        data_quality: { status: 'partial' },
        sources: [],
        availability: 'partial',
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('Show active alarms');

    expect(await screen.findByRole('heading', { name: '1 active alarm' })).toBeInTheDocument();
    expect(screen.getByText('Lobby Driver', { selector: 'strong' })).toBeVisible();
    expect(screen.getByText('Ballast Failure', { selector: '.focused-alarm-list li span' })).toBeVisible();
    expect(screen.getByText('North/Conf Room', { selector: '.focused-alarm-list li span' })).toBeVisible();
    expect(screen.getByText('Not acknowledged')).toBeVisible();
    expect(screen.getByText('Severity not classified')).toBeInTheDocument();
    expect(screen.getByText('active', { selector: '.focused-alarm-list li span' })).toBeVisible();
    expect(screen.queryByText(/cause/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Local model explanation/)).not.toBeInTheDocument();
    fireEvent.click(await screen.findByText('View detailed report'));
    const alarmTable = await screen.findByRole('table', {
      name: 'Ground Floor alarms records',
    });
    expect(alarmTable).toHaveTextContent('Hidden from your alert list');
    expect(alarmTable).toHaveTextContent('Yes');
  });

  it('renders a greeting as friendly text without report or source sections', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Hello! How can I help you today?',
      intent: 'greeting',
      evidence: [],
      report: null,
    });
    render(<IntelligencePage />);

    await sendChatQuestion('hi');

    expect(await screen.findByText('Hello! How can I help you today?')).toBeInTheDocument();
    expect(screen.queryByText('View detailed report')).not.toBeInTheDocument();
    expect(screen.queryByText(/View sources/)).not.toBeInTheDocument();
    expect(document.querySelector('.report-charts')).not.toBeInTheDocument();
  });

  it.each(structuredReportCases)(
    'renders the $module report in a readable floor-wise table',
    async ({ module, title, record }) => {
      postIntelligenceQuestion.mockResolvedValue({
        answer: 'Verified deterministic answer.',
        intent: module,
        evidence: [],
        model: { status: 'ready', explanation: 'Untrusted model output.' },
        report: {
          module,
          title,
          captured_at: '2026-11-02T07:45:00Z',
          filters: {},
          summary: { records: 1 },
          groups: [{
            floor_id: 24,
            floor_name: '3rd FLoor',
            summary: { records: 1 },
            records: [record],
          }],
          records: [record],
          data_quality: { status: 'partial', note: 'Some readings are unavailable.' },
          sources: [{ source: 'verified_local_source', captured_at: '2026-11-02T07:45:00Z' }],
          availability: 'available',
        },
      });
      render(<IntelligencePage />);

      await openAssistant();
      await screen.findByRole('button', { name: 'How many sensors are available?' });
      fireEvent.change(screen.getByRole('textbox', { name: 'Question' }), {
        target: { value: 'Show current report' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Send question' }));

      const detailedReport = await screen.findByText('View detailed report');
      const reportDetails = detailedReport.closest('details');
      expect(reportDetails).not.toHaveAttribute('open');
      fireEvent.click(detailedReport);
      const reportContent = within(reportDetails);
      expect(await reportContent.findByRole('heading', { name: title })).toBeInTheDocument();
      const table = await reportContent.findByRole('table', {
        name: `3rd FLoor ${module} records`,
      });
      expect(table.closest('.report-table-scroll')).toHaveAttribute('tabindex', '0');
      expect(table).toHaveTextContent(Object.values(record).find((value) => typeof value === 'string'));
      expect(reportContent.getByText('Some readings are unavailable.')).toBeInTheDocument();
      const sources = screen.getByText('View sources (1)');
      expect(sources.closest('details')).not.toHaveAttribute('open');
      fireEvent.click(sources);
      expect(screen.getByText('verified_local_source')).toBeInTheDocument();
      expect(screen.queryByText('Untrusted model output.')).not.toBeInTheDocument();
      expect(screen.queryByText(/raw JSON/i)).not.toBeInTheDocument();
    },
  );

  it('renders a clean processor firmware report without exposing internal evidence', async () => {
    const firmwareResponse = {
      answer: 'Firmware versions for processors are listed below.',
      intent: 'processor_firmware',
      content_type: 'structured_report',
      captured_at: '2026-11-30T09:15:00Z',
      scope: { floors: [{ id: 7, name: 'North' }] },
      evidence: [],
      sources: [{
        source: 'processor table (Processor.sw_version)',
        captured_at: '2026-11-30T09:15:00Z',
      }],
      report: {
        module: 'processor_firmware',
        title: 'Firmware & Software Version — Processors',
        captured_at: '2026-11-30T09:15:00Z',
        filters: {
          authorized_floor_ids: [7],
          authorized_floor_names: ['North'],
          records_retrieved: 2,
          api_source: 'POST /intelligence/chat',
        },
        summary: {
          total_processors: 2,
          claimed_processors: 2,
          claimed_status_available: 2,
          firmware_versions_available: 1,
          processors_missing_firmware_version: 1,
          firmware_version_visible: true,
          records_retrieved: 2,
          firmware_version_distribution: [
            { version: '26.07.40f000', processors: 1 },
          ],
        },
        groups: [{
          floor_id: 7,
          floor_name: 'North',
          summary: { records: 2 },
          records: [
            {
              processor_id: 41,
              server: 'north-processor.local',
              ipv4: '192.168.1.10',
              system: 'AthenaProcessor',
              serial: 'SERIAL-41',
              mac: '00:11:22:33:44:55',
              claimed: 'Claimed',
              status: 'healthy',
              floor_names: ['North'],
              area_names: ['Lobby'],
              firmware_version: '26.07.40f000',
            },
            {
              processor_id: 42,
              server: 'north-processor-2.local',
              ipv4: '192.168.1.11',
              system: 'HWQSProcessor',
              serial: 'SERIAL-42',
              mac: '00:11:22:33:44:66',
              claimed: 'Claimed',
              status: 'unknown',
              floor_names: ['North'],
              area_names: [],
              firmware_version: null,
            },
          ],
        }],
        records: [
          {
            processor_id: 41,
            server: 'north-processor.local',
            ipv4: '192.168.1.10',
            system: 'AthenaProcessor',
            serial: 'SERIAL-41',
            mac: '00:11:22:33:44:55',
            claimed: 'Claimed',
            status: 'healthy',
            floor_names: ['North'],
            area_names: ['Lobby'],
            firmware_version: '26.07.40f000',
          },
          {
            processor_id: 42,
            server: 'north-processor-2.local',
            ipv4: '192.168.1.11',
            system: 'HWQSProcessor',
            serial: 'SERIAL-42',
            mac: '00:11:22:33:44:66',
            claimed: 'Claimed',
            status: 'unknown',
            floor_names: ['North'],
            area_names: [],
            firmware_version: null,
          },
        ],
        data_quality: {
          status: 'partial',
          note: '1 processor does not have a recorded firmware version.',
        },
        sources: [{
          source: 'processor table (Processor.sw_version)',
          captured_at: '2026-11-30T09:15:00Z',
        }],
        availability: 'partial',
      },
    };
    postIntelligenceQuestion.mockResolvedValue(firmwareResponse);
    render(<IntelligencePage />);

    await sendChatQuestion('What is the firmware version of processor?');

    expect(await screen.findByRole('heading', {
      name: 'Firmware & Software Version — Processor',
    })).toBeInTheDocument();
    const summaryCards = screen.getByRole('region', { name: 'Processor firmware summary' });
    expect(within(summaryCards).getByText('Total Processors').closest('article')).toHaveTextContent('2');
    expect(within(summaryCards).getByText('Claimed Processors').closest('article')).toHaveTextContent('2');
    expect(within(summaryCards).getByText('Firmware Version').closest('article')).toHaveTextContent('26.07.40f000');
    expect(within(summaryCards).getByText('System / Model').closest('article')).toHaveTextContent('AthenaProcessor');
    expect(screen.getAllByText('What is the firmware version of processor?')).toHaveLength(1);
    expect(screen.getAllByText('26.07.40f000').length).toBeGreaterThan(0);
    expect(screen.getByText('1 processor does not have a recorded firmware version.', {
      selector: '.processor-firmware-report__notice',
    })).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Processor firmware records' });
    expect(table.closest('[role="region"]')).toHaveAttribute('tabindex', '0');
    expect(table).toHaveTextContent('north-processor.local');
    expect(table).toHaveTextContent('Firmware Version');
    expect(table).toHaveTextContent('healthy');
    expect(table).toHaveTextContent('unknown');
    expect(within(table).queryByRole('columnheader', { name: 'Floor' })).not.toBeInTheDocument();
    expect(within(table).queryByRole('columnheader', { name: 'Area' })).not.toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Status' })).toBeInTheDocument();
    expect(within(table).queryByRole('columnheader', { name: 'MAC Address' })).not.toBeInTheDocument();
    expect(screen.queryByText('Data source (Database)')).not.toBeInTheDocument();
    expect(screen.queryByText('PostgreSQL')).not.toBeInTheDocument();
    expect(screen.queryByText('public.processor')).not.toBeInTheDocument();
    expect(screen.queryByText('sw_version')).not.toBeInTheDocument();
    expect(screen.queryByText(/authorized_floor_ids/)).not.toBeInTheDocument();
    expect(screen.queryByText(/SELECT DISTINCT p\./i)).not.toBeInTheDocument();
    expect(screen.queryByText('processor table (Processor.sw_version)')).not.toBeInTheDocument();
    expect(screen.queryByText('POST /intelligence/chat')).not.toBeInTheDocument();
    expect(screen.queryByText(/View detailed report/)).not.toBeInTheDocument();
    expect(screen.queryByText(/View sources/)).not.toBeInTheDocument();
    expect(firmwareResponse.report.sources[0].source).toBe('processor table (Processor.sw_version)');
    expect(firmwareResponse.report.filters.api_source).toBe('POST /intelligence/chat');
  });

  it('exports the complete processor inventory dataset even when the table is abbreviated', async () => {
    const records = Array.from({ length: 150 }, (_, index) => {
      const isUnmappedMissing = index === 149;
      const floorName = isUnmappedMissing ? null : `Floor ${(index % 3) + 1}`;
      return {
        floor: floorName || 'Not mapped',
        floor_ids: floorName ? [(index % 3) + 1] : [],
        floor_names: floorName ? [floorName] : [],
        processor_id: index + 1,
        processor_name: isUnmappedMissing ? null : `ProcessorModel${index + 1}`,
        ip_address: isUnmappedMissing ? null : `192.168.10.${(index % 254) + 1}`,
        mac_address: isUnmappedMissing ? null : `00:11:22:33:44:${(index % 255).toString(16).padStart(2, '0')}`,
        firmware_version: isUnmappedMissing ? null : '26.07.40f000',
      };
    });
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Processor inventory returned.',
      intent: 'processor_inventory',
      content_type: 'structured_report',
      captured_at: '2026-11-30T09:15:00Z',
      scope: {
        floors: [
          { id: 1, name: 'Floor 1' },
          { id: 2, name: 'Floor 2' },
          { id: 3, name: 'Floor 3' },
        ],
      },
      evidence: [{
        source: 'processor table public.processor',
        api_source: 'POST /intelligence/chat',
      }],
      sources: [{ source: 'processor table public.processor' }],
      report: {
        module: 'processor_inventory',
        title: 'Processor Network & Firmware Inventory',
        captured_at: '2026-11-30T09:15:00Z',
        filters: {
          authorized_floor_ids: [1, 2, 3],
          api_source: 'POST /intelligence/chat',
        },
        summary: {
          total_processors: 150,
          floors_covered: 3,
          complete_processors: 149,
          processors_with_missing_fields: 1,
          firmware_versions_available: 149,
          firmware_coverage_percent: 99,
          processor_details_visible: true,
        },
        groups: [],
        records,
        data_quality: { status: 'partial' },
        sources: [{ source: 'processor table public.processor' }],
        availability: 'partial',
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('Give me all floor MAC ID, processor IP and firmware version.');

    expect(await screen.findByRole('heading', {
      name: 'Processor Network & Firmware Inventory',
    })).toBeInTheDocument();
    const summary = screen.getByRole('region', { name: 'Processor inventory summary' });
    expect(within(summary).getByText('Total Processors').closest('article')).toHaveTextContent('150');
    expect(within(summary).getByText('Floors Covered').closest('article')).toHaveTextContent('3');
    expect(within(summary).getByText('Firmware Coverage').closest('article')).toHaveTextContent('149 / 150 (99%)');
    expect(within(summary).getByText('Data Status').closest('article')).toHaveTextContent('Partial');

    const table = screen.getByRole('table', { name: 'Processor inventory records' });
    expect(within(table).getAllByRole('row')).toHaveLength(101);
    expect(table).toHaveTextContent('ProcessorModel1');
    expect(table).not.toHaveTextContent('ProcessorModel150');
    expect(screen.getByText(/Download CSV includes all 150 records/)).toBeInTheDocument();
    expect(screen.getAllByText('Give me all floor MAC ID, processor IP and firmware version.')).toHaveLength(1);
    expect(screen.queryByText(/processor table public\.processor/i)).not.toBeInTheDocument();
    expect(screen.queryByText('POST /intelligence/chat')).not.toBeInTheDocument();
    expect(screen.queryByText(/View sources/)).not.toBeInTheDocument();
    expect(screen.queryByText(/View detailed report/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
    const [exportedRecords, columns, fileName] = downloadCsv.mock.calls[0];
    expect(exportedRecords).toHaveLength(150);
    expect(exportedRecords[149]).toMatchObject({
      floor: 'Not mapped',
      processor_id: 150,
      ip_address: null,
      mac_address: null,
      firmware_version: null,
    });
    expect(columns.map((column) => column.header)).toEqual([
      'Floor',
      'Processor_ID',
      'Processor_Name',
      'IP_Address',
      'MAC_Address',
      'Firmware_Version',
    ]);
    expect(fileName).toMatch(/^lumyn_processor_inventory_\d{4}-\d{2}-\d{2}\.csv$/);
  });

  it('keeps restricted network fields out of both the table and CSV', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Processor inventory returned.',
      intent: 'processor_inventory',
      content_type: 'structured_report',
      captured_at: '2026-11-30T09:15:00Z',
      scope: { floors: [{ id: 1, name: 'North' }] },
      evidence: [],
      sources: [{ source: 'processor table public.processor' }],
      report: {
        module: 'processor_inventory',
        title: 'Processor Network & Firmware Inventory',
        captured_at: '2026-11-30T09:15:00Z',
        filters: {},
        summary: {
          total_processors: 1,
          floors_covered: 1,
          complete_processors: null,
          processors_with_missing_fields: null,
          firmware_versions_available: null,
          processor_details_visible: false,
        },
        groups: [],
        records: [{
          floor: 'North',
          processor_id: 1,
          processor_name: 'AthenaProcessor',
          server: 'north-processor.local',
          ip_address: '192.168.1.1',
          mac_address: '00:11:22:33:44:55',
          firmware_version: '26.07.40f000',
        }],
        data_quality: { status: 'partial' },
        sources: [],
        availability: 'partial',
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('Download processor inventory CSV.');

    const table = await screen.findByRole('table', { name: 'Processor inventory records' });
    expect(table).toHaveTextContent('Restricted');
    expect(table).not.toHaveTextContent('192.168.1.1');
    expect(table).not.toHaveTextContent('north-processor.local');
    expect(table).not.toHaveTextContent('00:11:22:33:44:55');
    expect(table).not.toHaveTextContent('26.07.40f000');

    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
    expect(downloadCsv.mock.calls[0][0][0]).toMatchObject({
      processor_name: null,
      ip_address: null,
      mac_address: null,
      firmware_version: null,
    });
  });

  it('renders after-hours meeting rooms and exports the complete report dataset', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Two occupied meeting rooms were detected.',
      intent: 'after_hours_meeting_rooms',
      content_type: 'structured_report',
      captured_at: '2026-11-30T19:00:00Z',
      scope: {
        floors: [{ id: 7, name: 'North' }, { id: 8, name: 'South' }],
      },
      evidence: [{ source: 'authorized area occupancy snapshot' }],
      sources: [{ source: 'area_occupancy_stats and occupancy_logs' }],
      report: {
        module: 'after_hours_meeting_rooms',
        title: 'Occupied Meeting Rooms — After Employee Hours',
        captured_at: '2026-11-30T19:00:00Z',
        filters: {},
        summary: {
          occupied_meeting_rooms: 2,
          floors_affected: 2,
          last_updated: '2026-11-30T19:00:00Z',
          employee_hours_configured: true,
          timezone: 'UTC',
          current_local_time: '2026-11-30T19:00:00+00:00',
          working_hours: {
            start: '09:00',
            end: '18:00',
            days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
          },
          state: 'after_hours',
        },
        groups: [],
        records: [
          {
            meeting_room: 'North Meeting Room 1',
            floor_id: 7,
            floor: 'North',
            area: 'Room occupancy',
            occupancy: 'Occupied',
            occupied_since: '2026-11-30T17:00:00Z',
            duration_seconds: 7200,
          },
          {
            meeting_room: 'South Conference Room',
            floor_id: 8,
            floor: 'South',
            area: 'Not available',
            occupancy: 'Occupied',
            occupied_since: null,
            duration_seconds: null,
          },
        ],
        data_quality: { status: 'partial', note: 'One start time is unavailable.' },
        sources: [{ source: 'area_occupancy_stats and occupancy_logs' }],
        availability: 'partial',
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('Show all occupied meeting rooms after employee hours.');

    expect(await screen.findByRole('heading', {
      name: 'Occupied Meeting Rooms — After Employee Hours',
    })).toBeInTheDocument();
    const summary = screen.getByRole('region', {
      name: 'After-hours occupancy summary',
    });
    expect(within(summary).getByText('Occupied Meeting Rooms').closest('article'))
      .toHaveTextContent('2');
    expect(within(summary).getByText('Floors Affected').closest('article'))
      .toHaveTextContent('2');
    const table = screen.getByRole('table', {
      name: 'Occupied meeting room records',
    });
    expect(table).toHaveTextContent('North Meeting Room 1');
    expect(table).toHaveTextContent('South Conference Room');
    expect(table).toHaveTextContent('2h 0m');
    expect(screen.queryByText(/area_occupancy_stats and occupancy_logs/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/View sources/)).not.toBeInTheDocument();
    expect(screen.queryByText(/View detailed report/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
    const [exportedRecords, columns, fileName] = downloadCsv.mock.calls[0];
    expect(exportedRecords).toEqual([
      {
        meeting_room: 'North Meeting Room 1',
        floor: 'North',
        area: 'Room occupancy',
        occupancy: 'Occupied',
        occupied_since: '2026-11-30T17:00:00Z',
        duration: '2h 0m',
      },
      {
        meeting_room: 'South Conference Room',
        floor: 'South',
        area: 'Not available',
        occupancy: 'Occupied',
        occupied_since: 'Not available',
        duration: 'Not available',
      },
    ]);
    expect(columns.map((column) => column.header)).toEqual([
      'Meeting_Room',
      'Floor',
      'Area',
      'Occupancy',
      'Occupied_Since',
      'Duration',
    ]);
    expect(fileName).toMatch(
      /^lumyn_after_hours_meeting_rooms_\d{4}-\d{2}-\d{2}\.csv$/,
    );
  });

  it('renders historical verification coverage and exports all verified rows', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Historical coverage is partial.',
      intent: 'historical_after_hours_meeting_rooms',
      content_type: 'structured_report',
      captured_at: '2026-12-01T12:00:00Z',
      scope: { floors: [{ id: 7, name: 'North' }] },
      report: {
        module: 'after_hours_meeting_rooms',
        title: 'Historical After-Hours Meeting Room Occupancy',
        captured_at: '2026-12-01T12:00:00Z',
        summary: {
          mode: 'historical',
          period_label: '2026-11-23 through 2026-11-29',
          period_by_floor: [{
            floor_id: 7,
            floor: 'North',
            start_date: '2026-11-23',
            end_date: '2026-11-29',
            timezone: 'UTC',
          }],
          verified_meeting_rooms: null,
          verified_meeting_rooms_lower_bound: 2,
          floors_covered: 1,
          total_verified_after_hours_seconds: 5400,
          duration_is_lower_bound: true,
          coverage_status: 'partial',
          last_updated: '2026-12-01T12:00:00Z',
          timezone: 'UTC',
          employee_hours_configured: true,
          working_hours_by_floor: [{
            floor_id: 7,
            floor: 'North',
            timezone: 'UTC',
            override: false,
            working_hours: {
              start: '09:00',
              end: '17:00',
              days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
            },
          }],
        },
        groups: [],
        records: [
          {
            meeting_room: 'North Meeting Room 1',
            floor_id: 7,
            floor: 'North',
            area: 'Room 1',
            after_hours_occupancy: 'Verified occupied',
            verified_duration_seconds: 3600,
            first_verified_at: '2026-11-23T17:00:00+00:00',
            last_verified_at: '2026-11-23T18:00:00+00:00',
            timezone: 'UTC',
            coverage_status: 'verified',
          },
          {
            meeting_room: 'North Conference Room',
            floor_id: 7,
            floor: 'North',
            area: 'Room 2',
            after_hours_occupancy: 'Verified occupied',
            verified_duration_seconds: 1800,
            first_verified_at: '2026-11-24T17:00:00+00:00',
            last_verified_at: '2026-11-24T17:30:00+00:00',
            timezone: 'UTC',
            coverage_status: 'partial',
          },
        ],
        data_quality: {
          status: 'partial',
          note: 'Partial historical coverage: missing intervals are not inferred.',
          floors_without_schedule: ['South'],
          floors_without_room_mapping: [],
        },
        availability: 'partial',
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('Show all occupied meeting rooms after employee hours last week.');

    expect(await screen.findByRole('heading', {
      name: 'Historical After-Hours Meeting Room Occupancy',
    })).toBeInTheDocument();
    expect(screen.getByText('Reporting period: 2026-11-23 through 2026-11-29'))
      .toBeInTheDocument();
    const summary = screen.getByRole('region', {
      name: 'Historical after-hours occupancy summary',
    });
    expect(summary).toHaveTextContent('At least 2');
    expect(summary).toHaveTextContent('At least 1h 30m');
    expect(summary).toHaveTextContent('Partial');
    const table = screen.getByRole('table', {
      name: 'Historical after-hours meeting room records',
    });
    expect(table).toHaveTextContent('North Meeting Room 1');
    expect(table).toHaveTextContent('North Conference Room');
    expect(table).toHaveTextContent('First Verified');
    expect(table).toHaveTextContent('Last Verified');
    expect(screen.getByRole('status')).toHaveTextContent(
      'Partial historical coverage: missing intervals are not inferred.',
    );
    const limitations = screen.getByText('Coverage limitations by floor').closest('details');
    fireEvent.click(screen.getByText('Coverage limitations by floor'));
    expect(within(limitations).getByText('South')).toBeInTheDocument();
    expect(within(limitations).getByText(/working-hour configuration is missing/))
      .toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
    const [exportedRecords, columns, fileName] = downloadCsv.mock.calls[0];
    expect(exportedRecords).toEqual([
      {
        meeting_room: 'North Meeting Room 1',
        floor: 'North',
        area: 'Room 1',
        after_hours_occupancy: 'Verified occupied',
        verified_duration: '1h 0m',
        first_verified: '2026-11-23T17:00:00+00:00',
        last_verified: '2026-11-23T18:00:00+00:00',
        coverage_status: 'verified',
      },
      {
        meeting_room: 'North Conference Room',
        floor: 'North',
        area: 'Room 2',
        after_hours_occupancy: 'Verified occupied',
        verified_duration: '30m',
        first_verified: '2026-11-24T17:00:00+00:00',
        last_verified: '2026-11-24T17:30:00+00:00',
        coverage_status: 'partial',
      },
    ]);
    expect(columns.map((column) => column.header)).toEqual([
      'Meeting_Room',
      'Floor',
      'Area',
      'After_Hours_Occupancy',
      'Verified_Duration',
      'First_Verified',
      'Last_Verified',
      'Coverage_Status',
    ]);
    expect(fileName).toMatch(
      /^lumyn_historical_after_hours_meeting_rooms_\d{4}-\d{2}-\d{2}\.csv$/,
    );
  });

  it('limits historical table rows while retaining the complete CSV dataset', async () => {
    const records = Array.from({ length: 101 }, (_, index) => ({
      meeting_room: `Meeting Room ${index + 1}`,
      floor_id: 7,
      floor: 'North',
      area: `Area ${index + 1}`,
      after_hours_occupancy: 'Verified occupied',
      verified_duration_seconds: 60,
      first_verified_at: '2026-11-23T17:00:00+00:00',
      last_verified_at: '2026-11-23T17:01:00+00:00',
      timezone: 'UTC',
      coverage_status: 'verified',
    }));
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Historical report.',
      intent: 'historical_after_hours_meeting_rooms',
      report: {
        module: 'after_hours_meeting_rooms',
        title: 'Historical After-Hours Meeting Room Occupancy',
        captured_at: '2026-12-01T12:00:00Z',
        summary: {
          mode: 'historical',
          verified_meeting_rooms: 101,
          verified_meeting_rooms_lower_bound: 101,
          floors_covered: 1,
          total_verified_after_hours_seconds: 6060,
          last_updated: '2026-12-01T12:00:00Z',
          timezone: 'UTC',
        },
        groups: [],
        records,
        data_quality: { status: 'available', note: 'Complete coverage.' },
        availability: 'available',
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('Show all meeting rooms after hours last week.');

    const table = await screen.findByRole('table', {
      name: 'Historical after-hours meeting room records',
    });
    expect(table).toHaveTextContent('Meeting Room 100');
    expect(table).not.toHaveTextContent('Meeting Room 101');
    expect(screen.getByRole('status')).toHaveTextContent(
      'Showing the first 100 of 101 rooms. Download CSV includes all 101 records.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
    expect(downloadCsv.mock.calls[0][0]).toHaveLength(101);
    expect(downloadCsv.mock.calls[0][0][100].meeting_room).toBe('Meeting Room 101');
  });

  it('does not present an unconfigured employee-hours threshold as zero occupancy', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Employee working hours are not configured.',
      intent: 'after_hours_meeting_rooms',
      content_type: 'structured_report',
      captured_at: '2026-11-30T19:00:00Z',
      scope: { floors: [{ id: 7, name: 'North' }] },
      evidence: [],
      sources: [{ source: 'authorized area occupancy snapshot' }],
      report: {
        module: 'after_hours_meeting_rooms',
        title: 'Occupied Meeting Rooms — After Employee Hours',
        captured_at: '2026-11-30T19:00:00Z',
        filters: {},
        summary: {
          occupied_meeting_rooms: null,
          floors_affected: null,
          last_updated: '2026-11-30T19:00:00Z',
          employee_hours_configured: false,
          timezone: 'Asia/Kolkata',
          state: 'not_configured',
        },
        groups: [],
        records: [],
        data_quality: {
          status: 'unavailable',
          note: 'Employee working hours are not configured.',
        },
        sources: [],
        availability: 'unavailable',
      },
    });
    render(<IntelligencePage />);

    await sendChatQuestion('Show occupied meeting rooms outside employee hours.');

    const summary = await screen.findByRole('region', {
      name: 'After-hours occupancy summary',
    });
    expect(within(summary).getByText('Occupied Meeting Rooms').closest('article'))
      .toHaveTextContent('Not configured');
    expect(within(summary).getByText('Occupied Meeting Rooms').closest('article'))
      .not.toHaveTextContent('0');
    expect(screen.getByRole('status')).toHaveTextContent(
      'Employee working hours are not configured.',
    );
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeDisabled();
  });

  it('renders charts only from verified report metrics and captured intervals', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Verified energy report.',
      intent: 'energy',
      report: {
        module: 'energy',
        title: 'Energy interval report',
        captured_at: '2026-11-02T07:45:00Z',
        filters: {},
        summary: {},
        groups: [{
          floor_id: 24,
          floor_name: 'North',
          summary: {},
          records: [{
            area_id: 2,
            area_name: 'Conference Room',
            energy_consumption: 90,
            energy_unit: 'Wh',
            bucket_labels: ['08:00', '09:00'],
            bucket_values: [40, 50],
            status: 'online',
          }],
        }],
        records: [],
        data_quality: { status: 'available' },
        sources: [{ source: 'verified_energy_source', captured_at: '2026-11-02T07:45:00Z' }],
        availability: 'available',
      },
    });
    render(<IntelligencePage />);
    await openAssistant();
    await screen.findByRole('button', { name: 'How many sensors are available?' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Question' }), {
      target: { value: 'Show energy intervals' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));

    fireEvent.click(await screen.findByText('View detailed report'));
    expect(await screen.findByRole('group', { name: 'Bar chart: Energy consumption' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Line chart: interval readings' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Pie chart: Status' })).toBeInTheDocument();
    expect(screen.getByText('08:00 – 09:00')).toBeInTheDocument();
    fireEvent.click(screen.getByText('View sources (1)'));
    expect(screen.getByText('verified_energy_source')).toBeInTheDocument();
    expect(screen.queryByText(/bucket_values/)).not.toBeInTheDocument();
  });

  it('renders multiple structured reports when the API returns reports[]', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Combined analytics for yesterday.',
      intent: 'combined_analytics',
      schema_version: 2,
      captured_at: '2026-11-02T07:45:00Z',
      scope: overview.scope,
      evidence: [],
      reports: [
        {
          module: 'occupancy',
          title: 'Occupancy report',
          captured_at: '2026-11-02T07:45:00Z',
          filters: { reporting_period: { label: 'yesterday' } },
          summary: { areas_occupied_in_period: 2 },
          groups: [{
            floor_id: 7,
            floor_name: 'North',
            summary: {},
            records: [{
              area_id: 14,
              area_name: 'Conf Room',
              occupied_seconds: 3600,
              total_seconds: 7200,
              status: 'occupied_in_period',
            }],
          }],
          records: [],
          data_quality: { status: 'available', note: 'Historical occupancy uses occupancy_logs.' },
          sources: [{ source: 'occupancy_logs', captured_at: '2026-11-02T07:45:00Z' }],
          availability: 'available',
        },
        {
          module: 'energy',
          title: 'Energy report',
          captured_at: '2026-11-02T07:45:00Z',
          filters: { reporting_period: { label: 'yesterday' } },
          summary: { period_consumption: 900, energy_unit: 'Wh' },
          groups: [{
            floor_id: 7,
            floor_name: 'North',
            summary: { energy_consumption: 900 },
            records: [{
              area_id: 14,
              area_name: 'Conf Room',
              energy_consumption: 900,
              energy_unit: 'Wh',
            }],
          }],
          records: [],
          data_quality: { status: 'available' },
          sources: [{ source: 'dashboard.energy_consumption', captured_at: '2026-11-02T07:45:00Z' }],
          availability: 'available',
        },
      ],
    });
    render(<IntelligencePage />);
    await openAssistant();
    await screen.findByRole('button', { name: 'How many sensors are available?' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Question' }), {
      target: { value: 'Occupancy and energy yesterday' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));

    expect(await screen.findByText('Combined analytics for yesterday.')).toBeInTheDocument();
    fireEvent.click(screen.getByText('View detailed report'));
    expect(await screen.findByRole('heading', { name: 'Occupancy report' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Energy report' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Bar chart: Energy consumption' })).toBeInTheDocument();
  });

  it('renders dashboard energy values with distinct power and accumulated-energy units', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'The highest-consuming area is WS_1.',
      intent: 'energy',
      report: {
        module: 'energy',
        title: 'Energy report',
        captured_at: '2026-11-02T07:45:00Z',
        filters: {
          reporting_period: { label: 'today (Energy Dashboard default)' },
        },
        summary: {
          period_consumption: 480,
          energy_unit: 'Wh',
          energy_savings: 80,
          energy_savings_unit: 'Wh',
          energy_savings_available: true,
          savings_percentage: null,
          current_power_w: 80,
        },
        groups: [{
          floor_id: 24,
          floor_name: '3rd Floor',
          summary: {
            records: 1,
            energy_consumption: 480,
            energy_unit: 'Wh',
            energy_savings: 80,
            energy_savings_unit: 'Wh',
            current_power_w: 80,
          },
          records: [{
            area_id: 41,
            area_name: 'WS_1',
            current_power_w: 80,
            energy_consumption: 480,
            energy_unit: 'Wh',
            energy_savings: 80,
            energy_savings_unit: 'Wh',
            freshness: 'fresh',
            observed_at: '2026-11-02T07:45:00Z',
            bucket_labels: ['07:00', '07:15'],
            bucket_values: [200, 280],
          }],
        }],
        records: [],
        data_quality: { status: 'available', note: 'Dashboard chart data.' },
        sources: [{ source: 'dashboard.energy_consumption' }],
        availability: 'available',
      },
    });
    render(<IntelligencePage />);

    await openAssistant();
    await screen.findByRole('button', { name: 'How many sensors are available?' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Question' }), {
      target: { value: 'Which workstation consumes more energy?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));

    fireEvent.click(await screen.findByText('View detailed report'));
    expect(await screen.findAllByText('480 Wh')).toHaveLength(2);
    expect(await screen.findAllByText('80 Wh')).toHaveLength(2);
    expect(screen.getByText('Reporting period: today (Energy Dashboard default)')).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: '3rd Floor energy records' });
    expect(table).toHaveTextContent('80 W');
    expect(table).toHaveTextContent('480 Wh');
    expect(table).toHaveTextContent('07:00: 200 Wh');
    expect(table).toHaveTextContent('07:15: 280 Wh');
    expect(table.querySelectorAll('th')).toHaveLength(7);
    expect(table).not.toHaveTextContent('Bucket Labels');
    expect(screen.getByText('View 2')).toBeInTheDocument();
  });

  it('shows an explicit unavailable state for alerts without lifecycle data', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'Separate notification lifecycle records are not available.',
      intent: 'alerts',
      report: {
        module: 'alerts',
        title: 'Alerts and notifications report',
        captured_at: '2026-11-02T07:45:00Z',
        filters: {},
        summary: { active: null, acknowledged: null, resolved: null },
        groups: [],
        records: [],
        data_quality: {
          status: 'unavailable',
          note: 'No separate notification lifecycle records are available.',
        },
        sources: [{ source: 'notification_lifecycle' }],
        availability: 'unavailable',
      },
    });
    render(<IntelligencePage />);

    await openAssistant();
    await screen.findByRole('button', { name: 'How many sensors are available?' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Question' }), {
      target: { value: 'Are notifications acknowledged?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));

    fireEvent.click(await screen.findByText('View detailed report'));
    expect(await screen.findByText('This report is unavailable from the current data sources.')).toBeInTheDocument();
    expect(screen.getByText(/No separate notification lifecycle records are available/)).toBeInTheDocument();
  });

  it('shows authorization errors instead of fabricating data', async () => {
    getIntelligenceOverview.mockRejectedValue(new Error('Floor access denied.'));
    render(<IntelligencePage />);

    await waitFor(() => expect(getIntelligenceOverview).toHaveBeenCalled());
    expect(await screen.findAllByText('Floor access denied.')).not.toHaveLength(0);
    expect(screen.queryByText('0 W')).not.toBeInTheDocument();
  });

  it('hides write controls from roles that are not Admin or Superadmin', async () => {
    render(<IntelligencePage />);

    expect(await screen.findByText(/Snapshot captured/)).toBeInTheDocument();
    await openLocalDocuments();
    expect(screen.queryByLabelText('Add local document')).not.toBeInTheDocument();
    expect(screen.getByText('Document upload is limited to Admin and Superadmin.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Alarms/i }));
    expect(screen.getByText(/Write actions are limited to Admin and Superadmin/)).toBeInTheDocument();
  });

  it('lets Admin and Superadmin add local documents and resolve driver errors', async () => {
    getIntelligenceOverview.mockResolvedValue({
      ...overview,
      permissions: { write: true },
      alarms: {
        active_source_alert_count: 1,
        items: [{
          source: 'drivers',
          device_id: 9,
          name: 'Lobby driver',
          reported_at: '2026-10-30T05:00:00Z',
        }],
        acknowledgement_lifecycle_available: false,
      },
    });
    uploadLocalDocument.mockResolvedValue({ title: 'energy-policy' });
    resolveDriverError.mockResolvedValue({ resolved: true, driver_id: 9 });
    render(<IntelligencePage />);

    expect(await screen.findByText(/Snapshot captured/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Alarms/i }));
    fireEvent.click(await screen.findByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(resolveDriverError).toHaveBeenCalledWith(9));

    await openAssistant();
    fireEvent.click(screen.getByText('Admin write actions'));
    fireEvent.click(screen.getByRole('button', { name: 'Add local document' }));
    await openLocalDocuments();
    expect(screen.getByRole('textbox', { name: 'Search documents' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Search local files' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add document' }));
    fireEvent.change(screen.getByLabelText('Add local document', { hidden: true }), {
      target: { files: [new File(['local energy policy'], 'energy-policy.txt', { type: 'text/plain' })] },
    });

    expect(await screen.findByText('Indexed energy-policy on this workstation.')).toBeInTheDocument();
    expect(uploadLocalDocument).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'energy-policy.txt' }),
    );
    expect(listLocalDocuments).toHaveBeenCalled();
  });

  it('starts a new chat from the composer without submitting another question', async () => {
    postIntelligenceQuestion.mockResolvedValue({
      answer: 'A new local answer.',
      evidence: [],
    });
    render(<IntelligencePage />);

    await openAssistant();
    await screen.findByRole('button', { name: 'How many sensors are available?' });
    expect(screen.queryByText('Recent conversations')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /conversation history/i })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Question' }), {
      target: { value: 'Check the current state' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
    expect(await screen.findByText('A new local answer.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Start a new chat' }));

    expect(screen.queryByText('A new local answer.')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Question' })).toHaveValue('');
    expect(postIntelligenceQuestion).toHaveBeenCalledTimes(1);
    expect(listLocalDocuments).toHaveBeenCalled();
  });
});
