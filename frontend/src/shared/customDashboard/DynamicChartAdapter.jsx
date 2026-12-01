import React, { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Label,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { resolveDashboardChartTheme } from '../dashboard/charts/chartTheme';
import {
  CONSUMPTION_PIE_LAYOUT,
  DEFAULT_CONSUMPTION_PIE_COLORS,
} from '../dashboard/charts/config/consumptionPieChartConfig';
import {
  formatMetricDisplayValue,
  getMetricDisplayUnit,
} from './metricDisplayFormat';
import { pivotTimeLocationSeries } from './locationSeriesSplit';
import {
  formatDashboardTimeLabel,
  isTimeDimensionKey,
} from './dashboardTimeLabelFormat';
import { resolveSemanticLineChartConfig } from './semanticLineChartConfig';
import { buildBubbleScatterRows } from './visualization/bubble/bubbleModel';
import { buildHeatmapGrid, heatmapColor } from './visualization/heatmap/heatmapModel';

function resolveAxes(columns, chartConfig, visualization) {
  const dimensionKeys = (columns || [])
    .filter((col) => col.type === 'dimension')
    .map((col) => col.key);
  const metricKeysFromColumns = (columns || [])
    .filter((col) => col.type === 'metric')
    .map((col) => col.key);

  const timeKey = dimensionKeys.includes('time') ? 'time' : null;
  const categoryKey = dimensionKeys.find((key) => key !== 'time') || dimensionKeys[0] || null;

  let xAxis = chartConfig?.xAxis;
  let yAxis = chartConfig?.yAxis;

  if (!xAxis) {
    if (visualization === 'line' || visualization === 'heatmap') {
      xAxis = timeKey || categoryKey;
    } else {
      xAxis = categoryKey || timeKey;
    }
  }
  if (!yAxis) {
    yAxis = metricKeysFromColumns[0] || null;
  }

  const seriesFromConfig = Array.isArray(chartConfig?.series)
    ? chartConfig.series.filter(Boolean)
    : [];
  const metricKeys =
    seriesFromConfig.length > 0 ? seriesFromConfig : metricKeysFromColumns;

  const seriesKeys =
    metricKeys.length > 0
      ? metricKeys
      : yAxis
        ? [yAxis]
        : [];

  return { xAxis, yAxis, metricKeys: seriesKeys, dimensionKeys };
}

function formatAxisValue(value, timeFormatOptions = null, columnKey = null, columns = null) {
  if (value == null) return '';
  const column = (columns || []).find((col) => col.key === columnKey) || null;
  if (isTimeDimensionKey(columnKey, column)) {
    return formatDashboardTimeLabel(value, timeFormatOptions) || String(value);
  }
  if (typeof value === 'number') {
    return formatMetricDisplayValue(value, '', null);
  }
  return String(value);
}

function buildRechartsRows(rows, xAxis, metricKeys, timeFormatOptions = null, columns = null) {
  return (rows || []).map((row, index) => {
    const point = {
      name: formatAxisValue(row[xAxis], timeFormatOptions, xAxis, columns),
    };
    (metricKeys || []).forEach((key) => {
      point[key] = row[key];
    });
    if (point.name === '' || point.name == null) {
      point.name = `Item ${index + 1}`;
    }
    return point;
  });
}

function seriesDisplayName(columns, metricKey, options = null) {
  if (options?.combinedSeriesLabel && options?.metricKey === metricKey) {
    return options.combinedSeriesLabel;
  }
  if (options?.pivotedMetricKey && options?.unit != null) {
    const displayUnit = getMetricDisplayUnit(options.pivotedMetricKey, options.unit);
    const unit = displayUnit ? ` (${displayUnit})` : '';
    return `${metricKey}${unit}`;
  }
  if (options?.pivotedMetricKey) {
    const displayUnit = getMetricDisplayUnit(
      options.pivotedMetricKey,
      (columns || []).find((col) => col.key === options.pivotedMetricKey)?.unit
    );
    const unit = displayUnit ? ` (${displayUnit})` : '';
    return `${metricKey}${unit}`;
  }
  const column = (columns || []).find((col) => col.key === metricKey);
  const displayUnit = getMetricDisplayUnit(metricKey, column?.unit);
  const unit = displayUnit ? ` (${displayUnit})` : '';
  return `${metricKey}${unit}`;
}

function formatSeriesValue(value, metricKey, columns, pivotedMetricKey = null) {
  const lookupKey = pivotedMetricKey || metricKey;
  const column = (columns || []).find((col) => col.key === lookupKey);
  return formatMetricDisplayValue(value, lookupKey, column?.unit);
}

function tooltipValueFormatter(columns, pivotedMetricKey = null) {
  return (value, name, item) => {
    const key = item?.dataKey || name;
    return [
      formatSeriesValue(value, key, columns, pivotedMetricKey),
      seriesDisplayName(columns, key, { pivotedMetricKey }),
    ];
  };
}

function seriesColor(theme, index) {
  const palette = theme?.seriesColors || [];
  if (palette.length === 0) return '#2196f3';
  return palette[index % palette.length];
}

export default function DynamicChartAdapter({
  visualization = 'bar',
  columns = [],
  rows = [],
  chartConfig = {},
  height = 360,
  shellVariant = 'customized',
  chartSurface = 'dark',
  /** Live dashboard duration (this-day / this-week / …) for axis labels. */
  dashboardTimeRange = null,
  /** Query granularity when dashboard duration is unavailable. */
  timeGranularity = null,
}) {
  const viz = String(visualization || 'bar').toLowerCase();
  const theme = useMemo(
    () => resolveDashboardChartTheme(shellVariant, { chartSurface }),
    [shellVariant, chartSurface]
  );

  const timeFormatOptions = useMemo(
    () => ({
      timeRange: dashboardTimeRange || chartConfig?.timeRange || null,
      granularity:
        timeGranularity ||
        chartConfig?.granularity ||
        chartConfig?.timeGranularity ||
        null,
    }),
    [dashboardTimeRange, timeGranularity, chartConfig]
  );

  const pivoted = useMemo(() => {
    if (viz !== 'line' && viz !== 'bar') return null;
    return pivotTimeLocationSeries(columns, rows, chartConfig);
  }, [viz, columns, rows, chartConfig]);

  const { xAxis, yAxis, metricKeys } = useMemo(() => {
    if (pivoted) {
      return {
        xAxis: pivoted.xAxis,
        yAxis: pivoted.seriesKeys[0] || pivoted.metricKey,
        metricKeys: pivoted.seriesKeys,
      };
    }
    const resolved = resolveAxes(columns, chartConfig, viz);
    if (
      chartConfig?.locationSeriesMode === 'combined' &&
      chartConfig?.combinedSeriesLabel &&
      resolved.metricKeys.length === 1
    ) {
      // Keep metric dataKey; Legend/name uses combined label via seriesDisplayName.
      return resolved;
    }
    return resolved;
  }, [pivoted, columns, chartConfig, viz]);

  const chartRows = useMemo(() => {
    if (pivoted) {
      return buildRechartsRows(
        pivoted.rows,
        pivoted.xAxis,
        pivoted.seriesKeys,
        timeFormatOptions,
        columns
      );
    }
    return buildRechartsRows(rows, xAxis, metricKeys, timeFormatOptions, columns);
  }, [pivoted, rows, xAxis, metricKeys, timeFormatOptions, columns]);

  const seriesNameOptions = useMemo(
    () => ({
      pivotedMetricKey: pivoted?.metricKey || null,
      unit: pivoted?.unit,
      combinedSeriesLabel:
        !pivoted && chartConfig?.locationSeriesMode === 'combined'
          ? chartConfig.combinedSeriesLabel
          : null,
      metricKey: chartConfig?.yAxis || metricKeys[0] || null,
    }),
    [pivoted, chartConfig, metricKeys]
  );

  const lineChartConfig = useMemo(
    () =>
      resolveSemanticLineChartConfig(
        chartRows.length,
        timeFormatOptions.timeRange
      ),
    [chartRows.length, timeFormatOptions.timeRange]
  );

  const categoryAxisTickStyle = useMemo(
    () => ({
      fill: theme.axis.tickFill,
      fontSize: lineChartConfig.xAxisFontSize || theme.axis.tickFontSize,
      fontFamily: theme.font.family,
      fontWeight: 600,
    }),
    [theme, lineChartConfig.xAxisFontSize]
  );

  const legendEnergyStyle = useMemo(
    () => ({
      color: theme.legend.color,
      fontSize: 12,
      fontWeight: 600,
      fontFamily: theme.font.family,
      marginTop: 8,
      lineHeight: '1.8',
    }),
    [theme]
  );

  const bubbleRows = useMemo(() => {
    if (viz !== 'bubble') return [];
    return buildBubbleScatterRows(rows, chartConfig, columns);
  }, [viz, rows, chartConfig, columns]);

  const tickStyle = {
    fill: theme.axis.tickFill,
    fontSize: theme.axis.tickFontSize,
    fontFamily: theme.font.family,
    fontWeight: 600,
  };

  const legendWrapperStyle = legendEnergyStyle;

  const gridProps = {
    stroke: theme.grid.stroke,
    strokeDasharray: theme.grid.strokeDasharray || '3 3',
  };

  // Shared angled category ticks. Line keeps point scale + dedupe; bar must not —
  // allowDuplicatedCategory={false} empties Tooltip payload on BarChart (recharts bug),
  // and scale="point" removes band hit-areas so bar hover/tooltip fails.
  const angledCategoryAxisBase = {
    tick: categoryAxisTickStyle,
    stroke: theme.axis.axisStroke,
    axisLine: { stroke: theme.axis.axisStroke },
    tickLine: { stroke: theme.axis.axisStroke },
    angle: -45,
    textAnchor: 'end',
    height: 56,
    type: 'category',
  };
  const lineCategoryAxis = {
    ...angledCategoryAxisBase,
    interval: lineChartConfig.xAxisInterval,
    tickCount: lineChartConfig.xAxisTickCount,
    allowDuplicatedCategory: false,
    scale: 'point',
  };
  const barCategoryAxis = {
    ...angledCategoryAxisBase,
    interval: 0,
  };

  if (!rows?.length) {
    return (
      <div
        style={{
          padding: 24,
          textAlign: 'center',
          opacity: 0.7,
          color: theme.emptyText,
          fontFamily: theme.font.family,
        }}
      >
        No data for the selected configuration.
      </div>
    );
  }

  if (viz === 'kpi') {
    if (metricKeys.length > 1) {
      return (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: height,
            padding: 24,
            textAlign: 'center',
            opacity: 0.85,
            color: theme.kpiColor,
            fontFamily: theme.font.family,
          }}
        >
          KPI supports one metric. Choose a single metric or use Line/Table.
        </div>
      );
    }
    const column = columns.find((col) => col.key === yAxis);
    const displayUnit = getMetricDisplayUnit(yAxis, column?.unit);
    const dimKey =
      xAxis ||
      (columns || []).find((col) => col.type === 'dimension')?.key ||
      null;

    const extremeRows =
      chartConfig?.kpiDisplay === 'highest_and_lowest' && Array.isArray(rows) && yAxis
        ? rows.filter((row) => {
            const value = row?.[yAxis];
            return (
              value !== null &&
              value !== undefined &&
              !(typeof value === 'string' && value.trim() === '') &&
              Number.isFinite(Number(value))
            );
          })
        : [];
    const showExtremes = extremeRows.length > 0;

    if (
      chartConfig?.kpiDisplay === 'highest_and_lowest' &&
      Array.isArray(rows) &&
      rows.length > 0 &&
      !showExtremes
    ) {
      return (
        <div
          style={{
            padding: 24,
            textAlign: 'center',
            opacity: 0.7,
            color: theme.emptyText,
            fontFamily: theme.font.family,
          }}
        >
          No data for the selected configuration.
        </div>
      );
    }

    if (showExtremes) {
      let highest = extremeRows[0];
      let lowest = extremeRows[0];
      for (const row of extremeRows.slice(1)) {
        const v = Number(row[yAxis]);
        if (v > Number(highest[yAxis])) highest = row;
        if (v < Number(lowest[yAxis])) lowest = row;
      }
      const locationName = (row) => {
        if (!dimKey) return '—';
        const name = String(row?.[dimKey] ?? '—');
        const floor = row?.floor;
        return dimKey === 'area' && floor ? `${name} (${floor})` : name;
      };
      const highestName = dimKey ? locationName(highest) : 'Highest';
      const lowestName = dimKey ? locationName(lowest) : 'Lowest';
      const block = (label, name, value) => (
        <div
          key={label}
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 4,
            minWidth: 140,
            padding: '8px 16px',
          }}
        >
          <div style={{ fontSize: 12, opacity: 0.7, textTransform: 'uppercase', letterSpacing: 0.4 }}>
            {label}
          </div>
          <div style={{ fontSize: 14, opacity: 0.85, textAlign: 'center' }}>{name}</div>
          <div style={{ fontSize: 32, fontWeight: 600 }}>
            {formatMetricDisplayValue(value, yAxis, column?.unit)}
          </div>
          {displayUnit ? (
            <div style={{ fontSize: 12, opacity: 0.7 }}>{displayUnit}</div>
          ) : null}
        </div>
      );
      return (
        <div
          style={{
            display: 'flex',
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'stretch',
            justifyContent: 'center',
            minHeight: height,
            gap: 8,
            color: theme.kpiColor,
            fontFamily: theme.font.family,
          }}
        >
          {block('Highest', highestName, highest?.[yAxis])}
          <div
            style={{
              width: 1,
              alignSelf: 'stretch',
              background: 'currentColor',
              opacity: 0.15,
              margin: '12px 0',
            }}
          />
          {block('Lowest', lowestName, lowest?.[yAxis])}
        </div>
      );
    }

    const value = rows[0]?.[yAxis];
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: height,
          gap: 8,
          color: theme.kpiColor,
          fontFamily: theme.font.family,
        }}
      >
        <div style={{ fontSize: 14, opacity: 0.75 }}>{column?.key || yAxis}</div>
        <div style={{ fontSize: 42, fontWeight: 600 }}>
          {formatMetricDisplayValue(value, yAxis, column?.unit)}
        </div>
        {displayUnit ? (
          <div style={{ fontSize: 14, opacity: 0.7 }}>{displayUnit}</div>
        ) : null}
      </div>
    );
  }

  if (viz === 'table') {
    const tableColumns = columns.length
      ? columns
      : Object.keys(rows[0] || {}).map((key) => ({ key, type: 'dimension' }));
    return (
      <div style={{ overflow: 'auto', maxHeight: height, color: theme.kpiColor }}>
        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: 13,
            fontFamily: theme.font.family,
          }}
        >
          <thead>
            <tr>
              {tableColumns.map((col) => (
                <th
                  key={col.key}
                  style={{
                    textAlign: 'left',
                    padding: '8px 10px',
                    borderBottom: `1px solid ${theme.tableBorder}`,
                  }}
                >
                  {String(col.key).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                  {(() => {
                    const displayUnit = getMetricDisplayUnit(col.key, col.unit);
                    return displayUnit ? ` (${displayUnit})` : '';
                  })()}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={`row-${rowIndex}`}>
                {tableColumns.map((col) => (
                  <td
                    key={`${rowIndex}-${col.key}`}
                    style={{
                      padding: '8px 10px',
                      borderBottom: `1px solid ${theme.tableBorderMuted}`,
                    }}
                  >
                    {col.type === 'metric'
                      ? row[col.key] == null || row[col.key] === ''
                        ? '—'
                        : formatMetricDisplayValue(row[col.key], col.key, col.unit)
                      : formatAxisValue(row[col.key], timeFormatOptions, col.key, columns)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (viz === 'pie') {
    if (metricKeys.length > 1) {
      return (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: height,
            padding: 24,
            textAlign: 'center',
            opacity: 0.85,
            color: theme.kpiColor,
            fontFamily: theme.font.family,
          }}
        >
          Pie charts display one metric at a time.
        </div>
      );
    }
    const pieMetricUnit = columns.find((c) => c.key === yAxis)?.unit;
    const pieRowsRaw = rows.map((row, index) => ({
      name: formatAxisValue(row[xAxis], timeFormatOptions, xAxis, columns) || `Item ${index + 1}`,
      value: Number(row[yAxis]) || 0,
    }));
    const pieTotal = pieRowsRaw.reduce((sum, row) => sum + (Number(row.value) || 0), 0);
    const pieRows = pieRowsRaw.map((row) => {
      const percent = pieTotal > 0 ? row.value / pieTotal : 0;
      return {
        ...row,
        percent,
        percentageLabel: `${(percent * 100).toFixed(1)}%`,
      };
    });
    const pieColors = DEFAULT_CONSUMPTION_PIE_COLORS;
    const layout = CONSUMPTION_PIE_LAYOUT;
    const renderPieLabel = (props) => {
      const { cx, cy, midAngle, outerRadius, percent, name, value } = props;
      if (percent < layout.minVisiblePercent) return null;
      const RADIAN = Math.PI / 180;
      const radius = outerRadius + layout.labelRadiusOffset;
      const x = cx + radius * Math.cos(-midAngle * RADIAN);
      const y = cy + radius * Math.sin(-midAngle * RADIAN);
      const displayValue = formatMetricDisplayValue(value, yAxis, pieMetricUnit);
      return (
        <text
          x={x}
          y={y}
          fill={theme.axis.tickFill}
          textAnchor={x > cx ? 'start' : 'end'}
          dominantBaseline="central"
          fontSize={11}
          fontWeight={600}
        >
          {`${displayValue} (${(percent * 100).toFixed(1)}%)`}
        </text>
      );
    };

    return (
      <ResponsiveContainer width="100%" height={height}>
        <PieChart margin={layout.margin}>
          <Pie
            data={pieRows}
            dataKey="value"
            nameKey="name"
            cx={layout.cx}
            cy={layout.cy}
            innerRadius={layout.innerRadius}
            outerRadius={layout.outerRadius}
            paddingAngle={layout.paddingAngle}
            labelLine={{ stroke: theme.axis.tickFill, strokeWidth: 1 }}
            label={renderPieLabel}
            isAnimationActive={false}
            stroke={theme.pieStroke}
          >
            <Label
              value={layout.centerLabelValue}
              position="center"
              fill={theme.axis.tickFill}
              fontSize={layout.centerLabelFontSize}
              fontWeight={700}
            />
            {pieRows.map((entry, index) => (
              <Cell
                key={`${entry.name}-${index}`}
                fill={pieColors[index % pieColors.length]}
              />
            ))}
          </Pie>
          <Tooltip
            wrapperStyle={{ zIndex: 1000, pointerEvents: 'none' }}
            contentStyle={theme.tooltip.contentStyle}
            labelStyle={theme.tooltip.labelStyle}
            itemStyle={theme.tooltip.itemStyle}
            isAnimationActive={false}
            formatter={(value, _name, item) => {
              const pct = item?.payload?.percentageLabel || '';
              return [
                `${formatMetricDisplayValue(value, yAxis, pieMetricUnit)}${pct ? ` (${pct})` : ''}`,
                item?.payload?.name || seriesDisplayName(columns, yAxis),
              ];
            }}
          />
          <Legend
            wrapperStyle={legendEnergyStyle}
            iconType="circle"
            align="right"
            verticalAlign="middle"
            layout="vertical"
          />
        </PieChart>
      </ResponsiveContainer>
    );
  }

  if (viz === 'line') {
    const lineMargins = {
      ...theme.margins,
      bottom: Math.max(theme.margins.bottom || 0, 50),
      top: Math.max(theme.margins.top || 0, 16),
    };
    return (
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={chartRows} margin={lineMargins}>
          <CartesianGrid {...gridProps} />
          <XAxis
            dataKey="name"
            {...lineCategoryAxis}
            label={{
              value: '(Time)',
              position: 'insideBottomLeft',
              offset: -5,
              style: {
                textAnchor: 'start',
                fill: theme.axis.tickFill,
                fontSize: 12,
                fontWeight: 'bold',
              },
            }}
          />
          <YAxis
            tick={tickStyle}
            stroke={theme.axis.axisStroke}
            axisLine={{ stroke: theme.axis.axisStroke }}
            tickLine={{ stroke: theme.axis.axisStroke }}
            width={50}
            tickCount={8}
            tickFormatter={
              metricKeys.length === 1
                ? (v) =>
                  formatSeriesValue(
                    v,
                    metricKeys[0],
                    columns,
                    seriesNameOptions.pivotedMetricKey
                  )
                : (v) => formatMetricDisplayValue(v, '', null)
            }
          />
          <Tooltip
            wrapperStyle={{ zIndex: 1000, pointerEvents: 'none' }}
            contentStyle={theme.tooltip.contentStyle}
            labelStyle={{ ...theme.tooltip.labelStyle, fontWeight: 700 }}
            itemStyle={theme.tooltip.itemStyle}
            isAnimationActive={false}
            formatter={tooltipValueFormatter(columns, seriesNameOptions.pivotedMetricKey)}
            cursor={{ stroke: theme.axis.axisStroke, strokeWidth: 1 }}
          />
          <Legend wrapperStyle={legendEnergyStyle} iconType="circle" />
          {metricKeys.map((key, index) => (
            <Line
              key={key}
              type="monotone"
              dataKey={key}
              stroke={seriesColor(theme, index)}
              strokeWidth={lineChartConfig.strokeWidth}
              connectNulls={false}
              dot={{
                r: lineChartConfig.dotSize,
                fill: seriesColor(theme, index),
                strokeWidth: 0,
              }}
              activeDot={{
                r: lineChartConfig.activeDotSize,
                fill: seriesColor(theme, index),
              }}
              name={seriesDisplayName(columns, key, seriesNameOptions)}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    );
  }

  if (viz === 'heatmap') {
    const metricKey = chartConfig?.yAxis || metricKeys[0];
    const grid = buildHeatmapGrid(
      rows,
      xAxis,
      metricKey,
      timeFormatOptions.granularity
    );
    if (!grid) {
      return (
        <div style={{ padding: 16, opacity: 0.75, fontSize: 13, color: theme.emptyText }}>
          Heat map needs time-bucketed values in the query result.
        </div>
      );
    }
    const unit = seriesDisplayName(columns, metricKey, seriesNameOptions);
    const fmt = (v) => formatMetricDisplayValue(v, metricKey, null);
    const text = { color: theme.axis.tickFill, fontFamily: theme.font.family, fontSize: 11, fontWeight: 600 };
    return (
      <div style={{ ...text, width: '100%', minHeight: height, overflowX: 'auto' }} data-testid="heatmap-chart">
        <div style={{ display: 'grid', gridTemplateColumns: `44px repeat(${grid.columns.length}, minmax(${grid.mode === 'hour' ? 22 : 56}px, 1fr))`, gap: 2, alignItems: 'center' }}>
          <div />
          {grid.columns.map((c, i) => (
            <div key={c} style={{ textAlign: 'center', fontSize: 10 }}>
              {grid.mode === 'hour' ? (i % 2 === 0 ? String(i).padStart(2, '0') : '') : c}
            </div>
          ))}
          {grid.rows.map((r) => (
            <React.Fragment key={r.label}>
              <div>{r.label}</div>
              {r.cells.map((v, i) => (
                <div
                  key={`${r.label}-${i}`}
                  title={`${r.label} ${grid.columns[i]}: ${v == null ? 'no data' : fmt(v)}`}
                  style={{ height: 26, borderRadius: 3, background: heatmapColor(v, grid.min, grid.max) }}
                />
              ))}
            </React.Fragment>
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12 }}>
          <span>{fmt(grid.min)}</span>
          <div style={{ flex: '0 0 160px', height: 10, borderRadius: 5, background: `linear-gradient(90deg, ${heatmapColor(grid.min, grid.min, grid.max)}, ${heatmapColor(grid.max, grid.min, grid.max)})` }} />
          <span>{fmt(grid.max)}</span>
          <span style={{ marginLeft: 8 }}>{unit}</span>
        </div>
      </div>
    );
  }

  if (viz === 'bubble') {
    const sizeKey = chartConfig?.sizeKey || null;
    const xKey = chartConfig?.xAxis || xAxis;
    const yKey = chartConfig?.yAxis || yAxis;
    if (!bubbleRows.length || !xKey || !yKey) {
      return (
        <div style={{ padding: 16, opacity: 0.75, fontSize: 13 }}>
          Bubble chart needs X and Y metric values in the query result.
        </div>
      );
    }

    const categories = [...new Set(bubbleRows.map((r) => r.category))];
    const colorByCategory = (name) => {
      const idx = Math.max(0, categories.indexOf(name));
      return seriesColor(theme, idx);
    };

    return (
      <ResponsiveContainer width="100%" height={height}>
        <ScatterChart margin={theme.margins}>
          <CartesianGrid {...gridProps} />
          <XAxis
            type="number"
            dataKey="x"
            name={seriesDisplayName(columns, xKey)}
            tick={tickStyle}
            stroke={theme.axis.axisStroke}
            tickFormatter={(v) => formatSeriesValue(v, xKey, columns)}
          />
          <YAxis
            type="number"
            dataKey="y"
            name={seriesDisplayName(columns, yKey)}
            tick={tickStyle}
            stroke={theme.axis.axisStroke}
            tickFormatter={(v) => formatSeriesValue(v, yKey, columns)}
          />
          <ZAxis
            type="number"
            dataKey="z"
            range={sizeKey ? [60, 400] : [120, 120]}
            name={sizeKey ? seriesDisplayName(columns, sizeKey) : 'Size'}
          />
          <Tooltip
            wrapperStyle={{ zIndex: 1000, pointerEvents: 'none' }}
            cursor={{ strokeDasharray: '3 3' }}
            contentStyle={theme.tooltip.contentStyle}
            labelStyle={theme.tooltip.labelStyle}
            itemStyle={theme.tooltip.itemStyle}
            isAnimationActive={false}
            formatter={(value, name, item) => {
              const payload = item?.payload;
              if (name === 'x') {
                return [formatSeriesValue(value, xKey, columns), seriesDisplayName(columns, xKey)];
              }
              if (name === 'y') {
                return [formatSeriesValue(value, yKey, columns), seriesDisplayName(columns, yKey)];
              }
              if (name === 'z' && sizeKey) {
                return [
                  formatSeriesValue(payload?.z, sizeKey, columns),
                  seriesDisplayName(columns, sizeKey),
                ];
              }
              return [value, name];
            }}
            labelFormatter={(_, payload) => payload?.[0]?.payload?.name || ''}
          />
          <Legend wrapperStyle={legendWrapperStyle} iconType="circle" />
          {categories.map((cat, index) => (
            <Scatter
              key={String(cat)}
              name={String(cat)}
              data={bubbleRows.filter((r) => r.category === cat)}
              fill={colorByCategory(cat)}
            >
              {bubbleRows
                .filter((r) => r.category === cat)
                .map((entry, i) => (
                  <Cell key={`cell-${cat}-${i}`} fill={seriesColor(theme, index)} />
                ))}
            </Scatter>
          ))}
        </ScatterChart>
      </ResponsiveContainer>
    );
  }

  // Default: bar / grouped bar
  const barMargins = {
    ...theme.margins,
    bottom: Math.max(theme.margins.bottom || 0, 50),
  };
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={chartRows} margin={barMargins}>
        <CartesianGrid {...gridProps} />
        <XAxis dataKey="name" {...barCategoryAxis} />
        <YAxis
          tick={tickStyle}
          stroke={theme.axis.axisStroke}
          axisLine={{ stroke: theme.axis.axisStroke }}
          tickLine={{ stroke: theme.axis.axisStroke }}
          width={50}
          tickCount={8}
          tickFormatter={
            metricKeys.length === 1
              ? (v) =>
                formatSeriesValue(
                  v,
                  metricKeys[0],
                  columns,
                  seriesNameOptions.pivotedMetricKey
                )
              : (v) => formatMetricDisplayValue(v, '', null)
          }
        />
        <Tooltip
          wrapperStyle={{ zIndex: 1000, pointerEvents: 'none' }}
          contentStyle={theme.tooltip.contentStyle}
          labelStyle={{ ...theme.tooltip.labelStyle, fontWeight: 700 }}
          itemStyle={theme.tooltip.itemStyle}
          isAnimationActive={false}
          cursor={{ fill: theme.axis.axisStroke === '#fff' ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)' }}
          formatter={tooltipValueFormatter(columns, seriesNameOptions.pivotedMetricKey)}
        />
        <Legend wrapperStyle={legendEnergyStyle} iconType="circle" />
        {metricKeys.map((key, index) => (
          <Bar
            key={key}
            dataKey={key}
            fill={seriesColor(theme, index)}
            name={seriesDisplayName(columns, key, seriesNameOptions)}
            barSize={metricKeys.length > 1 ? 28 : 40}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}
