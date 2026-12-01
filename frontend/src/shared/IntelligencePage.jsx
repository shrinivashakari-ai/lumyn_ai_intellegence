import AddIcon from '@mui/icons-material/Add';
import {
    AlertTriangle, Building2, Check, Cpu, Download, Gauge, Layers,
    FileText, PanelLeftClose, PanelLeftOpen, RefreshCw, Send,
    Sparkles, Trash2, Waves, Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { UseAuth } from './auth/useAuthCore';
import * as defaultIntelligenceApi from './intelligenceApi';
import { downloadCsv } from './utils/csvExport';
import UnifiedMessageRenderer from './UnifiedMessageRenderer';
import OccupancyIntelligenceDashboard from './occupancyDashboard/OccupancyIntelligenceDashboard';
import './intelligenceWorkspace.css';

const sections = [
  { id: 'overview', label: 'Dashboard', icon: Gauge },
  { id: 'floors', label: 'Sites & Floors', icon: Layers },
  { id: 'occupancy', label: 'Occupancy', icon: Building2 },
  { id: 'energy', label: 'Energy', icon: Zap },
  { id: 'devices', label: 'Devices', icon: Cpu },
  { id: 'alarms', label: 'Alarms', icon: AlertTriangle },
  { id: 'shades', label: 'Shades', icon: Waves },
];

const PROCESSOR_INVENTORY_CSV_COLUMNS = [
  { header: 'Floor', key: 'floor' },
  { header: 'Processor_ID', key: 'processor_id' },
  { header: 'Processor_Name', key: 'processor_name' },
  { header: 'IP_Address', key: 'ip_address' },
  { header: 'MAC_Address', key: 'mac_address' },
  { header: 'Firmware_Version', key: 'firmware_version' },
];
const AFTER_HOURS_ROOM_CSV_COLUMNS = [
  { header: 'Meeting_Room', key: 'meeting_room' },
  { header: 'Floor', key: 'floor' },
  { header: 'Area', key: 'area' },
  { header: 'Occupancy', key: 'occupancy' },
  { header: 'Occupied_Since', key: 'occupied_since' },
  { header: 'Duration', key: 'duration' },
];
const HISTORICAL_AFTER_HOURS_ROOM_CSV_COLUMNS = [
  { header: 'Meeting_Room', key: 'meeting_room' },
  { header: 'Floor', key: 'floor' },
  { header: 'Area', key: 'area' },
  { header: 'After_Hours_Occupancy', key: 'after_hours_occupancy' },
  { header: 'Verified_Duration', key: 'verified_duration' },
  { header: 'First_Verified', key: 'first_verified' },
  { header: 'Last_Verified', key: 'last_verified' },
  { header: 'Coverage_Status', key: 'coverage_status' },
];
const MAX_VISIBLE_PROCESSOR_INVENTORY_ROWS = 100;
const MAX_VISIBLE_HISTORICAL_AFTER_HOURS_ROWS = 100;

const number = (value) => (
  value === null || value === undefined || Number.isNaN(value) ? '—' : new Intl.NumberFormat().format(value)
);

function matchesMedia(query) {
  return typeof window !== 'undefined' && window.matchMedia?.(query).matches === true;
}

function isNearChatBottom(element, threshold = 96) {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= threshold;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isStructuredReport(value) {
  return isRecord(value)
    && typeof value.module === 'string'
    && typeof value.title === 'string'
    && Array.isArray(value.groups);
}

function normalizeChatResponse(message = {}) {
  let serializedResponse = null;
  const rawContent = typeof message.content === 'string' ? message.content : '';
  if (rawContent.trimStart().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawContent);
      if (isRecord(parsed)) serializedResponse = parsed;
    } catch {
      serializedResponse = null;
    }
  }

  const embeddedReport = serializedResponse?.report
    ?? serializedResponse?.structured_data
    ?? (isStructuredReport(serializedResponse) ? serializedResponse : null);
  const reportCandidate = message.report
    ?? message.structured_data
    ?? embeddedReport;
  const report = isStructuredReport(reportCandidate) ? reportCandidate : null;
  const hasSerializedReportEnvelope = Boolean(
    serializedResponse
    && report
    && (
      serializedResponse === report
      || serializedResponse.report === report
      || serializedResponse.structured_data === report
    ),
  );
  const answer = typeof message.answer === 'string'
    ? message.answer
    : typeof serializedResponse?.answer === 'string'
      ? serializedResponse.answer
      : hasSerializedReportEnvelope
        ? ''
        : rawContent;
  const evidence = Array.isArray(message.evidence)
    ? message.evidence
    : Array.isArray(serializedResponse?.evidence)
      ? serializedResponse.evidence
      : [];
  const sources = Array.isArray(message.sources)
    ? message.sources
    : Array.isArray(report?.sources)
      ? report.sources
      : [];

  const reports = Array.isArray(message.reports)
    ? message.reports
    : Array.isArray(serializedResponse?.reports)
      ? serializedResponse.reports
      : null;

  return {
    ...serializedResponse,
    ...message,
    answer,
    report,
    reports,
    intent: message.intent ?? message.module ?? serializedResponse?.intent ?? serializedResponse?.module,
    evidence,
    sources,
    schema_version: message.schema_version ?? serializedResponse?.schema_version ?? 1,
    content_type: message.content_type
      ?? serializedResponse?.content_type
      ?? (report ? 'structured_report' : 'plain_text'),
  };
}

const sumKeys = (record, keys) => keys.reduce((total, key) => total + (Number(record?.[key]) || 0), 0);

const reportLabels = {
  area_name: 'Area',
  area_categories: 'Area category',
  area_code: 'Area code',
  area_id: 'Area ID',
  bucket_values: 'Consumption by interval',
  communication_status: 'Communication',
  comparison_energy_consumption_wh: 'Previous-period energy',
  comparison_period_consumption_wh: 'Comparison-period energy',
  current_power_w: 'Latest reported power',
  fresh_current_power_w: 'Fresh power subtotal',
  stale_current_power_w: 'Stale last-known power subtotal',
  fresh_area_power_readings: 'Fresh area power readings',
  stale_area_power_readings: 'Stale area power readings',
  areas_without_power_reading: 'Areas without a saved power reading',
  data_source: 'Data source',
  device_class: 'Device class',
  device_type: 'Device type',
  energy_consumption: 'Energy consumption',
  energy_change_percent: 'Energy change',
  energy_change_wh: 'Energy change',
  energy_savings: 'Energy savings',
  energy_savings_available: 'Energy savings data',
  energy_savings_unit: 'Savings unit',
  energy_unit: 'Energy unit',
  floor_name: 'Floor',
  freshness: 'Freshness',
  hidden_for_current_user: 'Hidden from your alert list',
  interval_energy_wh: 'Interval energy',
  last_communication: 'Last communication',
  last_reported: 'Last reported',
  month_to_date_data_available: 'Month-to-date data',
  month_to_date_kwh: 'Month-to-date energy',
  month_to_date_period_end: 'Period end',
  month_to_date_period_start: 'Period start',
  meter_id_available: 'Meter ID available',
  meter_source: 'Meter source',
  name: 'Name',
  observed_at: 'Last updated',
  position_percent: 'Position',
  period_consumption_wh: 'Reporting-period energy',
  period_consumption: 'Reporting-period consumption',
  reporting_period: 'Reporting period',
  rank: 'Rank',
  savings_percentage: 'Savings percentage',
  savings_percentage_available: 'Savings percentage available',
  unmapped_meter_count: 'Unmapped meters',
  severity: 'Severity',
  status: 'Status',
  status_at_period_end: 'Status at period end',
  occupied_seconds: 'Occupied time (s)',
  total_seconds: 'Total tracked time (s)',
  areas_occupied_in_period: 'Areas occupied in period',
  areas_unoccupied_in_period: 'Areas unoccupied in period',
  areas_without_logs: 'Areas without log coverage',
  total_energy_wh: 'Total energy',
};

const reportLabel = (key) => reportLabels[key] || key
  .replaceAll('_', ' ')
  .replace(/\b\w/g, (letter) => letter.toUpperCase());

function reportValue(key, value) {
  if (value === null || value === undefined || value === '') return 'Unavailable';
  if (key === 'hidden_for_current_user') return value ? 'Yes' : 'No';
  if (typeof value === 'boolean') return value ? 'Available' : 'Unavailable';
  if (typeof value === 'number') {
    const formatted = number(value);
    if (key.endsWith('_w')) return `${formatted} W`;
    if (key.endsWith('_kwh')) return `${formatted} kWh`;
    if (key.endsWith('_wh')) return `${formatted} Wh`;
    if (key.endsWith('_percent')) return `${formatted}%`;
    return formatted;
  }
  if (Array.isArray(value)) return value.map((item) => reportValue(key, item)).join(', ');
  if (typeof value === 'object') return 'Details unavailable';
  if (key.endsWith('_at') && !Number.isNaN(Date.parse(value))) {
    return new Date(value).toLocaleString();
  }
  return String(value);
}

function ReportStatus({ value }) {
  if (!value) return 'Unavailable';
  const normalized = String(value).toLowerCase().replaceAll('_', '-');
  return <span className={`report-status report-status--${normalized}`}>{reportValue('status', value)}</span>;
}

