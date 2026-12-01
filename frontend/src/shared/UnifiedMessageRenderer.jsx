import { Children } from 'react';
import {
  Bell,
  Building2,
  CircleCheck,
  Clock3,
  Hourglass,
  Info,
  Layers3,
  MapPin,
  TriangleAlert,
  Unlink,
  Users,
} from 'lucide-react';
import './unifiedMessageRenderer.css';

const TABLE_SEPARATOR = /^:?-{3,}:?$/;
const BLOCK_START = /^(?:\s{0,3}#{1,6}\s|```|~~~|\s*>|\s*[-*+]\s+|\s*\d+[.)]\s+|\s*\|.*)/;

function splitTableRow(line) {
  const cells = [];
  let cell = '';
  let escaped = false;
  const source = line.trim().replace(/^\|/, '').replace(/\|$/, '');

  for (const character of source) {
    if (escaped) {
      cell += character;
      escaped = false;
    } else if (character === '\\') {
      escaped = true;
    } else if (character === '|') {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += character;
    }
  }
  cells.push(cell.trim());
  return cells;
}

function isTableSeparator(line) {
  return line.includes('|')
    && splitTableRow(line).length > 0
    && splitTableRow(line).every((cell) => TABLE_SEPARATOR.test(cell));
}

function safeHref(rawHref) {
  const href = rawHref.trim();
  if (/^(https?:\/\/|mailto:)/i.test(href)) return href;
  if (/^(\/|#|\.\.?\/)/.test(href) && !href.startsWith('//')) return href;
  return null;
}

function renderInline(text, keyPrefix = 'inline') {
  const tokenPattern = /(`[^`]+`|\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*(?!\s)[^*]+\*|_(?!\s)[^_]+_)/g;
  const nodes = [];
  let cursor = 0;
  let tokenIndex = 0;

  for (const match of text.matchAll(tokenPattern)) {
    const [token] = match;
    const start = match.index;
    if (start > cursor) nodes.push(text.slice(cursor, start));

    if (token.startsWith('`')) {
      nodes.push(<code key={`${keyPrefix}-${tokenIndex}`}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      const href = linkMatch ? safeHref(linkMatch[2]) : null;
      if (linkMatch && href) {
        const external = /^https?:\/\//i.test(href);
        nodes.push(
          <a
            href={href}
            key={`${keyPrefix}-${tokenIndex}`}
            rel={external ? 'noopener noreferrer' : undefined}
            target={external ? '_blank' : undefined}
          >
            {renderInline(linkMatch[1], `${keyPrefix}-${tokenIndex}`)}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith('**') || token.startsWith('__')) {
      nodes.push(<strong key={`${keyPrefix}-${tokenIndex}`}>{renderInline(token.slice(2, -2), `${keyPrefix}-${tokenIndex}`)}</strong>);
    } else if (token.startsWith('~~')) {
      nodes.push(<del key={`${keyPrefix}-${tokenIndex}`}>{renderInline(token.slice(2, -2), `${keyPrefix}-${tokenIndex}`)}</del>);
    } else {
      nodes.push(<em key={`${keyPrefix}-${tokenIndex}`}>{renderInline(token.slice(1, -1), `${keyPrefix}-${tokenIndex}`)}</em>);
    }

    cursor = start + token.length;
    tokenIndex += 1;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

function MarkdownTable({ header, rows, keyPrefix }) {
  const columnCount = Math.max(header.length, ...rows.map((row) => row.length));
  const headings = Array.from({ length: columnCount }, (_, index) => (
    header[index] || `Column ${index + 1}`
  ));

  return (
    <div className="unified-markdown-table-scroll" role="region" aria-label="Message table" tabIndex={0}>
      <table aria-label="Message table">
        <thead>
          <tr>{headings.map((cell, index) => <th scope="col" key={`${keyPrefix}-head-${index}`}>{renderInline(cell, `${keyPrefix}-head-${index}`)}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={`${keyPrefix}-row-${rowIndex}`}>
              {headings.map((_, columnIndex) => (
                <td key={`${keyPrefix}-cell-${rowIndex}-${columnIndex}`}>
                  {row[columnIndex] ? renderInline(row[columnIndex], `${keyPrefix}-${rowIndex}-${columnIndex}`) : ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MarkdownBlocks({ content }) {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let index = 0;
  let blockIndex = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    const fence = line.match(/^\s*(```|~~~)(.*)$/);
    if (fence) {
      const codeLines = [];
      index += 1;
      while (index < lines.length && !new RegExp(`^\\s*${fence[1]}\\s*$`).test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push(
        <pre key={`block-${blockIndex}`}><code>{codeLines.join('\n')}</code></pre>,
      );
      blockIndex += 1;
      continue;
    }

    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      const Heading = `h${heading[1].length}`;
      blocks.push(<Heading key={`block-${blockIndex}`}>{renderInline(heading[2], `heading-${blockIndex}`)}</Heading>);
      index += 1;
      blockIndex += 1;
      continue;
    }

    if (/^\s{0,3}(?:(\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/.test(line)) {
      blocks.push(<hr key={`block-${blockIndex}`} />);
      index += 1;
      blockIndex += 1;
      continue;
    }

    if (index + 1 < lines.length && line.includes('|') && isTableSeparator(lines[index + 1])) {
      const header = splitTableRow(line);
      index += 2;
      const rows = [];
      while (index < lines.length && lines[index].trim() && lines[index].includes('|')) {
        rows.push(splitTableRow(lines[index]));
        index += 1;
      }
      blocks.push(<MarkdownTable header={header} rows={rows} keyPrefix={`table-${blockIndex}`} key={`block-${blockIndex}`} />);
      blockIndex += 1;
      continue;
    }

    if (/^\s*>/.test(line)) {
      const quoteLines = [];
      while (index < lines.length && /^\s*>/.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^\s*>\s?/, ''));
        index += 1;
      }
      blocks.push(<blockquote key={`block-${blockIndex}`}><MarkdownBlocks content={quoteLines.join('\n')} /></blockquote>);
      blockIndex += 1;
      continue;
    }

    const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (unordered || ordered) {
      const listType = unordered ? 'ul' : 'ol';
      const List = listType;
      const items = [];
      while (index < lines.length) {
        const itemMatch = lines[index].match(
          listType === 'ul' ? /^\s*[-*+]\s+(.+)$/ : /^\s*\d+[.)]\s+(.+)$/,
        );
        if (!itemMatch) break;
        items.push(itemMatch[1]);
        index += 1;
      }
      blocks.push(
        <List key={`block-${blockIndex}`}>
          {items.map((item, itemIndex) => <li key={`list-${blockIndex}-${itemIndex}`}>{renderInline(item, `list-${blockIndex}-${itemIndex}`)}</li>)}
        </List>,
      );
      blockIndex += 1;
      continue;
    }

    const paragraph = [line];
    index += 1;
    while (
      index < lines.length
      && lines[index].trim()
      && !BLOCK_START.test(lines[index])
      && !(index + 1 < lines.length && lines[index].includes('|') && isTableSeparator(lines[index + 1]))
    ) {
      paragraph.push(lines[index]);
      index += 1;
    }
    blocks.push(<p key={`block-${blockIndex}`}>{renderInline(paragraph.join('\n'), `paragraph-${blockIndex}`)}</p>);
    blockIndex += 1;
  }

  return blocks;
}

function sourceLabel(source) {
  if (typeof source === 'string') return source;
  if (!source || typeof source !== 'object') return '';
  return source.source || source.name || source.title || '';
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function firstValue(...values) {
  return values.find((value) => value !== null && value !== undefined && value !== '');
}

function displayValue(value) {
  if (value === null || value === undefined || value === '') return 'Unavailable';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return new Intl.NumberFormat().format(value);
  return String(value);
}

function formatStatus(value) {
  const status = typeof value === 'string' && value.trim() ? value.trim() : 'Unknown';
  const normalized = status.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const tone = /offline|unavailable|critical|failed|error/.test(normalized)
    ? 'danger'
    : /occupied|warning|stale|partial|unknown|no-reading|incomplete/.test(normalized)
      ? 'warning'
      : /online|available|complete|healthy|unoccupied|success/.test(normalized)
        ? 'success'
        : 'neutral';
  return <span className={`unified-status unified-status--${tone}`}>{status.replaceAll('_', ' ')}</span>;
}

function responseReports(response) {
  const reports = Array.isArray(response?.reports) ? response.reports : [];
  return [...reports, ...(isRecord(response?.report) ? [response.report] : [])]
    .filter(isRecord);
}

function reportRecords(report) {
  return (Array.isArray(report?.groups) ? report.groups : [])
    .filter(isRecord)
    .flatMap((group) => (Array.isArray(group.records) ? group.records : [])
      .filter(isRecord)
      .map((record) => ({ ...record, floor_name: record.floor_name || group.floor_name })));
}

function parseDeviceRows(answer) {
  if (typeof answer !== 'string') return [];
  const rows = [...answer.matchAll(/^\s*[-*]\s*(.+?)\s+\(serial\s+([^;]+);\s*([^;]+);\s*controller\s+([^;]+);\s*floor\s+([^;]+);\s*area\s+([^)]+)\):\s*([^.]+)\.?$/gim)]
    .map(([, name, serial, type, controller, floor, area, status]) => ({
      name: name.trim(),
      serial_number: serial.trim(),
      device_type: type.trim(),
      controller: controller.trim(),
      floor_name: floor.trim(),
      area_name: area.trim(),
      status: status.trim(),
    }));
  if (rows.length) return rows;

  return [...answer.matchAll(/^\s*[-*]\s*(.+?)\s+\(serial\s+([^;]+);\s*([^;]+);\s*controller\s+([^;]+);\s*floor\s+([^;]+);\s*area\s+([^)]+)\)\s*[-:]\s*(.+)$/gim)]
    .map(([, name, serial, type, controller, floor, area, status]) => ({
      name: name.trim(),
      serial_number: serial.trim(),
      device_type: type.trim(),
      controller: controller.trim(),
      floor_name: floor.trim(),
      area_name: area.trim(),
      status: status.trim(),
    }));
}

function controllerScanRows(response, evidence, report, answer) {
  const candidates = [
    response?.controller_statuses,
    response?.controllers,
    report?.controller_statuses,
    report?.summary?.controller_statuses,
    report?.summary?.controllers,
    ...evidence.map((item) => item.controller_statuses || item.controllers),
  ].find((value) => Array.isArray(value) && value.length > 0);
  if (candidates) return candidates.filter(isRecord);

  const match = typeof answer === 'string' && answer.match(/Controller status:\s*([^\n.]+)/i);
  if (!match) return [];
  return match[1].split(/\s*;\s*/).map((entry) => {
    const parsed = entry.match(/^(.*?):\s*([\w-]+)\s*\(([\d,]+)\s+devices?\s+checked\)/i);
    if (!parsed) return { controller: entry.trim(), status: 'Unknown' };
    return {
      controller: parsed[1].trim(),
      status: parsed[2].trim(),
      devices_checked: Number(parsed[3].replaceAll(',', '')),
    };
  });
}

function labeledText(answer, label) {
  if (typeof answer !== 'string') return '';
  return answer.match(new RegExp(`(?:^|\\n)\\s*${label}\\s*:\\s*([^\\n]+)`, 'i'))?.[1]?.trim() || '';
}

function responseSubtitle(response, report) {
  const capturedAt = firstValue(report?.captured_at, response?.captured_at);
  if (capturedAt) {
    const timestamp = Date.parse(capturedAt);
    if (!Number.isNaN(timestamp)) return `Captured ${new Date(timestamp).toLocaleString()}`;
  }
  if (typeof response?.answer === 'string') {
    const line = response.answer.split(/\r?\n/).find((item) => item.trim());
    if (line) return line.trim().slice(0, 220);
  }
  return 'Verified data in the authorized scope';
}

function MetricCard({ label, value, tone = 'neutral' }) {
  return (
    <div className={`unified-response-metric unified-response-metric--${tone}`}>
      <span>{label}</span>
      <strong>{displayValue(value)}</strong>
    </div>
  );
}

function DeviceHealthResponse({ response, report, question }) {
  const evidence = Array.isArray(response.evidence) ? response.evidence.filter(isRecord) : [];
  const evidenceSummary = evidence.find((item) => (
    ['offline', 'unavailable', 'devices_checked', 'total'].some((key) => item[key] !== undefined)
  )) || {};
  const summary = { ...evidenceSummary, ...(isRecord(report?.summary) ? report.summary : {}) };
  const rows = [
    ...reportRecords(report),
    ...evidence.flatMap((item) => [
      ...(Array.isArray(item.devices) ? item.devices : []),
      ...(Array.isArray(item.records) ? item.records : []),
      ...(isRecord(item) && firstValue(item.serial_number, item.serial, item.device_type) ? [item] : []),
    ].filter(isRecord)),
    ...parseDeviceRows(response.answer),
  ].map((record) => ({
    ...record,
    name: firstValue(record.name, record.device_name, record.label),
    serial: firstValue(record.serial, record.serial_number, record.serial_no),
    type: firstValue(record.type, record.device_type, record.model),
    floor: firstValue(record.floor_name, Array.isArray(record.floor_names) ? record.floor_names.join(', ') : null),
    area: firstValue(record.area_name, record.area, record.location),
    status: firstValue(record.status, record.availability, record.health, record.communication_status),
  })).filter((record, index, all) => all.findIndex((other) => (
    `${other.serial || ''}|${other.name || ''}|${other.area || ''}|${other.controller || ''}`
      === `${record.serial || ''}|${record.name || ''}|${record.area || ''}|${record.controller || ''}`
  )) === index).filter((record) => (
    !/\b(?:offline|unavailable)\b/i.test(question)
    || /\b(?:offline|unavailable)\b/i.test(String(record.status || ''))
  ));
  const offlineRows = rows.filter((record) => /offline|unavailable/i.test(String(record.status || '')));
  const explicitUnavailable = firstValue(
    summary.offline,
    summary.unavailable,
    summary.offline_devices,
    summary.unavailable_devices,
  );
  const noMatchingDevices = /no devices matching this scope were reported unavailable|no offline device records were returned/i
    .test(response.answer || '');
  const unavailableCount = typeof explicitUnavailable === 'number'
    ? explicitUnavailable
    : rows.length > 0 || noMatchingDevices
      ? offlineRows.length
      : undefined;
  const controllers = controllerScanRows(response, evidence, report, response.answer);
  const controllersScanned = firstValue(
    summary.controllers_scanned,
    summary.controller_count,
    controllers.length || undefined,
  );
  const checked = firstValue(
    summary.devices_checked,
    summary.total_devices_checked,
    summary.checked,
    controllers.reduce((total, item) => total + (Number(item.devices_checked) || 0), 0) || undefined,
  );
  const observation = firstValue(
    report?.observation,
    report?.summary?.observation,
    report?.data_quality?.observation,
    labeledText(response.answer, 'Observation'),
  );
  const recommendation = firstValue(
    report?.recommended_action,
    report?.recommendation,
    report?.data_quality?.recommended_action,
    labeledText(response.answer, 'Recommended Action'),
    labeledText(response.answer, 'Recommendation'),
  );
  const status = report?.availability || (controllers.length
    ? controllers.every((item) => /complete|healthy|success/i.test(String(item.status))) ? 'Complete' : 'Partial'
    : 'Reported');
  const title = report?.title || (/offline/i.test(question) ? 'Offline Device Status' : 'Device Health Summary');

  return (
    <section className="unified-structured-response" aria-label="Device health response">
      <header className="unified-response-heading">
        <div>
          <h2>{title}</h2>
          <p>{responseSubtitle(response, report)}</p>
        </div>
        {formatStatus(status)}
      </header>
      <div className="unified-response-metrics">
        <MetricCard
          label="Offline / unavailable"
          value={unavailableCount}
          tone={unavailableCount > 0 ? 'danger' : unavailableCount === 0 ? 'success' : 'neutral'}
        />
        <MetricCard label="Controllers scanned" value={controllersScanned} />
        <MetricCard label="Devices checked" value={checked} />
      </div>
      <section className="unified-response-section">
        <h3>Device details</h3>
        {rows.length ? (
          <div className="unified-response-table-scroll" role="region" aria-label="Device details table" tabIndex={0}>
            <table aria-label="Device details table">
              <thead><tr>
                <th scope="col">Device / serial</th>
                <th scope="col">Type</th>
                <th scope="col">Controller</th>
                <th scope="col">Floor</th>
                <th scope="col">Area</th>
                <th scope="col">Status</th>
              </tr></thead>
              <tbody>{rows.map((record, index) => (
                <tr key={`${record.serial || record.name || 'device'}-${index}`}>
                  <td>{displayValue(record.name)}{record.serial && <small>{record.serial}</small>}</td>
                  <td>{displayValue(record.type)}</td>
                  <td>{displayValue(record.controller)}</td>
                  <td>{displayValue(record.floor)}</td>
                  <td>{displayValue(record.area)}</td>
                  <td>{formatStatus(record.status)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="unified-response-empty">No device records were returned for this scope.</p>}
      </section>
      <section className="unified-response-section">
        <h3>Controller scan summary</h3>
        {controllers.length ? (
          <div className="unified-response-table-scroll" role="region" aria-label="Controller scan summary table" tabIndex={0}>
            <table aria-label="Controller scan summary table">
              <thead><tr><th scope="col">Controller</th><th scope="col">Devices checked</th><th scope="col">Scan status</th></tr></thead>
              <tbody>{controllers.map((controller, index) => (
                <tr key={`${controller.controller || controller.name || index}`}>
                  <td>{displayValue(firstValue(controller.controller, controller.name, controller.label))}</td>
                  <td>{displayValue(firstValue(controller.devices_checked, controller.checked))}</td>
                  <td>{formatStatus(firstValue(controller.status, controller.scan_status))}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="unified-response-empty">Controller scan details are unavailable.</p>}
      </section>
      <div className="unified-response-notes">
        <section>
          <h3>Observation</h3>
          <p>{observation || report?.data_quality?.note || (unavailableCount > 0
            ? `${displayValue(unavailableCount)} device(s) are reported offline or unavailable.`
            : unavailableCount === 0
              ? 'No offline or unavailable device records were reported.'
              : 'No verified offline or unavailable count was included in this response.')}</p>
        </section>
        <section>
          <h3>Recommended action</h3>
          <p>{recommendation || 'No recommended action was included in this response.'}</p>
        </section>
      </div>
    </section>
  );
}

function occupancyFloors(response, report, evidence) {
  const flattenAreaRecords = (records, floorName) => records
    .filter(isRecord)
    .flatMap((record) => {
      const children = Array.isArray(record.children)
        ? record.children.filter(isRecord)
        : [];
      if (children.length) return flattenAreaRecords(children, floorName);
      if (record.is_group) return [];
      return [{ ...record, floor_name: firstValue(record.floor_name, floorName) }];
    });
  const hierarchy = evidence.find((item) => isRecord(item.floor_summary) && Array.isArray(item.floor_summary.floors))
    ?.floor_summary?.floors;
  const sourceGroups = Array.isArray(hierarchy)
    ? hierarchy.map((floor) => ({
      floor_name: floor.floor_name,
      summary: floor.summary,
      records: floor.areas,
      data_quality: floor.data_quality,
    }))
    : (Array.isArray(report?.groups) ? report.groups : []);
  if (sourceGroups.length) {
    return sourceGroups.filter(isRecord).map((group) => ({
      name: firstValue(group.floor_name, group.name, 'Floor unavailable'),
      summary: isRecord(group.summary) ? group.summary : {},
      areas: flattenAreaRecords(
        Array.isArray(group.areas) ? group.areas : Array.isArray(group.records) ? group.records : [],
        firstValue(group.floor_name, group.name, 'Floor unavailable'),
      ),
      data_quality: group.data_quality,
    }));
  }
  const records = evidence.flatMap((item) => Array.isArray(item.records) ? item.records : [])
    .filter(isRecord);
  const byFloor = new Map();
  records.forEach((record) => {
    const name = firstValue(record.floor_name, 'Floor unavailable');
    const group = byFloor.get(name) || { name, summary: {}, areas: [] };
    group.areas.push(record);
    byFloor.set(name, group);
  });
  return [...byFloor.values()];
}

function countStatus(records, value) {
  if (!records.length) return undefined;
  return records.filter((record) => String(firstValue(record.status, record.occupancy_status, '')).toLowerCase() === value).length;
}

function unresolvedCount(summary, records) {
  const keys = ['unknown', 'offline', 'stale', 'no_reading'];
  const supplied = keys.filter((key) => typeof summary?.[key] === 'number');
  if (supplied.length) return supplied.reduce((total, key) => total + summary[key], 0);
  if (!records.length) return undefined;
  return records.filter((record) => /unknown|offline|stale|no[_ -]reading/i.test(
    String(firstValue(record.status, record.occupancy_status, '')),
  )).length;
}

function OccupancyResponse({ response, report }) {
  const evidence = Array.isArray(response.evidence) ? response.evidence.filter(isRecord) : [];
  const floors = occupancyFloors(response, report, evidence);
  const evidenceSummary = evidence.find((item) => (
    ['occupied', 'unoccupied', 'unknown', 'stale', 'no_reading'].some((key) => item[key] !== undefined)
  )) || evidence.find((item) => isRecord(item.floor_summary))?.floor_summary?.summary || {};
  const summary = { ...evidenceSummary, ...(isRecord(report?.summary) ? report.summary : {}) };
  const areas = floors.flatMap((floor) => floor.areas.map((area) => ({ ...area, floor_name: area.floor_name || floor.name })));
  const occupied = firstValue(summary.occupied, summary.areas_occupied, summary.occupied_areas, countStatus(areas, 'occupied'));
  const unoccupied = firstValue(summary.unoccupied, summary.areas_unoccupied, summary.unoccupied_areas, countStatus(areas, 'unoccupied'));
  const coverage = isRecord(report?.data_quality?.coverage)
    ? report.data_quality.coverage
    : evidence.find((item) => isRecord(item.data_quality?.coverage))?.data_quality?.coverage || {};
  const expectedCoverageCount = typeof coverage.expected_area_count === 'number'
    ? coverage.expected_area_count
    : undefined;
  const occupiedAreaCount = countStatus(areas, 'occupied');
  const unoccupiedAreaCount = countStatus(areas, 'unoccupied');
  const verifiedCoverageCount = typeof coverage.verified_reading_count === 'number'
    ? coverage.verified_reading_count
    : occupiedAreaCount === undefined && unoccupiedAreaCount === undefined
      ? undefined
      : (occupiedAreaCount || 0) + (unoccupiedAreaCount || 0);
  const unknown = firstValue(
    summary.unknown,
    summary.unknown_areas,
    coverage.unknown_area_count,
    unresolvedCount(summary, areas),
  );
  const warnings = [
    report?.data_quality?.note,
    response.data_quality?.note,
    ...evidence.map((item) => item.data_quality?.note || item.validation_warning),
    ...floors.map((floor) => floor.data_quality?.note),
    ...[report?.data_quality?.warnings, response.validation_warnings, response.data_quality?.warnings]
      .flatMap((value) => Array.isArray(value) ? value : value ? [value] : []),
  ].filter((item) => typeof item === 'string' && item.trim());

  return (
    <section className="unified-structured-response" aria-label="Occupancy response">
      <header className="unified-response-heading">
        <div>
          <h2>{report?.title || 'Occupancy Summary'}</h2>
          <p>{responseSubtitle(response, report)}</p>
        </div>
        {formatStatus(report?.availability || (areas.length ? 'Available' : 'No readings'))}
      </header>
      <div className="unified-response-metrics">
        <MetricCard label="Occupied" value={occupied} tone="danger" />
        <MetricCard label="Unoccupied" value={unoccupied} tone="success" />
        <MetricCard label="Unknown / no reading" value={unknown} tone="warning" />
        {expectedCoverageCount !== undefined && (
          <MetricCard
            label={report?.availability === 'partial' ? 'PARTIAL · verified / expected' : 'Verified / expected'}
            value={`${displayValue(verifiedCoverageCount)} / ${displayValue(expectedCoverageCount)}`}
            tone={report?.availability === 'partial' ? 'warning' : 'success'}
          />
        )}
      </div>
      <section className="unified-response-section">
        <h3>Floor-wise occupancy</h3>
        {floors.length ? (
          <div className="unified-response-table-scroll" role="region" aria-label="Floor occupancy summary table" tabIndex={0}>
            <table aria-label="Floor occupancy summary table">
              <thead><tr><th scope="col">Floor</th><th scope="col">Occupied</th><th scope="col">Unoccupied</th><th scope="col">Unknown</th></tr></thead>
              <tbody>{floors.map((floor, index) => (
                <tr key={`${floor.name}-${index}`}>
                  <th scope="row">{floor.name}</th>
                  <td>{displayValue(firstValue(floor.summary.occupied, floor.summary.areas_occupied, countStatus(floor.areas, 'occupied')))}</td>
                  <td>{displayValue(firstValue(floor.summary.unoccupied, floor.summary.areas_unoccupied, countStatus(floor.areas, 'unoccupied')))}</td>
                  <td>{displayValue(unresolvedCount(floor.summary, floor.areas))}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="unified-response-empty">Floor hierarchy was not included in this response.</p>}
      </section>
      <section className="unified-response-section">
        <h3>Area status</h3>
        {areas.length ? (
          <div className="unified-response-table-scroll" role="region" aria-label="Area occupancy status table" tabIndex={0}>
            <table aria-label="Area occupancy status table">
              <thead><tr><th scope="col">Floor</th><th scope="col">Area</th><th scope="col">Status</th><th scope="col">Last updated</th></tr></thead>
              <tbody>{areas.map((area, index) => (
                <tr key={`${area.area_id || area.id || area.name || index}-${index}`}>
                  <td>{displayValue(area.floor_name)}</td>
                  <td>{displayValue(firstValue(area.area_name, area.name))}</td>
                  <td>{formatStatus(firstValue(area.status, area.occupancy_status, area.freshness))}</td>
                  <td>{displayValue(firstValue(area.observed_at, area.captured_at, area.last_updated))}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="unified-response-empty">No area-level occupancy readings were returned.</p>}
      </section>
      {warnings.length > 0 && (
        <section className="unified-response-warnings" aria-label="Data validation warnings">
          <h3>Data validation</h3>
          <ul>{warnings.map((warning, index) => <li key={`${warning}-${index}`}>{warning}</li>)}</ul>
        </section>
      )}
    </section>
  );
}

function wholeBuildingOccupancyReport(response) {
  const report = responseReports(response).find((item) => item.module === 'occupancy') || null;
  const evidence = (Array.isArray(response?.evidence) ? response.evidence : [])
    .find((item) => isRecord(item) && item.domain === 'occupancy') || {};
  return { report, evidence };
}

function isWholeBuildingOccupancyQuestion(question, response) {
  const isExactQuestion = /^what is the current occupancy percentage for the whole building[?.!]*$/i
    .test(String(question || '').trim());
  return isExactQuestion
    && String(response?.intent || '').toLowerCase() === 'occupancy'
    && Boolean(wholeBuildingOccupancyReport(response).report);
}

function firstNumber(...values) {
  return values.map(numberValue).find((value) => value !== undefined);
}

function percentageValue(value) {
  const numeric = numberValue(value);
  if (numeric === undefined) return 'N/A';
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(numeric)}%`;
}

function unavailableNumber(value) {
  return value === undefined ? 'Not Available' : displayValue(value);
}

function floorReadingCount(records, predicate) {
  if (!records.length) return undefined;
  return records.filter(predicate).length;
}

function floorSummaryValue(summary, keys, records, predicate, hierarchyIncomplete) {
  const supplied = firstNumber(...keys.map((key) => summary?.[key]));
  if (supplied !== undefined) return supplied;
  if (hierarchyIncomplete) return undefined;
  return floorReadingCount(records, predicate);
}

function WholeBuildingMetric({ icon: Icon, label, value, detail, tone = 'neutral' }) {
  return (
    <div className={`unified-building-metric unified-building-metric--${tone}`}>
      <Icon aria-hidden="true" size={19} />
      <div>
        <span>{label}</span>
        <strong>{value}</strong>
        {detail && <small>{detail}</small>}
      </div>
    </div>
  );
}

function WholeBuildingOccupancyResponse({ response }) {
  const { report, evidence } = wholeBuildingOccupancyReport(response);
  const summary = isRecord(report.summary) ? report.summary : {};
  const issues = report.data_quality?.issues || evidence.data_quality?.issues || {};
  const quality = report.data_quality || evidence.data_quality || {};
  const hierarchyIncomplete = /insufficient[_\s-]*hierarchy|incomplete/i.test(
    String(quality.status || ''),
  ) || evidence.selection?.not_found === true;
  const coverage = isRecord(report.data_quality?.coverage)
    ? report.data_quality.coverage
    : isRecord(evidence.data_quality?.coverage)
      ? evidence.data_quality.coverage
      : {};
  const evidenceRecords = Array.isArray(evidence.records)
    ? evidence.records.filter(isRecord)
    : [];
  const reportRecords = Array.isArray(report.records)
    ? report.records.filter(isRecord)
    : [];
  const liveAreaRecords = evidenceRecords.length ? evidenceRecords : reportRecords;
  const expectedAreaCount = firstNumber(coverage.expected_area_count);
  const verifiedReadingCount = firstNumber(
    coverage.verified_reading_count,
    liveAreaRecords.filter((record) => (
      ['occupied', 'unoccupied'].includes(
        String(firstValue(record.status, record.occupancy_status, '')).toLowerCase(),
      )
    )).length,
  );
  const unknownAreaCount = firstNumber(
    coverage.unknown_area_count,
    expectedAreaCount === undefined
      ? undefined
      : Math.max(expectedAreaCount - (verifiedReadingCount || 0), 0),
  );
  const partialCoverage = report.availability === 'partial'
    || hierarchyIncomplete
    || (unknownAreaCount !== undefined && unknownAreaCount > 0);
  const scope = isRecord(response.scope) ? response.scope : {};
  const scopeFloors = Array.isArray(scope.floors) ? scope.floors.filter(isRecord) : [];
  const groups = Array.isArray(report.groups) ? report.groups.filter(isRecord) : [];
  const matchingGroup = (floor) => groups.find((group) => (
    (floor.id !== undefined && group.floor_id !== undefined
      && String(floor.id) === String(group.floor_id))
    || (
      floor.name
      && group.floor_name
      && String(floor.name).trim().toLowerCase() === String(group.floor_name).trim().toLowerCase()
    )
  ));
  const floors = scopeFloors.map((floor) => ({
    id: firstValue(floor.id, matchingGroup(floor)?.floor_id),
    name: firstValue(floor.name, matchingGroup(floor)?.floor_name, 'Floor unavailable'),
    group: matchingGroup(floor),
  }));
  groups.forEach((group) => {
    const alreadyIncluded = floors.some((floor) => (
      (group.floor_id !== undefined && floor.id !== undefined
        && String(group.floor_id) === String(floor.id))
      || (
        group.floor_name
        && floor.name
        && String(group.floor_name).trim().toLowerCase() === String(floor.name).trim().toLowerCase()
      )
    ));
    if (!alreadyIncluded) {
      floors.push({
        id: firstValue(group.floor_id, group.id),
        name: firstValue(group.floor_name, group.name, 'Floor unavailable'),
        group,
      });
    }
  });
  const floorRows = floors.map((floor) => {
    const group = floor.group || {};
    const floorSummary = isRecord(group.summary) ? group.summary : {};
    const records = (Array.isArray(group.records) ? group.records : [])
      .filter(isRecord);
    const hasSummaryValue = Object.values(floorSummary).some((value) => (
      value !== null && value !== undefined
    ));
    const totalAreas = firstNumber(
      floorSummary.total_leaf_areas,
      floorSummary.total_areas,
      floorSummary.area_count,
      floorSummary.records,
    ) ?? (!hierarchyIncomplete && records.length ? records.length : undefined);
    const occupied = floorSummaryValue(
      floorSummary,
      ['occupied', 'areas_occupied', 'occupied_areas'],
      records,
      (record) => String(firstValue(record.status, record.occupancy_status, '')).toLowerCase() === 'occupied',
      hierarchyIncomplete,
    );
    const unoccupied = floorSummaryValue(
      floorSummary,
      ['unoccupied', 'areas_unoccupied', 'unoccupied_areas'],
      records,
      (record) => String(firstValue(record.status, record.occupancy_status, '')).toLowerCase() === 'unoccupied',
      hierarchyIncomplete,
    );
    const unknown = floorSummaryValue(
      floorSummary,
      ['unknown', 'unknown_areas'],
      records,
      (record) => /unknown|offline|stale|no[_ -]reading/i.test(
        String(firstValue(record.status, record.occupancy_status, 'unknown')),
      ),
      hierarchyIncomplete,
    );
    const status = hierarchyIncomplete
      ? 'Not Available'
      : firstValue(
        group.status,
        group.availability,
        floorSummary.status,
        (hasSummaryValue || records.length > 0) ? 'Available' : null,
        report.availability,
        'Not Available',
      );
    return {
      ...floor,
      totalAreas,
      occupied,
      unoccupied,
      unknown,
      occupancyPercent: firstNumber(
        floorSummary.occupancy_percent,
        floorSummary.occupancy_percentage,
      ),
      status,
    };
  });
  const areaRecordsInScope = firstNumber(scope.area_count, scope.area_records_count);
  const unassigned = scope.unassigned_areas || {};
  const unassignedTotal = firstNumber(unassigned.total, issues.unassigned_areas);
  const unassignedActive = firstNumber(unassigned.active_today, issues.unassigned_areas_active_today);
  const unmappedLeaves = firstNumber(issues.unmapped_tree_leaves, quality.unmapped_tree_leaves);
  const unknownAreaIds = firstNumber(issues.unknown_area_ids, quality.unknown_area_ids);
  const capturedAt = firstValue(report.captured_at, evidence.captured_at, response.captured_at);
  const captureText = typeof capturedAt === 'string' && capturedAt.trim()
    ? capturedAt
    : 'Not Available';
  const qualityLabel = hierarchyIncomplete
    ? 'Insufficient Hierarchy'
    : String(quality.status || report.availability || 'Not Available')
      .replaceAll('_', ' ')
      .replace(/\b\w/g, (letter) => letter.toUpperCase());
  const reportedOccupancyPercent = firstNumber(
    summary.occupancy_percent,
    summary.occupancy_percentage,
  );
  const reportAvailability = String(report.availability || '').toLowerCase();
  const occupancyUnavailable = hierarchyIncomplete
    || reportedOccupancyPercent === undefined
    || reportAvailability === 'partial'
    || reportAvailability === 'unavailable';
  const occupancyPercent = occupancyUnavailable
    ? 'N/A'
    : percentageValue(reportedOccupancyPercent);
  const leafTotal = hierarchyIncomplete
    ? undefined
    : firstNumber(summary.total_leaf_areas, summary.total_areas, summary.leaf_area_count);
  const occupiedTotal = hierarchyIncomplete
    ? undefined
    : firstNumber(summary.occupied, summary.areas_occupied, summary.occupied_areas);
  const unoccupiedTotal = hierarchyIncomplete
    ? undefined
    : firstNumber(summary.unoccupied, summary.areas_unoccupied, summary.unoccupied_areas);
  const unknownTotal = hierarchyIncomplete
    ? undefined
    : firstNumber(summary.unknown, summary.unknown_areas);
  const qualityNote = firstValue(
    quality.note,
    evidence.data_quality?.note,
    hierarchyIncomplete
      ? 'The live LEAP hierarchy or requested comparison scope does not fully resolve to authorized leaf areas. No aggregate total occupancy is reported.'
      : 'The live occupancy readings do not include a verified building-wide percentage.',
  );
  const unassignedNote = firstValue(
    unassigned.note,
    'These areas have no authoritative floor assignment.',
  );
  const unavailableMessage = partialCoverage && liveAreaRecords.length > 0
    ? 'Verified live area statuses are shown below. Missing or unresolved areas prevent a complete building-wide percentage; unknown areas are not counted as unoccupied.'
    : firstValue(
      response.answer,
      'No authorized area or group matching the requested scope was found in the verified live LEAP hierarchy.',
    );
  return (
    <section className="unified-structured-response unified-building-occupancy" aria-label="Building occupancy report">
      <header className="unified-building-heading">
        <span><Building2 aria-hidden="true" size={20} /></span>
        <div>
          <h2>Building Occupancy – Live Report</h2>
          <p>Current occupancy for the entire building based on the live LEAP hierarchy.</p>
        </div>
      </header>

      {occupancyUnavailable && (
        <div className="unified-building-unavailable" role="alert">
          <TriangleAlert aria-hidden="true" size={18} />
          <div>
            <strong>
              {partialCoverage && liveAreaRecords.length
                ? 'Building occupancy percentage unavailable'
                : 'Occupancy Data Not Available'}
            </strong>
            <p>{unavailableMessage}</p>
          </div>
        </div>
      )}

      <div className="unified-building-metrics">
        <WholeBuildingMetric icon={Users} label="Occupancy" value={occupancyPercent} tone="blue" />
        <WholeBuildingMetric
          icon={Layers3}
          label="Area Records in Scope"
          value={unavailableNumber(areaRecordsInScope)}
          detail="Not a verified leaf-area count"
          tone="green"
        />
        <WholeBuildingMetric
          icon={MapPin}
          label="Unassigned Areas"
          value={unavailableNumber(unassignedTotal)}
          detail={unassignedActive === undefined ? undefined : `${displayValue(unassignedActive)} active today`}
          tone="amber"
        />
        <WholeBuildingMetric
          icon={TriangleAlert}
          label="Unmapped Tree Leaves"
          value={unavailableNumber(unmappedLeaves)}
          tone="red"
        />
        <WholeBuildingMetric
          icon={Unlink}
          label="Unknown Area IDs"
          value={unavailableNumber(unknownAreaIds)}
          tone="purple"
        />
      </div>

      {expectedAreaCount !== undefined && (
        <section className="unified-building-detail-card" aria-label="Live occupancy coverage">
          <h3>Live occupancy coverage</h3>
          <dl>
            <div><dt>Status</dt><dd>{partialCoverage ? 'PARTIAL' : 'Complete'}</dd></div>
            <div><dt>Verified readings</dt><dd>{unavailableNumber(verifiedReadingCount)}</dd></div>
            <div><dt>Expected areas</dt><dd>{unavailableNumber(expectedAreaCount)}</dd></div>
            <div><dt>Unknown areas</dt><dd>{unavailableNumber(unknownAreaCount)}</dd></div>
          </dl>
          <p>Building occupancy percentage remains N/A unless every expected area has a valid reading.</p>
        </section>
      )}

      <div className="unified-building-detail-grid">
        <section className="unified-building-detail-card" aria-label="Requested scope">
          <h3><MapPin aria-hidden="true" size={16} /> Requested Scope</h3>
          <dl>
            <div><dt>Floors ({floors.length})</dt><dd>{floors.length ? floors.map((floor) => floor.name).join(', ') : 'Not Available'}</dd></div>
            <div><dt>Scope Type</dt><dd>Building (All Floors)</dd></div>
            <div><dt>Area Records in Scope</dt><dd>{unavailableNumber(areaRecordsInScope)}</dd></div>
          </dl>
        </section>
        <section className="unified-building-detail-card unified-building-quality" aria-label="Data Quality">
          <h3><Info aria-hidden="true" size={16} /> Data Quality</h3>
          <dl>
            <div><dt>Status</dt><dd><span className={`unified-building-quality-status${hierarchyIncomplete ? ' is-warning' : ''}`}>{qualityLabel}</span></dd></div>
            <div><dt>Unassigned areas</dt><dd>{unavailableNumber(unassignedTotal)}{unassignedActive !== undefined ? ` (${displayValue(unassignedActive)} active today)` : ''}</dd></div>
            <div><dt>Unmapped tree leaves</dt><dd>{unavailableNumber(unmappedLeaves)}</dd></div>
            <div><dt>Unknown area IDs</dt><dd>{unavailableNumber(unknownAreaIds)}</dd></div>
            <div className="unified-building-quality-summary">
              <dt>Occupancy summary</dt>
              <dd>
                Total leaf areas: {unavailableNumber(leafTotal)} · Occupied: {unavailableNumber(occupiedTotal)}
                {' '}· Unoccupied: {unavailableNumber(unoccupiedTotal)} · Unknown: {unavailableNumber(unknownTotal)}
              </dd>
            </div>
          </dl>
        </section>
      </div>

      {(hierarchyIncomplete || occupancyUnavailable) && (
        <div className="unified-building-warning" role="note">
          <Info aria-hidden="true" size={17} />
          <div>
            <strong>{hierarchyIncomplete ? 'Insufficient Hierarchy' : 'Occupancy Data Unavailable'}</strong>
            <p>{qualityNote}</p>
            {hierarchyIncomplete && (
              <>
                <p>{unassignedNote}</p>
                <p>Unassigned areas are excluded from floor-scoped occupancy calculations.</p>
              </>
            )}
          </div>
        </div>
      )}

      <section className="unified-building-floor-section" aria-label="Floor scope requested">
        <h3><Layers3 aria-hidden="true" size={16} /> Floor Scope (Requested)</h3>
        {floorRows.length ? (
          <div className="unified-building-table-scroll" role="region" aria-label="Building occupancy by floor table" tabIndex={0}>
            <table aria-label="Building occupancy by floor table">
              <thead>
                <tr>
                  <th scope="col">Sl. No.</th>
                  <th scope="col">Floor ID</th>
                  <th scope="col">Floor Name</th>
                  <th scope="col">Occupancy Percentage</th>
                  <th scope="col">Total Areas</th>
                  <th scope="col">Occupied</th>
                  <th scope="col">Unoccupied</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {floorRows.map((floor, index) => (
                  <tr key={`${floor.id ?? floor.name}-${index}`}>
                    <td>{index + 1}</td>
                    <td>{floor.id === undefined ? 'Not Available' : displayValue(floor.id)}</td>
                    <td>{displayValue(floor.name)}</td>
                    <td>{percentageValue(floor.occupancyPercent)}</td>
                    <td>{unavailableNumber(floor.totalAreas)}</td>
                    <td>{unavailableNumber(floor.occupied)}</td>
                    <td>{unavailableNumber(floor.unoccupied)}</td>
                    <td><span className={`unified-building-floor-status${floor.status === 'Not Available' ? ' is-unavailable' : ''}`}>{floor.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="unified-response-empty">No authorized floor records were included in this response.</p>}
      </section>

      <section className="unified-building-floor-section" aria-label="Live area statuses">
        <h3>Live area statuses</h3>
        {liveAreaRecords.length ? (
          <div className="unified-building-table-scroll" role="region" aria-label="Live area status table" tabIndex={0}>
            <table aria-label="Live area status table">
              <thead>
                <tr>
                  <th scope="col">Floor</th>
                  <th scope="col">Area</th>
                  <th scope="col">Status</th>
                  <th scope="col">Last updated</th>
                </tr>
              </thead>
              <tbody>
                {liveAreaRecords.map((record, index) => (
                  <tr key={`${record.area_id || record.id || record.area_code || index}-${index}`}>
                    <td>{displayValue(record.floor_name)}</td>
                    <td>{displayValue(firstValue(record.area_name, record.name))}</td>
                    <td>{formatStatus(firstValue(record.status, record.occupancy_status, 'unknown'))}</td>
                    <td>{displayValue(firstValue(record.observed_at, record.captured_at, record.last_updated))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="unified-response-empty">No area-level occupancy readings were returned.</p>}
      </section>

      <p className="unified-building-capture">
        <Clock3 aria-hidden="true" size={14} />
        <strong>Data Captured At:</strong> {captureText}
      </p>
    </section>
  );
}

function longPendingReport(response) {
  return responseReports(response).find((report) => (
    report.filters?.question_kind === 'long_pending'
    || (
      report.module === 'alerts'
      && /long.pending/i.test(report.title || '')
    )
  )) || null;
}

function isLongPendingAlertsQuestion(question, response) {
  const isExactQuestion = /^what are the long[\s-]+pending alerts[?.!]*$/i
    .test(String(question || '').trim());
  return isExactQuestion && (
    String(response?.intent || '').toLowerCase() === 'alarm_history'
    || Boolean(longPendingReport(response))
  );
}

function numberValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return undefined;
}

function alertPendingHours(record, capturedAt) {
  const seconds = numberValue(firstValue(record.elapsed_seconds, record.pending_seconds));
  if (seconds !== undefined) return Math.max(0, seconds / 3600);

  const hours = numberValue(firstValue(record.elapsed_hours, record.pending_hours));
  if (hours !== undefined) return Math.max(0, hours);

  const eventTime = Date.parse(firstValue(record.event_time, record.reported_at, ''));
  const captureTime = Date.parse(capturedAt || '');
  if (Number.isNaN(eventTime) || Number.isNaN(captureTime)) return undefined;
  return Math.max(0, (captureTime - eventTime) / 3_600_000);
}

function formatPendingHours(hours) {
  if (hours === undefined) return 'Unavailable';
  return `${new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(hours)} h`;
}

function formatUtcEventTime(value) {
  if (typeof value !== 'string' || !value.trim()) return 'Unavailable';
  const timestamp = value.trim();
  if (!Number.isNaN(Date.parse(timestamp))) {
    if (/(?:Z|\+00:00)$/i.test(timestamp)) {
      return timestamp.replace('T', ' ').replace(/(?:Z|\+00:00)$/i, '');
    }
    return new Date(timestamp).toISOString().replace('T', ' ').replace('Z', '');
  }
  return timestamp;
}

function displayAlertId(record) {
  const identifier = firstValue(record.id, record.device_id, record.alert_id);
  if (identifier === undefined) return 'Unavailable';
  const value = String(identifier);
  const parsed = value.match(/^[^:]+:([^:]+):\d{8}T\d+$/);
  return parsed ? parsed[1] : value;
}

function alertStatus(record) {
  const status = String(firstValue(record.status, record.alert_status, '')).toLowerCase();
  if (record.solved_at || record.solved_time || /^(?:resolved|solved)$/.test(status)) {
    return { label: 'Resolved', tone: 'success' };
  }
  if (status.includes('acknowledg') || record.acknowledged === true) {
    return { label: 'Acknowledged', tone: 'neutral' };
  }
  if (/^(?:active|not_ok|not_okay|unacknowledged)$/.test(status)) {
    return { label: 'Active', tone: 'danger' };
  }
  return {
    label: displayValue(firstValue(record.status, record.alert_status)),
    tone: 'neutral',
  };
}

function alertSeverity(record) {
  const severity = firstValue(record.severity, record.alert_severity);
  const normalized = String(severity || '').trim().toLowerCase();
  const tone = normalized === 'critical'
    ? 'danger'
    : normalized === 'high'
      ? 'high'
      : normalized === 'medium'
        ? 'warning'
        : normalized === 'low'
          ? 'success'
          : 'neutral';
  return { label: displayValue(severity), tone };
}

function alertName(record) {
  return displayValue(firstValue(record.device_name, record.name, record.alert_type));
}

function alertFloor(record) {
  return Array.isArray(record.floor_names)
    ? record.floor_names.filter(Boolean).join(', ') || 'Unavailable'
    : displayValue(firstValue(record.floor_name, record.floor));
}

function alertEventTime(record) {
  return firstValue(record.event_time, record.reported_at, record.reported_time);
}

function alertResolvedTime(record) {
  return firstValue(record.solved_at, record.solved_time, record.resolved_at, record.resolution_time);
}

function AlertRecordCard({ record, index, showPending = false }) {
  const status = alertStatus(record);
  const severity = alertSeverity(record);
  return (
    <article className="unified-alert-card" aria-label={`Alert ${index + 1}: ${alertName(record)}`}>
      <header className="unified-alert-card__header">
        <div>
          <h3>{alertName(record)}</h3>
          <p>{displayValue(firstValue(record.alert_type, record.type))}</p>
        </div>
        <div className="unified-alert-card__badges">
          <span className={`unified-alert-status unified-alert-status--${status.tone}`}>{status.label}</span>
          <span className={`unified-alert-severity unified-alert-severity--${severity.tone}`}>
            {severity.label}
          </span>
        </div>
      </header>
      <dl className="unified-alert-card__details">
        <div><dt>Area</dt><dd>{displayValue(firstValue(record.area_name, record.area, record.location))}</dd></div>
        <div><dt>Floor</dt><dd>{alertFloor(record)}</dd></div>
        <div><dt>Event time (UTC)</dt><dd>{formatUtcEventTime(alertEventTime(record))}</dd></div>
        <div><dt>Resolved time (UTC)</dt><dd>{formatUtcEventTime(alertResolvedTime(record))}</dd></div>
        <div><dt>Source</dt><dd>{displayValue(record.source)}</dd></div>
        {record.alert_id || record.id || record.device_id ? (
          <div><dt>Alert ID</dt><dd>{displayAlertId(record)}</dd></div>
        ) : null}
        {showPending && (
          <div><dt>Pending time</dt><dd>{formatPendingHours(record.pendingHours)}</dd></div>
        )}
      </dl>
    </article>
  );
}

function AlertRecordsTable({ records, label }) {
  return (
    <>
      {records.length > 0 && (
        <div className="unified-alert-history-table-scroll" role="region" aria-label={`${label} table`} tabIndex={0}>
          <table aria-label={`${label} table`}>
            <thead>
              <tr>
                <th scope="col">Alert / device</th>
                <th scope="col">Alert type</th>
                <th scope="col">Status</th>
                <th scope="col">Severity</th>
                <th scope="col">Area</th>
                <th scope="col">Floor</th>
                <th scope="col">Event time (UTC)</th>
                <th scope="col">Resolved time (UTC)</th>
                <th scope="col">Source</th>
              </tr>
            </thead>
            <tbody>
              {records.map((record, index) => {
                const status = alertStatus(record);
                const severity = alertSeverity(record);
                return (
                  <tr key={`${record.alert_id || record.id || record.device_id || index}-${index}`}>
                    <th scope="row">{alertName(record)}</th>
                    <td>{displayValue(firstValue(record.alert_type, record.type))}</td>
                    <td><span className={`unified-alert-status unified-alert-status--${status.tone}`}>{status.label}</span></td>
                    <td><span className={`unified-alert-severity unified-alert-severity--${severity.tone}`}>{severity.label}</span></td>
                    <td>{displayValue(firstValue(record.area_name, record.area, record.location))}</td>
                    <td>{alertFloor(record)}</td>
                    <td className="unified-alert-event-time">{formatUtcEventTime(alertEventTime(record))}</td>
                    <td className="unified-alert-event-time">{formatUtcEventTime(alertResolvedTime(record))}</td>
                    <td>{displayValue(record.source)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="unified-alert-card-list" aria-label={`${label} cards`}>
        {records.map((record, index) => (
          <AlertRecordCard
            key={`${record.alert_id || record.id || record.device_id || index}-card`}
            record={record}
            index={index}
          />
        ))}
      </div>
    </>
  );
}

function alertRecordsFrom(report, evidence) {
  if (Array.isArray(report?.records) && report.records.length) {
    return report.records.filter(isRecord);
  }
  return Array.isArray(evidence?.records) ? evidence.records.filter(isRecord) : [];
}

function AlertHistoryResponse({ response, report, evidence }) {
  const records = alertRecordsFrom(report, evidence);
  const summary = {
    ...(isRecord(evidence?.summary) ? evidence.summary : {}),
    ...(isRecord(report?.summary) ? report.summary : {}),
  };
  const statusCounts = records.reduce((counts, record) => {
    const status = alertStatus(record).label;
    counts[status] = (counts[status] || 0) + 1;
    return counts;
  }, {});
  const floors = Array.isArray(response.scope?.floors) && response.scope.floors.length
    ? response.scope.floors
    : Array.isArray(evidence?.authorized_floors) ? evidence.authorized_floors : [];
  const floorNames = floors.map((floor) => floor?.name).filter(Boolean);
  const floorIds = Array.isArray(report?.filters?.floor_ids) ? report.filters.floor_ids : [];
  const scopeText = floorNames.length
    ? `${floorNames.length} authorized floor${floorNames.length === 1 ? '' : 's'}: ${floorNames.join(', ')}`
    : floorIds.length ? `Authorized floor IDs: ${floorIds.join(', ')}` : 'Authorized scope';
  const capturedAt = firstValue(report?.captured_at, response.captured_at);
  const total = numberValue(firstValue(summary.total_alerts, summary.total, summary.count));
  const truncated = summary.truncated === true || (total !== undefined && total > records.length);
  const availability = firstValue(report?.availability, records.length ? 'available' : 'unavailable');
  const tone = availability === 'available' ? 'success' : availability === 'partial' ? 'warning' : 'neutral';
  const quality = report?.data_quality || {};
  const evidenceCaveats = evidence?.coverage_and_caveats || {};
  const caveats = [
    (quality.acknowledgement_is_not_resolution || evidenceCaveats.acknowledgement_is_not_resolution)
      && 'Acknowledged alerts remain unresolved until they are solved.',
    (quality.alerts_without_an_authorized_floor_mapping_are_excluded
      || evidenceCaveats.alerts_without_an_authorized_floor_mapping_are_excluded)
      && 'Alerts without an authorized floor mapping are excluded from this report.',
    typeof quality.note === 'string' && quality.note.trim() ? quality.note : null,
  ].filter(Boolean);

  return (
    <section className="unified-structured-response unified-alert-history" aria-label="Alert history report">
      <header className="unified-alert-history__heading">
        <span className="unified-long-pending-heading-icon"><Bell aria-hidden="true" size={19} /></span>
        <div>
          <h2>{report?.title || 'Most recent alerts'}</h2>
          <p>Alert activity in the available authorized scope.</p>
        </div>
        <span className={`unified-alert-status unified-alert-status--${tone}`}>
          {String(availability).replaceAll('_', ' ')}
        </span>
      </header>
      <div className="unified-alert-metrics unified-alert-metrics--history">
        <AlertMetricCard label="Records returned" value={records.length} tone="info" icon={Bell} />
        <AlertMetricCard label="Active in results" value={statusCounts.Active || 0} tone="danger" icon={TriangleAlert} />
        <AlertMetricCard label="Acknowledged in results" value={statusCounts.Acknowledged || 0} tone="purple" icon={Info} />
        <AlertMetricCard label="Resolved in results" value={statusCounts.Resolved || 0} tone="success" icon={CircleCheck} />
      </div>
      <div className="unified-alert-history__meta">
        <span><strong>Reporting scope:</strong> {scopeText}</span>
        <span><strong>Captured (UTC):</strong> {formatUtcEventTime(capturedAt)}</span>
      </div>
      <AlertRecordsTable records={records} label="Alert records" />
      {records.length === 0 && (
        <p className="unified-response-empty" role="status">No alerts were returned for this authorized scope.</p>
      )}
      {truncated && (
        <p className="unified-alert-truncation" role="status">
          The alert list is truncated; additional matching alerts were omitted from this response.
        </p>
      )}
      {caveats.length > 0 && (
        <ul className="unified-alert-history__caveats" aria-label="Alert report data quality caveats">
          {caveats.map((note) => <li key={note}>{note}</li>)}
        </ul>
      )}
    </section>
  );
}

function AlertMetricCard({ label, value, tone, icon: Icon }) {
  return (
    <div className={`unified-alert-metric unified-alert-metric--${tone}`}>
      <Icon aria-hidden="true" size={18} strokeWidth={2.2} />
      <div>
        <strong>{value}</strong>
        <span>{label}</span>
      </div>
    </div>
  );
}

function longPendingSources(response, report) {
  const evidenceSources = (Array.isArray(response.evidence) ? response.evidence : [])
    .filter(isRecord)
    .flatMap((item) => [
      ...(Array.isArray(item.source) ? item.source : []),
      ...(Array.isArray(item.sources) ? item.sources : []),
    ]);
  const candidates = [
    ...(Array.isArray(response.sources) ? response.sources : []),
    ...(Array.isArray(report?.sources) ? report.sources : []),
    ...evidenceSources,
  ];
  const seen = new Set();
  return candidates.filter((source) => {
    const label = sourceLabel(source);
    if (!label) return false;
    const key = `${label}|${source?.captured_at || source?.indexed_at || ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function LongPendingAlertsResponse({ response }) {
  const report = longPendingReport(response);
  const alertEvidence = (Array.isArray(response.evidence) ? response.evidence : [])
    .find((item) => isRecord(item) && item.domain === 'alerts') || {};
  const reportRecordsList = Array.isArray(report?.records) ? report.records.filter(isRecord) : [];
  const evidenceRecords = Array.isArray(alertEvidence.records)
    ? alertEvidence.records.filter(isRecord)
    : [];
  const records = (reportRecordsList.length ? reportRecordsList : evidenceRecords)
    .map((record, index) => ({
      ...record,
      pendingHours: alertPendingHours(
        record,
        firstValue(report?.captured_at, response.captured_at),
      ),
      originalIndex: index,
    }))
    .sort((left, right) => {
      const leftTime = Date.parse(firstValue(left.event_time, left.reported_at, ''));
      const rightTime = Date.parse(firstValue(right.event_time, right.reported_at, ''));
      if (Number.isNaN(leftTime) && Number.isNaN(rightTime)) return left.originalIndex - right.originalIndex;
      if (Number.isNaN(leftTime)) return 1;
      if (Number.isNaN(rightTime)) return -1;
      return leftTime - rightTime || left.originalIndex - right.originalIndex;
    });
  const summary = report?.summary || alertEvidence.summary || {};
  const suppliedTotal = numberValue(firstValue(summary.count, summary.total, summary.total_alerts));
  const total = suppliedTotal === undefined ? records.length : suppliedTotal;
  const acknowledged = records.filter((record) => alertStatus(record).label === 'Acknowledged').length;
  const active = records.filter((record) => alertStatus(record).label === 'Active').length;
  const durations = records
    .map((record) => record.pendingHours)
    .filter((hours) => hours !== undefined);
  const maxPending = durations.length ? Math.max(...durations) : undefined;
  const minPending = durations.length ? Math.min(...durations) : undefined;
  const truncated = total > records.length;
  const sources = longPendingSources(response, report);

  return (
    <section className="unified-structured-response unified-long-pending" aria-label="Long-pending alerts response">
      <header className="unified-long-pending-heading">
        <span className="unified-long-pending-heading-icon"><Bell aria-hidden="true" size={19} /></span>
        <div>
          <h2>Long-Pending Alerts <span>(Oldest First)</span></h2>
          <p>Alerts that are still not resolved and have been pending for a long time.</p>
        </div>
      </header>

      <div className="unified-alert-metrics">
        <AlertMetricCard label="Long-Pending Alerts" value={displayValue(total)} tone="danger" icon={Bell} />
        <AlertMetricCard label="Acknowledged" value={displayValue(acknowledged)} tone="success" icon={CircleCheck} />
        <AlertMetricCard label="Active" value={displayValue(active)} tone="danger" icon={TriangleAlert} />
        <AlertMetricCard label="Max Pending Time" value={formatPendingHours(maxPending)} tone="info" icon={Clock3} />
        <AlertMetricCard label="Min Pending Time" value={formatPendingHours(minPending)} tone="purple" icon={Hourglass} />
      </div>

      {records.length ? (
        <div className="unified-long-pending-table-scroll" role="region" aria-label="Long-pending alerts table" tabIndex={0}>
          <table aria-label="Long-pending alerts table">
            <colgroup>
              <col style={{ width: '6%' }} />
              <col style={{ width: '12%' }} />
              <col style={{ width: '11%' }} />
              <col style={{ width: '6%' }} />
              <col style={{ width: '7%' }} />
              <col style={{ width: '13%' }} />
              <col style={{ width: '9%' }} />
              <col style={{ width: '22%' }} />
              <col style={{ width: '14%' }} />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">Sl. No.</th>
                <th scope="col">Alert</th>
                <th scope="col">Status</th>
                <th scope="col">Type</th>
                <th scope="col">ID</th>
                <th scope="col">Area</th>
                <th scope="col">Floor</th>
                <th scope="col">Event Time (UTC)</th>
                <th scope="col">Pending Time</th>
              </tr>
            </thead>
            <tbody>
              {records.map((record, index) => {
                const status = alertStatus(record);
                const floors = Array.isArray(record.floor_names)
                  ? record.floor_names.filter(Boolean).join(', ')
                  : firstValue(record.floor_name, record.floor);
                const fullId = firstValue(record.alert_id, record.id, record.device_id);
                const area = firstValue(record.area_name, record.area, record.location);
                const eventTime = firstValue(record.event_time, record.reported_at);
                return (
                  <tr key={`${record.alert_id || record.id || index}-${index}`}>
                    <td>{index + 1}</td>
                    <td title={displayValue(firstValue(record.alert_type, record.name, record.device_name))}>
                      {displayValue(firstValue(record.alert_type, record.name, record.device_name))}
                    </td>
                    <td><span className={`unified-alert-status unified-alert-status--${status.tone}`}>{status.label}</span></td>
                    <td>{displayValue(firstValue(record.severity, record.type))}</td>
                    <td title={fullId ? String(fullId) : 'Unavailable'}>{displayAlertId(record)}</td>
                    <td title={displayValue(area)}>{displayValue(area)}</td>
                    <td title={displayValue(floors)}>{displayValue(floors)}</td>
                    <td
                      className="unified-alert-event-time"
                      title={eventTime ? String(eventTime) : 'Unavailable'}
                    >
                      {formatUtcEventTime(eventTime)}
                    </td>
                    <td>{formatPendingHours(record.pendingHours)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="unified-response-empty">No long-pending alerts were returned for this authorized scope.</p>
      )}
      {records.length > 0 && (
        <div className="unified-alert-card-list unified-alert-card-list--pending" aria-label="Long-pending alert cards">
          {records.map((record, index) => (
            <AlertRecordCard
              key={`${record.alert_id || record.id || index}-mobile`}
              record={record}
              index={index}
              showPending
            />
          ))}
        </div>
      )}

      <div className="unified-alert-note" role="note">
        <Info aria-hidden="true" size={17} />
        <p><strong>Note:</strong> Acknowledged alerts remain unresolved until solved.</p>
      </div>
      {truncated && (
        <p className="unified-alert-truncation" role="status">
          The source reports {displayValue(total)} matching alerts; {displayValue(records.length)} alert records are included in this response.
        </p>
      )}
      {sources.length > 0 && !response.sources?.length && (
        <details className="unified-alert-sources">
          <summary>View Sources ({displayValue(sources.length)})</summary>
          <ul>
            {sources.map((source, index) => {
              const label = sourceLabel(source);
              const href = isRecord(source) ? safeHref(source.url || '') : null;
              const capturedAt = isRecord(source)
                ? firstValue(source.captured_at, source.indexed_at)
                : null;
              return (
                <li key={`${label}-${capturedAt || index}`}>
                  {href
                    ? <a href={href} rel="noopener noreferrer" target="_blank">{label}</a>
                    : label}
                  {capturedAt && <span>{formatUtcEventTime(capturedAt)}</span>}
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </section>
  );
}

function structuredResponse(response, question) {
  if (!isRecord(response)) return null;
  if (isWholeBuildingOccupancyQuestion(question, response)) {
    return <WholeBuildingOccupancyResponse response={response} />;
  }
  if (isLongPendingAlertsQuestion(question, response)) {
    return <LongPendingAlertsResponse response={response} />;
  }
  const reports = responseReports(response);
  const evidence = Array.isArray(response.evidence) ? response.evidence.filter(isRecord) : [];
  const alertIntent = String(response.intent || '').toLowerCase() === 'alarm_history';
  const alertReport = alertIntent
    ? reports.find((report) => (
      report.module === 'alerts'
      || (
        report.module === 'alarms'
        && !Array.isArray(report.groups)
        && Array.isArray(report.records)
      )
    ))
    : null;
  const alertEvidence = evidence.find((item) => item.domain === 'alerts') || null;
  if (
    alertReport
    || String(response.intent || '').toLowerCase() === 'alarm_history'
  ) {
    return <AlertHistoryResponse response={response} report={alertReport} evidence={alertEvidence} />;
  }
  const occupancyReport = reports.find((report) => /occupancy/i.test(report.module || ''));
  const deviceReport = reports.find((report) => /device|processor/i.test(report.module || ''));
  const intent = String(response.intent || '').toLowerCase();
  const isSerialLookup = /serial/.test(intent);
  const hasOccupancyEvidence = evidence.some((item) => (
    (
      isRecord(item.floor_summary)
      && (
        ['occupied', 'unoccupied', 'unknown', 'stale', 'no_reading', 'areas_occupied', 'areas_unoccupied']
          .some((key) => item.floor_summary.summary?.[key] !== undefined)
        || (Array.isArray(item.floor_summary.floors)
          && item.floor_summary.floors.some((floor) => (
            isRecord(floor)
            && (
              (Array.isArray(floor.areas) && floor.areas.length > 0)
              || ['occupied', 'unoccupied', 'unknown', 'stale', 'no_reading']
                .some((key) => floor.summary?.[key] !== undefined)
            )
          )))
      )
    )
    || Array.isArray(item.records)
    || Array.isArray(item.areas)
    || ['occupied', 'unoccupied', 'unknown', 'stale', 'no_reading', 'areas_occupied', 'areas_unoccupied']
      .some((key) => item[key] !== undefined)
  ));
  if (occupancyReport && /occupancy/.test(intent)) {
    return <OccupancyResponse response={response} report={occupancyReport} />;
  }
  if (!occupancyReport && /occupancy/.test(intent) && hasOccupancyEvidence) {
    return <OccupancyResponse response={response} report={occupancyReport} />;
  }
  if (!isSerialLookup && (
    deviceReport
    || /live_device_status|live.*device|offline.*device/.test(intent)
    || (
      /\b(?:devices?|sensors?|processors?)\b/i.test(question || '')
      && /\b(?:offline|unavailable|status|availability|online|health)\b/i.test(question || '')
    )
    || (evidence.some((item) => Array.isArray(item.devices) || Array.isArray(item.controller_statuses))
      || /controller scan|verified live device readings/i.test(response.answer || ''))
  )) {
    return <DeviceHealthResponse response={response} report={deviceReport} question={question || ''} />;
  }
  return null;
}

export default function UnifiedMessageRenderer({
  content,
  contentType = 'plain_text',
  sources = [],
  children,
  question = '',
  responseData,
}) {
  const text = typeof content === 'string' ? content : '';
  const normalizedType = ['plain_text', 'markdown', 'table', 'structured_report', 'chart', 'error']
    .includes(contentType) ? contentType : 'plain_text';
  const citations = Array.isArray(sources) ? sources.filter((source) => sourceLabel(source)) : [];
  const renderedChildren = Children.toArray(children).filter((child) => (
    child !== null
    && child !== undefined
    && child !== false
  ));
  const reportList = responseReports(responseData);
  const dedicatedResponse = isLongPendingAlertsQuestion(question, responseData)
    || isWholeBuildingOccupancyQuestion(question, responseData)
    || String(responseData?.intent || '').toLowerCase() === 'alarm_history'
    || reportList.some((report) => report.module === 'alerts');
  const responseView = normalizedType === 'error' || (renderedChildren.length > 0 && !dedicatedResponse)
    ? null
    : structuredResponse(responseData, question);
  const isEmpty = !responseView && !text && renderedChildren.length === 0;

  return (
    <div className={`unified-message unified-message--${normalizedType}`}>
      {responseView ? responseView : normalizedType === 'error' ? (
        <div className="unified-message-error" role="alert">{text || 'This response is unavailable.'}</div>
      ) : text ? (
        <MarkdownBlocks content={text} />
      ) : null}
      {isEmpty && normalizedType !== 'error' && (
        <p className="unified-message-empty" role="status">No response content is available.</p>
      )}
      {!responseView && children}
      {citations.length > 0 && (
        <ul className="unified-message-sources" aria-label="Message sources">
          {citations.map((source, index) => {
            const label = sourceLabel(source);
            const href = typeof source === 'object' && source ? safeHref(source.url || '') : null;
            const parsedTimestamp = typeof source === 'object' && source?.captured_at
              ? Date.parse(source.captured_at)
              : NaN;
            const timestamp = Number.isNaN(parsedTimestamp)
              ? null
              : new Date(parsedTimestamp).toLocaleString();
            return (
              <li key={`${label}-${index}`}>
                Source: {href ? <a href={href} rel="noopener noreferrer" target="_blank">{label}</a> : label}
                {timestamp ? ` · ${timestamp}` : ''}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
