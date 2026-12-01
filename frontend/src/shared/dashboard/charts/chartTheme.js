/**
 * Dashboard chart plot theme for semantic DynamicChartAdapter.
 * Values come from existing Energy / legacy custom-graph tokens only.
 */

import { resolveEnergyChartTheme } from './themes/energyChartTheme';

export const DASHBOARD_SERIES_COLORS = [
  '#2196f3',
  '#4caf50',
  '#ff9800',
  '#e57373',
  '#ba68c8',
  '#4db6ac',
  '#ff8a65',
  '#7986cb',
];

export const DASHBOARD_CHART_MARGINS = {
  top: 10,
  right: 30,
  bottom: 45,
  left: 10,
};

const LEGACY_CUSTOM_GRAPH_GRID = 'rgba(255,255,255,0.08)';

function buildTooltipStyle(ec) {
  const bg = ec.tooltipBg || '#807864';
  const border = ec.tooltipBorder || '1px solid #fff';
  const color = ec.tooltipText || '#fff';
  return {
    contentStyle: {
      backgroundColor: bg,
      border,
      borderRadius: 4,
      padding: 10,
      color,
      fontSize: 12,
    },
    labelStyle: { color },
    itemStyle: { color },
  };
}

export function resolveDashboardChartTheme(shellVariant = 'customized', options = {}) {
  const variant = String(shellVariant || 'customized').toLowerCase();
  const chartSurface = options.chartSurface === 'light' ? 'light' : 'dark';

  const seriesColors = DASHBOARD_SERIES_COLORS;
  const margins = { ...DASHBOARD_CHART_MARGINS };
  const font = {
    family: 'inherit',
    tickSize: 10,
    legendSize: 11,
    tooltipSize: 12,
  };

  if (chartSurface === 'light' && variant !== 'basic') {
    const ink = 'rgba(28, 35, 48, 0.85)';
    return {
      seriesColors,
      axis: {
        tickFill: ink,
        tickFontSize: font.tickSize,
        axisStroke: 'rgba(28, 35, 48, 0.45)',
        labelFill: ink,
      },
      grid: { stroke: 'rgba(0,0,0,0.08)', strokeDasharray: '3 3' },
      tooltip: buildTooltipStyle({
        tooltipBg: '#ffffff',
        tooltipBorder: '1px solid rgba(0,0,0,0.2)',
        tooltipText: '#1c2330',
      }),
      legend: { color: ink, fontSize: font.legendSize },
      margins,
      font,
      emptyText: ink,
      kpiColor: '#1c2330',
      tableBorder: 'rgba(0,0,0,0.15)',
      tableBorderMuted: 'rgba(0,0,0,0.08)',
      pieStroke: 'rgba(0,0,0,0.12)',
    };
  }

  if (variant === 'basic') {
    const ec = resolveEnergyChartTheme({ chartSurface });
    const light = chartSurface === 'light';
    return {
      seriesColors,
      axis: {
        tickFill: ec.tick,
        tickFontSize: font.tickSize,
        axisStroke: ec.axis,
        labelFill: ec.tick,
      },
      grid: { stroke: ec.grid, strokeDasharray: '3 3' },
      tooltip: buildTooltipStyle(ec),
      legend: { color: ec.legend, fontSize: font.legendSize },
      margins,
      font,
      emptyText: ec.emptyText,
      kpiColor: ec.tick,
      tableBorder: light ? 'rgba(0,0,0,0.15)' : 'rgba(255,255,255,0.15)',
      tableBorderMuted: light ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.08)',
      pieStroke: light ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.12)',
    };
  }

  if (variant === 'advanced') {
    const ec = resolveEnergyChartTheme({ preset: 'advanced' });
    return {
      seriesColors,
      axis: {
        tickFill: '#fff',
        tickFontSize: font.tickSize,
        axisStroke: '#fff',
        labelFill: '#fff',
      },
      grid: { stroke: LEGACY_CUSTOM_GRAPH_GRID, strokeDasharray: '3 3' },
      tooltip: buildTooltipStyle({
        tooltipBg: '#807864',
        tooltipBorder: '1px solid #fff',
        tooltipText: '#fff',
      }),
      legend: { color: '#fff', fontSize: font.legendSize },
      margins,
      font,
      emptyText: ec.emptyText || '#fff',
      kpiColor: '#fff',
      tableBorder: 'rgba(255,255,255,0.15)',
      tableBorderMuted: 'rgba(255,255,255,0.08)',
      pieStroke: 'rgba(255,255,255,0.12)',
    };
  }

  const ec = resolveEnergyChartTheme({ preset: 'customized' });
  return {
    seriesColors,
    axis: {
      tickFill: '#fff',
      tickFontSize: font.tickSize,
      axisStroke: '#fff',
      labelFill: '#fff',
    },
    grid: { stroke: LEGACY_CUSTOM_GRAPH_GRID, strokeDasharray: '3 3' },
    tooltip: buildTooltipStyle(ec),
    legend: { color: '#fff', fontSize: font.legendSize },
    margins,
    font,
    emptyText: ec.emptyText || '#fff',
    kpiColor: '#fff',
    tableBorder: 'rgba(255,255,255,0.15)',
    tableBorderMuted: 'rgba(255,255,255,0.08)',
    pieStroke: 'rgba(255,255,255,0.12)',
  };
}

export default resolveDashboardChartTheme;
