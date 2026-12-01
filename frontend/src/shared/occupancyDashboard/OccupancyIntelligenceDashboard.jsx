import { Fragment, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Building2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Gauge,
  Layers,
  Search,
} from 'lucide-react';
import { adaptOccupancyDashboardResponse } from './occupancyDashboardAdapter';
import './occupancyDashboard.css';

const STATUS_LABELS = {
  occupied: 'Occupied',
  unoccupied: 'Unoccupied',
  no_reading: 'No Reading',
  offline: 'Offline',
  stale: 'Stale',
  unknown: 'Unknown',
};

const HIERARCHY_WARNING = 'Verified occupancy totals are currently unavailable because the live LEAP hierarchy does not completely map to authorized leaf areas.';

function displayCount(value) {
  return value === null || value === undefined
    ? '—'
    : new Intl.NumberFormat().format(value);
}

function displayTimestamp(value) {
  if (typeof value !== 'string' || !value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
      timeZone: 'UTC',
      timeZoneName: 'short',
    }).format(date);
}

function displayReportDate(value) {
  if (typeof value !== 'string' || !value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, {
      dateStyle: 'long',
      timeZone: 'UTC',
    }).format(date);
}

function displayStatus(value) {
  return String(value || 'unknown')
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function getPathGroups(area) {
  if (!area.path) return [];
  const parts = area.path.split('>').map((part) => part.trim()).filter(Boolean);
  if (parts.length && parts[parts.length - 1].toLowerCase() === area.areaName?.toLowerCase()) {
    parts.pop();
  }
  return parts;
}

function buildAreaTree(records) {
  const roots = [];
  records.forEach((area) => {
    let siblings = roots;
    let parentNode = null;
    getPathGroups(area).forEach((name) => {
      let node = siblings.find((item) => item.name === name);
      if (!node) {
        node = { name, children: [], areas: [] };
        siblings.push(node);
      }
      parentNode = node;
      siblings = node.children;
    });
    if (!parentNode) {
      let direct = roots.find((item) => item.name === 'Area records');
      if (!direct) {
        direct = { name: 'Area records', children: [], areas: [] };
        roots.push(direct);
      }
      direct.areas.push(area);
    } else {
      parentNode.areas.push(area);
    }
  });
  return roots;
}

function AreaRecord({ area, floorName }) {
  const statusLabel = STATUS_LABELS[area.status] || 'Unknown';
  const rawStatusLabel = area.rawStatus && !STATUS_LABELS[area.rawStatus.toLowerCase().replace(/[\s-]+/g, '_')]
    ? ` (${area.rawStatus})`
    : '';
  const processorStatus = area.processorReachable === true
    ? 'Reachable'
    : area.processorReachable === false
      ? 'Unreachable'
      : 'Unknown';

  return (
    <div className="oi-area-record">
      <span className="oi-area-record__name">{area.areaName || `Area ${area.areaId}`}</span>
      <span>{String(area.areaId)}</span>
      <span>{area.areaCode || '—'}</span>
      <span>{area.floorName || floorName}</span>
      <span className={`oi-status oi-status--${area.status}`}>
        {statusLabel}{rawStatusLabel}
      </span>
      <span>{displayTimestamp(area.observedAt)}</span>
      <span>{displayStatus(area.freshness)}</span>
      <span className={`oi-reachability oi-reachability--${area.processorReachable === true ? 'yes' : area.processorReachable === false ? 'no' : 'unknown'}`}>
        {processorStatus}
      </span>
    </div>
  );
}

function AreaTreeNodes({ nodes, floorName }) {
  return nodes.map((node) => (
    <section className="oi-tree-group" key={node.name}>
      <h4>{node.name}</h4>
      {node.children.length > 0 && (
        <div className="oi-tree-children">
          <AreaTreeNodes nodes={node.children} floorName={floorName} />
        </div>
      )}
      {node.areas.length > 0 && (
        <div className="oi-area-record-list">
          {node.areas.map((area) => (
            <AreaRecord key={String(area.areaId)} area={area} floorName={floorName} />
          ))}
        </div>
      )}
    </section>
  ));
}

function FloorAreaDetails({ floor }) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const filteredRecords = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return floor.records.filter((area) => {
      const matchesQuery = !normalizedQuery
        || [area.areaName, area.areaCode, String(area.areaId)]
          .some((value) => String(value || '').toLowerCase().includes(normalizedQuery));
      return matchesQuery && (statusFilter === 'all' || area.status === statusFilter);
    });
  }, [floor.records, query, statusFilter]);
  const tree = useMemo(() => buildAreaTree(filteredRecords), [filteredRecords]);

  return (
    <div className="oi-floor-details">
      <div className="oi-area-filters">
        <label className="oi-search">
          <Search size={14} aria-hidden="true" />
          <span className="oi-visually-hidden">Search area name, code, or ID</span>
          <input
            type="search"
            aria-label="Search area name, code, or ID"
            placeholder="Search areas"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <label className="oi-status-filter">
          <span className="oi-visually-hidden">Filter areas by occupancy status</span>
          <select
            aria-label="Filter areas by occupancy status"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
          >
            <option value="all">All statuses</option>
            {Object.entries(STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="oi-area-record-header" aria-hidden="true">
        <span>Area</span><span>Area ID</span><span>Area code</span><span>Floor</span>
        <span>Status</span><span>Last observed</span><span>Freshness</span><span>Processor</span>
      </div>
      {filteredRecords.length ? (
        <div className="oi-area-tree" aria-label={`${floor.name} area hierarchy`}>
          <AreaTreeNodes nodes={tree} floorName={floor.name} />
        </div>
      ) : (
        <p className="oi-empty-copy">
          {floor.records.length
            ? 'No area records match these filters.'
            : 'No individual area records were returned for this floor.'}
        </p>
      )}
    </div>
  );
}

function FloorTable({ floors }) {
  const [expandedFloorIds, setExpandedFloorIds] = useState(() => new Set());

  const toggleFloor = (floorId) => {
    setExpandedFloorIds((previous) => {
      const next = new Set(previous);
      if (next.has(String(floorId))) next.delete(String(floorId));
      else next.add(String(floorId));
      return next;
    });
  };

  return (
    <div className="oi-table-scroll">
      <table className="oi-floor-table" aria-label="Floor-wise occupancy records">
        <thead>
          <tr>
            <th scope="col">Floor</th>
            <th scope="col">Occupied</th>
            <th scope="col">Unoccupied</th>
            <th scope="col">No Reading</th>
            <th scope="col">Total Records</th>
          </tr>
        </thead>
        <tbody>
          {floors.map((floor) => {
            const expanded = expandedFloorIds.has(String(floor.id));
            const buttonId = `oi-floor-toggle-${String(floor.id).replace(/[^a-zA-Z0-9_-]/g, '-')}`;
            const detailsId = `${buttonId}-details`;
            return (
              <Fragment key={String(floor.id)}>
                <tr>
                  <th scope="row">
                    <button
                      type="button"
                      className="oi-floor-toggle"
                      id={buttonId}
                      aria-expanded={expanded}
                      aria-controls={detailsId}
                      onClick={() => toggleFloor(floor.id)}
                    >
                      {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      {floor.name}
                    </button>
                  </th>
                  <td>{displayCount(floor.occupied)}</td>
                  <td>{displayCount(floor.unoccupied)}</td>
                  <td>{displayCount(floor.noReading)}</td>
                  <td>{displayCount(floor.totalRecords)}</td>
                </tr>
                {expanded && (
                  <tr className="oi-floor-detail-row" id={detailsId}>
                    <td colSpan={5}><FloorAreaDetails floor={floor} /></td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function DashboardLoading() {
  return (
    <section className="oi-loading" role="status" aria-label="Loading occupancy report">
      <span className="oi-visually-hidden">Loading occupancy report…</span>
      <div className="oi-loading-header" />
      <div className="oi-loading-cards">
        {[0, 1, 2, 3].map((item) => <div className="oi-skeleton-card" key={item} />)}
      </div>
      <div className="oi-skeleton-panel" />
      <div className="oi-skeleton-panel oi-skeleton-panel--chart" />
    </section>
  );
}

export function OccupancyIntelligenceDashboard({ response, loading = false }) {
  if (loading) return <DashboardLoading />;
  if (!response) {
    return (
      <section className="oi-empty-state" role="status">
        <h2>Occupancy report unavailable</h2>
        <p>No occupancy response was returned. Refresh to try again.</p>
      </section>
    );
  }

  const dashboard = adaptOccupancyDashboardResponse(response);
  const chartData = dashboard.floors
    .filter((floor) => floor.totalRecords > 0)
    .map((floor) => ({
      floorName: floor.name,
      occupied: floor.occupied,
      unoccupied: floor.unoccupied,
      noReading: floor.noReading,
    }));
  const chartAvailable = dashboard.hasRecordList
    && dashboard.records.length > 0
    && chartData.length > 0;
  const qualityLabel = displayStatus(dashboard.quality.status);
  const statusBadgeLabel = dashboard.quality.incomplete ? 'Data quality issue' : qualityLabel;
  const sourceLabel = dashboard.source?.toLowerCase().includes('leap')
    ? 'Live LEAP occupancy report'
    : dashboard.source || 'Occupancy report';
  const additionalStatuses = dashboard.statuses
    ? ['offline', 'stale', 'unknown']
      .filter((status) => dashboard.statuses[status] > 0)
      .map((status) => `${displayCount(dashboard.statuses[status])} ${STATUS_LABELS[status].toLowerCase()}`)
    : [];
  const hasQualityWarning = dashboard.quality.incomplete;
  const hasHierarchyWarning = dashboard.quality.status === 'insufficient_hierarchy'
    || (dashboard.quality.issues.unmappedTreeLeaves ?? 0) > 0
    || (dashboard.quality.issues.unknownAreaIds ?? 0) > 0;

  return (
    <section className="oi-dashboard" aria-label="Occupancy Intelligence Dashboard">
      <header className="oi-header">
        <div className="oi-title-row">
          <h1><Layers size={19} aria-hidden="true" /> Lumyn – Occupancy Intelligence Dashboard</h1>
          <span className="oi-captured-at">Captured at: {displayTimestamp(dashboard.capturedAt)}</span>
        </div>
        <div className="oi-org-card">
          <div>
            <strong>{dashboard.organizationName || 'Organization unavailable'}</strong>
            <span title={dashboard.source || undefined}>
              {sourceLabel} · {displayReportDate(dashboard.capturedAt)}
            </span>
          </div>
          <span className={`oi-quality-badge${hasQualityWarning ? ' is-warning' : ''}`}>
            {statusBadgeLabel}
          </span>
        </div>
      </header>

      <section className="oi-summary-grid" aria-label="Observed area records">
        {[
          {
            label: 'Total area records',
            value: dashboard.totalRecords,
            detail: dashboard.scopeAreaCount === null || dashboard.scopeAreaCount === undefined
              ? 'Returned individual area records'
              : `${displayCount(dashboard.scopeAreaCount)} areas in scope`,
            tone: 'records',
            Icon: Layers,
          },
          {
            label: 'Occupied',
            value: dashboard.statuses?.occupied ?? null,
            detail: 'Observed records',
            tone: 'occupied',
            Icon: Building2,
          },
          {
            label: 'Unoccupied',
            value: dashboard.statuses?.unoccupied ?? null,
            detail: 'Observed records',
            tone: 'unoccupied',
            Icon: Building2,
          },
          {
            label: 'No reading',
            value: dashboard.statuses?.noReading ?? null,
            detail: 'Observed records',
            tone: 'no-reading',
            Icon: CircleHelp,
          },
        ].map((card) => {
          const Icon = card.Icon;
          return (
            <article className={`oi-summary-card oi-summary-card--${card.tone}`} key={card.label}>
              <span className="oi-summary-icon"><Icon size={24} aria-hidden="true" /></span>
              <span className="oi-summary-copy">
                <span>{card.label}</span>
                <strong>{displayCount(card.value)}</strong>
                <small>{card.value === null ? 'Not available in this response' : card.detail}</small>
              </span>
            </article>
          );
        })}
      </section>

      <p className="oi-integrity-note">
        <span aria-hidden="true">i</span>
        These are counts of returned records, not verified occupancy totals or percentages.
      </p>

      <section className="oi-panel" aria-labelledby="oi-floor-heading">
        <div className="oi-panel-heading">
          <div>
            <h2 id="oi-floor-heading"><Building2 size={17} aria-hidden="true" /> Floor-wise occupancy</h2>
            <p>Select a floor to inspect its returned area records.</p>
          </div>
        </div>
        {dashboard.floors.length ? (
          <FloorTable floors={dashboard.floors} />
        ) : (
          <p className="oi-empty-copy">No floors were returned in the authorized scope.</p>
        )}
        {dashboard.quality.unassignedRecordCount > 0 && (
          <p className="oi-table-note">
            {displayCount(dashboard.quality.unassignedRecordCount)} returned area records have no matching floor assignment and are not grouped above.
          </p>
        )}
        {dashboard.floors.length > 0 && (
          <p className="oi-floor-ids">
            Floor IDs: {dashboard.floors.map((floor) => `${floor.id} (${floor.name})`).join(' · ')}.
          </p>
        )}
      </section>

      <section className="oi-panel" aria-labelledby="oi-chart-heading">
        <div className="oi-panel-heading">
          <div>
            <h2 id="oi-chart-heading"><Gauge size={17} aria-hidden="true" /> Observed status distribution</h2>
            <p>Returned LEAP area records grouped by floor and status. Not verified aggregate occupancy.</p>
          </div>
        </div>
        {chartAvailable ? (
          <div
            className="oi-chart"
            role="img"
            aria-label={`Grouped floor comparison chart for ${chartData.length} floors with returned area records`}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 12, bottom: 8, left: -12 }}>
                <CartesianGrid stroke="#e5e7eb" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="floorName" tick={{ fontSize: 11 }} interval={0} />
                <YAxis allowDecimals={false} width={34} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="occupied" name="Occupied" fill="#21834a" maxBarSize={28} />
                <Bar dataKey="unoccupied" name="Unoccupied" fill="#4386d1" maxBarSize={28} />
                <Bar dataKey="noReading" name="No Reading" fill="#e58a32" maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="oi-chart-unavailable" role="status">
            {dashboard.hasRecordList
              ? 'Floor comparison is unavailable because no identified area records map to the returned floors.'
              : 'Floor comparison is unavailable because no area-level evidence records were returned.'}
          </div>
        )}
        {additionalStatuses.length > 0 && (
          <p className="oi-table-note">
            Additional returned statuses not included in the three-series chart: {additionalStatuses.join(' · ')}.
          </p>
        )}
        {dashboard.floors.some((floor) => floor.totalRecords === 0) && (
          <p className="oi-table-note">
            Floors without returned area records remain visible in the table but are omitted from the chart.
          </p>
        )}
      </section>

      <section className="oi-panel oi-quality-panel" aria-labelledby="oi-quality-heading">
        <div className="oi-panel-heading">
          <div>
            <h2 id="oi-quality-heading"><Layers size={17} aria-hidden="true" /> Data quality</h2>
          </div>
          <span className={`oi-quality-badge${hasQualityWarning ? ' is-warning' : ''}`}>
            {qualityLabel}
          </span>
        </div>
        <dl className="oi-quality-list">
          <div><dt>Unmapped hierarchy leaves</dt><dd>{displayCount(dashboard.quality.issues.unmappedTreeLeaves)}</dd></div>
          <div><dt>Unknown area IDs</dt><dd>{displayCount(dashboard.quality.issues.unknownAreaIds)}</dd></div>
          <div><dt>Unassigned areas</dt><dd>{displayCount(dashboard.quality.unassignedAreas)}</dd></div>
          <div><dt>Active unassigned areas</dt><dd>{displayCount(dashboard.quality.activeUnassignedAreas)}</dd></div>
          {dashboard.quality.excludedRecords > 0 && (
            <div><dt>Records excluded from area counts</dt><dd>{displayCount(dashboard.quality.excludedRecords)}</dd></div>
          )}
          {dashboard.quality.duplicateRecords > 0 && (
            <div><dt>Duplicate area IDs excluded</dt><dd>{displayCount(dashboard.quality.duplicateRecords)}</dd></div>
          )}
        </dl>
        {hasHierarchyWarning && (
          <p className="oi-critical-warning" role="alert">
            <AlertTriangle size={15} aria-hidden="true" />
            <strong>Verified occupancy unavailable</strong>
            <span>{HIERARCHY_WARNING}</span>
          </p>
        )}
        {dashboard.answer && <p className="oi-response-note">{dashboard.answer}</p>}
        {dashboard.quality.note && <p className="oi-response-note">{dashboard.quality.note}</p>}
        {dashboard.quality.unassignedNote && <p className="oi-response-note">{dashboard.quality.unassignedNote}</p>}
      </section>
    </section>
  );
}

export default OccupancyIntelligenceDashboard;