function EnergyReportTable({ group }) {
  return (
    <div className="report-table-scroll" role="region" aria-label={`${group.floor_name} energy records`} tabIndex={0}>
      <table className="report-energy-table" aria-label={`${group.floor_name} energy records`}>
        <thead>
          <tr>
            <th scope="col">Area</th>
            <th scope="col">Latest known power</th>
            <th scope="col">Energy</th>
            <th scope="col">Savings</th>
            <th scope="col">Data status</th>
            <th scope="col">Last updated</th>
            <th scope="col">Intervals</th>
          </tr>
        </thead>
        <tbody>
          {group.records.map((record, rowIndex) => {
            const intervalValues = (record.bucket_values || [])
              .map((value, index) => ({
                label: record.bucket_labels?.[index] || `Interval ${index + 1}`,
                value,
              }))
              .filter(({ label, value }) => (
                value !== null && value !== undefined && label !== '23:59'
              ));
            const hasIntervals = intervalValues.length > 0;
            const power = record.current_power_w ?? record.instantaneous_power_w;
            const energy = record.energy_consumption ?? record.total_energy_wh;
            const energyUnit = record.energy_unit || (record.total_energy_wh !== undefined ? 'Wh' : '');
            const savings = record.energy_savings;

            return (
              <tr key={`${record.area_id ?? record.area_name ?? rowIndex}-${rowIndex}`}>
                <td>
                  <strong>{record.area_name || record.name || `Area ${record.area_id ?? ''}`}</strong>
                  {record.area_categories?.length > 0 && (
                    <span className="report-energy-category">{record.area_categories.join(', ')}</span>
                  )}
                  {record.area_code && <span className="report-energy-category">{record.area_code}</span>}
                </td>
                <td>{power === null || power === undefined ? 'Unavailable' : `${number(power)} W`}</td>
                <td>{energy === null || energy === undefined ? 'Unavailable' : `${number(energy)} ${energyUnit}`.trim()}</td>
                <td>{savings === null || savings === undefined ? 'Unavailable' : `${number(savings)} ${record.energy_savings_unit || energyUnit}`.trim()}</td>
                <td><ReportStatus value={record.freshness || record.status} /></td>
                <td>{record.observed_at ? new Date(record.observed_at).toLocaleString() : 'Unavailable'}</td>
                <td>
                  {hasIntervals ? (
                    <details className="report-energy-intervals">
                      <summary>View {number(intervalValues.length)}</summary>
                      <ul>
                        {intervalValues.map(({ label, value }, index) => (
                          <li key={`${label}-${index}`}>{label}: {number(value)} {energyUnit}</li>
                        ))}
                      </ul>
                    </details>
                  ) : 'Unavailable'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ReportVisualizations({ report }) {
  const records = (report.groups || []).flatMap((group) => group.records || []);
  const excludedNumericKeys = new Set([
    'id', 'area_id', 'floor_id', 'device_id', 'schedule_id', 'rank', 'count',
  ]);
  const preferredMetricKeys = [
    'energy_consumption',
    'occupied_seconds',
    'current_power_w',
    'instantaneous_power_w',
    'energy_savings',
    'occupancy_percent',
    'position_percent',
  ];
  const metricKey = preferredMetricKeys.find((key) => (
    records.some((record) => Number.isFinite(record?.[key]))
  )) || records
    .flatMap((record) => Object.entries(record || {}))
    .find(([key, value]) => (
      Number.isFinite(value)
      && !excludedNumericKeys.has(key)
      && !key.endsWith('_id')
      && !key.endsWith('_at')
    ))?.[0];
  const barRows = metricKey
    ? records
      .filter((record) => Number.isFinite(record?.[metricKey]))
      .slice(0, 12)
      .map((record) => ({
        label: record.area_name || record.name || record.device_name || record.floor_name || 'Record',
        value: record[metricKey],
      }))
    : [];
  const maximum = Math.max(0, ...barRows.map((row) => row.value));

  const candidateSeries = records
    .filter((record) => (
      Array.isArray(record.bucket_values)
      && record.bucket_values.length > 1
      && Array.isArray(record.bucket_labels)
      && record.bucket_labels.length === record.bucket_values.length
    ))
    .slice(0, 5);
  const seriesRecords = candidateSeries.filter((record) => (
    record.bucket_labels.every((label, index) => label === candidateSeries[0].bucket_labels[index])
  ));
  const linePoints = seriesRecords.length
    ? seriesRecords[0].bucket_values.map((_, index) => {
      const values = seriesRecords
        .map((record, seriesIndex) => ({
          key: seriesIndex,
          value: record.bucket_values[index],
        }))
        .filter((point) => Number.isFinite(point.value));
      return {
        label: seriesRecords[0].bucket_labels[index],
        values,
      };
    })
    : [];
  const lineValues = linePoints.flatMap((point) => point.values.map((item) => item.value));
  const minLineValue = Math.min(0, ...lineValues);
  const maxLineValue = Math.max(1, ...lineValues);

  const categoryKey = ['status', 'freshness', 'communication_status'].find((key) => (
    records.some((record) => typeof record?.[key] === 'string' && record[key])
  ));
  const pieCounts = categoryKey
    ? records.reduce((counts, record) => {
      const value = record[categoryKey];
      if (typeof value === 'string' && value) counts[value] = (counts[value] || 0) + 1;
      return counts;
    }, {})
    : {};
  const pieEntries = Object.entries(pieCounts);
  const pieTotal = pieEntries.reduce((total, [, count]) => total + count, 0);
  if (!barRows.length && linePoints.length < 2 && !pieEntries.length) return null;

  const lineColor = (index) => `var(--chart-${(index % 5) + 1}, hsl(${210 + index * 35} 70% 48%))`;
  const lineChartLines = seriesRecords.map((record, seriesIndex) => {
    const values = linePoints.map((point) => (
      point.values.find((item) => item.key === seriesIndex)?.value
    ));
    const coordinates = values
      .map((value, index) => (
        Number.isFinite(value)
          ? `${linePoints.length > 1 ? (index / (linePoints.length - 1)) * 100 : 50},${100 - ((value - minLineValue) / (maxLineValue - minLineValue)) * 90}`
          : null
      ))
      .filter(Boolean);
    return { label: record.area_name || record.name || `Series ${seriesIndex + 1}`, points: coordinates.join(' '), color: lineColor(seriesIndex) };
  });

  let pieOffset = 0;
  const pieColors = ['#378add', '#639922', '#ef9f27', '#d85a30', '#7f77dd', '#d4537e'];
  return (
    <section className="report-charts" aria-label="Report visualizations">
      {barRows.length > 0 && (
        <div className="report-chart" role="group" aria-label={`Bar chart: ${reportLabel(metricKey)}`}>
          <h4>{reportLabel(metricKey)} by record</h4>
          <div className="report-bar-chart">
            {barRows.map((row, index) => (
              <div className="report-bar-row" key={`${row.label}-${index}`}>
                <span title={row.label}>{row.label}</span>
                <div className="report-bar-track">
                  <div
                    className="report-bar"
                    style={{ width: `${maximum > 0 ? Math.max(0, row.value / maximum) * 100 : 0}%` }}
                  />
                </div>
                <strong>{reportValue(metricKey, row.value)}</strong>
              </div>
            ))}
          </div>
        </div>
      )}
      {linePoints.length > 1 && lineChartLines.some((line) => line.points) && (
        <div className="report-chart" role="group" aria-label="Line chart: interval readings">
          <h4>Readings by interval</h4>
          <svg className="report-line-chart" viewBox="0 0 100 100" role="img" aria-label="Verified readings by reported interval">
            {lineChartLines.map((line) => line.points ? (
              <polyline key={line.label} points={line.points} fill="none" stroke={line.color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
            ) : null)}
          </svg>
          <div className="report-chart-legend">
            {lineChartLines.map((line) => <span key={line.label} style={{ color: line.color }}>{line.label}</span>)}
          </div>
          <p className="report-chart-caption">
            {linePoints[0]?.label} – {linePoints[linePoints.length - 1]?.label}
          </p>
        </div>
      )}
      {pieTotal > 0 && (
        <div className="report-chart" role="group" aria-label={`Pie chart: ${reportLabel(categoryKey)}`}>
          <h4>{reportLabel(categoryKey)} distribution</h4>
          <div className="report-pie-layout">
            <svg viewBox="0 0 40 40" className="report-pie-chart" role="img" aria-label={`${pieTotal} verified records by ${reportLabel(categoryKey)}`}>
              {pieEntries.map(([label, count], index) => {
                const share = (count / pieTotal) * 100;
                const circle = (
                  <circle
                    key={label}
                    cx="20"
                    cy="20"
                    r="15.9"
                    fill="transparent"
                    stroke={pieColors[index % pieColors.length]}
                    strokeWidth="8"
                    strokeDasharray={`${share} ${100 - share}`}
                    strokeDashoffset={-pieOffset}
                    transform="rotate(-90 20 20)"
                  />
                );
                pieOffset += share;
                return circle;
              })}
            </svg>
            <ul className="report-chart-legend">
              {pieEntries.map(([label, count], index) => (
                <li key={label}>
                  <span style={{ color: pieColors[index % pieColors.length] }}>{label}</span>
                  <strong>{count}</strong>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}

function StructuredReport({ report }) {
  const allMetricEntries = Object.entries(report.summary || {}).filter(([key, value]) => (
    value === null
      ? ['critical', 'high', 'medium', 'low', 'open', 'closed', 'partially_open', 'month_to_date_kwh', 'savings_percentage'].includes(key)
      : ['number', 'boolean'].includes(typeof value)
        || (typeof value === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(value))
  ));
  const energyMetricKeys = [
    'period_consumption',
    'current_power_w',
    'fresh_current_power_w',
    'stale_current_power_w',
    'energy_savings',
    'areas_with_energy_readings',
    'fresh_area_power_readings',
    'stale_area_power_readings',
    'areas_without_power_reading',
    'stale_readings',
    'unknown_readings',
  ];
  const metricEntries = report.module === 'energy'
    ? energyMetricKeys
      .filter((key) => report.summary?.[key] !== null && report.summary?.[key] !== undefined)
      .map((key) => [key, report.summary[key]])
    : allMetricEntries;
  const groups = (report.groups || []).filter((group) => group.records?.length);

  return (
    <section className="structured-report" aria-label={`${report.module} structured report`}>
      <header className="structured-report-heading">
        <h3>{report.title}</h3>
        <span>Snapshot {report.captured_at ? new Date(report.captured_at).toLocaleString() : 'time unavailable'}</span>
      </header>
      {report.filters?.reporting_period?.label && (
        <p className="report-period">
          Reporting period: {report.filters.reporting_period.label}
          {report.filters.reporting_period.start_date && report.filters.reporting_period.end_date
            ? ` (${report.filters.reporting_period.start_date} - ${report.filters.reporting_period.end_date})`
            : ''}
          {report.filters.area_category ? ` · Category: ${report.filters.area_category}` : ''}
        </p>
      )}
      {metricEntries.length > 0 && (
        <div className={`report-metrics${report.module === 'energy' ? ' report-metrics--energy' : ''}`}>
          {metricEntries.map(([key, value]) => (
            <div className="report-metric" key={key}>
              <span>{reportLabel(key)}</span>
              <strong>
                {key === 'period_consumption' && value !== null && value !== undefined
                  ? `${number(value)} ${report.summary?.energy_unit || ''}`.trim()
                  : key === 'energy_savings' && value !== null && value !== undefined
                    ? `${number(value)} ${report.summary?.energy_savings_unit || ''}`.trim()
                    : reportValue(key, value)}
              </strong>
            </div>
          ))}
        </div>
      )}
      {report.data_quality?.note && (
        <p className={`report-quality report-quality--${report.data_quality.status || report.availability || 'available'}`}>
          {report.data_quality.note}
        </p>
      )}
      <ReportVisualizations report={report} />
      {Array.isArray(report.records) && report.records.length > 0 && (
        <div
          className="report-table-scroll"
          role="region"
          aria-label={`${report.module} alert records`}
          tabIndex={0}
        >
          <table aria-label={`${report.module} alert records`}>
            <thead>
              <tr>
                {[
                  ...new Set(report.records.flatMap((record) => (
                    isRecord(record) ? Object.keys(record) : []
                  ))),
                ].map((key) => (
                  <th scope="col" key={key}>{reportLabel(key)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.records.filter(isRecord).map((record, rowIndex) => {
                const columns = [
                  ...new Set(report.records.flatMap((item) => (
                    isRecord(item) ? Object.keys(item) : []
                  ))),
                ];
                return (
                  <tr key={`${record.id ?? record.alert_id ?? record.name ?? rowIndex}-${rowIndex}`}>
                    {columns.map((key) => (
                      <td key={key}>
                        {key === 'status' || key === 'freshness' || key === 'communication_status'
                          ? <ReportStatus value={record[key]} />
                          : reportValue(key, record[key])}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div
        className="report-floor-groups"
        role="region"
        aria-label={`${report.module} floor tables`}
        tabIndex={0}
      >
        {groups.map((group) => {
          if (report.module === 'energy') {
            const groupCounts = [
              group.summary?.records !== undefined && `${number(group.summary.records)} areas`,
              group.summary?.current_power_w !== undefined && `${number(group.summary.current_power_w)} W`,
              group.summary?.energy_consumption !== undefined
                && `${number(group.summary.energy_consumption)} ${group.summary.energy_unit || ''} energy`,
            ].filter(Boolean);

            return (
              <details className="report-floor" key={group.floor_id ?? group.floor_name} open>
                <summary>
                  <strong>{group.floor_name}</strong>
                  <span>{groupCounts.join(' · ')}</span>
                </summary>
                <EnergyReportTable group={group} />
              </details>
            );
          }
          const columns = [...new Set(group.records.flatMap((record) => Object.keys(record)))]
            .filter((key) => ![
              'id',
              'area_id',
              'device_id',
              'floor_id',
              'floor_ids',
              'floor_name',
              'floor_names',
              'processor_id',
              'schedule_id',
            ].includes(key));
          const groupCounts = Object.entries(group.summary || {})
            .filter(([key, value]) => (
              key !== 'records'
              && typeof value === 'number'
              && (value > 0 || ['energy_consumption', 'energy_savings', 'current_power_w'].includes(key))
            ))
            .map(([key, value]) => {
              const suffix = key === 'energy_consumption'
                ? ` ${group.summary.energy_unit || ''}`
                : key === 'energy_savings'
                  ? ` ${group.summary.energy_savings_unit || ''}`
                : key === 'current_power_w' ? ' W' : '';
              return `${number(value)}${suffix} ${key.replaceAll('_', ' ')}`;
            });
          return (
            <details className="report-floor" key={group.floor_id ?? group.floor_name} open>
              <summary>
                <strong>{group.floor_name}</strong>
                <span>{groupCounts.join(' · ') || `${number(group.summary?.records || group.records.length)} records`}</span>
              </summary>
              <div className="report-table-scroll" role="region" aria-label={`${group.floor_name} ${report.module} records`} tabIndex={0}>
                <table aria-label={`${group.floor_name} ${report.module} records`}>
                  <thead>
                    <tr>{columns.map((key) => <th scope="col" key={key}>{reportLabel(key)}</th>)}</tr>
                  </thead>
                  <tbody>
                    {group.records.map((record, rowIndex) => (
                      <tr key={`${record.id ?? record.device_id ?? record.area_id ?? record.name ?? rowIndex}-${rowIndex}`}>
                        {columns.map((key) => (
                          <td key={key}>
                            {key === 'status' || key === 'freshness' || key === 'communication_status'
                              ? <ReportStatus value={record[key]} />
                              : key === 'energy_consumption'
                                ? `${reportValue(key, record[key])}${record[key] !== null && record[key] !== undefined && record.energy_unit ? ` ${record.energy_unit}` : ''}`
                                : key === 'energy_savings'
                                  ? `${reportValue(key, record[key])}${record[key] !== null && record[key] !== undefined && record.energy_savings_unit ? ` ${record.energy_savings_unit}` : ''}`
                                : key === 'bucket_values'
                                  ? (record.bucket_values || [])
                                    .map((value, index) => (
                                      value === null || value === undefined
                                        ? null
                                        : `${record.bucket_labels?.[index] || `Interval ${index + 1}`}: ${number(value)} ${record.energy_unit || ''}`
                                    ))
                                    .filter(Boolean)
                                    .join(' · ') || 'Unavailable'
                              : reportValue(key, record[key])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          );
        })}
      </div>
      {!groups.length && (
        <p className="report-empty">
          {report.availability === 'unavailable'
            ? 'This report is unavailable from the current data sources.'
            : 'No records match this report and its filters.'}
        </p>
      )}
      {report.sources?.length > 0 && (
        <div className="report-sources" aria-label="Report data sources">
          {report.sources.map((item, index) => (
            <span key={`${item.source}-${index}`}>
              Source: {item.source}
              {item.captured_at ? ` · ${new Date(item.captured_at).toLocaleString()}` : ''}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

function responseReports(response) {
  const reports = Array.isArray(response.reports) && response.reports.length > 0
    ? response.reports
    : (response.report ? [response.report] : []);
  return reports.filter(isStructuredReport);
}

function responseSources(response, reports) {
  const directSources = [
    ...(Array.isArray(response.sources) ? response.sources : []),
    ...reports.flatMap((report) => report.sources || []),
  ];
  const directSourceNames = new Set(directSources.map((source) => (
    typeof source === 'string' ? source : source?.source
  )).filter(Boolean));
  const evidenceSources = (Array.isArray(response.evidence) ? response.evidence : [])
    .flatMap((item) => [
      ...(Array.isArray(item?.source) ? item.source : []),
      ...(Array.isArray(item?.sources) ? item.sources : []),
    ])
    .map((source) => (typeof source === 'string' ? { source } : source))
    .filter((source) => !directSourceNames.has(source?.source));
  const candidates = [
    ...(Array.isArray(response.sources) ? response.sources : []),
    ...(Array.isArray(response.evidence) ? response.evidence : []),
    ...evidenceSources,
    ...reports.flatMap((report) => report.sources || []),
  ];
  const seen = new Set();
  return candidates.filter((item) => {
    if (!isRecord(item) || typeof item.source !== 'string' || !item.source.trim()) return false;
    const key = `${item.source}|${item.captured_at || item.indexed_at || ''}|${item.title || ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function reportGroups(report) {
  return (report?.groups || []).filter((group) => isRecord(group));
}

function groupAreasFromReport(report, requestedState) {
  return reportGroups(report).map((group) => ({
    floorName: group.floor_name || 'Floor unavailable',
    areas: (Array.isArray(group.records) ? group.records : [])
      .filter((record) => isRecord(record))
      .filter((record) => !requestedState || record.status === requestedState)
      .map((record) => ({
        name: record.area_name || record.name,
        status: record.status || record.freshness || 'unknown',
        observedAt: record.observed_at,
      }))
      .filter((area) => typeof area.name === 'string' && area.name.trim()),
  })).filter((group) => group.areas.length);
}

function getOccupancyData(response, reports, asked) {
  const report = reports.find((item) => item.module === 'occupancy');
  const evidenceItems = Array.isArray(response.evidence) ? response.evidence : [];
  const evidence = evidenceItems.find((item) => (
    isRecord(item?.floor_summary) && Array.isArray(item.floor_summary.floors)
  )) || evidenceItems.find((item) => (
    isRecord(item) && (
      typeof item.occupied === 'number'
      || typeof item.unoccupied === 'number'
      || typeof item.stale === 'number'
      || typeof item.unknown === 'number'
    )
  )) || evidenceItems.find((item) => (
    isRecord(item) && (
      item.domain === 'occupancy'
      || (typeof item.source === 'string'
        && item.source.startsWith('live processor LEAP /area/status'))
    )
  ));
  const reportSummary = report?.summary;
  const summary = {
    ...(isRecord(evidence?.floor_summary?.summary)
      ? evidence.floor_summary.summary
      : {}),
    ...(isRecord(reportSummary) ? reportSummary : {}),
    ...(isRecord(evidence) ? evidence : {}),
  };
  const requestedState = /\bun(?:o)?ccupied\b/i.test(asked) && /\boccupied\b/i.test(asked)
    ? 'both'
    : /\bun(?:o)?ccupied\b/i.test(asked)
      ? 'unoccupied'
      : /\boccupied\b/i.test(asked)
        ? 'occupied'
        : null;
  const matchesRequestedState = (status) => (
    !requestedState
    || (requestedState === 'both'
      ? status === 'occupied' || status === 'unoccupied'
      : status === requestedState)
  );
  const evidenceRecords = (Array.isArray(evidence?.records) ? evidence.records : [])
    .filter(isRecord)
    .map((record) => ({ ...record, status: String(record.status || 'unknown').toLowerCase() }));
  const evidenceFloors = evidence?.floor_summary?.floors;
  const buildGroups = (matches, reportState) => {
    if (Array.isArray(evidenceFloors)) {
      return evidenceFloors.map((floor) => ({
        floorName: floor.floor_name || 'Floor unavailable',
        areas: (Array.isArray(floor.areas) ? floor.areas : [])
          .filter((area) => isRecord(area) && matches(area.status))
          .map((area) => ({
            name: area.area_name || area.name,
            status: area.status || 'unknown',
            observedAt: area.observed_at,
          }))
          .filter((area) => typeof area.name === 'string' && area.name.trim()),
      })).filter((group) => group.areas.length);
    }
    if (evidenceRecords.length) {
      const groupsByFloor = new Map();
      evidenceRecords.filter((record) => matches(record.status)).forEach((record) => {
        const name = record.area_name || record.name;
        if (typeof name !== 'string' || !name.trim()) return;
        const floorName = record.floor_name || 'Floor unavailable';
        const group = groupsByFloor.get(floorName) || { floorName, areas: [] };
        group.areas.push({
          name,
          status: record.status,
          observedAt: record.observed_at,
        });
        groupsByFloor.set(floorName, group);
      });
      return [...groupsByFloor.values()];
    }
    return groupAreasFromReport(report, reportState);
  };
  const groups = buildGroups(matchesRequestedState, requestedState === 'both' ? null : requestedState);
  const countFor = (state) => (
    typeof summary[state] === 'number' && Number.isFinite(summary[state]) ? summary[state] : null
  );
  const sections = requestedState === 'both'
    ? ['occupied', 'unoccupied'].map((state) => {
      const sectionGroups = buildGroups((status) => status === state, state);
      return {
        state,
        groups: sectionGroups,
        count: countFor(state),
        listed: sectionGroups.reduce((total, group) => total + group.areas.length, 0),
      };
    })
    : [];
  const askedForList = /\b(which|what|list|names?)\b/i.test(asked);
  const countValue = requestedState === 'both'
    ? (typeof summary.occupied === 'number' && typeof summary.unoccupied === 'number'
      ? summary.occupied + summary.unoccupied
      : undefined)
    : requestedState === 'unoccupied'
      ? summary.unoccupied
      : summary.occupied;
  const hasCount = typeof countValue === 'number' && Number.isFinite(countValue);
  const capturedAt = evidence?.captured_at || report?.captured_at || response.captured_at;
  const live = typeof evidence?.source === 'string'
    && evidence.source.startsWith('live processor LEAP /area/status');
  const floorNames = Array.isArray(response.scope?.floors)
    ? response.scope.floors.map((floor) => floor.name).filter(Boolean)
    : [];
  const selection = isRecord(evidence?.selection)
    ? evidence.selection
    : isRecord(report?.filters?.selection)
      ? report.filters.selection
      : {};
  const quality = {
    ...(isRecord(evidence?.data_quality) ? evidence.data_quality : {}),
    ...(isRecord(report?.data_quality) ? report.data_quality : {}),
  };
  const coverage = isRecord(report?.data_quality?.coverage)
    ? report.data_quality.coverage
    : isRecord(evidence?.data_quality?.coverage)
      ? evidence.data_quality.coverage
      : {};
  const verifiedLiveRecords = evidenceRecords.filter((record) => (
    record.status === 'occupied' || record.status === 'unoccupied'
  ));
  const noReadingRecords = evidenceRecords.filter((record) => record.status === 'no_reading');
  const unknownLiveRecords = evidenceRecords.filter((record) => (
    record.status !== 'occupied' && record.status !== 'unoccupied'
  ));
  const expectedAreaCount = (typeof coverage.expected_area_count === 'number'
    && Number.isFinite(coverage.expected_area_count)
    ? coverage.expected_area_count
    : null);
  const verifiedReadingCount = (typeof coverage.verified_reading_count === 'number'
    && Number.isFinite(coverage.verified_reading_count)
    ? coverage.verified_reading_count
    : verifiedLiveRecords.length);
  const unknownAreaCount = (typeof coverage.unknown_area_count === 'number'
    && Number.isFinite(coverage.unknown_area_count)
    ? coverage.unknown_area_count
    : expectedAreaCount === null
      ? null
      : Math.max(expectedAreaCount - verifiedReadingCount, 0));
  const hasOccupancyData = hasCount || groups.length > 0 || Boolean(report);
  return {
    askedForList,
    capturedAt,
    coverage: {
      expectedAreaCount,
      verifiedReadingCount,
      unknownAreaCount,
    },
    count: hasCount ? countValue : null,
    floorNames: floorNames?.length
      ? floorNames
      : [...new Set((reportGroups(report)).map((group) => group.floor_name).filter(Boolean))],
    groups,
    countAvailable: hasCount,
    hasOccupancyData: hasCount || groups.length > 0 || Boolean(report),
    live,
    quality,
    report,
    requestedState,
    sections,
    selection,
    scopeAreaCount: response.scope?.area_count ?? null,
    unassignedAreas: response.scope?.unassigned_areas,
    returnedRecordCount: evidenceRecords.length,
    summary,
    verifiedLiveRecords,
    noReadingRecords,
    unknownLiveRecords,
  };
}

function FloorAreaGroups({ groups }) {
  return (
    <div className="focused-area-groups">
      {groups.map((group) => (
        <section className="focused-floor" key={group.floorName}>
          <h4>{group.floorName}</h4>
          <ul>
            {group.areas.slice(0, 8).map((area, index) => (
              <li key={`${area.name}-${index}`}>{area.name}</li>
            ))}
          </ul>
          {group.areas.length > 8 && (
            <details className="focused-disclosure">
              <summary>Show {number(group.areas.length - 8)} more areas on {group.floorName}</summary>
              <ul>
                {group.areas.slice(8).map((area, index) => (
                  <li key={`${area.name}-${index + 8}`}>{area.name}</li>
                ))}
              </ul>
            </details>
          )}
        </section>
      ))}
    </div>
  );
}

function OccupancyStateSection({ section }) {
  const count = section.count ?? section.listed;
  const countKnown = section.count !== null || section.listed > 0;
  const heading = countKnown
    ? `${number(count)} ${section.state} ${count === 1 ? 'area' : 'areas'}`
    : `${section.state.charAt(0).toUpperCase()}${section.state.slice(1)} areas`;
  return (
    <section className="focused-state-section" aria-label={`${section.state} areas`}>
      <h3 className="focused-answer-title">{heading}</h3>
      {section.listed > 0 && <FloorAreaGroups groups={section.groups} />}
      {section.listed === 0 && section.count === 0 && (
        <p className="focused-answer-text">No {section.state} areas were found in this scope.</p>
      )}
      {section.listed === 0 && section.count !== 0 && (
        <p className="focused-answer-text">{section.state.charAt(0).toUpperCase()}{section.state.slice(1)} area details are not available in this response.</p>
      )}
      {section.listed > 0 && section.count !== null && section.listed < section.count && (
        <p className="focused-data-quality">
          Showing {number(section.listed)} of {number(section.count)} {section.state} areas; the remainder are outside the returned authorized scope.
        </p>
      )}
    </section>
  );
}

function DataQualityNote({ report, summary }) {
  const quality = report?.data_quality || {};
  const counts = [
    [quality.stale_readings ?? summary.stale, 'stale reading', 'stale readings'],
    [quality.unknown_readings ?? summary.unknown, 'unknown reading', 'unknown readings'],
    [
      quality.areas_without_observation ?? summary.areas_without_observation,
      'area without an observation',
      'areas without observations',
    ],
  ].filter(([value]) => typeof value === 'number' && value > 0);
  const status = ['partial', 'unavailable'].includes(quality.status)
    ? quality.status
    : report?.availability;
  if (!counts.length && !['partial', 'unavailable'].includes(status)) return null;
  return (
    <p className="focused-data-quality">
      {counts.length
        ? `Data quality: ${counts.map(([value, singular, plural]) => `${number(value)} ${value === 1 ? singular : plural}`).join(', ')}.`
        : quality.note || 'Some data is unavailable for this response.'}
    </p>
  );
}

function OccupancyPercentageUnavailable({ data, response }) {
  const issues = isRecord(data.quality?.issues) ? data.quality.issues : {};
  const unassigned = isRecord(data.unassignedAreas) && data.unassignedAreas.visible !== false
    ? data.unassignedAreas
    : null;
  const dataQualityStatus = data.quality?.status || data.report?.availability || 'unknown';

  return (
    <section
      className="focused-answer focused-occupancy-unavailable"
      aria-label="Current occupancy percentage"
    >
      <header className="focused-occupancy-unavailable__header">
        <div>
          <p className="focused-occupancy-unavailable__eyebrow">Live occupancy · requested scope</p>
          <h3 className="focused-answer-title">Building occupancy percentage</h3>
        </div>
        <span className="focused-occupancy-unavailable__badge">Unavailable</span>
      </header>

      <div className="focused-occupancy-unavailable__metric">
        <span>Current occupancy</span>
        <strong aria-label="Percentage unavailable">—</strong>
        <small>No verified percentage was returned</small>
      </div>

      <div className="focused-occupancy-unavailable__warning" role="status">
        <AlertTriangle size={17} aria-hidden="true" />
        <div>
          <strong>Percentage not reported</strong>
          <p>
            The API returned {number(data.returnedRecordCount)} area records and no verified occupancy aggregate.
            A percentage cannot be derived safely from this response.
          </p>
        </div>
      </div>

      {data.selection.not_found && (
        <p className="focused-data-quality">
          The API marked the request scope as unmatched. It returned {number(data.floorNames.length)} authorized floors,
          but no area IDs were resolved for the requested selection.
        </p>
      )}

      <dl className="focused-occupancy-unavailable__details">
        <div><dt>Data quality</dt><dd>{dataQualityStatus.replaceAll('_', ' ')}</dd></div>
        <div><dt>Areas in authorized scope</dt><dd>{number(data.scopeAreaCount)}</dd></div>
        <div><dt>Unmapped hierarchy leaves</dt><dd>{number(issues.unmapped_tree_leaves)}</dd></div>
        <div><dt>Unknown area IDs</dt><dd>{number(issues.unknown_area_ids)}</dd></div>
        {unassigned && (
          <div>
            <dt>Unassigned areas</dt>
            <dd>{number(unassigned.total)}{typeof unassigned.active_today === 'number'
              ? ` (${number(unassigned.active_today)} active today)`
              : ''}</dd>
          </div>
        )}
      </dl>

      {data.floorNames.length > 0 && (
        <p className="focused-answer-meta">
          Floors returned: {data.floorNames.join(' · ')}
        </p>
      )}
      {data.quality?.note && <p className="focused-data-quality">{data.quality.note}</p>}
      {unassigned?.note && <p className="focused-answer-meta">{unassigned.note}</p>}
      <details className="response-disclosure response-disclosure--report">
        <summary>Original API response</summary>
        <p className="focused-answer-meta">{response.answer}</p>
      </details>
    </section>
  );
}

function LiveOccupancyAreaReport({ data }) {
  const occupiedCount = data.verifiedLiveRecords.filter((record) => record.status === 'occupied').length;
  const unoccupiedCount = data.verifiedLiveRecords.filter((record) => record.status === 'unoccupied').length;
  const floorName = data.floorNames.join(', ') || 'Requested floor';
  const incompleteHierarchy = data.quality.status === 'insufficient_hierarchy';
  const partial = (
    data.coverage.expectedAreaCount === null
    || data.coverage.unknownAreaCount !== 0
    || incompleteHierarchy
    || data.report?.availability === 'partial'
  );
  const areaDetails = (record) => {
    const name = record.area_name || record.name || 'Area unavailable';
    const sensorMatch = name.match(/^(.*?)\s+((?:OS|WS)[-_]\d+(?:\/\d+)?)$/i);
    return {
      name: sensorMatch?.[1] || name,
      sensorId: sensorMatch?.[2] || 'Unavailable',
    };
  };

  return (
    <section className="focused-answer focused-live-occupancy" aria-label="Live occupancy response">
      <header className="live-occupancy-header">
        <div>
          <h3 className="focused-answer-title">Live Occupancy Status - {floorName}</h3>
          <p className="focused-answer-meta">Verified areas in the resolved portion of this live scope</p>
        </div>
        <div className="live-occupancy-badges">
          <span className="live-occupancy-badge">
            {number(data.verifiedLiveRecords.length)} {data.verifiedLiveRecords.length === 1 ? 'Area' : 'Areas'} Verified
          </span>
          {partial && (
            <span className="live-occupancy-badge is-warning">PARTIAL</span>
          )}
          {incompleteHierarchy && (
            <span className="live-occupancy-badge is-warning">Hierarchy incomplete</span>
          )}
        </div>
      </header>
      <div className="live-occupancy-table-wrap">
        <table className="live-occupancy-table">
          <thead>
            <tr>
              <th scope="col">Sl. No.</th>
              <th scope="col">Area Name</th>
              <th scope="col">Sensor ID</th>
              <th scope="col">Floor</th>
              <th scope="col">Occupancy Status</th>
            </tr>
          </thead>
          <tbody>
            {data.verifiedLiveRecords.map((record, index) => {
              const area = areaDetails(record);
              return (
                <tr key={`${record.area_id || record.area_name}-${index}`}>
                  <td>{index + 1}</td>
                  <th scope="row">{area.name}</th>
                  <td>{area.sensorId}</td>
                  <td>{record.floor_name || floorName}</td>
                  <td>
                    <span className={`live-occupancy-status is-${record.status}`}>
                      {record.status === 'occupied' ? 'Occupied' : 'Unoccupied'}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {data.noReadingRecords.length > 0 && (
        <p className="live-occupancy-no-reading">
          No current reading for {data.noReadingRecords.map((record) => record.area_name || record.name).filter(Boolean).join(', ')}.
          These areas are not counted as occupied or unoccupied.
        </p>
      )}
      <p className="live-occupancy-coverage" aria-label="Live occupancy coverage">
        {partial ? 'PARTIAL' : 'Complete'}
        {' · Verified '}{number(data.coverage.verifiedReadingCount)}
        {' / Expected '}{number(data.coverage.expectedAreaCount)}
        {' · Unknown '}{number(data.coverage.unknownAreaCount)}
      </p>
      {data.unknownLiveRecords.some((record) => record.status !== 'no_reading') && (
        <p className="live-occupancy-no-reading">
          Unknown readings: {data.unknownLiveRecords
            .filter((record) => record.status !== 'no_reading')
            .map((record) => `${record.area_name || record.name || 'Area unavailable'} (${record.status.replace(/_/g, ' ')})`)
            .join(', ')}.
        </p>
      )}
      <h4 className="live-occupancy-summary-title">Occupancy Summary</h4>
      <div className="live-occupancy-summary" role="group" aria-label="Verified area counts">
        <div className="live-occupancy-count is-unoccupied">
          <strong>{number(unoccupiedCount)}</strong>
          <span>Unoccupied Areas</span>
        </div>
        <div className="live-occupancy-count is-occupied">
          <strong>{number(occupiedCount)}</strong>
          <span>Occupied Areas</span>
        </div>
      </div>
      {incompleteHierarchy && (
        <p className="focused-data-quality">
          {data.quality.note || 'The live hierarchy is incomplete. This resolved-area list may be incomplete; no floor-wide total is available.'}
        </p>
      )}
    </section>
  );
}

function FocusedOccupancyAnswer({ data, asked, response }) {
  const isCountQuestion = /\b(how many|count|number of)\b/i.test(asked);
  const isPercentageQuestion =
    (/\bpercent(?:age)?\b|%/i.test(asked))
    && /\b(?:occup\w*|utili[sz]\w*|unoccupied)\b/i.test(asked);
  const isNonUtilizationQuestion =
    /\bnon[-\s]?utili[sz]\w*\b|\bunoccupied\b|\bnot occupied\b/i.test(asked);
  const scopeText = data.floorNames.length
    ? `Scope: ${data.floorNames.join(', ')}`
    : 'Scope unavailable';
  const questionState = data.requestedState === 'both'
    ? 'occupied or unoccupied'
    : data.requestedState === 'unoccupied' ? 'unoccupied' : 'occupied';
  const title = data.requestedState === 'both'
    ? data.countAvailable
      ? `${number(data.count)} occupied or unoccupied ${data.count === 1 ? 'area' : 'areas'}`
      : 'Occupied and unoccupied areas'
    : data.countAvailable
    ? data.requestedState === 'unoccupied'
      ? `${number(data.count)} unoccupied ${data.count === 1 ? 'area' : 'areas'}`
      : `${number(data.count)} occupied ${data.count === 1 ? 'area' : 'areas'}`
    : data.requestedState === 'unoccupied'
      ? 'Unoccupied areas'
      : 'Occupied areas';
  const qualitySummary = data.summary;
  const noData = data.report?.availability === 'unavailable';

  if (
    isPercentageQuestion
    && data.live
    && noData
    && data.verifiedLiveRecords.length === 0
  ) {
    return <OccupancyPercentageUnavailable data={data} response={response} />;
  }

  if (!data.hasOccupancyData) {
    return <p className="focused-answer-text">{response.answer || 'Occupancy details are not available in this response.'}</p>;
  }
  if (noData) {
    if (data.live && data.verifiedLiveRecords.length > 0) {
      return <LiveOccupancyAreaReport data={data} />;
    }
    return (
      <section className="focused-answer" aria-label="Occupancy response">
        <p className="focused-answer-text">
          {data.live
            ? response.answer || 'Live occupancy data is unavailable for this request.'
            : 'Occupancy data is unavailable for this request.'}
        </p>
        <DataQualityNote report={data.report} summary={qualitySummary} />
      </section>
    );
  }
  if (isPercentageQuestion && data.live) {
    const summary = data.summary;
    const occupied = summary.occupied;
    const unoccupied = summary.unoccupied;
    const validCount = summary.valid_area_count;
    const totalCount = summary.total_areas;
    const percentage = isNonUtilizationQuestion
      ? summary.non_utilization_percent
      : summary.occupancy_percent;
    return (
      <section className="focused-answer" aria-label="Current occupancy percentage">
        <h3 className="focused-answer-title">
          {isNonUtilizationQuestion
            ? 'Monitored-area non-utilized percentage'
            : 'Occupied monitored-area percentage'}
        </h3>
        <p className="focused-answer-text">{formatPercent(percentage)}</p>
        <p className="focused-answer-meta">
          Occupied {formatPercent(summary.occupancy_percent)} ·
          {' '}Non-utilized {formatPercent(summary.non_utilization_percent)}
        </p>
        <p className="focused-answer-meta">
          {scopeText}
          {data.capturedAt && ` · Captured ${new Date(data.capturedAt).toLocaleString()}`}
        </p>
        {typeof validCount === 'number' && (
          <p className="focused-answer-text">
            Occupied {number(occupied)}/{number(validCount)} valid statuses ·
            {' '}Non-utilized {number(unoccupied)}/{number(validCount)} valid statuses
          </p>
        )}
        {typeof totalCount === 'number' && typeof validCount === 'number' && (
          <p className="focused-answer-meta">
            Coverage: {number(validCount)}/{number(totalCount)} areas
            {typeof summary.coverage_percent === 'number'
              ? ` (${formatPercent(summary.coverage_percent)})`
              : ''}
          </p>
        )}
        <DataQualityNote report={data.report} summary={summary} />
      </section>
    );
  }
  if (isCountQuestion && !data.countAvailable) {
    return (
      <section className="focused-answer" aria-label="Occupancy response">
        <p className="focused-answer-text">
          {response.answer || 'The occupancy count is not available in this response.'}
        </p>
        <DataQualityNote report={data.report} summary={qualitySummary} />
      </section>
    );
  }

  if (data.requestedState === 'both' && isCountQuestion) {
    return (
      <section className="focused-answer" aria-label="Occupancy response">
        <p className="focused-answer-meta">
          {scopeText}
          {data.capturedAt && ` · Snapshot ${new Date(data.capturedAt).toLocaleString()}`}
        </p>
        {data.sections.map((section) => (
          <section className="focused-state-section" aria-label={`${section.state} areas`} key={section.state}>
            <h3 className="focused-answer-title">
              {number(section.count ?? section.listed)} {section.state} {section.count === 1 ? 'area' : 'areas'}
            </h3>
            {section.listed > 0 && (
              <details className="focused-disclosure">
                <summary>View {number(section.listed)} {section.state} areas</summary>
                <FloorAreaGroups groups={section.groups} />
              </details>
            )}
            {section.count === 0 && (
              <p className="focused-answer-text">No {section.state} areas were found in this scope.</p>
            )}
            {section.count !== null && section.listed < section.count && (
              <p className="focused-data-quality">
                Showing {number(section.listed)} of {number(section.count)} {section.state} areas; the remainder are outside the returned authorized scope.
              </p>
            )}
          </section>
        ))}
        <DataQualityNote report={data.report} summary={qualitySummary} />
        {!data.live && response.scope?.unassigned_areas?.visible
          && response.scope.unassigned_areas.total > 0
          && response.scope.unassigned_areas.note && (
            <p className="focused-data-quality">{response.scope.unassigned_areas.note}</p>
        )}
      </section>
    );
  }

  if (data.requestedState === 'both' && !isCountQuestion) {
    return (
      <section className="focused-answer" aria-label="Occupancy response">
        <p className="focused-answer-meta">
          {scopeText}
          {data.capturedAt && ` · Snapshot ${new Date(data.capturedAt).toLocaleString()}`}
        </p>
        {data.sections.map((section) => (
          <OccupancyStateSection key={section.state} section={section} />
        ))}
        <DataQualityNote report={data.report} summary={qualitySummary} />
        {!data.live && response.scope?.unassigned_areas?.visible
          && response.scope.unassigned_areas.total > 0
          && response.scope.unassigned_areas.note && (
            <p className="focused-data-quality">{response.scope.unassigned_areas.note}</p>
        )}
      </section>
    );
  }

  const visibleGroups = data.groups.map((group) => ({
    ...group,
    visibleAreas: isCountQuestion ? [] : group.areas.slice(0, 8),
    remainingAreas: isCountQuestion ? group.areas : group.areas.slice(8),
  }));
  const hasAreaList = data.groups.some((group) => group.areas.length > 0);

  return (
    <section className="focused-answer" aria-label="Occupancy response">
      <h3 className="focused-answer-title">
        {hasAreaList || (data.countAvailable && data.count > 0) ? title : `No ${questionState} areas found`}
      </h3>
      <p className="focused-answer-meta">
        {scopeText}
        {data.capturedAt && ` · Snapshot ${new Date(data.capturedAt).toLocaleString()}`}
      </p>
      {isCountQuestion && hasAreaList && (
        <details className="focused-disclosure">
          <summary>View {number(data.count)} {questionState} areas</summary>
          <AreaGroups groups={data.groups} state={questionState} />
        </details>
      )}
      {!isCountQuestion && hasAreaList && (
        <div className="focused-area-groups">
          {visibleGroups.map((group) => (
            <section className="focused-floor" key={group.floorName}>
              <h4>{group.floorName}</h4>
              <ul>
                {group.visibleAreas.map((area, index) => (
                  <li key={`${area.name}-${index}`}>
                    {area.name}
                    {data.requestedState === 'both' && <span> — {area.status}</span>}
                  </li>
                ))}
              </ul>
              {group.remainingAreas.length > 0 && (
                <details className="focused-disclosure">
                  <summary>Show {number(group.remainingAreas.length)} more areas on {group.floorName}</summary>
                  <ul>
                    {group.areas.slice(8).map((area, index) => (
                      <li key={`${area.name}-${index + 8}`}>
                        {area.name}
                        {data.requestedState === 'both' && <span> — {area.status}</span>}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          ))}
        </div>
      )}
      {!isCountQuestion && !hasAreaList && (
        <p className="focused-answer-text">
          No {questionState} areas were returned in this scope.
        </p>
      )}
      <DataQualityNote report={data.report} summary={qualitySummary} />
      {!data.live && response.scope?.unassigned_areas?.visible
        && response.scope.unassigned_areas.total > 0
        && response.scope.unassigned_areas.note && (
          <p className="focused-data-quality">{response.scope.unassigned_areas.note}</p>
      )}
    </section>
  );
}

function AreaGroups({ groups, state }) {
  return (
    <div className="focused-area-groups">
      {groups.map((group) => (
        <section className="focused-floor" key={group.floorName}>
          <h4>{group.floorName}</h4>
          <ul>
            {group.areas.map((area, index) => (
              <li key={`${area.name}-${index}`}>{area.name} <span>{area.status}</span></li>
            ))}
          </ul>
        </section>
      ))}
      {!groups.length && <p>No {state} areas were returned in this scope.</p>}
    </div>
  );
}

function FocusedDeviceAnswer({ report, asked, response }) {
  const requestedOffline = /\boffline\b/i.test(asked);
  const records = reportGroups(report).flatMap((group) => (
    (Array.isArray(group.records) ? group.records : [])
      .filter((record) => isRecord(record))
      .map((record) => ({ ...record, floor_name: record.floor_name || group.floor_name }))
  ));
  const offlineRecords = records.filter((record) => (
    String(record.status || record.health || '').toLowerCase() === 'offline'
  ));
  const explicitlyOfflineCount = report.summary?.offline;
  if (!requestedOffline) {
    return <p className="focused-answer-text">{response.answer || 'Device details are unavailable.'}</p>;
  }
  if (report.availability === 'unavailable') {
    return (
      <section className="focused-answer" aria-label="Offline device response">
        <p className="focused-answer-text">Device availability is unavailable for this request.</p>
      </section>
    );
  }

  return (
    <section className="focused-answer" aria-label="Offline device response">
      <h3 className="focused-answer-title">
        {typeof explicitlyOfflineCount === 'number'
          ? `${number(explicitlyOfflineCount)} offline ${explicitlyOfflineCount === 1 ? 'device' : 'devices'}`
          : `${number(offlineRecords.length)} verified offline ${offlineRecords.length === 1 ? 'device' : 'devices'}`}
      </h3>
      {offlineRecords.length > 0 ? (
        <div className="focused-area-groups">
          {Object.entries(offlineRecords.reduce((groups, record) => {
            const label = [record.floor_name, record.area_name].filter(Boolean).join(' · ') || 'Location unavailable';
            groups[label] = [...(groups[label] || []), record];
            return groups;
          }, {})).map(([label, items]) => (
            <section className="focused-floor" key={label}>
              <h4>{label}</h4>
              <ul>{items.map((record, index) => (
                <li key={`${record.id ?? record.name ?? index}`}>
                  {record.name || record.device_name || 'Device name unavailable'}
                </li>
              ))}</ul>
            </section>
          ))}
        </div>
      ) : (
        <p className="focused-answer-text">
          {explicitlyOfflineCount === 0
            ? 'No devices are recorded as offline in this scope.'
            : 'No offline device records were returned; stale or unknown devices are not classified as offline.'}
        </p>
      )}
      <DataQualityNote
        report={report}
        summary={{
          stale: report.summary?.stale,
          unknown: report.summary?.unknown,
        }}
      />
    </section>
  );
}

function FocusedEnergyAnswer({ report, response }) {
  const summary = report.summary || {};
  const power = summary.current_power_w ?? summary.instantaneous_power_w;
  const quality = report.data_quality || {};
  const missingCount = summary.areas_without_power_reading
    ?? quality.areas_without_power_reading
    ?? quality.areas_without_readings;
  const freshReadings = summary.fresh_area_power_readings;
  const staleReadings = summary.stale_area_power_readings;
  const unknownReadings = summary.unknown_freshness_area_power_readings;
  const freshPower = summary.fresh_current_power_w;
  const stalePower = summary.stale_current_power_w;
  return (
    <section className="focused-answer" aria-label="Current power response">
      <h3 className="focused-answer-title">
        {power === null || power === undefined ? 'Current power unavailable' : `${number(power)} W latest reported power`}
      </h3>
      {power === null || power === undefined
        ? <p className="focused-answer-text">{response.answer || 'No current power reading is available in this scope.'}</p>
        : (
          <p className="focused-answer-meta">
            Instantaneous power · {report.captured_at ? new Date(report.captured_at).toLocaleString() : 'Snapshot time unavailable'}
            {typeof freshReadings === 'number' && ` · ${number(freshReadings)} fresh`}
            {typeof staleReadings === 'number' && ` · ${number(staleReadings)} stale last-known included`}
            {typeof unknownReadings === 'number' && unknownReadings > 0 && ` · ${number(unknownReadings)} freshness unknown`}
            {(freshPower !== undefined || stalePower !== undefined)
              && ` · fresh subtotal ${number(freshPower || 0)} W, stale subtotal ${number(stalePower || 0)} W`}
          </p>
        )}
      {typeof missingCount === 'number' && missingCount > 0 && (
        <p className="focused-data-quality">{number(missingCount)} areas do not have a power reading in this report.</p>
      )}
    </section>
  );
}

function FocusedAlarmAnswer({ report, response }) {
  const activeCount = report.summary?.active_alarms;
  const records = reportGroups(report).flatMap((group) => (
    Array.isArray(group.records) ? group.records : []
  ));
  return (
    <section className="focused-answer" aria-label="Active alarms response">
      <h3 className="focused-answer-title">
        {typeof activeCount === 'number'
          ? `${number(activeCount)} active ${activeCount === 1 ? 'alarm' : 'alarms'}`
          : 'Active alarm count unavailable'}
      </h3>
      {records.length > 0 ? (
        <ul className="focused-alarm-list">
          {records.map((record, index) => (
            <li key={`${record.source ?? record.name ?? index}-${record.device_id ?? index}`}>
              <strong>{record.name || record.device_name || 'Alarm name unavailable'}</strong>
              {record.alert_type && <span>{record.alert_type}</span>}
              <span>{record.location || record.area_name || record.floor_name || 'Location unavailable'}</span>
              <span>{record.severity || 'Severity not classified'}</span>
              <span>{record.status || 'Status unavailable'}</span>
              {typeof record.acknowledged === 'boolean' && (
                <span>{record.acknowledged ? 'Acknowledged' : 'Not acknowledged'}</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="focused-answer-text">
          {typeof activeCount === 'number' && activeCount === 0
            ? 'No active source alarms are recorded in this scope.'
            : response.answer || 'Active alarm records are unavailable.'}
        </p>
      )}
      {report.data_quality?.note && <p className="focused-data-quality">{report.data_quality.note}</p>}
    </section>
  );
}

function FocusedProcessorFirmwareAnswer({ report }) {
  const summary = report.summary || {};
  const records = Array.isArray(report.records)
    ? report.records.filter(isRecord)
    : [];
  const restricted = summary.firmware_version_visible === false;
  const versionDistribution = Array.isArray(summary.firmware_version_distribution)
    ? summary.firmware_version_distribution
    : [];
  const systems = [...new Set(records
    .map((record) => String(record.system || '').trim())
    .filter(Boolean))].sort();
  const systemLabel = systems.length > 3
    ? `${systems.slice(0, 3).join(' / ')} +${systems.length - 3} more`
    : systems.join(' / ') || 'Not available';
  const totalProcessors = Number(summary.total_processors) || 0;
  const claimedAvailable = Number(summary.claimed_status_available) || 0;
  const claimedProcessors = Number(summary.claimed_processors) || 0;
  const claimedLabel = claimedAvailable === 0
    ? 'Not available'
    : claimedAvailable === totalProcessors
      ? number(claimedProcessors)
      : `${number(claimedProcessors)} / ${number(claimedAvailable)} known`;
  const missingFirmwareCount = Number(summary.processors_missing_firmware_version) || 0;
  const firmwareVersionLabel = restricted
    ? 'Restricted'
    : versionDistribution.length === 1
      ? versionDistribution[0].version
      : versionDistribution.length > 1
        ? 'Multiple versions'
        : 'Not available';
  const cellValue = (value) => (
    value === null || value === undefined || value === ''
      ? restricted ? 'Restricted' : 'Not available'
      : String(value)
  );
  return (
    <section className="focused-answer processor-firmware-report" aria-label="Processor firmware report">
      <header className="processor-firmware-report__heading">
        <span className="processor-firmware-report__heading-icon" aria-hidden="true">
          <Cpu size={18} />
        </span>
        <div className="processor-firmware-report__heading-copy">
          <h3>Firmware &amp; Software Version — Processor</h3>
        </div>
      </header>

      <section className="processor-firmware-report__metrics" aria-label="Processor firmware summary">
        <article className="processor-firmware-report__metric">
          <span className="processor-firmware-report__metric-icon is-blue" aria-hidden="true"><Cpu size={17} /></span>
          <span className="processor-firmware-report__metric-copy">
            <span>Total Processors</span>
            <strong>{number(summary.total_processors)}</strong>
          </span>
        </article>
        <article className="processor-firmware-report__metric">
          <span className="processor-firmware-report__metric-icon is-green" aria-hidden="true"><Building2 size={17} /></span>
          <span className="processor-firmware-report__metric-copy">
            <span>Claimed Processors</span>
            <strong>{claimedLabel}</strong>
          </span>
        </article>
        <article className="processor-firmware-report__metric">
          <span className="processor-firmware-report__metric-icon is-purple" aria-hidden="true"><Gauge size={17} /></span>
          <span className="processor-firmware-report__metric-copy">
            <span>Firmware Version</span>
            <strong title={firmwareVersionLabel}>{firmwareVersionLabel}</strong>
          </span>
        </article>
        <article className="processor-firmware-report__metric">
          <span className="processor-firmware-report__metric-icon is-cyan" aria-hidden="true"><Layers size={17} /></span>
          <span className="processor-firmware-report__metric-copy">
            <span>System / Model</span>
            <strong title={systems.join(' / ') || 'Not available'}>{systemLabel}</strong>
          </span>
        </article>
      </section>

      {restricted ? (
        <p className="processor-firmware-report__notice" role="status">
          Firmware and network identity fields are restricted for this role.
        </p>
      ) : missingFirmwareCount > 0 ? (
        <p className="processor-firmware-report__notice is-warning" role="status">
          {number(missingFirmwareCount)} processor{missingFirmwareCount === 1 ? ' does' : 's do'} not have a recorded firmware version.
        </p>
      ) : null}

      {records.length > 0 ? (
        <div
          className="processor-firmware-report__table-scroll"
          role="region"
          aria-label="Processor firmware records"
          tabIndex={0}
        >
          <table aria-label="Processor firmware records">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Processor ID</th>
                <th scope="col">Server</th>
                <th scope="col">IPv4</th>
                <th scope="col">System</th>
                <th scope="col">Serial Number</th>
                <th scope="col">Status</th>
                <th scope="col">Firmware Version</th>
              </tr>
            </thead>
            <tbody>
              {records.map((record, index) => (
                <tr key={`${record.processor_id ?? index}-${index}`}>
                  <td data-label="#">{index + 1}</td>
                  <td data-label="Processor ID">{cellValue(record.processor_id)}</td>
                  <td data-label="Server">{cellValue(record.server)}</td>
                  <td data-label="IPv4">{cellValue(record.ipv4)}</td>
                  <td data-label="System">{cellValue(record.system || record.model_number)}</td>
                  <td data-label="Serial Number">{cellValue(record.serial)}</td>
                  <td data-label="Status">
                    <span className="processor-firmware-report__status">
                      {cellValue(record.status ?? record.claimed)}
                    </span>
                  </td>
                  <td data-label="Firmware Version">
                    {restricted ? 'Restricted' : cellValue(record.firmware_version)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="focused-answer-text" role="status">
          No processors were found.
        </p>
      )}

    </section>
  );
}

function FocusedProcessorInventoryAnswer({ report }) {
  const summary = report.summary || {};
  const records = Array.isArray(report.records) ? report.records : null;
  const restricted = summary.processor_details_visible !== true;
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const inventoryRows = useMemo(
    () => (records || []).map((record) => {
      const floorNames = Array.isArray(record.floor_names)
        ? record.floor_names.filter((name) => typeof name === 'string' && name.trim())
        : [];
      return {
        floor: typeof record.floor === 'string' && record.floor.trim()
          ? record.floor
          : floorNames.length > 0
            ? floorNames.join(', ')
            : 'Not mapped',
        processor_id: record.processor_id ?? record.id ?? null,
        processor_name: restricted
          ? record.system ?? record.model_number ?? null
          : record.processor_name
            ?? record.name
            ?? record.system
            ?? record.model_number
            ?? record.server
            ?? null,
        ip_address: restricted ? null : record.ip_address ?? record.ipv4 ?? null,
        mac_address: restricted ? null : record.mac_address ?? record.mac ?? null,
        firmware_version: restricted ? null : record.firmware_version ?? null,
      };
    }),
    [records, restricted],
  );
  const totalProcessors = Number.isFinite(summary.total_processors)
    ? summary.total_processors
    : inventoryRows.length;
  const floorCount = Number.isFinite(summary.floors_covered)
    ? summary.floors_covered
    : new Set(
      inventoryRows
        .filter((record) => record.floor !== 'Not mapped')
        .flatMap((record) => record.floor.split(',').map((name) => name.trim())),
    ).size;
  const isComplete = (record) => (
    record.floor !== 'Not mapped'
    && [
      record.processor_id,
      record.processor_name,
      record.ip_address,
      record.mac_address,
      record.firmware_version,
    ].every((value) => value !== null && value !== undefined && String(value).trim())
  );
  const completeProcessors = restricted
    ? null
    : Number.isFinite(summary.complete_processors)
      ? summary.complete_processors
      : inventoryRows.filter(isComplete).length;
  const missingProcessors = restricted
    ? null
    : Number.isFinite(summary.processors_with_missing_fields)
      ? summary.processors_with_missing_fields
      : totalProcessors - completeProcessors;
  const firmwareAvailable = restricted
    ? null
    : Number.isFinite(summary.firmware_versions_available)
      ? summary.firmware_versions_available
      : inventoryRows.filter((record) => (
        record.firmware_version !== null
        && record.firmware_version !== undefined
        && String(record.firmware_version).trim()
      )).length;
  const firmwareCoverage = restricted
    ? 'Restricted'
    : totalProcessors > 0
      ? `${number(firmwareAvailable)} / ${number(totalProcessors)} (${Math.round(
        (firmwareAvailable / totalProcessors) * 100,
      )}%)`
      : 'Not available';
  const dataStatus = restricted
    ? 'Restricted'
    : totalProcessors === 0
      ? 'No data'
      : missingProcessors === 0
        ? 'Complete'
        : 'Partial';
  const dataStatusDetail = restricted
    ? 'Some fields are hidden for this role.'
    : totalProcessors === 0
      ? 'No processors in scope.'
      : `${number(completeProcessors)} complete · ${number(missingProcessors)} with missing fields`;
  const visibleRows = inventoryRows.slice(0, MAX_VISIBLE_PROCESSOR_INVENTORY_ROWS);

  const handleDownload = async () => {
    setExporting(true);
    setExportError('');
    try {
      const date = new Date().toISOString().slice(0, 10);
      await downloadCsv(
        inventoryRows,
        PROCESSOR_INVENTORY_CSV_COLUMNS,
        `lumyn_processor_inventory_${date}.csv`,
      );
    } catch (error) {
      console.error('Processor inventory CSV export failed.', error);
      setExportError('Unable to prepare the CSV download. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  const cellValue = (value, restrictedField = false) => (
    restricted && restrictedField
      ? 'Restricted'
      : value === null || value === undefined || value === ''
        ? 'Not available'
        : String(value)
  );

  return (
    <section
      className="focused-answer processor-inventory-report"
      aria-label="Processor network and firmware inventory"
      aria-busy={exporting}
    >
      <header className="processor-inventory-report__header">
        <div className="processor-inventory-report__title">
          <span className="processor-inventory-report__icon" aria-hidden="true">
            <Cpu size={18} />
          </span>
          <h3>Processor Network &amp; Firmware Inventory</h3>
        </div>
        <button
          type="button"
          className="processor-inventory-report__download"
          onClick={handleDownload}
          disabled={exporting}
        >
          <Download size={15} aria-hidden="true" />
          {exporting ? 'Preparing CSV…' : 'Download CSV'}
        </button>
      </header>

      <section className="processor-inventory-report__summary" aria-label="Processor inventory summary">
        <article>
          <span className="processor-inventory-report__metric-icon is-blue" aria-hidden="true">
            <Cpu size={17} />
          </span>
          <span className="processor-inventory-report__metric-copy">
            <span>Total Processors</span>
            <strong>{number(totalProcessors)}</strong>
          </span>
        </article>
        <article>
          <span className="processor-inventory-report__metric-icon is-green" aria-hidden="true">
            <Layers size={17} />
          </span>
          <span className="processor-inventory-report__metric-copy">
            <span>Floors Covered</span>
            <strong>{number(floorCount)}</strong>
          </span>
        </article>
        <article>
          <span className="processor-inventory-report__metric-icon is-green" aria-hidden="true">
            <Gauge size={17} />
          </span>
          <span className="processor-inventory-report__metric-copy">
            <span>Firmware Coverage</span>
            <strong>{firmwareCoverage}</strong>
          </span>
        </article>
        <article>
          <span className={`processor-inventory-report__metric-icon ${dataStatus === 'Complete' ? 'is-green' : 'is-purple'}`} aria-hidden="true">
            {dataStatus === 'Complete' ? <Check size={17} /> : <AlertTriangle size={17} />}
          </span>
          <span className="processor-inventory-report__metric-copy">
            <span>Data Status</span>
            <strong>{dataStatus}</strong>
            <small>{dataStatusDetail}</small>
          </span>
        </article>
      </section>

      {exportError && <p className="processor-inventory-report__error" role="alert">{exportError}</p>}

      <div
        className="processor-inventory-report__table-scroll"
        role="region"
        aria-label="Processor inventory records"
        tabIndex={0}
      >
        <table aria-label="Processor inventory records">
          <thead>
            <tr>
              <th scope="col">Floor</th>
              <th scope="col">Processor ID</th>
              <th scope="col">Processor Name</th>
              <th scope="col">IP Address</th>
              <th scope="col">MAC Address</th>
              <th scope="col">Firmware Version</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.length > 0 ? visibleRows.map((record, index) => (
              <tr key={`${record.processor_id ?? 'processor'}-${index}`}>
                <td data-label="Floor">
                  <span className="processor-inventory-report__cell-label">Floor</span>
                  {cellValue(record.floor)}
                </td>
                <td data-label="Processor ID">
                  <span className="processor-inventory-report__cell-label">Processor ID</span>
                  {cellValue(record.processor_id)}
                </td>
                <td data-label="Processor Name">
                  <span className="processor-inventory-report__cell-label">Processor Name</span>
                  {cellValue(record.processor_name)}
                </td>
                <td data-label="IP Address">
                  <span className="processor-inventory-report__cell-label">IP Address</span>
                  {cellValue(record.ip_address, true)}
                </td>
                <td data-label="MAC Address">
                  <span className="processor-inventory-report__cell-label">MAC Address</span>
                  {cellValue(record.mac_address, true)}
                </td>
                <td data-label="Firmware Version">
                  <span className="processor-inventory-report__cell-label">Firmware Version</span>
                  {cellValue(record.firmware_version, true)}
                </td>
              </tr>
            )) : (
              <tr>
                <td colSpan={6}>No processors were found in this report.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {inventoryRows.length > visibleRows.length && (
        <p className="processor-inventory-report__row-limit" role="status">
          Showing the first {number(visibleRows.length)} of {number(inventoryRows.length)} processors.
          Download CSV includes all {number(inventoryRows.length)} records.
        </p>
      )}
    </section>
  );
}

function formatReportTimestamp(value, timeZone) {
  if (!value) return 'Not available';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(value));
}

function formatOccupancyDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return 'Not available';
  const totalMinutes = Math.floor(seconds / 60);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days) return `${days}d ${hours}h ${minutes}m`;
  if (hours) return `${hours}h ${minutes}m`;
  return totalMinutes ? `${minutes}m` : 'Less than 1m';
}

function FocusedAfterHoursMeetingRoomsAnswer({ report }) {
  const summary = report.summary || {};
  const records = Array.isArray(report.records) ? report.records : [];
  const isHistorical = summary.mode === 'historical';
  const visibleRecords = isHistorical
    ? records.slice(0, MAX_VISIBLE_HISTORICAL_AFTER_HOURS_ROWS)
    : records;
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const schedule = summary.working_hours;
  const floorSchedules = Array.isArray(summary.working_hours_by_floor)
    ? summary.working_hours_by_floor
    : [];
  const hasFloorOverrides = floorSchedules.some((item) => item.override === true);
  const hasConfiguredHours = summary.employee_hours_configured === true;
  const noAuthorizedFloors = summary.state === 'no_authorized_floors';
  const needsConfiguration = summary.state === 'not_configured';
  const weekdayLabels = Array.isArray(schedule?.days)
    ? schedule.days.map((day) => day.charAt(0).toUpperCase() + day.slice(1)).join(', ')
    : '';
  const csvColumns = isHistorical
    ? HISTORICAL_AFTER_HOURS_ROOM_CSV_COLUMNS
    : AFTER_HOURS_ROOM_CSV_COLUMNS;
  const csvRows = useMemo(
    () => records.map((record) => (isHistorical
      ? {
        meeting_room: record.meeting_room ?? 'Not available',
        floor: record.floor ?? 'Not available',
        area: record.area ?? 'Not available',
        after_hours_occupancy: record.after_hours_occupancy ?? 'Not available',
        verified_duration: formatOccupancyDuration(record.verified_duration_seconds),
        first_verified: record.first_verified_at ?? 'Not available',
        last_verified: record.last_verified_at ?? 'Not available',
        coverage_status: record.coverage_status ?? 'Not available',
      }
      : {
        meeting_room: record.meeting_room ?? 'Not available',
        floor: record.floor ?? 'Not available',
        area: record.area ?? 'Not available',
        occupancy: record.occupancy ?? 'Not available',
        occupied_since: record.occupied_since ?? 'Not available',
        duration: formatOccupancyDuration(record.duration_seconds),
      })),
    [isHistorical, records],
  );
  const handleDownload = async () => {
    setExporting(true);
    setExportError('');
    try {
      const date = new Date().toISOString().slice(0, 10);
      await downloadCsv(
        csvRows,
        csvColumns,
        `lumyn_${isHistorical ? 'historical_' : ''}after_hours_meeting_rooms_${date}.csv`,
      );
    } catch (error) {
      console.error('After-hours meeting room CSV export failed.', error);
      setExportError('Unable to prepare the CSV download. Please try again.');
    } finally {
      setExporting(false);
    }
  };
  const currentTime = summary.current_local_time
    ? formatReportTimestamp(summary.current_local_time, summary.timezone)
    : null;
  const lastUpdated = formatReportTimestamp(
    summary.last_updated || report.captured_at,
    summary.timezone,
  );
  const roomCount = summary.occupied_meeting_rooms;
  const roomCountLabel = roomCount === null || roomCount === undefined
    ? noAuthorizedFloors
      ? 'No scope'
      : summary.unconfigured_floors
      ? `${number(records.length)}+`
      : hasConfiguredHours
        ? 'Partial'
        : 'Not configured'
    : `${number(roomCount)}${summary.unconfigured_floors ? '+' : ''}`;
  const verifiedRoomCount = summary.verified_meeting_rooms;
  const verifiedRoomCountLabel = verifiedRoomCount === null || verifiedRoomCount === undefined
    ? summary.verified_meeting_rooms_lower_bound > 0
      ? `At least ${number(summary.verified_meeting_rooms_lower_bound)}`
      : report.availability === 'partial'
        ? 'Incomplete'
        : report.availability === 'unavailable'
          ? 'Not available'
          : '0'
    : number(verifiedRoomCount);
  const durationLabel = summary.total_verified_after_hours_seconds === null
    || summary.total_verified_after_hours_seconds === undefined
    ? report.availability === 'partial' ? 'Incomplete' : 'Not available'
    : `${summary.duration_is_lower_bound ? 'At least ' : ''}${formatOccupancyDuration(summary.total_verified_after_hours_seconds)}`;
  const coverageLabel = report.availability === 'available'
    ? 'Verified'
    : report.availability === 'partial'
      ? 'Partial'
      : 'Not available';
  const historicalPeriod = Array.isArray(summary.period_by_floor)
    ? summary.period_by_floor
    : [];
  const floorsWithoutHours = Array.isArray(report.data_quality?.floors_without_schedule)
    ? report.data_quality.floors_without_schedule
    : [];
  const floorsWithoutRoomMapping = Array.isArray(report.data_quality?.floors_without_room_mapping)
    ? report.data_quality.floors_without_room_mapping
    : [];
  const distinctPeriodRanges = [...new Set(historicalPeriod.map(
    (item) => `${item.start_date} through ${item.end_date}`,
  ))];

  return (
    <section
      className="focused-answer after-hours-room-report"
      aria-label={isHistorical
        ? 'Historical after-hours meeting room occupancy'
        : 'Occupied meeting rooms after employee hours'}
      aria-busy={exporting}
    >
      <header className="after-hours-room-report__header">
        <div className="after-hours-room-report__title">
          <span className="after-hours-room-report__icon" aria-hidden="true">
            <Building2 size={18} />
          </span>
          <div>
            <h3>{isHistorical
              ? 'Historical After-Hours Meeting Room Occupancy'
              : 'Occupied Meeting Rooms — After Employee Hours'}</h3>
            <p>{isHistorical
              ? 'Meeting rooms verified as occupied outside configured employee working hours during the selected reporting period.'
              : 'Meeting rooms currently occupied outside configured employee working hours.'}</p>
          </div>
        </div>
        <button
          type="button"
          className="after-hours-room-report__download"
          onClick={handleDownload}
          disabled={exporting || csvRows.length === 0}
        >
          <Download size={15} aria-hidden="true" />
          {exporting ? 'Preparing CSV…' : 'Download CSV'}
        </button>
      </header>

      {isHistorical ? (
        <>
          <p className="after-hours-room-report__period">
            Reporting period: {summary.period_label || 'Selected historical period'}
            {distinctPeriodRanges.length > 1 && ' (local calendar dates vary by floor)'}
          </p>
          <section
            className="after-hours-room-report__summary after-hours-room-report__summary--historical"
            aria-label="Historical after-hours occupancy summary"
          >
            <article>
              <span>Meeting Rooms with Verified Occupancy</span>
              <strong>{verifiedRoomCountLabel}</strong>
            </article>
            <article>
              <span>Floors Covered</span>
              <strong>{number(summary.floors_covered ?? 0)}</strong>
            </article>
            <article>
              <span>Total Verified After-Hours Duration</span>
              <strong>{durationLabel}</strong>
            </article>
            <article>
              <span>Coverage Status</span>
              <strong>
                <span className={`after-hours-room-report__coverage after-hours-room-report__coverage--${coverageLabel.toLowerCase().replaceAll(' ', '-')}`}>
                  {coverageLabel}
                </span>
              </strong>
            </article>
          </section>
          <p className="after-hours-room-report__updated">Last updated: {lastUpdated}</p>
          {distinctPeriodRanges.length > 1 && (
            <details className="after-hours-room-report__schedule-details">
              <summary>Reporting dates by floor</summary>
              <ul>
                {historicalPeriod.map((item) => (
                  <li key={item.floor_id}>
                    <strong>{item.floor}</strong>
                    {`: ${item.start_date} through ${item.end_date} (${item.timezone})`}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      ) : (
        <section className="after-hours-room-report__summary" aria-label="After-hours occupancy summary">
          <article>
            <span>Occupied Meeting Rooms</span>
            <strong>{roomCountLabel}</strong>
          </article>
          <article>
            <span>Floors Affected</span>
            <strong>
              {noAuthorizedFloors
                ? 'No scope'
                : hasConfiguredHours
                  ? number(summary.floors_affected ?? 0)
                  : '—'}
            </strong>
          </article>
          <article>
            <span>Last Updated</span>
            <strong>{lastUpdated}</strong>
            {currentTime && <small>{summary.timezone}: {currentTime}</small>}
          </article>
        </section>
      )}

      {schedule && !hasFloorOverrides && !isHistorical && (
        <p className="after-hours-room-report__schedule">
          Configured hours: {weekdayLabels} · {schedule.start}–{schedule.end} ({schedule.timezone || summary.timezone})
        </p>
      )}
      {floorSchedules.length > 0 && (hasFloorOverrides || isHistorical) && (
        <details className="after-hours-room-report__schedule-details">
          <summary>{isHistorical ? 'Configured working hours by floor' : 'Working hours by floor'}</summary>
          <ul>
            {floorSchedules.map((item) => {
              const days = item.working_hours?.days
                ?.map((day) => day.charAt(0).toUpperCase() + day.slice(1))
                .join(', ');
              return (
                <li key={item.floor_id}>
                  <strong>{item.floor}</strong>
                  {item.working_hours
                    ? ` — ${days} · ${item.working_hours.start}–${item.working_hours.end} (${item.timezone})`
                    : ' — Employee hours not configured'}
                </li>
              );
            })}
          </ul>
        </details>
      )}
      {needsConfiguration && (
        <p className="after-hours-room-report__notice" role="status">
          Employee working hours are not configured. After-hours occupancy cannot be determined.
        </p>
      )}
      {!needsConfiguration && report.availability !== 'available' && report.data_quality?.note && (
        <p className="after-hours-room-report__notice" role="status">
          {report.data_quality.note}
        </p>
      )}
      {isHistorical && (floorsWithoutHours.length > 0 || floorsWithoutRoomMapping.length > 0) && (
        <details className="after-hours-room-report__schedule-details">
          <summary>Coverage limitations by floor</summary>
          <ul>
            {floorsWithoutHours.map((floor) => (
              <li key={`hours-${floor}`}>
                <strong>{floor}</strong>: working-hour configuration is missing.
              </li>
            ))}
            {floorsWithoutRoomMapping.map((floor) => (
              <li key={`mapping-${floor}`}>
                <strong>{floor}</strong>: meeting-room mapping is incomplete.
              </li>
            ))}
          </ul>
        </details>
      )}
      {exportError && <p className="after-hours-room-report__error" role="alert">{exportError}</p>}

      <div
        className="after-hours-room-report__table-scroll"
        role="region"
        aria-label={isHistorical ? 'Historical after-hours meeting rooms' : 'Occupied meeting rooms'}
        tabIndex={0}
      >
        <table aria-label={isHistorical
          ? 'Historical after-hours meeting room records'
          : 'Occupied meeting room records'}
        >
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Meeting Room</th>
              <th scope="col">Floor</th>
              <th scope="col">Area</th>
              {isHistorical ? (
                <>
                  <th scope="col">After-Hours Occupancy</th>
                  <th scope="col">Verified Duration</th>
                  <th scope="col">First Verified</th>
                  <th scope="col">Last Verified</th>
                  <th scope="col">Coverage</th>
                </>
              ) : (
                <>
                  <th scope="col">Occupancy</th>
                  <th scope="col">Occupied Since</th>
                  <th scope="col">Duration</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {visibleRecords.length > 0 ? visibleRecords.map((record, index) => (
              <tr key={`${record.floor_id ?? record.floor}-${record.meeting_room}-${index}`}>
                <td data-label="#">
                  <span className="after-hours-room-report__cell-label">#</span>
                  {index + 1}
                </td>
                <td data-label="Meeting Room">
                  <span className="after-hours-room-report__cell-label">Meeting Room</span>
                  {record.meeting_room || 'Not available'}
                </td>
                <td data-label="Floor">
                  <span className="after-hours-room-report__cell-label">Floor</span>
                  {record.floor || 'Not available'}
                </td>
                <td data-label="Area">
                  <span className="after-hours-room-report__cell-label">Area</span>
                  {record.area || 'Not available'}
                </td>
                {isHistorical ? (
                  <>
                    <td data-label="After-Hours Occupancy">
                      <span className="after-hours-room-report__cell-label">After-Hours Occupancy</span>
                      <span className={`after-hours-room-report__status${record.coverage_status === 'partial' ? ' is-partial' : ''}`}>
                        {record.after_hours_occupancy || 'Not available'}
                      </span>
                    </td>
                    <td data-label="Verified Duration">
                      <span className="after-hours-room-report__cell-label">Verified Duration</span>
                      {formatOccupancyDuration(record.verified_duration_seconds)}
                    </td>
                    <td data-label="First Verified">
                      <span className="after-hours-room-report__cell-label">First Verified</span>
                      {formatReportTimestamp(record.first_verified_at, record.timezone || summary.timezone)}
                    </td>
                    <td data-label="Last Verified">
                      <span className="after-hours-room-report__cell-label">Last Verified</span>
                      {formatReportTimestamp(record.last_verified_at, record.timezone || summary.timezone)}
                    </td>
                    <td data-label="Coverage">
                      <span className="after-hours-room-report__cell-label">Coverage</span>
                      {record.coverage_status === 'verified' ? 'Verified' : 'Partial'}
                    </td>
                  </>
                ) : (
                  <>
                    <td data-label="Occupancy">
                      <span className="after-hours-room-report__cell-label">Occupancy</span>
                      <span className="after-hours-room-report__status">{record.occupancy || 'Occupied'}</span>
                    </td>
                    <td data-label="Occupied Since">
                      <span className="after-hours-room-report__cell-label">Occupied Since</span>
                      {formatReportTimestamp(
                        record.occupied_since,
                        record.timezone || summary.timezone,
                      )}
                    </td>
                    <td data-label="Duration">
                      <span className="after-hours-room-report__cell-label">Duration</span>
                      {formatOccupancyDuration(record.duration_seconds)}
                    </td>
                  </>
                )}
              </tr>
            )) : (
              <tr>
                <td colSpan={isHistorical ? 9 : 7}>
                  {isHistorical
                    ? report.availability === 'available'
                      ? 'No verified after-hours occupancy was found during this reporting period.'
                      : report.availability === 'partial'
                        ? 'No verified after-hours occupancy was found; historical coverage is incomplete.'
                        : report.data_quality?.note || 'Historical after-hours data is not available.'
                    : hasConfiguredHours
                      ? 'No occupied meeting rooms were found in this report.'
                      : needsConfiguration
                        ? 'No meeting room results are shown until employee working hours are configured.'
                        : 'No authorized floors are available for this report.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {visibleRecords.length < records.length && (
        <p className="after-hours-room-report__row-limit" role="status">
          Showing the first {number(visibleRecords.length)} of {number(records.length)} rooms.
          Download CSV includes all {number(records.length)} records.
        </p>
      )}
    </section>
  );
}

function formatPercent(value) {
  return value === null || value === undefined ? 'Unknown' : `${number(value)}%`;
}

function UtilizationMetric({ title, metric, predicted = false }) {
  if (!metric) return null;
  const utilizationKey = predicted
    ? 'predicted_utilization_percent'
    : 'utilization_percent';
  const nonUtilizationKey = predicted
    ? 'predicted_non_utilization_percent'
    : 'non_utilization_percent';
  const numerator = predicted
    ? metric.valid_comparable_day_count
    : metric.occupied_seconds ?? metric.occupied_samples;
  const denominator = predicted
    ? metric.minimum_valid_days
    : metric.available_seconds ?? metric.valid_samples;
  const unit = metric.denominator_unit
    || (metric.available_seconds !== undefined ? 'seconds' : 'valid samples');
  return (
    <div className="utilization-kpi">
      <strong>{title}</strong>
      <span>Utilization <b>{formatPercent(metric[utilizationKey])}</b></span>
      <span>Non-utilization <b>{formatPercent(metric[nonUtilizationKey])}</b></span>
      {numerator !== undefined && numerator !== null && denominator !== undefined && denominator !== null && (
        <small>
          {predicted
            ? `${number(numerator)} comparable days · ${number(denominator)} required`
            : `${number(numerator)} occupied / ${number(denominator)} ${unit}`}
        </small>
      )}
      {!predicted && metric.areas_with_valid_data !== undefined && (
        <small>
          Coverage: {number(metric.areas_with_valid_data)} measured
          {metric.areas_unknown ? ` · ${number(metric.areas_unknown)} unknown` : ''}
        </small>
      )}
    </div>
  );
}

function formatCapturedUtc(value, includeSeconds = false) {
  const capturedAt = value ? new Date(value) : null;
  if (!capturedAt || Number.isNaN(capturedAt.getTime())) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...(includeSeconds ? { second: '2-digit' } : {}),
    hourCycle: 'h23',
    timeZone: 'UTC',
  }).formatToParts(capturedAt).map(({ type, value: partValue }) => [type, partValue]));
  return `${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute}${includeSeconds ? `:${parts.second}` : ''} UTC`;
}

function isForecastUtilizationReport(report) {
  const periodKind = report.filters?.reporting_period?.kind;
  return periodKind === 'predicted'
    || periodKind === 'forecast'
    || isRecord(report.summary?.forecast);
}

function isNonUtilizationPercentageQuestion(question) {
  return /\bnon[\s-]?utili[sz]ation\b/i.test(question)
    && /\bpercent(?:age)?\b/i.test(question);
}

function BuildingUtilizationReport({ asked, response, report, variant = 'utilization' }) {
  const nonUtilization = variant === 'non-utilization';
  const summary = report.summary || {};
  const duration = summary.duration_weighted || {};
  const samples = summary.valid_sample_counts || {};
  const quality = report.data_quality || {};
  const period = report.filters?.reporting_period || {};
  const periodStart = parseHistoricalDate(period.start_date);
  const periodLabel = period.kind === 'observed_to_date' && periodStart !== null
    ? `Today – ${formatHistoricalDate(periodStart)}`
    : period.label || period.date || 'Not available';
  const selectedAreas = [
    summary.selected_areas,
    quality.selected_areas,
    Array.isArray(report.filters?.area_ids)
      ? report.filters.area_ids.length
      : undefined,
  ].find(isFiniteMetric);
  const capturedAt = report.captured_at
    ? new Date(report.captured_at)
    : null;
  const hasCaptureTime = capturedAt && !Number.isNaN(capturedAt.getTime());
  const groups = reportGroups(report);
  const utilizationEvidence = (Array.isArray(response.evidence) ? response.evidence : [])
    .find((item) => item?.domain === 'utilization');
  const floorSummaries = groups.length
    ? groups
    : Array.isArray(report.floor_summaries)
      ? report.floor_summaries.filter(isRecord)
      : Array.isArray(utilizationEvidence?.floor_summaries)
        ? utilizationEvidence.floor_summaries.filter(isRecord)
        : [];
  const sources = [
    ...(Array.isArray(response.sources) ? response.sources : []),
    ...(Array.isArray(report.sources) ? report.sources : []),
    ...(Array.isArray(response.evidence)
      ? response.evidence.flatMap((item) => (Array.isArray(item?.sources) ? item.sources : []))
      : []),
  ]
    .map((source) => (typeof source === 'string' ? source : source?.source))
    .filter(Boolean)
    .filter((source, index, list) => list.indexOf(source) === index);
  const captureLabel = hasCaptureTime
    ? formatCapturedUtc(report.captured_at, nonUtilization)
    : null;
  const unavailableMappings = quality.unassigned_or_unresolved_area_ids;
  const staleDurationAreas = isFiniteMetric(quality.stale_duration_areas)
    ? quality.stale_duration_areas
    : 0;
  const staleSampleAreas = isFiniteMetric(quality.stale_sample_areas)
    ? quality.stale_sample_areas
    : 0;
  const staleDataNotes = [
    staleDurationAreas > 0
      ? `${number(staleDurationAreas)} time-weighted area${staleDurationAreas === 1 ? '' : 's'}`
      : null,
    staleSampleAreas > 0
      ? `${number(staleSampleAreas)} valid-sample area${staleSampleAreas === 1 ? '' : 's'}`
      : null,
  ].filter(Boolean);
  const metricValueKey = nonUtilization ? 'non_utilization_percent' : 'utilization_percent';
  const floorMetricLabel = nonUtilization ? 'Non-Utilization' : 'Time-Weighted Utilization';

  return (
    <section
      className="focused-answer focused-building-utilization"
      aria-label={nonUtilization ? 'Building non-utilization report' : 'Building utilization report'}
    >
      <header className="building-utilization-header">
        <div>
          <p>{nonUtilization ? 'Non-Utilization Report' : 'Building Utilization Report'}</p>
          <span>
            Reporting period: {periodLabel}
            {period.kind === 'observed_to_date' && ' · Period type: Observed to date'}
            {period.kind === 'predicted' && ' · Period type: Forecast'}
            {period.timezone ? ` · ${period.timezone}` : ''}
          </span>
          <span>Original question: “{asked}”</span>
        </div>
      </header>

      {nonUtilization && (
        <div className="utilization-primary-metric" aria-label="Building non-utilization">
          <span>Non-utilization:</span>
          <strong>{historicalPercent(duration.non_utilization_percent)}</strong>
        </div>
      )}

      {staleDataNotes.length > 0 && (
        <p className="building-utilization-warning" role="note">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>
            Stale readings were excluded from this report: {staleDataNotes.join(' and ')}. These readings are unknown, not unoccupied.
          </span>
        </p>
      )}

      <div className="historical-utilization-metrics">
        <HistoricalMetricCard
          title={nonUtilization ? 'Time-weighted (Duration-based)' : 'Time-Weighted Utilization'}
          value={historicalPercent(duration.utilization_percent)}
          badge={isFiniteMetric(duration.utilization_percent) ? 'Measured' : 'Unavailable'}
          tone="duration"
          rows={[
            ['Non-utilization', historicalPercent(duration.non_utilization_percent)],
            ['Occupied duration', `${metricValue(duration.occupied_seconds)} seconds`],
            ['Available duration', `${metricValue(duration.available_seconds)} seconds`],
            ['Valid areas', metricValue(duration.areas_with_valid_data)],
            ['Unknown areas', metricValue(duration.areas_unknown)],
            ['Coverage', historicalPercent(duration.coverage_percent)],
          ]}
        />
        <HistoricalMetricCard
          title={nonUtilization ? 'Valid-sample (Occupancy-based)' : 'Valid-Sample Utilization'}
          value={historicalPercent(samples.utilization_percent)}
          badge={isFiniteMetric(samples.utilization_percent) ? 'Valid samples' : 'Unavailable'}
          tone="samples"
          rows={[
            ['Non-utilization', historicalPercent(samples.non_utilization_percent)],
            ['Occupied samples', metricValue(samples.occupied_samples)],
            ['Valid samples', metricValue(samples.valid_samples)],
            ['Valid areas', metricValue(samples.areas_with_valid_data)],
            ['Unknown areas', metricValue(samples.areas_unknown)],
            ['Coverage', historicalPercent(samples.coverage_percent)],
          ]}
        />
      </div>

      {isFiniteMetric(unavailableMappings) && unavailableMappings > 0 && (
          <p className="building-utilization-warning" role="note">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>
              {number(unavailableMappings)} area mappings are unassigned or inconsistent and were excluded from floor totals. These areas are unknown, not unoccupied.
            </span>
          </p>
      )}

      <section
        className="building-utilization-floor-panel"
        aria-label={nonUtilization ? 'Floor-wise non-utilization' : 'Floor-wise utilization'}
      >
        <h4>{nonUtilization ? 'Floor-wise Non-Utilization (Time-weighted)' : 'Floor-Wise Utilization'}</h4>
        <div className="historical-utilization-table-scroll">
          <table aria-label={nonUtilization ? 'Floor time-weighted non-utilization' : 'Floor time-weighted utilization'}>
            <thead>
              <tr>
                <th scope="col">Floor</th>
                <th scope="col">{floorMetricLabel}</th>
              </tr>
            </thead>
            <tbody>
              {floorSummaries.map((group, index) => (
                <tr key={group.floor_id ?? group.floor_name ?? index}>
                  <th scope="row">{group.floor_name || 'Floor name unavailable'}</th>
                  <td>{historicalPercent(
                    group.summary?.duration_weighted?.[metricValueKey],
                  )}</td>
                </tr>
              ))}
              {!floorSummaries.length && (
                <tr>
                  <td colSpan={2}>No floor utilization data is available.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="building-utilization-quality" aria-label="Data coverage">
        <h4>Data Coverage</h4>
        <dl>
          <div><dt>Selected areas</dt><dd>{metricValue(selectedAreas)}</dd></div>
          <div>
            <dt>Time-weighted valid / unknown areas</dt>
            <dd>{metricValue(duration.areas_with_valid_data)} / {metricValue(duration.areas_unknown)}</dd>
          </div>
          <div>
            <dt>Valid-sample valid / unknown areas</dt>
            <dd>{metricValue(samples.areas_with_valid_data)} / {metricValue(samples.areas_unknown)}</dd>
          </div>
          <div>
            <dt>Unassigned / inconsistent mappings</dt>
            <dd>{metricValue(quality.unassigned_or_unresolved_area_ids)}</dd>
          </div>
        </dl>
      </section>

      <p className="building-utilization-captured">
        {captureLabel
          ? `Captured: ${captureLabel}`
          : 'Capture timestamp unavailable'}
        {sources.length > 0 && ` · Sources: ${sources.join('; ')}`}
      </p>
    </section>
  );
}

function reportDateLabel(value) {
  const parsed = parseHistoricalDate(value);
  return parsed === null ? value || 'Not available' : formatHistoricalDate(parsed);
}

function forecastStatusLabel(status) {
  if (status === 'available') return 'Available';
  if (status === 'insufficient_history') return 'Insufficient history';
  if (status === 'no_valid_denominator') return 'No valid denominator';
  return status ? String(status).replaceAll('_', ' ') : 'Not available';
}

function forecastValue(metric) {
  if (!metric || metric.predicted_utilization_percent === null
    || metric.predicted_utilization_percent === undefined) {
    return metric?.status === 'insufficient_history' ? 'Insufficient history' : 'Unavailable';
  }
  return formatPercent(metric.predicted_utilization_percent);
}

function forecastMetricRows(metric) {
  if (!metric) return [];
  const comparableDays = metric.valid_comparable_day_count;
  const minimumDays = metric.minimum_valid_days;
  const measurements = metric.valid_measurement_count;
  return [
    ['Predicted non-utilization', formatPercent(metric.predicted_non_utilization_percent)],
    [
      'Comparable days',
      comparableDays === null || comparableDays === undefined
        ? 'Not available'
        : `${number(comparableDays)}${minimumDays === null || minimumDays === undefined ? '' : ` of ${number(minimumDays)}`}`,
    ],
    [
      'Valid measurements',
      measurements === null || measurements === undefined
        ? 'Not available'
        : `${number(measurements)}${metric.measurement_unit ? ` ${metric.measurement_unit}` : ''}`,
    ],
    ['Required days', metric.minimum_valid_days ?? 'Not available'],
    ['Lookback period', metric.lookback_days == null ? 'Not available' : `${number(metric.lookback_days)} days`],
  ];
}

function ForecastUtilizationReport({ asked, response, report }) {
  const summary = report.summary || {};
  const forecasts = isRecord(summary.forecast) ? summary.forecast : {};
  const duration = forecasts.duration_weighted_facts
    || forecasts.duration_weighted
    || {};
  const samples = forecasts.valid_sample_counts || {};
  const period = report.filters?.reporting_period || {};
  const groups = reportGroups(report);
  const populatedGroups = groups.filter((group) => (
    Array.isArray(group.records) && group.records.length > 0
  ));
  const forecastDate = duration.forecast_for
    || samples.forecast_for
    || period.date
    || period.end_date;
  const floorNames = populatedGroups
    .map((group) => group.floor_name)
    .filter((name) => typeof name === 'string' && name.trim());
  const floorLabel = floorNames.length ? [...new Set(floorNames)].join(', ') : 'Not available';
  const areaRecords = populatedGroups.flatMap((group) => (
    group.records
  ));
  const areaCategory = report.filters?.area_category
    || report.filters?.area_categories?.join?.(', ')
    || areaRecords.find((record) => typeof record.area_category === 'string')?.area_category
    || areaRecords.find((record) => typeof record.category === 'string')?.category
    || (/\bcabin\b/i.test(asked) ? 'CABIN' : null);
  const capturedLabel = formatCapturedUtc(report.captured_at, true);
  const sources = [
    ...(Array.isArray(response.sources) ? response.sources : []),
    ...(Array.isArray(report.sources) ? report.sources : []),
    ...(Array.isArray(response.evidence)
      ? response.evidence.flatMap((item) => (Array.isArray(item?.sources) ? item.sources : []))
      : []),
  ]
    .map((source) => (typeof source === 'string' ? source : source?.source))
    .filter(Boolean);
  const method = duration.method || samples.method;
  const methodLabel = typeof method === 'string'
    ? `${method.charAt(0).toUpperCase()}${method.slice(1)}`
    : '';
  const lookbackDays = duration.lookback_days ?? samples.lookback_days;
  const comparableDates = [...new Set([
    ...(Array.isArray(duration.comparable_days) ? duration.comparable_days : []),
    ...(Array.isArray(samples.comparable_days) ? samples.comparable_days : []),
  ])];
  const quality = report.data_quality || {};
  const unassignedMappings = quality.unassigned_or_unresolved_area_ids;
  const caveats = (Array.isArray(response.evidence) ? response.evidence : [])
    .flatMap((item) => {
      const value = item?.coverage_and_caveats;
      if (typeof value === 'string') return [value];
      if (Array.isArray(value)) return value.filter((entry) => typeof entry === 'string');
      if (isRecord(value)) return Object.values(value).filter((entry) => typeof entry === 'string');
      return [];
    });
  const reportCaveats = [
    quality.coverage_and_caveats,
    quality.warnings,
    quality.configuration_warnings,
  ].flatMap((value) => {
    if (typeof value === 'string') return [value];
    if (Array.isArray(value)) return value.filter((entry) => typeof entry === 'string');
    if (isRecord(value)) return Object.values(value).filter((entry) => typeof entry === 'string');
    return [];
  });
  const explanation = typeof quality.note === 'string' ? quality.note : '';
  const warningMessages = [...new Set([
    ...(isFiniteMetric(unassignedMappings) && unassignedMappings > 0
      ? [`${number(unassignedMappings)} area mappings are unassigned or inconsistent and were excluded from floor totals. These areas are unknown, not unoccupied.`]
      : []),
    ...caveats,
    ...reportCaveats,
  ])];
  const primaryValue = isFiniteMetric(duration.predicted_utilization_percent)
    ? formatPercent(duration.predicted_utilization_percent)
    : forecastValue(duration);
  const getAreaMetric = (record, key) => (
    record.forecast?.[key]
    || record[key]
    || null
  );

  return (
    <section
      className="focused-answer focused-building-utilization forecast-utilization-report"
      aria-label="Forecast utilization report"
    >
      <header className="building-utilization-header forecast-utilization-header">
        <div>
          <p>{primaryValue === 'Unavailable' || primaryValue === 'Insufficient history'
            ? `Forecast utilization ${primaryValue.toLowerCase()}`
            : `Predicted Utilization: ${primaryValue}`}</p>
          <span>
            Forecast date: {reportDateLabel(forecastDate)}
            {floorLabel !== 'Not available' && ` · Floor: ${floorLabel}`}
            {areaCategory && ` · Area Category: ${areaCategory}`}
            {period.timezone ? ` · Timezone: ${period.timezone}` : ''}
          </span>
          <span>Original question: “{asked}”</span>
        </div>
        <span className="forecast-report-badge">FORECAST – NOT MEASURED DATA</span>
      </header>

      <div className="forecast-report-status">
        <strong>Status: {duration.status === 'available' ? 'Predicted' : forecastStatusLabel(duration.status)}</strong>
        <span>Predicted utilization: {primaryValue}</span>
      </div>

      <div className="historical-utilization-metrics">
        <HistoricalMetricCard
          title="Duration-Weighted Forecast"
          value={forecastValue(duration)}
          badge={forecastStatusLabel(duration.status)}
          tone="duration"
          rows={forecastMetricRows(duration)}
        />
        <HistoricalMetricCard
          title="Valid-Sample Forecast"
          value={forecastValue(samples)}
          badge={forecastStatusLabel(samples.status)}
          tone="samples"
          rows={forecastMetricRows(samples)}
        />
      </div>

      {(method || lookbackDays !== undefined || comparableDates.length > 0) && (
        <section className="building-utilization-quality forecast-methodology" aria-label="Forecast methodology">
          <h4>Forecast Method</h4>
          {methodLabel && <p>{methodLabel}</p>}
          {lookbackDays !== undefined && <p>Lookback period: {number(lookbackDays)} days</p>}
          {comparableDates.length > 0 && (
            <p>Comparable dates: {comparableDates.map(reportDateLabel).join(' · ')}</p>
          )}
        </section>
      )}

      {areaRecords.length > 0 ? populatedGroups.map((group) => (
        <section
          className="building-utilization-floor-panel forecast-area-panel"
          aria-label={`Area-wise forecast${group.floor_name ? ` – ${group.floor_name}` : ''}`}
          key={group.floor_id ?? group.floor_name}
        >
          <h4>Area-wise Forecast{group.floor_name ? ` – ${group.floor_name}` : ''}</h4>
          <div className="historical-utilization-table-scroll">
            <table aria-label={`${group.floor_name || 'Selected floor'} area forecast`}>
              <thead>
                <tr>
                  <th scope="col">Area</th>
                  <th scope="col">Duration-Weighted Forecast</th>
                  <th scope="col">Valid-Sample Forecast</th>
                  <th scope="col">Comparable Days (Duration / Samples)</th>
                </tr>
              </thead>
              <tbody>
                {group.records.map((record, index) => {
                  const durationMetric = getAreaMetric(record, 'duration_weighted_facts');
                  const sampleMetric = getAreaMetric(record, 'valid_sample_counts');
                  const comparableDays = (metric) => (
                    isFiniteMetric(metric?.valid_comparable_day_count)
                      ? `${number(metric.valid_comparable_day_count)} of ${number(metric.minimum_valid_days)}`
                      : 'Not available'
                  );
                  return (
                    <tr key={record.area_id ?? record.area_name ?? index}>
                      <th scope="row">
                        {record.area_name || record.name || 'Area unavailable'}
                        {record.area_path && <small>{record.area_path}</small>}
                      </th>
                      <td>
                        <strong>{forecastValue(durationMetric)}</strong>
                        <span className={`forecast-data-status is-${durationMetric?.status || 'unavailable'}`}>
                          {forecastStatusLabel(durationMetric?.status)}
                        </span>
                      </td>
                      <td>
                        <strong>{forecastValue(sampleMetric)}</strong>
                        <span className={`forecast-data-status is-${sampleMetric?.status || 'unavailable'}`}>
                          {forecastStatusLabel(sampleMetric?.status)}
                        </span>
                      </td>
                      <td>
                        Duration: {comparableDays(durationMetric)}
                        <br />
                        Samples: {comparableDays(sampleMetric)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )) : (
        <section className="building-utilization-floor-panel" aria-label="Area-wise forecast">
          <h4>Area-wise Forecast</h4>
          <p>No area-level forecast records are available.</p>
        </section>
      )}

      {explanation && <p className="forecast-report-explanation">{explanation}</p>}
      {warningMessages.map((message, index) => (
        <p className="building-utilization-warning" role="note" key={`${message}-${index}`}>
          <AlertTriangle size={15} aria-hidden="true" />
          <span>{message}</span>
        </p>
      ))}

      <p className="building-utilization-captured">
        {capturedLabel ? `Captured: ${capturedLabel}` : 'Capture timestamp unavailable'}
        {sources.length > 0 && ` · Sources: ${[...new Set(sources)].join('; ')}`}
      </p>
    </section>
  );
}

function isGeneralUtilizationPercentageQuestion(question) {
  return /^(?:what\s+is|what's)\s+(?:the\s+)?utili[sz]ation\s+percent(?:age)?[?.!]*$/i
    .test(question.trim().replace(/\s+/g, ' '));
}

function FocusedUtilizationAnswer({ asked, report }) {
  const period = report.filters?.reporting_period || {};
  const predicted = period.kind === 'predicted';
  const forecast = report.summary?.forecast || {};
  const durationSummary = predicted
    ? forecast.duration_weighted_facts
    : report.summary?.duration_weighted;
  const sampleSummary = predicted
    ? forecast.valid_sample_counts
    : report.summary?.valid_sample_counts;
  const metricKey = /\bnon[\s-]?utili[sz]ation\b/i.test(asked)
    ? 'predicted_non_utilization_percent'
    : 'predicted_utilization_percent';
  const measuredMetricKey = metricKey === 'predicted_non_utilization_percent'
    ? 'non_utilization_percent'
    : 'utilization_percent';
  const mainValue = (predicted
    ? durationSummary?.[metricKey]
    : durationSummary?.[measuredMetricKey]);
  const groups = report.groups || [];
  const quality = report.data_quality || {};
  const dateLabel = period.label || period.date || 'Requested period';
  const heading = mainValue === null || mainValue === undefined
    ? `${predicted ? 'Forecast' : 'Utilization'} unavailable`
    : `${predicted ? 'Predicted ' : ''}${/\bnon[\s-]?utili[sz]ation\b/i.test(asked) ? 'Non-utilization' : 'Utilization'}: ${number(mainValue)}%`;

  const metricForRecord = (record, basis) => {
    if (predicted) return record.forecast?.[basis] || null;
    return basis === 'duration_weighted_facts'
      ? {
        utilization_percent: record.duration_utilization_percent,
        non_utilization_percent: record.duration_non_utilization_percent,
        occupied_seconds: record.occupied_seconds,
        available_seconds: record.available_seconds,
        latest_observation_at: record.latest_observation_at,
      }
      : {
        utilization_percent: record.sample_utilization_percent,
        non_utilization_percent: record.sample_non_utilization_percent,
        occupied_samples: record.occupied_samples,
        valid_samples: record.valid_samples,
        unknown_samples: record.unknown_samples,
        latest_observation_at: record.latest_observation_at,
      };
  };
  const recordPercent = (metric) => (
    metric?.[predicted ? metricKey : measuredMetricKey]
  );
  const floorMetric = (group, basis) => predicted
    ? group.summary?.forecast?.[basis]
    : group.summary?.[basis === 'duration_weighted_facts' ? 'duration_weighted' : 'valid_sample_counts'];

  return (
    <section className="focused-answer focused-utilization" aria-label="Space utilization answer">
      <h3 className="focused-answer-title">{heading}</h3>
      <p className="focused-answer-meta">
        {predicted ? 'Forecast' : period.kind === 'observed_to_date' ? 'Observed to date' : 'Measured'}
        {' · '}{dateLabel}
        {period.timezone ? ` · ${period.timezone}` : ''}
        {report.captured_at ? ` · Captured ${new Date(report.captured_at).toLocaleString()}` : ''}
      </p>
      {report.availability === 'unavailable' && (
        <p className="focused-answer-text">
          No valid denominator is available. Missing or stale readings are unknown, not unoccupied.
        </p>
      )}
      {durationSummary || sampleSummary ? (
        <div className="utilization-kpi-grid" aria-label="Selected-scope percentages">
          <UtilizationMetric
            title={predicted ? 'Selected-scope forecast · duration-weighted' : 'Selected-scope · duration-weighted'}
            metric={durationSummary}
            predicted={predicted}
          />
          <UtilizationMetric
            title={predicted ? 'Selected-scope forecast · valid samples' : 'Selected-scope · valid samples'}
            metric={sampleSummary}
            predicted={predicted}
          />
        </div>
      ) : null}
      {groups.map((group) => {
        const durationFloor = floorMetric(group, 'duration_weighted_facts');
        const sampleFloor = floorMetric(group, 'valid_sample_counts');
        return (
          <section className="utilization-floor" key={group.floor_id ?? group.floor_name}>
            <header>
              <h4>{group.floor_name}</h4>
              {durationFloor && (
                <span>
                  Floor roll-up: {formatPercent(durationFloor[measuredMetricKey === 'utilization_percent'
                    ? predicted ? 'predicted_utilization_percent' : 'utilization_percent'
                    : predicted ? 'predicted_non_utilization_percent' : 'non_utilization_percent'])}
                  {' '}time-weighted
                </span>
              )}
            </header>
            {(durationFloor || sampleFloor) && (
              <div className="utilization-floor-rollups">
                <UtilizationMetric title="Floor roll-up · duration-weighted" metric={durationFloor} predicted={predicted} />
                <UtilizationMetric title="Floor roll-up · valid samples" metric={sampleFloor} predicted={predicted} />
              </div>
            )}
            <div className="utilization-table-scroll" role="region" aria-label={`${group.floor_name} area utilization`} tabIndex={0}>
              <table
                className="utilization-table"
                aria-label={`${group.floor_name} area utilization`}
              >
                <thead>
                  <tr>
                    <th scope="col">Area / full path</th>
                    <th scope="col">Time utilization</th>
                    <th scope="col">Time non-utilization</th>
                    <th scope="col">Valid-sample utilization</th>
                    <th scope="col">Valid-sample non-utilization</th>
                    <th scope="col">Coverage / latest observation</th>
                  </tr>
                </thead>
                <tbody>
                  {group.records.map((record, index) => {
                    const time = metricForRecord(record, 'duration_weighted_facts');
                    const samples = metricForRecord(record, 'valid_sample_counts');
                    const timeBasis = time?.available_seconds !== undefined
                      ? `${number(time.occupied_seconds)} / ${number(time.available_seconds)} seconds`
                      : time?.status === 'insufficient_history'
                        ? `${number(time.valid_comparable_day_count)} comparable days`
                        : 'No valid time denominator';
                    const sampleBasis = samples?.valid_samples !== undefined
                      ? `${number(samples.occupied_samples)} / ${number(samples.valid_samples)} valid samples`
                      : samples?.status === 'insufficient_history'
                        ? `${number(samples.valid_comparable_day_count)} comparable days`
                        : '';
                    return (
                      <tr key={`${record.area_id ?? record.area_path ?? index}-${index}`}>
                        <th scope="row">
                          <strong>{record.area_name || 'Area'}</strong>
                          <small>{record.area_path || 'Full area path unavailable'}</small>
                        </th>
                        <td>
                          <strong>{formatPercent(recordPercent(time))}</strong>
                          <small>{timeBasis}</small>
                        </td>
                        <td>{formatPercent(time?.[predicted ? 'predicted_non_utilization_percent' : 'non_utilization_percent'])}</td>
                        <td>
                          <strong>{formatPercent(recordPercent(samples))}</strong>
                          <small>{sampleBasis || (samples?.unknown_samples ? `${number(samples.unknown_samples)} unknown samples` : 'No valid samples')}</small>
                        </td>
                        <td>{formatPercent(samples?.[predicted ? 'predicted_non_utilization_percent' : 'non_utilization_percent'])}</td>
                        <td>
                          {time?.latest_observation_at || samples?.latest_observation_at
                            ? new Date(time?.latest_observation_at || samples?.latest_observation_at).toLocaleString()
                            : predicted
                              ? `${number(time?.valid_comparable_day_count || 0)} valid days`
                              : 'Unknown'}
                        </td>
                      </tr>
                    );
                  })}
                  {!group.records?.length && (
                    <tr>
                      <td colSpan={6}>No valid area measurements are available on this floor.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
      {(quality.unassigned_or_unresolved_area_ids > 0 || quality.stale_areas > 0) && (
        <p className="focused-data-quality">
          {quality.unassigned_or_unresolved_area_ids > 0
            ? `${number(quality.unassigned_or_unresolved_area_ids)} unresolved or inconsistent area mappings excluded. `
            : ''}
          {quality.stale_areas > 0
            ? `${number(quality.stale_areas)} stale areas. Missing readings remain unknown.`
            : 'Excluded or missing readings are unknown, not unoccupied.'}
        </p>
      )}
      <p className="focused-answer-meta">
        Basis: occupied seconds / available seconds and occupied / valid samples.
        {predicted && ` Forecast method: mean of valid comparable same-weekday daily percentages; ${number(durationSummary?.valid_comparable_day_count || 0)} valid days.`}
        {report.sources?.length > 0 && ` Sources: ${report.sources.map((source) => source.source).join(' · ')}`}
      </p>
    </section>
  );
}

const HISTORICAL_DATE_TOKEN = String.raw`(?:\d{4}-\d{2}-\d{2}|\d{1,2}(?:st|nd|rd|th)?\s+[a-z]{3,9}\s+\d{4}|[a-z]{3,9}\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})`;

const MONTH_NUMBER = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

function parseHistoricalDate(value) {
  if (typeof value !== 'string') return null;
  const iso = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  let year;
  let month;
  let day;
  if (iso) {
    [, year, month, day] = iso;
    month = Number(month) - 1;
    day = Number(day);
    year = Number(year);
  } else {
    const dayFirst = value.trim().match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\s+(\d{4})$/i);
    const monthFirst = value.trim().match(/^([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i);
    const match = dayFirst || monthFirst;
    if (!match) return null;
    const monthName = dayFirst ? match[2] : match[1];
    month = MONTH_NUMBER[monthName.slice(0, 3).toLowerCase()];
    day = Number(dayFirst ? match[1] : match[2]);
    year = Number(match[3]);
  }
  if (!Number.isInteger(month) || month < 0 || month > 11) return null;
  const timestamp = Date.UTC(year, month, day);
  const parsed = new Date(timestamp);
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month
    && parsed.getUTCDate() === day
    ? timestamp
    : null;
}

function requestedHistoricalRange(question) {
  const tokens = question.match(new RegExp(HISTORICAL_DATE_TOKEN, 'gi')) || [];
  if (tokens.length < 2) {
    if (tokens.length === 1) {
      const date = parseHistoricalDate(tokens[0]);
      return date === null ? null : { start: date, end: date };
    }
    const monthYear = question.match(
      /\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)\s*,?\s+(20\d{2})\b/i,
    );
    if (!monthYear) return null;
    const month = MONTH_NUMBER[monthYear[1].slice(0, 3).toLowerCase()];
    const year = Number(monthYear[2]);
    return {
      start: Date.UTC(year, month, 1),
      end: Date.UTC(year, month + 1, 0),
    };
  }
  const firstIndex = question.indexOf(tokens[0]);
  const secondIndex = question.indexOf(tokens[1], firstIndex + tokens[0].length);
  const rangeLead = question.slice(0, firstIndex);
  const separator = question.slice(firstIndex + tokens[0].length, secondIndex);
  if (!/\b(?:from|between)\b/i.test(rangeLead) || !/\b(?:to|through|until|and)\b/i.test(separator)) {
    return null;
  }
  const start = parseHistoricalDate(tokens[0]);
  const end = parseHistoricalDate(tokens[1]);
  return start !== null && end !== null && start <= end ? { start, end } : null;
}

function historicalDateParts(timestamp) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).formatToParts(new Date(timestamp));
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

function formatHistoricalDate(timestamp) {
  const { day, month, year } = historicalDateParts(timestamp);
  return `${day} ${month} ${year}`;
}

function formatHistoricalDateRange(start, end) {
  if (start === end) return formatHistoricalDate(start);
  const startParts = historicalDateParts(start);
  const endParts = historicalDateParts(end);
  if (startParts.year === endParts.year && startParts.month === endParts.month) {
    return `${startParts.day}–${endParts.day} ${endParts.month} ${endParts.year}`;
  }
  if (startParts.year === endParts.year) {
    return `${startParts.day} ${startParts.month}–${endParts.day} ${endParts.month} ${endParts.year}`;
  }
  return `${formatHistoricalDate(start)}–${formatHistoricalDate(end)}`;
}

function historicalMonthLabel(range) {
  const start = historicalDateParts(range.start);
  const end = historicalDateParts(range.end);
  const lastDay = new Date(Date.UTC(
    Number(start.year),
    MONTH_NUMBER[start.month.slice(0, 3).toLowerCase()] + 1,
    0,
  )).getUTCDate();
  return start.day === '1'
    && end.day === String(lastDay)
    && start.month === end.month
    && start.year === end.year
    ? `${start.month} ${start.year}`
    : null;
}

function historicalCoverageWarning(question, report) {
  const requested = requestedHistoricalRange(question);
  if (!requested) return null;
  const period = report.filters?.reporting_period || {};
  const actualStart = parseHistoricalDate(period.start_date);
  const actualEnd = parseHistoricalDate(period.end_date);
  if (actualStart === null || actualEnd === null) {
    return `The response does not include confirmed reporting dates for the requested ${formatHistoricalDateRange(requested.start, requested.end)} range.`;
  }
  if (actualStart > actualEnd) {
    return 'The reporting-period dates in this response are inconsistent; historical coverage could not be verified.';
  }
  if (actualStart === requested.start && actualEnd === requested.end) return null;
  const actualRange = formatHistoricalDateRange(actualStart, actualEnd);
  if (period.kind === 'observed_to_date' && actualStart === actualEnd) {
    const monthLabel = historicalMonthLabel(requested);
    if (monthLabel) {
      return `${monthLabel} historical data was requested, but the API returned today's data (${actualRange}). The ${monthLabel} occupancy percentage cannot be verified.`;
    }
    return `Historical data for ${formatHistoricalDateRange(requested.start, requested.end)} was requested, but the API returned today's data (${actualRange}). The requested-period occupancy percentage cannot be verified.`;
  }
  const actualDate = actualStart === actualEnd
    ? `${formatHistoricalDate(actualStart)} data`
    : `data from ${actualRange}`;
  return `Only ${actualDate} is present in this response. The requested ${formatHistoricalDateRange(requested.start, requested.end)} range is not covered.`;
}

function isFiniteMetric(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function metricValue(value) {
  return isFiniteMetric(value) ? number(value) : 'Not available';
}

function historicalPercent(value) {
  return isFiniteMetric(value) ? `${number(value)}%` : 'Unknown';
}

function sameAggregateMetric(metric, aggregate, keys) {
  if (!metric || !aggregate) return false;
  const compared = keys.filter((key) => (
    isFiniteMetric(metric[key]) && isFiniteMetric(aggregate[key])
  ));
  return compared.length >= 2 && compared.every((key) => (
    Math.abs(metric[key] - aggregate[key]) < 0.0001
  ));
}

function hasUnreliableFloorSummaries(groups, summary) {
  if (!groups.length) return false;
  const sampleSummary = summary.valid_sample_counts;
  const repeatedAggregate = groups.length > 1 && groups.every((group) => (
    sameAggregateMetric(
      group.summary?.valid_sample_counts,
      sampleSummary,
      ['occupied_samples', 'valid_samples', 'utilization_percent'],
    )
  ));
  const metrics = [
    summary.duration_weighted,
    summary.valid_sample_counts,
    summary,
    ...groups.flatMap((group) => [
      group.summary?.duration_weighted,
      group.summary?.valid_sample_counts,
      group.summary,
    ]),
  ].filter(isRecord);
  const invalidPercentages = metrics.some((metric) => (
    ['coverage_percent', 'utilization_percent', 'non_utilization_percent']
      .some((key) => isFiniteMetric(metric[key]) && (
        metric[key] < 0 || metric[key] > 100
      ))
  ));
  return repeatedAggregate || invalidPercentages;
}

function historicalFloorRows(response, report) {
  const groups = reportGroups(report);
  const scopedFloors = Array.isArray(response.scope?.floors)
    ? response.scope.floors.filter(isRecord)
    : [];
  const floors = scopedFloors.length
    ? scopedFloors
    : groups.map((group) => ({
      id: group.floor_id,
      name: group.floor_name,
    }));
  const seen = new Set();
  return floors.filter((floor) => {
    const key = floor.id ?? floor.name;
    if (key === undefined || key === null || seen.has(String(key))) return false;
    seen.add(String(key));
    return true;
  }).map((floor) => {
    const group = groups.find((candidate) => (
      floor.id !== undefined
      && floor.id !== null
      && candidate.floor_id !== undefined
      && String(candidate.floor_id) === String(floor.id)
    )) || groups.find((candidate) => (
      typeof floor.name === 'string'
      && typeof candidate.floor_name === 'string'
      && candidate.floor_name.toLowerCase() === floor.name.toLowerCase()
    ));
    return { floor, group };
  });
}

function HistoricalMetricCard({ title, value, badge, rows, tone }) {
  return (
    <section className={`historical-utilization-metric is-${tone}`}>
      <header>
        <strong>{title}</strong>
        <span className="historical-utilization-badge">{badge}</span>
      </header>
      <div className="historical-utilization-main-value">{value}</div>
      <dl>
        {rows.map(([label, content]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{content}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function FocusedHistoricalBuildingUtilizationAnswer({ asked, response, report }) {
  const summary = report.summary || {};
  const duration = summary.duration_weighted || {};
  const samples = summary.valid_sample_counts || {};
  const quality = report.data_quality || {};
  const filters = report.filters || {};
  const period = filters.reporting_period || {};
  const selectedAreas = [
    summary.selected_areas,
    quality.selected_areas,
    Array.isArray(filters.area_ids) ? filters.area_ids.length : undefined,
  ].find(isFiniteMetric);
  const durationAreas = duration.areas_with_valid_data;
  const sampleAreas = samples.areas_with_valid_data;
  const unknownSampleAreas = samples.areas_unknown;
  const mappingCount = quality.unassigned_or_unresolved_area_ids;
  const groups = reportGroups(report);
  const floorRows = historicalFloorRows(response, report);
  const unreliableFloors = hasUnreliableFloorSummaries(groups, summary);
  const requestedRange = requestedHistoricalRange(asked);
  const reportingWarning = historicalCoverageWarning(asked, report);
  const reportingMismatch = Boolean(reportingWarning);
  const actualStart = parseHistoricalDate(period.start_date);
  const actualEnd = parseHistoricalDate(period.end_date);
  const hasActualPeriod = actualStart !== null && actualEnd !== null;
  const requestedPeriodMatchesApi = Boolean(
    requestedRange
    && actualStart === requestedRange.start
    && actualEnd === requestedRange.end,
  );
  const durationWeightedDataAvailable = isFiniteMetric(duration.utilization_percent)
    && isFiniteMetric(duration.available_seconds)
    && duration.available_seconds > 0;
  const validSampleDataAvailable = isFiniteMetric(samples.utilization_percent)
    && isFiniteMetric(samples.valid_samples)
    && samples.valid_samples > 0;
  const historicalResultAvailable = requestedPeriodMatchesApi
    && report.availability !== 'unavailable'
    && (durationWeightedDataAvailable || validSampleDataAvailable);
  const dateLabel = actualStart !== null && actualEnd !== null
    ? formatHistoricalDateRange(actualStart, actualEnd)
    : period.label || 'Requested historical period';
  const capturedAt = report.captured_at
    ? new Date(report.captured_at)
    : null;
  const hasCaptureTime = capturedAt && !Number.isNaN(capturedAt.getTime());

  return (
    <section
      className="focused-answer historical-building-utilization"
      aria-label="Historical building occupancy report"
    >
      <header className="historical-utilization-header">
        <span className="historical-utilization-icon" aria-hidden="true">
          <Building2 size={18} />
        </span>
        <div>
          <p>Historical Building Occupancy / Utilization</p>
          <h3>Historical Building Occupancy / Utilization – Data Report</h3>
          <span>Building occupancy and space utilization based on available data.</span>
        </div>
        <span className="historical-utilization-period-badge">
          {period.kind === 'measured' ? 'Measured' : 'Historical'}
        </span>
      </header>

      <p className="historical-utilization-period">
        Reporting period: {requestedRange
          ? formatHistoricalDateRange(requestedRange.start, requestedRange.end)
          : dateLabel}
        {period.timezone ? ` · ${period.timezone}` : ''}
      </p>

      {reportingMismatch && (
        <p className="historical-utilization-actual-period">
          API reporting period: {actualStart !== null && actualEnd !== null
            ? formatHistoricalDateRange(actualStart, actualEnd)
            : 'Not available'}
        </p>
      )}

      {reportingWarning && (
        <p className="historical-utilization-warning" role="status">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>{reportingWarning}</span>
        </p>
      )}

      <div className="historical-utilization-metrics">
        <HistoricalMetricCard
          title="Duration-weighted occupancy"
          value={!requestedPeriodMatchesApi
            ? 'NOT AVAILABLE'
            : durationWeightedDataAvailable
              ? historicalPercent(duration.utilization_percent)
              : 'Unknown'}
          badge={!requestedPeriodMatchesApi
            ? 'Not verified'
            : historicalResultAvailable && durationWeightedDataAvailable
              ? 'Measured'
              : 'Unavailable'}
          tone="duration"
          rows={!requestedPeriodMatchesApi
            ? [
              ['Requested-period result', 'Not available'],
              ['Reason', 'Reporting-period mismatch'],
            ]
            : [
              ['Occupied seconds', metricValue(duration.occupied_seconds)],
              ['Available seconds', metricValue(duration.available_seconds)],
              ['Valid duration coverage', historicalPercent(duration.coverage_percent)],
              [
                'Areas with valid duration data',
                `${metricValue(durationAreas)} of ${metricValue(selectedAreas)}`,
              ],
            ]}
        />
        <HistoricalMetricCard
          title="Valid-sample occupancy (not duration-weighted)"
          value={!requestedPeriodMatchesApi
            ? 'NOT AVAILABLE'
            : validSampleDataAvailable
              ? historicalPercent(samples.utilization_percent)
              : 'Unknown'}
          badge={!requestedPeriodMatchesApi
            ? 'Not verified'
            : historicalResultAvailable && validSampleDataAvailable
              ? 'Valid samples'
              : 'Unavailable'}
          tone="samples"
          rows={!requestedPeriodMatchesApi
            ? [
              ['Requested-period result', 'Not available'],
              ['Reason', 'Reporting-period mismatch'],
            ]
            : [
              [
                'Occupied samples / valid samples',
                `${metricValue(samples.occupied_samples)} / ${metricValue(samples.valid_samples)}`,
              ],
              ['Non-utilization', historicalPercent(samples.non_utilization_percent)],
              ['Coverage (valid samples)', historicalPercent(samples.coverage_percent)],
              [
                'Areas with valid sample data',
                `${metricValue(sampleAreas)} of ${metricValue(selectedAreas)}`,
              ],
              ['Areas unknown (no valid samples)', metricValue(unknownSampleAreas)],
            ]}
        />
      </div>

      {reportingMismatch && hasActualPeriod && (
        <section
          className="historical-utilization-diagnostics"
          aria-label="Available measurements"
        >
          <h4>
            Available Measurement – {dateLabel}
          </h4>
          <p>
            {period.kind === 'observed_to_date'
              ? 'Current-day measurements, not the requested historical result.'
              : 'API measurements, not the requested historical result.'}
          </p>
          <div className="historical-utilization-metrics">
            <HistoricalMetricCard
              title="Duration-weighted measurement"
              value={historicalPercent(duration.utilization_percent)}
              badge={durationWeightedDataAvailable ? 'Data available' : 'Unavailable'}
              tone="duration"
              rows={[
                ['Occupied seconds', metricValue(duration.occupied_seconds)],
                ['Available seconds', metricValue(duration.available_seconds)],
                ['Valid duration coverage', historicalPercent(duration.coverage_percent)],
                [
                  'Areas with valid duration data',
                  `${metricValue(durationAreas)} of ${metricValue(selectedAreas)}`,
                ],
              ]}
            />
            <HistoricalMetricCard
              title="Valid-sample measurement (not duration-weighted)"
              value={historicalPercent(samples.utilization_percent)}
              badge={validSampleDataAvailable ? 'Data available' : 'Unavailable'}
              tone="samples"
              rows={[
                [
                  'Occupied samples / valid samples',
                  `${metricValue(samples.occupied_samples)} / ${metricValue(samples.valid_samples)}`,
                ],
                ['Non-utilization', historicalPercent(samples.non_utilization_percent)],
                ['Coverage (valid samples)', historicalPercent(samples.coverage_percent)],
                [
                  'Areas with valid sample data',
                  `${metricValue(sampleAreas)} of ${metricValue(selectedAreas)}`,
                ],
                ['Areas unknown (no valid samples)', metricValue(unknownSampleAreas)],
              ]}
            />
          </div>
        </section>
      )}

      {isFiniteMetric(mappingCount) && mappingCount > 0 && (
        <p className="historical-utilization-mapping-warning" role="note">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>
            {number(mappingCount)} area mapping{mappingCount === 1 ? ' is' : 's are'} unassigned or inconsistent and were excluded from floor totals; they are unknown, not unoccupied.
          </span>
        </p>
      )}

      {isFiniteMetric(quality.stale_areas) && quality.stale_areas > 0 && (
        <p className="historical-utilization-stale-warning" role="note">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>
            Latest data is stale for {number(quality.stale_areas)} areas. Missing time was not treated as unoccupied.
          </span>
        </p>
      )}

      <div className="historical-utilization-lower-grid">
        <section className="historical-utilization-floor-panel" aria-label="Floor roll-up summary">
          <h4><Building2 size={15} aria-hidden="true" /> Floor-wise Roll-up Summary</h4>
          {unreliableFloors && (
            <p className="historical-utilization-floor-warning" role="status">
              Floor-level results are not reliable because the source summaries contain inconsistent aggregate values.
            </p>
          )}
          <div className="historical-utilization-table-scroll">
            <table aria-label="Historical occupancy by floor">
              <thead>
                <tr>
                  <th scope="col">Sl. No.</th>
                  <th scope="col">Floor</th>
                  <th scope="col">Duration-weighted occupancy</th>
                  <th scope="col">Valid-sample occupancy</th>
                  <th scope="col">Sample coverage</th>
                  <th scope="col">Data status</th>
                </tr>
              </thead>
              <tbody>
                {floorRows.map(({ floor, group }, index) => {
                  const floorDuration = group?.summary?.duration_weighted;
                  const floorSamples = group?.summary?.valid_sample_counts;
                  const hasSummary = [floorDuration, floorSamples].some((metric) => (
                    isRecord(metric) && Object.values(metric).some(isFiniteMetric)
                  ));
                  return (
                    <tr key={String(floor.id ?? floor.name ?? index)}>
                      <td>{index + 1}</td>
                      <th scope="row">{floor.name || 'Floor name unavailable'}</th>
                      <td>{unreliableFloors || reportingMismatch
                        ? 'N/A'
                        : historicalPercent(floorDuration?.utilization_percent)}</td>
                      <td>{unreliableFloors || reportingMismatch
                        ? 'N/A'
                        : historicalPercent(floorSamples?.utilization_percent)}</td>
                      <td>{unreliableFloors || reportingMismatch
                        ? 'N/A'
                        : historicalPercent(floorSamples?.coverage_percent)}</td>
                      <td>
                        <span className={`historical-utilization-floor-status${unreliableFloors || reportingMismatch ? ' is-warning' : ''}`}>
                          {unreliableFloors
                            ? 'Data inconsistent'
                            : reportingMismatch
                              ? 'Not available — period mismatch'
                            : hasSummary
                              ? 'Available'
                              : 'No floor summary available'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {!floorRows.length && (
                  <tr>
                    <td colSpan={6}>
                      No authorized floor summaries are available in this response.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="historical-utilization-quality-panel" aria-label="Data quality">
          <h4><AlertTriangle size={15} aria-hidden="true" /> Data Quality</h4>
          <dl>
            <div><dt>Selected areas (in scope)</dt><dd>{metricValue(selectedAreas)}</dd></div>
            <div><dt>Areas with valid sample data</dt><dd>{metricValue(sampleAreas)}</dd></div>
            <div><dt>Areas unknown (no valid samples)</dt><dd>{metricValue(unknownSampleAreas)}</dd></div>
            <div><dt>Unassigned / unresolved mappings</dt><dd>{metricValue(mappingCount)}</dd></div>
            <div><dt>Stale areas (latest data)</dt><dd>{metricValue(quality.stale_areas)}</dd></div>
          </dl>
        </section>
      </div>

      {hasCaptureTime && (
        <p className="historical-utilization-captured">
          <span>Captured At: {capturedAt.toLocaleString()}</span>
          {report.sources?.length > 0 && (
            <span>
              Sources: {report.sources
                .map((source) => (typeof source === 'string' ? source : source?.source))
                .filter(Boolean)
                .join('; ')}
            </span>
          )}
        </p>
      )}
    </section>
  );
}

function isHistoricalWholeBuildingUtilizationQuestion(asked, report) {
  const wholeBuilding = /\b(?:whole[\s-]+building|entire building|building[-\s]+wide|all floors|all authorized floors)\b/i.test(asked);
  const percentage = /\b(?:occupancy|utili[sz]ation)\b/i.test(asked)
    && /\bpercent(?:age)?\b/i.test(asked);
  const explicitHistoricalPeriod = Boolean(requestedHistoricalRange(asked))
    || /\b(?:yesterday|last\s+(?:week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d+\s+(?:hours?|days?|weeks?|months?))|past\s+\d+\s+(?:hours?|days?|weeks?|months?)|previous\s+(?:week|month))\b/i.test(asked);
  return report.module === 'area_utilisation'
    && wholeBuilding
    && percentage
    && explicitHistoricalPeriod;
}

function DetailedReports({ reports }) {
  if (!reports.length) return null;
  return (
    <details className="response-disclosure response-disclosure--report">
      <summary>View detailed report</summary>
      <div className="response-disclosure-content">
        {reports.map((report, index) => (
          <StructuredReport
            key={`${report.module}-${report.captured_at}-${index}`}
            report={report}
          />
        ))}
      </div>
    </details>
  );
}

function ResponseSources({ items }) {
  if (!items.length) return null;
  return (
    <details className="response-disclosure response-disclosure--sources">
      <summary>View sources ({number(items.length)})</summary>
      <ul className="response-source-list">
      {items.map((item, index) => (
          <li key={`${item.source}-${item.captured_at || item.indexed_at || index}`}>
            <strong>{item.title || item.source}</strong>
            {(item.captured_at || item.indexed_at) && (
              <span>{new Date(item.captured_at || item.indexed_at).toLocaleString()}</span>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

function FocusedReportAnswer({ asked, response, reports }) {
  if (reports.length !== 1) return null;
  const modules = new Set(reports.map((report) => report.module));
  const processorInventoryReport = reports.find(
    (report) => report.module === 'processor_inventory',
  );
  if (processorInventoryReport) {
    return <FocusedProcessorInventoryAnswer report={processorInventoryReport} />;
  }
  const afterHoursRoomReport = reports.find(
    (report) => report.module === 'after_hours_meeting_rooms',
  );
  if (afterHoursRoomReport) {
    return <FocusedAfterHoursMeetingRoomsAnswer report={afterHoursRoomReport} />;
  }
  const processorFirmwareReport = reports.find(
    (report) => report.module === 'processor_firmware',
  );
  if (processorFirmwareReport) {
    return (
      <FocusedProcessorFirmwareAnswer
        report={processorFirmwareReport}
      />
    );
  }
  const utilizationReport = reports.find((report) => report.module === 'area_utilisation');
  if (utilizationReport) {
    if (isHistoricalWholeBuildingUtilizationQuestion(asked, utilizationReport)) {
      return (
        <FocusedHistoricalBuildingUtilizationAnswer
          asked={asked}
          response={response}
          report={utilizationReport}
        />
      );
    }
    if (isForecastUtilizationReport(utilizationReport)) {
      return (
        <ForecastUtilizationReport
          asked={asked}
          response={response}
          report={utilizationReport}
        />
      );
    }
    if (isNonUtilizationPercentageQuestion(asked)) {
      return (
        <BuildingUtilizationReport
          asked={asked}
          response={response}
          report={utilizationReport}
          variant="non-utilization"
        />
      );
    }
    if (isGeneralUtilizationPercentageQuestion(asked)) {
      return (
        <BuildingUtilizationReport
          asked={asked}
          response={response}
          report={utilizationReport}
        />
      );
    }
    return <FocusedUtilizationAnswer asked={asked} report={utilizationReport} />;
  }
  if (modules.has('occupancy')) {
    const data = getOccupancyData(response, reports, asked);
    if (data.askedForList || /\b(occupancy|occupied|unoccupied)\b/i.test(asked)) {
      return <FocusedOccupancyAnswer data={data} asked={asked} response={response} />;
    }
  }
  const deviceReport = reports.find((report) => report.module === 'device_health');
  if (deviceReport && /\b(offline|device|devices)\b/i.test(asked)) {
    return <FocusedDeviceAnswer report={deviceReport} asked={asked} response={response} />;
  }
  const energyReport = reports.find((report) => report.module === 'energy');
  if (energyReport && /\b(power|watt|watts|instantaneous)\b/i.test(asked)) {
    return <FocusedEnergyAnswer report={energyReport} response={response} />;
  }
  const alarmReport = reports.find((report) => report.module === 'alarms');
  if (alarmReport && /\b(alarm|alarms|fault|faults)\b/i.test(asked)) {
    return <FocusedAlarmAnswer report={alarmReport} response={response} />;
  }
  return null;
}

function shouldFocusReport(asked, reports) {
  if (reports.length !== 1) return false;
  const [report] = reports;
  if (report.module === 'processor_inventory') return true;
  if (report.module === 'processor_firmware') return true;
  if (report.module === 'after_hours_meeting_rooms') return true;
  if (report.module === 'area_utilisation') return true;
  if (report.module === 'occupancy') {
    return /\b(which|what|list|names?|occupancy|occupied|unoccupied)\b/i.test(asked);
  }
  if (report.module === 'device_health') {
    return /\b(offline|device|devices)\b/i.test(asked);
  }
  if (report.module === 'energy') {
    return /\b(power|watt|watts|instantaneous)\b/i.test(asked);
  }
  return report.module === 'alarms' && /\b(alarm|alarms|fault|faults)\b/i.test(asked);
}

function EnergySummary({ data }) {
  if (!data) return null;

  const currentPowerW = data.current_power_w ?? data.current_power ?? null;
  return (
    <section className="focused-answer" aria-label="Current power response">
      <h3 className="focused-answer-title">
        {currentPowerW === null || currentPowerW === undefined
          ? 'Current power unavailable'
          : `${number(currentPowerW)} W latest reported power`}
      </h3>
      {currentPowerW === null || currentPowerW === undefined
        ? <p className="focused-answer-text">No verified instantaneous power reading is available in this response.</p>
        : <p className="focused-answer-meta">Instantaneous power, not accumulated energy.</p>}
      {typeof data.stale_area_power_readings === 'number' && data.stale_area_power_readings > 0 && (
        <p className="focused-data-quality">
          {number(data.stale_area_power_readings)} stale last-known area reading(s) are included; they are not confirmed live power.
        </p>
      )}
      {typeof data.stale_area_readings === 'number' && data.stale_area_readings > 0 && (
        <p className="focused-data-quality">{number(data.stale_area_readings)} area readings are stale.</p>
      )}
      {typeof data.unknown_area_readings === 'number' && data.unknown_area_readings > 0 && (
        <p className="focused-data-quality">{number(data.unknown_area_readings)} area readings have unknown status.</p>
      )}
    </section>
  );
}

function FeedbackControls({ asked, response, messageId, api }) {
  const [choice, setChoice] = useState('');
  const [correction, setCorrection] = useState('');
  const [state, setState] = useState('idle');
  const [notice, setNotice] = useState('');

  if (!response || !api?.submitIntelligenceFeedback) return null;

  const buildPayload = (status, correctedAnswer) => {
    const scope = response.scope && typeof response.scope === 'object' ? response.scope : {};
    const firstFloor = Array.isArray(scope.floors) ? scope.floors.find((floor) => floor && floor.id) : null;
    return {
      question: asked,
      original_answer: String(response.answer || ''),
      feedback_status: status,
      ...(correctedAnswer ? { corrected_answer: correctedAnswer } : {}),
      resolved_intent: response.intent || null,
      ...(firstFloor ? { floor_id: firstFloor.id, floor_name: firstFloor.name } : {}),
      query_params: {
        scope,
        content_type: response.content_type || null,
        captured_at: response.captured_at || null,
      },
      source_refs: Array.isArray(response.sources) ? response.sources : [],
      model_id: response.model?.model || null,
    };
  };

  const submit = async (status, correctedAnswer) => {
    if (state === 'busy' || state === 'done') return;
    setState('busy');
    setNotice('');
    try {
      await api.submitIntelligenceFeedback(buildPayload(status, correctedAnswer));
      setState('done');
      setChoice('');
      setCorrection('');
      setNotice('Saved locally for review. Corrections are verified before they are used.');
    } catch (error) {
      setState('error');
      setNotice(api.readIntelligenceError(error));
    }
  };

  return (
    <div className="feedback-controls" role="group" aria-label={`Feedback for answer ${messageId}`}>
      <span className="feedback-prompt">Was this answer correct?</span>
      <button
        type="button"
        className="feedback-button"
        disabled={state === 'busy' || state === 'done'}
        onClick={() => submit('correct')}
      >
        Correct
      </button>
      <button
        type="button"
        className="feedback-button"
        disabled={state === 'busy' || state === 'done'}
        aria-pressed={choice === 'incorrect'}
        onClick={() => setChoice((prev) => (prev === 'incorrect' ? '' : 'incorrect'))}
      >
        Incorrect
      </button>
      <button
        type="button"
        className="feedback-button"
        disabled={state === 'busy' || state === 'done'}
        aria-pressed={choice === 'corrected'}
        onClick={() => setChoice((prev) => (prev === 'corrected' ? '' : 'corrected'))}
      >
        Submit correction
      </button>
      {(choice === 'incorrect' || choice === 'corrected') && (
        <div className="feedback-correction">
          <textarea
            aria-label="Correction"
            placeholder={choice === 'incorrect' ? 'Optional: what was wrong?' : 'Type the correct answer…'}
            value={correction}
            maxLength={4000}
            rows={2}
            onChange={(event) => setCorrection(event.target.value.slice(0, 4000))}
          />
          <div className="feedback-actions">
            <button
              type="button"
              className="feedback-submit"
              disabled={state === 'busy' || (choice === 'corrected' && !correction.trim())}
              onClick={() => submit(choice, correction.trim() || undefined)}
            >
              Send
            </button>
            <button
              type="button"
              className="feedback-cancel"
              disabled={state === 'busy'}
              onClick={() => { setChoice(''); setCorrection(''); }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {notice && (
        <div className={`feedback-notice${state === 'error' ? ' error' : ''}`} role={state === 'error' ? 'alert' : 'status'}>
          {notice}
        </div>
      )}
    </div>
  );
}

function shouldRenderFloorwiseOccupancyDashboard(asked, response) {
  const isFloorwiseQuestion = /\boccup\w*\b/i.test(asked)
    && (/\b(?:by|across)\s+floors?\b|\bfloor[-\s]?wise\b/i.test(asked));
  const hasFloorScope = Array.isArray(response.scope?.floors);
  const hasAreaRecords = Array.isArray(response.evidence)
    && response.evidence.some((item) => (
      isRecord(item)
      && item.domain === 'occupancy'
      && Array.isArray(item.records)
    ));
  return isFloorwiseQuestion && hasFloorScope && hasAreaRecords;
}

function ChatMessage({ asked, response, messageId, api }) {
  if (!response) {
    return (
      <div className="message-row user" role="group" aria-label="Your question">
        <div className="message-bubble">{asked}</div>
      </div>
    );
  }
  const structuredReports = responseReports(response);
  const hasInternalProcessorReport = structuredReports.some(
    (report) => (
      report.module === 'processor_firmware'
      || report.module === 'processor_inventory'
      || report.module === 'after_hours_meeting_rooms'
    ),
  );
  const focusedAnswer = shouldFocusReport(asked, structuredReports)
    ? <FocusedReportAnswer asked={asked} response={response} reports={structuredReports} />
    : null;
  const floorwiseDashboard = shouldRenderFloorwiseOccupancyDashboard(asked, response)
    ? <OccupancyIntelligenceDashboard response={response} />
    : null;
  const hasOccupancyEvidence = response.evidence?.some((item) => (
    isRecord(item)
    && (
      isRecord(item.floor_summary)
      || (
        typeof item.source === 'string'
        && /occupancy/i.test(item.source)
        && (typeof item.occupied === 'number' || typeof item.unoccupied === 'number')
      )
    )
  ));
  const occupancyView = response.intent === 'occupancy' || hasOccupancyEvidence
    ? getOccupancyData(response, structuredReports, asked)
    : null;
  const evidenceOccupancyAnswer = occupancyView
    && occupancyView.hasOccupancyData
    && /\b(occupancy|occupied|unoccupied)\b/i.test(asked)
    ? <FocusedOccupancyAnswer data={occupancyView} asked={asked} response={response} />
    : null;
  const finalFocusedAnswer = floorwiseDashboard || focusedAnswer || evidenceOccupancyAnswer;
  const energyData = response.intent === 'energy' && /\b(power|watt|watts|instantaneous)\b/i.test(asked)
    ? response.evidence?.find((item) => (
      item.current_power_w !== undefined
      || item.fresh_area_power_readings !== undefined
      || item.total_energy_kwh !== undefined
      || item.month_to_date?.total_energy_kwh !== undefined
    ))
    : null;

  return (
    <>
      <div className="message-row user" role="group" aria-label="Your question">
        <div className="message-bubble">{asked}</div>
      </div>
      <div className="message-row assistant" role="group" aria-label="Lumyn AI response">
        <span className="message-avatar"><Sparkles size={13} /></span>
        <div className={`message-bubble${finalFocusedAnswer || energyData ? ' message-bubble--structured' : ''}`}>
          <UnifiedMessageRenderer
            content={finalFocusedAnswer || energyData ? '' : response.answer}
            contentType={response.content_type || 'plain_text'}
            question={asked}
            responseData={response}
          >
            {finalFocusedAnswer || (energyData
              ? <EnergySummary data={energyData} />
              : null)}
            {!finalFocusedAnswer
              && !energyData
              && !structuredReports.length
              && response.model?.explanation && (
              <div className="message-meta">Local model explanation (not authoritative): {response.model.explanation}</div>
            )}
          </UnifiedMessageRenderer>
          {!hasInternalProcessorReport && (
            <ResponseSources items={responseSources(response, structuredReports)} />
          )}
          {!hasInternalProcessorReport && !floorwiseDashboard && structuredReports.length > 0 && (
            <DetailedReports reports={structuredReports} />
          )}
          <FeedbackControls asked={asked} response={response} messageId={messageId} api={api} />
        </div>
      </div>
    </>
  );
}

function RecordList({ rows, emptyMessage, renderRow }) {
  if (!rows?.length) return <p className="empty-copy">{emptyMessage}</p>;
  return <div className="row-list">{rows.map(renderRow)}</div>;
}

export default function IntelligencePage({ api = defaultIntelligenceApi } = {}) {
  const session = UseAuth();
  const [section, setSection] = useState('overview');
  const [navCollapsed, setNavCollapsed] = useState(() => matchesMedia('(max-width: 1024px)'));
  const [floorId, setFloorId] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [overview, setOverview] = useState(null);
  const [liveOccupancy, setLiveOccupancy] = useState(null);
  const [occupancyDashboardResponse, setOccupancyDashboardResponse] = useState(null);
  const [occupancyDashboardLoading, setOccupancyDashboardLoading] = useState(false);
  const [occupancyDashboardError, setOccupancyDashboardError] = useState('');
  const [overviewLoaded, setOverviewLoaded] = useState(false);
  const [overviewError, setOverviewError] = useState('');
  const [loading, setLoading] = useState(true);
  const [question, setQuestion] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState('');
  const [failedQuestion, setFailedQuestion] = useState('');
  const [messages, setMessages] = useState([]);
  const [localDocumentsOpen, setLocalDocumentsOpen] = useState(false);
  const [localDocuments, setLocalDocuments] = useState([]);
  const [documentQuery, setDocumentQuery] = useState('');
  const [documentResults, setDocumentResults] = useState([]);
  const [documentBusy, setDocumentBusy] = useState(false);
  const [documentError, setDocumentError] = useState('');
  const [documentNotice, setDocumentNotice] = useState('');
  const [writeBusy, setWriteBusy] = useState(false);
  const [writeNotice, setWriteNotice] = useState('');
  const [writeError, setWriteError] = useState('');
  const documentInputRef = useRef(null);
  const composerInputRef = useRef(null);
  const chatMessagesRef = useRef(null);
  const scrollToLatestRef = useRef(false);

  useEffect(() => {
    const compactNavigation = window.matchMedia?.('(max-width: 1024px)');
    if (!compactNavigation) return undefined;
    const updateResponsiveState = () => {
      if (compactNavigation) setNavCollapsed(compactNavigation.matches);
    };
    compactNavigation?.addEventListener?.('change', updateResponsiveState);
    return () => {
      compactNavigation?.removeEventListener?.('change', updateResponsiveState);
    };
  }, []);

  useEffect(() => {
    const textarea = composerInputRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    const nextHeight = Math.min(textarea.scrollHeight, 132);
    textarea.style.height = `${Math.max(42, nextHeight)}px`;
    textarea.style.overflowY = textarea.scrollHeight > 132 ? 'auto' : 'hidden';
  }, [question]);

  useEffect(() => {
    const chat = chatMessagesRef.current;
    if (!chat) return;
    if (scrollToLatestRef.current) {
      chat.scrollTop = chat.scrollHeight;
      scrollToLatestRef.current = false;
    }
  }, [messages]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setOverviewError('');
    api.getIntelligenceOverview(floorId || undefined)
      .then((result) => {
        if (active) {
          setOverview(result);
          setOverviewLoaded(true);
        }
      })
      .catch((error) => {
        if (active) setOverviewError(api.readIntelligenceError(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [api, floorId, refreshKey]);

  useEffect(() => {
    if (!overview || section !== 'overview') return undefined;

    let active = true;
    const permittedFloors = overview.scope?.available_floors || overview.scope?.floors || [];
    const floors = floorId
      ? permittedFloors.filter((floor) => String(floor.id) === String(floorId))
      : overview.scope?.floors || [];
    setLiveOccupancy({ availability: 'loading', source: 'live processor LEAP /area/status' });

    if (!floors.length) {
      setLiveOccupancy({
        availability: 'unavailable',
        source: 'live processor LEAP /area/status',
        summary: { occupied: 0, unoccupied: 0, stale: 0, unknown: 0, areas_without_observation: 0 },
        areas: [],
        error: 'No permitted floors are available for a live occupancy read.',
      });
      return () => { active = false; };
    }

    Promise.allSettled(floors.map((floor) => api.getLiveOccupancyByFloor(floor.id)))
      .then((results) => {
        if (!active) return;
        const capturedAt = new Date().toISOString();
        const floorNames = new Map(floors.map((floor) => [String(floor.id), floor.name]));
        const successfulFloorIds = new Set();
        const areas = [];
        const errors = [];
        let unreachableProcessor = false;

        results.forEach((result, index) => {
          const floor = floors[index];
          if (result.status === 'rejected') {
            errors.push(api.readIntelligenceError(result.reason));
            return;
          }
          const payload = result.value;
          if (payload?.status !== 'success' || !Array.isArray(payload.areas)) {
            errors.push(`${floor.name}: live occupancy returned an invalid response.`);
            return;
          }
          successfulFloorIds.add(String(floor.id));
          payload.areas.forEach((area) => {
            const processorReachable = area.processor_reachable !== false;
            unreachableProcessor ||= !processorReachable;
            const status = String(area.occupancy_status || '').trim().toLowerCase();
            areas.push({
              area_id: area.id,
              area_name: area.name,
              floor_id: area.floor_id,
              floor_name: floorNames.get(String(area.floor_id)) || floor.name,
              status: processorReachable && (status === 'occupied' || status === 'unoccupied')
                ? status
                : 'unknown',
              observed_at: processorReachable ? capturedAt : null,
              live_status_available: processorReachable,
            });
          });
        });

        const inventory = overview.occupancy?.areas || [];
        floors.forEach((floor) => {
          if (successfulFloorIds.has(String(floor.id))) return;
          inventory
            .filter((area) => String(area.floor_id) === String(floor.id))
            .forEach((area) => {
              areas.push({
                ...area,
                status: 'unknown',
                observed_at: null,
                live_status_available: false,
              });
            });
        });

        const occupied = areas.filter((area) => area.status === 'occupied').length;
        const unoccupied = areas.filter((area) => area.status === 'unoccupied').length;
        const availability = successfulFloorIds.size === 0
          ? 'unavailable'
          : errors.length || unreachableProcessor
            ? 'partial'
            : 'available';
        setLiveOccupancy({
          availability,
          captured_at: capturedAt,
          source: 'live processor LEAP /area/status',
          summary: {
            occupied,
            unoccupied,
            stale: 0,
            unknown: areas.length - occupied - unoccupied,
            areas_without_observation: 0,
          },
          areas,
          error: errors[0] || null,
        });
      });

    return () => { active = false; };
  }, [api, floorId, overview, section]);

  useEffect(() => {
    if (!overviewLoaded || section !== 'occupancy') return undefined;

    let active = true;
    setOccupancyDashboardLoading(true);
    setOccupancyDashboardError('');
    setOccupancyDashboardResponse(null);
    api.postIntelligenceQuestion({
      question: 'Show occupancy by floor right now',
      ...(floorId ? { floor_id: Number(floorId) } : {}),
    })
      .then((response) => {
        if (active) setOccupancyDashboardResponse(response);
      })
      .catch((error) => {
        if (active) setOccupancyDashboardError(api.readIntelligenceError(error));
      })
      .finally(() => {
        if (active) setOccupancyDashboardLoading(false);
      });

    return () => { active = false; };
  }, [api, floorId, overviewLoaded, refreshKey, section]);

  const startNewChat = useCallback(() => {
    setMessages([]);
    scrollToLatestRef.current = false;
    setQuestion('');
    setChatError('');
    setFailedQuestion('');
    setLocalDocumentsOpen(false);
  }, []);

  const submitQuestion = useCallback(async (rawQuestion) => {
    const text = rawQuestion.trim();
    if (!text || chatBusy) return;
    setChatBusy(true);
    setChatError('');
    setFailedQuestion('');
    try {
      const response = await api.postIntelligenceQuestion({
        question: text,
        ...(floorId ? { floor_id: Number(floorId) } : {}),
      });
      const normalizedResponse = normalizeChatResponse(response);
      const chat = chatMessagesRef.current;
      scrollToLatestRef.current = !chat || isNearChatBottom(chat);
      setMessages((previous) => [
        ...previous,
        {
          question: text,
          response: normalizedResponse,
          id: `${Date.now()}-${previous.length}`,
        },
      ]);
      setQuestion('');
    } catch (error) {
      setChatError(api.readIntelligenceError(error));
      setFailedQuestion(text);
    } finally {
      setChatBusy(false);
    }
  }, [api, chatBusy, floorId]);

  const sendQuestion = useCallback((event) => {
    event.preventDefault();
    void submitQuestion(question);
  }, [question, submitQuestion]);

  const refreshLocalDocuments = useCallback(async () => {
    try {
      const result = await api.listLocalDocuments();
      setLocalDocuments(result.documents || []);
      setDocumentError('');
    } catch (error) {
      setDocumentError(api.readIntelligenceError(error));
    }
  }, [api]);

  useEffect(() => {
    if (section === 'assistant') {
      void refreshLocalDocuments();
    }
  }, [refreshLocalDocuments, section]);

  const handleDocumentUpload = useCallback(async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setDocumentBusy(true);
    setDocumentError('');
    setDocumentNotice('');
    try {
      const result = await api.uploadLocalDocument(file);
      setDocumentNotice(`Indexed ${result.title} on this workstation.`);
      await refreshLocalDocuments();
    } catch (error) {
      setDocumentError(api.readIntelligenceError(error));
    } finally {
      setDocumentBusy(false);
    }
  }, [api, refreshLocalDocuments]);

  const handleDocumentSearch = useCallback(async (event) => {
    event.preventDefault();
    const query = documentQuery.trim();
    if (!query || documentBusy) return;
    setDocumentBusy(true);
    setDocumentError('');
    setDocumentNotice('');
    try {
      const result = await api.searchLocalDocuments(query);
      setDocumentResults(result.documents || []);
      if (!result.documents?.length) setDocumentNotice('No matching local documents were found.');
    } catch (error) {
      setDocumentError(api.readIntelligenceError(error));
    } finally {
      setDocumentBusy(false);
    }
  }, [api, documentBusy, documentQuery]);

  const handleDocumentDelete = useCallback(async (documentId) => {
    setDocumentBusy(true);
    setDocumentError('');
    try {
      await api.deleteLocalDocument(documentId);
      setLocalDocuments((previous) => previous.filter((item) => item.id !== documentId));
      setDocumentResults((previous) => previous.filter((item) => item.id !== documentId));
      setDocumentNotice('Local document deleted.');
    } catch (error) {
      setDocumentError(api.readIntelligenceError(error));
    } finally {
      setDocumentBusy(false);
    }
  }, [api]);

  const resolveDriver = useCallback(async (driverId) => {
    if (!driverId || writeBusy) return;
    setWriteBusy(true);
    setWriteError('');
    setWriteNotice('');
    try {
      await api.resolveDriverError(driverId);
      setWriteNotice('Driver error marked resolved in the local database.');
      setRefreshKey((value) => value + 1);
    } catch (error) {
      setWriteError(api.readIntelligenceError(error));
    } finally {
      setWriteBusy(false);
    }
  }, [api, writeBusy]);

  const floorOptions = overview?.scope?.available_floors || overview?.scope?.floors || [];
  const canWrite = overview?.permissions?.write === true;
  const occupancy = liveOccupancy;
  const energy = overview?.energy;
  const devices = overview?.devices;
  const alarms = overview?.alarms;
  const shades = overview?.shades;

  const floorLabel = floorId
    ? (floorOptions.find((floor) => String(floor.id) === String(floorId))?.name || 'selected floor')
    : 'all permitted floors';
  const roleLabel = session.role === 'Superadmin' ? 'Super Admin' : (session.role || 'Signed in');
  const who = session.name ? `${session.name} (${roleLabel})` : roleLabel;
  const occupancyTotal = sumKeys(occupancy?.summary, ['occupied', 'unoccupied', 'stale', 'unknown', 'areas_without_observation']);
  const deviceTotal = sumKeys(devices?.summary, ['online', 'offline', 'stale', 'unknown']);
  const powerAreas = (energy?.areas || []).filter((area) => area.instantaneous_power_w !== null && area.instantaneous_power_w !== undefined);
  const chartRows = powerAreas.length
    ? powerAreas.map((area) => ({ label: area.area_name || `Area ${area.area_id}`, value: Number(area.instantaneous_power_w) || 0 }))
    : (energy?.summary?.current_power_w === null || energy?.summary?.current_power_w === undefined
      ? []
      : [{ label: 'Now', value: Number(energy.summary.current_power_w) || 0 }]);
  const maxPower = Math.max(1, ...chartRows.map((row) => row.value));
  const estimatedKwh = energy?.month_to_date?.estimated_energy_wh === null || energy?.month_to_date?.estimated_energy_wh === undefined
    ? null
    : energy.month_to_date.estimated_energy_wh / 1000;

  return (
    <div className={`lumyn-shell${navCollapsed ? ' lumyn-shell--nav-collapsed' : ''}`}>
      <aside className={`shell-nav${navCollapsed ? ' shell-nav--collapsed' : ''}`}>
        <div className="brand">
          <span className="brand-mark"><Zap size={18} /></span>
          <div className="brand-copy">
            <div className="brand-name">Lumyn AI</div>
            <div className="brand-sub">Building intelligence</div>
          </div>
          <button
            type="button"
            className="icon-quiet nav-collapse"
            aria-label={navCollapsed ? 'Expand navigation' : 'Collapse navigation'}
            aria-expanded={!navCollapsed}
            onClick={() => setNavCollapsed((collapsed) => !collapsed)}
          >
            {navCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>
        <nav className="shell-tabs" role="tablist" aria-label="Lumyn sections">
          {sections.map(({ id, label, icon: TabIcon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={section === id}
              className="shell-tab"
              onClick={() => setSection(id)}
              aria-label={label}
              title={navCollapsed ? label : undefined}
            >
              <TabIcon size={16} />
              <span className="shell-tab-label">{label}</span>
            </button>
          ))}
        </nav>
        <div className="shell-foot">Grounded tools · floor scope enforced</div>
      </aside>
      <div className="shell-main">
        <header className="shell-top">
          <select
            className="floor-select"
            aria-label="Permitted floor"
              value={floorId}
              disabled={loading || !floorOptions.length}
            onChange={(event) => setFloorId(event.target.value)}
            >
            <option value="">All permitted floors</option>
              {floorOptions.map((floor) => (
              <option key={floor.id} value={String(floor.id)}>{floor.name}</option>
            ))}
          </select>
          <button type="button" className="ghost-button" onClick={() => setRefreshKey((value) => value + 1)} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
          <button
            type="button"
            className="yellow-button"
            title="Open Lumyn AI"
            onClick={() => setSection('assistant')}
          >
            <Sparkles size={14} /> Open Lumyn AI
          </button>
          <span className="role-pill">{who}</span>
        </header>
        <div className={`shell-body${section === 'assistant' ? ' shell-body--assistant' : ''}`}>
          {overviewError && <div className="banner error" role="alert">{overviewError}</div>}
          {loading && <p className="note">Loading authorized Lumyn data…</p>}
      {!loading && overview && (
            <p className="snapshot">
          Snapshot captured {new Date(overview.captured_at).toLocaleString()}. Occupancy uses live processor reads; other metrics use this snapshot. Telemetry older than {overview.stale_after_seconds} seconds is marked stale; unknown readings are not counted as healthy or zero.
            </p>
          )}

      {!loading && overview && section === 'overview' && (
            <>
              <p className="page-kicker">Live building overview</p>
              <h1 className="page-title">Dashboard</h1>
              <p className="page-sub">
                {floorLabel} · live processor occupancy
                {occupancy?.captured_at ? ` read ${new Date(occupancy.captured_at).toLocaleTimeString()}` : ''}
              </p>
              <div className="metric-grid">
                <article className="metric-card">
                  <div className="metric-top">
                    <div>
                      <div className="metric-label">Occupied areas</div>
                      <div className="metric-value">
                        {occupancy?.availability === 'loading'
                          ? 'Reading live data…'
                          : occupancy?.availability === 'unavailable'
                            ? 'Unavailable'
                            : `${number(occupancy?.summary?.occupied)}/${number(occupancyTotal)}`}
                      </div>
                      <div className="metric-detail">
                        {occupancy?.availability === 'loading'
                          ? 'Querying live processor data…'
                          : occupancy?.availability === 'unavailable'
                          ? 'Live processor data unavailable; no database snapshot substituted'
                          : `${number(occupancy?.summary?.unoccupied)} unoccupied · ${number(occupancy?.summary?.stale)} stale · ${number((occupancy?.summary?.unknown || 0) + (occupancy?.summary?.areas_without_observation || 0))} unknown`}
                      </div>
                    </div>
                    <span className="metric-icon teal"><Building2 size={16} /></span>
                  </div>
                </article>
                <article className="metric-card">
                  <div className="metric-top">
                    <div>
                      <div className="metric-label">Active alarms</div>
                      <div className="metric-value">{number(alarms.active_source_alert_count)}</div>
                      <div className="metric-detail">Source alerts in the permitted scope</div>
                    </div>
                    <span className="metric-icon pink"><AlertTriangle size={16} /></span>
                  </div>
                </article>
                <article className="metric-card">
                  <div className="metric-top">
                    <div>
                      <div className="metric-label">Energy · month to date</div>
                      <div className="metric-value">{energy.month_to_date.total_energy_kwh === null || energy.month_to_date.total_energy_kwh === undefined ? '—' : `${number(energy.month_to_date.total_energy_kwh)} kWh`}</div>
                      <div className="metric-detail">{energy.summary.current_power_w === null || energy.summary.current_power_w === undefined ? 'Power unavailable' : `${number(energy.summary.current_power_w)} W`}</div>
                    </div>
                    <span className="metric-icon gold"><Zap size={16} /></span>
                  </div>
                </article>
                <article className="metric-card">
                  <div className="metric-top">
                    <div>
                      <div className="metric-label">Device health</div>
                      <div className="metric-value">{number(devices.summary.online)}/{number(deviceTotal)}</div>
                      <div className="metric-detail">{number(devices.summary.offline)} offline · {number(devices.summary.stale)} stale · {number(devices.summary.unknown)} unknown</div>
                    </div>
                    <span className="metric-icon pink"><Cpu size={16} /></span>
                  </div>
                </article>
              </div>
              <section className="panel">
                <div className="panel-head">
                  <h2>Current area power</h2>
                  <span className="row-meta">Instantaneous readings from this snapshot. Hourly history is not stored here.</span>
                </div>
                {chartRows.length === 0 ? <p className="empty-copy">No fresh power reading is available.</p> : (
                  <div className="power-chart">
                    {chartRows.map((row) => (
                      <div className="power-col" key={row.label}>
                        <div className="power-bar" style={{ height: `${Math.max(12, Math.round((row.value / maxPower) * 120))}px` }} />
                        <span>{row.label}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
              <section className="panel">
                <h2>Space occupancy</h2>
                <RecordList
                rows={(occupancy?.areas || []).slice(0, 8)}
                emptyMessage={occupancy?.availability === 'unavailable'
                  ? 'Live occupancy is unavailable; database snapshots are not substituted.'
                  : 'No live occupancy readings are available for this scope.'}
                  renderRow={(area) => (
                    <div className="row-item" key={area.area_id}>
                      <strong>{area.area_name || `Area ${area.area_id}`}</strong>
                      <span>{area.status || 'unknown'} · {area.observed_at ? new Date(area.observed_at).toLocaleString() : 'Live status unavailable'}</span>
                    </div>
                  )}
                />
              </section>
            </>
          )}

          {!loading && overview && section === 'floors' && (
            <>
              <p className="page-kicker">Scope</p>
              <h1 className="page-title">Sites & Floors</h1>
              <p className="page-sub">{number(overview.scope?.area_count)} areas across the floors your account can view.</p>
              <section className="panel">
                <RecordList
                  rows={floorOptions}
                  emptyMessage="No floors are available for this account."
                  renderRow={(floor) => (
                    <div className="row-item" key={floor.id}>
                      <strong>{floor.name}</strong>
                      <span>{String(floor.id) === String(floorId) || (!floorId && (overview.scope?.floors || []).some((item) => item.id === floor.id)) ? 'In this snapshot' : 'Permitted'}</span>
                    </div>
                  )}
                />
              </section>
            </>
      )}

      {!loading && overview && section === 'occupancy' && (
            <>
              {occupancyDashboardError && (
                <div className="banner error" role="alert">{occupancyDashboardError}</div>
              )}
              <OccupancyIntelligenceDashboard
                response={occupancyDashboardResponse}
                loading={occupancyDashboardLoading}
              />
            </>
      )}

      {!loading && overview && section === 'energy' && (
            <>
              <h1 className="page-title">Energy</h1>
              <p className="page-sub">Energy use · {energy.source}</p>
              <div className="banner info">Month-to-date use sums recorded interval energy through the last completed day. Today is excluded; gap-fill estimates and unverified interval coverage are identified. Current power is a separate instantaneous measurement.</div>
              <div className="metric-grid">
                <article className="metric-card">
                  <div className="metric-label">Month-to-date use</div>
                  <div className="metric-value">{energy.month_to_date.total_energy_kwh === null || energy.month_to_date.total_energy_kwh === undefined ? 'Unavailable' : `${number(energy.month_to_date.total_energy_kwh)} kWh`}</div>
                  <div className="metric-detail">{energy.month_to_date.period_end ? `${energy.month_to_date.period_start} through ${energy.month_to_date.period_end} · ${energy.month_to_date.recorded_days}/${energy.month_to_date.complete_days_in_period} days with readings` : 'No completed day in the current month'}</div>
                </article>
                <article className="metric-card">
                  <div className="metric-label">Gap-fill estimates</div>
                  <div className="metric-value">{estimatedKwh === null ? '—' : `${number(estimatedKwh)} kWh`}</div>
                  <div className="metric-detail">{number(energy.month_to_date.estimated_rows)} estimated readings</div>
                </article>
                <article className="metric-card">
                  <div className="metric-label">Current instantaneous power</div>
                  <div className="metric-value">{energy.summary.current_power_w === null || energy.summary.current_power_w === undefined ? '—' : `${number(energy.summary.current_power_w)} W`}</div>
                  <div className="metric-detail">{number(energy.summary.fresh_area_power_readings)} fresh readings</div>
                </article>
                <article className="metric-card">
                  <div className="metric-label">Stale readings</div>
                  <div className="metric-value">{number(energy.summary.stale_area_readings)}</div>
                  <div className="metric-detail">{number(energy.summary.unknown_area_readings)} unknown freshness</div>
                </article>
              </div>
              <section className="panel">
                <RecordList
            rows={energy.areas}
            emptyMessage="No energy samples are available for this scope."
            renderRow={(area) => (
                    <div className="row-item" key={area.area_id}>
                      <strong>{area.area_name || `Area ${area.area_id}`}</strong>
                      <span>{area.freshness || 'unknown'} · {area.instantaneous_power_w === null || area.instantaneous_power_w === undefined ? 'Power unavailable' : `${number(area.instantaneous_power_w)} W`} · {area.observed_at ? new Date(area.observed_at).toLocaleString() : 'Not recorded'}</span>
                    </div>
                  )}
                />
              </section>
            </>
      )}

      {!loading && overview && section === 'devices' && (
            <>
              <h1 className="page-title">Devices</h1>
              <p className="page-sub">Device and processor health</p>
              <RecordList
                rows={[...(devices.items || []), ...(devices.processors || [])]}
            emptyMessage="No device or processor health records are available in this scope."
                renderRow={(device, index) => (
                  <div className="row-item" key={`${device.id}-${index}`}>
                    <strong>{device.name}</strong>
                    <span>{device.status || 'unknown'} · {device.observed_at ? new Date(device.observed_at).toLocaleString() : 'Not recorded'}</span>
                  </div>
                )}
              />
            </>
      )}

      {!loading && overview && section === 'alarms' && (
            <>
              <h1 className="page-title">Alarms</h1>
              <p className="page-sub">Active source alerts</p>
              <div className="banner warn">
                {canWrite
                  ? 'Admin and Superadmin can mark an unresolved driver error resolved. The local model cannot change records.'
                  : 'Write actions are limited to Admin and Superadmin. This view stays read-only for your role.'}
              </div>
              {writeError && <div className="banner error" role="alert">{writeError}</div>}
              {writeNotice && <div className="banner ok">{writeNotice}</div>}
              <RecordList
            rows={alarms.items}
            emptyMessage="No active source alerts are recorded in this scope."
                renderRow={(alert, index) => (
                  <div className="row-item" key={`${alert.source}-${alert.device_id}-${index}`}>
                    <div>
                      <strong>{alert.name || `${alert.source} ${alert.device_id}`}</strong>
                      <div className="row-meta">{alert.source} · Observed: {alert.reported_at ? new Date(alert.reported_at).toLocaleString() : 'Not recorded'}</div>
                    </div>
                    {canWrite && ['driver', 'drivers'].includes(alert.source) && (
                      <button type="button" className="resolve-button" disabled={writeBusy} onClick={() => { void resolveDriver(alert.device_id); }}>
                        Resolve
                      </button>
                    )}
                  </div>
                )}
              />
            </>
      )}

      {!loading && overview && section === 'shades' && (
            <>
              <h1 className="page-title">Shades</h1>
              <p className="page-sub">Reported shade device availability</p>
              <div className="banner info">{shades.summary.message} Shade controls remain in the existing Lumyn workflows.</div>
              <RecordList
            rows={shades.items}
            emptyMessage="No shade device type is recorded in the current Lumyn data source."
                renderRow={(device) => (
                  <div className="row-item" key={device.id}>
                    <strong>{device.name}</strong>
                    <span>{device.status || 'unknown'} · {device.observed_at ? new Date(device.observed_at).toLocaleString() : 'Not recorded'}</span>
                  </div>
                )}
              />
            </>
      )}

      {section === 'assistant' && (
            <>
              <h1 className="page-title assistant-heading">Ask your building anything.</h1>
              <p className="page-sub">Answers use your authorized Lumyn data · {floorLabel} and cite the records used.</p>
              {canWrite && (
                <details className="write-actions">
                  <summary>Admin write actions</summary>
                  <div className="write-actions-content" role="region" aria-label="Admin write actions">
                    <p className="write-actions-note">
                      Chat is read-only for device control. Use the approved actions below.
                    </p>
                    <div className="write-actions-row">
                      <button type="button" className="ghost-button" onClick={() => setSection('alarms')}>
                        Resolve driver errors (Alarms)
                      </button>
                      <button type="button" className="ghost-button" onClick={() => documentInputRef.current?.click()}>
                        Add local document
                      </button>
                    </div>
                    <p className="write-actions-note">
                      To control lights, use Lumyn <strong>Floor</strong> or <strong>Quick Controls</strong>. Chat does not send lighting commands.
                    </p>
                  </div>
                </details>
              )}
              <div className={`assistant-layout${localDocumentsOpen ? ' assistant-layout--documents-open' : ''}`}>
                <section className="chat-main">
                  <header className="chat-header">
                    <div className="chat-header-title">
                      <span className="ai-orb"><Sparkles size={14} /></span>
                      <div className="chat-header-copy">
                        <span>Lumyn AI</span>
                        <div className="chat-header-sub">Building operations, made clear</div>
                      </div>
                    </div>
                    <div className="chat-header-actions">
                      <div className="chat-documents-menu">
                        {canWrite && (
                          <input
                            ref={documentInputRef}
                            hidden
                            type="file"
                            accept=".txt,.md,text/plain,text/markdown"
                            aria-label="Add local document"
                            onChange={handleDocumentUpload}
                          />
                        )}
                        <button
                          type="button"
                          className="chat-icon-button"
                          title="Local documents"
                          aria-label="Local documents"
                          aria-expanded={localDocumentsOpen}
                          aria-controls="chat-local-documents"
                          onClick={() => setLocalDocumentsOpen((open) => !open)}
                        >
                          <FileText size={16} aria-hidden="true" />
                        </button>
                        {localDocumentsOpen && (
                          <div id="chat-local-documents" className="chat-documents-popover" role="region" aria-label="Local document tools">
                            <strong>Local documents ({localDocuments.length})</strong>
                            <p className="doc-note">Private UTF-8 .txt/.md files. Stored and searched only on this workstation.</p>
                            {canWrite ? (
                              <button
                                type="button"
                                className="doc-add"
                                disabled={documentBusy}
                                onClick={() => documentInputRef.current?.click()}
                              >
                                Add document
                              </button>
                            ) : (
                              <p className="doc-note">Document upload is limited to Admin and Superadmin.</p>
                            )}
                            <form className="doc-search" onSubmit={handleDocumentSearch}>
                              <input
                                aria-label="Search documents"
                                value={documentQuery}
                                maxLength={1000}
                                onChange={(event) => setDocumentQuery(event.target.value.slice(0, 1000))}
                              />
                              <button
                                type="submit"
                                className="search-button"
                                disabled={documentBusy || !documentQuery.trim()}
                              >
                                Search local files
                              </button>
                            </form>
                            {documentError && <div className="banner error" role="alert">{documentError}</div>}
                            {documentNotice && <div className="banner ok">{documentNotice}</div>}
                            {localDocuments.map((document) => (
                              <div className="conversation-row" key={document.id}>
                                <span>{document.title}</span>
                                {canWrite && (
                                  <button
                                    type="button"
                                    className="icon-quiet"
                                    aria-label={`Delete ${document.title}`}
                                    disabled={documentBusy}
                                    onClick={() => handleDocumentDelete(document.id)}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </div>
                            ))}
                            {documentResults.map((document) => (
                              <div className="doc-note" key={`result-${document.id}`}>{document.title}</div>
                            ))}
                          </div>
                        )}
                      </div>
                      <span className="chat-online">{loading ? 'Checking local data' : overview ? 'Connected to Lumyn data' : 'Data unavailable'}</span>
                    </div>
                  </header>
                  <div
                    className="chat-messages"
                    ref={chatMessagesRef}
                  >
                    {loading && <div className="doc-note">Connecting to local Lumyn records…</div>}
              {!loading && overview && messages.length === 0 && (
                      <div className="chat-welcome">
                        <h3>Hi there! How can I help you today?</h3>
                        <p>Ask about your building’s occupancy, power, energy, devices, sensors, alarms, or shades. I’ll use the authorized Lumyn data available to you.</p>
                        <div className="chat-suggestions">
                    {[
                      'What is the current power?',
                      'How many sensors are available?',
                      'Which areas are occupied?',
                      'Show unresolved driver errors.',
                      'Which devices are offline?',
                      'Show critical alarms.',
                    ].map((suggestion) => (
                            <button key={suggestion} type="button" className="chat-suggestion" onClick={() => { void submitQuestion(suggestion); }} disabled={chatBusy}>
                        {suggestion}
                            </button>
                    ))}
                        </div>
                      </div>
              )}
              {!loading && messages.map(({ question: asked, response, id }) => (
                      <div className="message-thread" key={id}>
                        <ChatMessage asked={asked} response={response} messageId={id} api={api} />
                      </div>
                    ))}
                    {chatBusy && <div className="chat-loading" role="status">Checking authorized local records…</div>}
                    {chatError && (
                      <div className="banner error chat-error-banner" role="alert">
                        <span>{chatError}</span>
                        {failedQuestion && (
                          <button
                            type="button"
                            className="chat-error-retry"
                            onClick={() => { void submitQuestion(failedQuestion); }}
                            disabled={chatBusy}
                          >
                            Retry
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <form className="chat-composer-wrap" onSubmit={sendQuestion}>
                    <div className="chat-composer">
                      <button
                        type="button"
                        className="chat-icon-button chat-new-composer-button"
                        title="New chat"
                        aria-label="Start a new chat"
                        onClick={startNewChat}
                        disabled={chatBusy}
                      >
                        <AddIcon fontSize="small" aria-hidden="true" />
                      </button>
                      <textarea
                        ref={composerInputRef}
                        aria-label="Question"
                        placeholder="Ask about areas, occupancy, alarms, energy, or device health…"
                  value={question}
                        maxLength={1000}
                        rows={1}
                        disabled={chatBusy || loading || Boolean(overviewError)}
                  onChange={(event) => setQuestion(event.target.value.slice(0, 1000))}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      void submitQuestion(question);
                    }
                  }}
                      />
                      <button type="submit" className="send-button" aria-label="Send question" disabled={chatBusy || loading || Boolean(overviewError) || !question.trim()}>
                        <Send size={14} />
                      </button>
                    </div>
                    <div className="composer-foot">
                      <span>
                        {canWrite
                          ? 'Chat is read-only · Admin write: Alarms resolve + local documents'
                          : 'Read-only'}
                        {' · '}{question.length}/1000
                      </span>
                      <span>Enter to send · Shift+Enter for a new line</span>
                    </div>
                  </form>
                </section>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
