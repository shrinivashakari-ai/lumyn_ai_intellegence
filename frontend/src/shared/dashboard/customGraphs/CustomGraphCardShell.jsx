import React, { useMemo } from 'react';
import { DASHBOARD_CHART_PLOT_BACKGROUND } from '../../../variants/customized/utils/dashboardChartPlotSurface';
import { BUILTIN_CUSTOM_GRAPH_PLOT_HEIGHT } from '../../../variants/customized/utils/advancedBuiltinChartStyles';
import { resolveEnergyChartTheme } from '../charts/themes/energyChartTheme';

/**
 * Resolve outer shell + plot chrome for custom graph cards (legacy + semantic).
 * Visual tokens match EnergyCustomGraphCard (pre-v2.7).
 */
export function resolveCustomGraphCardChrome({
  shellVariant = 'customized',
  advancedSurface = null,
  chartHeaderStyle = null,
  chartSurface = 'dark',
} = {}) {
  if (shellVariant === 'advanced') {
    const surface = advancedSurface || {};
    return {
      shell: {
        background: surface.cardBackground || 'var(--dashboard-card-background, #232323)',
        borderRadius: '8px',
        padding: '18px',
        boxShadow: surface.cardShadow || '0 2px 4px rgba(0,0,0,0.1)',
        height: '100%',
        width: '100%',
        minHeight: 0,
        boxSizing: 'border-box',
        border: surface.cardBorder || '1px solid #ccc',
        display: 'flex',
        flexDirection: 'column',
      },
      plot: {
        backgroundColor: 'transparent',
        border: '1px solid rgba(255,255,255,0.16)',
        color: chartHeaderStyle?.color || '#fff',
      },
      exportColor: '#fff',
      exportBorder: '1px solid rgba(255,255,255,0.22)',
      chartTheme: null,
    };
  }

  if (shellVariant === 'basic') {
    const theme = resolveEnergyChartTheme({ chartSurface });
    return {
      shell: {
        backgroundColor: theme.outerBg,
        borderRadius: '8px',
        padding: '20px',
        boxShadow: '0 2px 4px rgba(0,0,0,0.1)',
        height: '100%',
        width: '100%',
        minHeight: 0,
        boxSizing: 'border-box',
        border: theme.outerBorder,
        display: 'flex',
        flexDirection: 'column',
      },
      plot: {
        backgroundColor: theme.plotBg,
        border: theme.plotBorder,
        color: theme.header,
      },
      exportColor: theme.exportBtn,
      exportBorder:
        chartSurface === 'light'
          ? '1px solid rgba(0,0,0,0.12)'
          : '1px solid rgba(255,255,255,0.22)',
      chartTheme: theme,
    };
  }

  // customized (default)
  return {
    shell: {
      background:
        'linear-gradient(180deg, rgba(128,120,100,0.55) 0%, rgba(128,120,100,0.40) 100%)',
      borderRadius: '14px',
      padding: '18px',
      boxShadow: '0 10px 28px rgba(0,0,0,0.18)',
      height: '100%',
      width: '100%',
      minHeight: 0,
      boxSizing: 'border-box',
      border: '1px solid rgba(255,255,255,0.16)',
      display: 'flex',
      flexDirection: 'column',
      backdropFilter: 'blur(6px)',
    },
    plot: {
      backgroundColor: DASHBOARD_CHART_PLOT_BACKGROUND,
      border: '1px solid rgba(255,255,255,0.10)',
      color: '#fff',
    },
    exportColor: '#fff',
    exportBorder: '1px solid rgba(255,255,255,0.22)',
    chartTheme: null,
  };
}

export function CustomGraphCardCenterMessage({ title, subtitle, color = '#fff', status = null }) {
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
        gap: 6,
        padding: 14,
        boxSizing: 'border-box',
      }}
      data-testid={status ? `cg-widget-status-${status}` : 'cg-widget-status-message'}
    >
      <div style={{ fontWeight: 800, fontSize: 16, color }}>{title}</div>
      {subtitle ? (
        <div style={{ opacity: 0.8, fontSize: 12, lineHeight: 1.35, color }}>{subtitle}</div>
      ) : null}
    </div>
  );
}

/**
 * Shared dashboard card chrome for legacy api_path and semantic query_config widgets.
 *
 * @param {'loading'|'error'|'waiting'|'empty'|null} [status]
 *   When set, replaces children with a centered status message inside the plot area.
 */
export default function CustomGraphCardShell({
  shellVariant = 'customized',
  advancedSurface = null,
  chartSurface = 'dark',
  chartHeaderStyle = null,
  title = 'Custom Graph',
  headerActions = null,
  children = null,
  status = null,
  statusTitle = null,
  statusSubtitle = null,
  statusAction = null,
  plotHeight = BUILTIN_CUSTOM_GRAPH_PLOT_HEIGHT,
  plotPadding = 12,
  chrome: chromeOverride = null,
  widgetId = null,
  graphId = null,
}) {
  const chrome = useMemo(
    () =>
      chromeOverride ||
      resolveCustomGraphCardChrome({
        shellVariant,
        advancedSurface,
        chartHeaderStyle,
        chartSurface,
      }),
    [chromeOverride, shellVariant, advancedSurface, chartHeaderStyle, chartSurface]
  );

  const emptyTextColor =
    chrome.chartTheme?.emptyText || chrome.plot?.color || chartHeaderStyle?.color || '#fff';

  const headerColor =
    shellVariant === 'basic'
      ? chrome.chartTheme?.header ?? chartHeaderStyle?.color
      : chartHeaderStyle?.color;

  let plotBody = children;
  if (status === 'loading') {
    plotBody = (
      <CustomGraphCardCenterMessage
        title={statusTitle || 'Loading…'}
        subtitle={statusSubtitle || 'Fetching chart data'}
        color={emptyTextColor}
        status="loading"
      />
    );
  } else if (status === 'error') {
    plotBody = (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column' }}>
        <CustomGraphCardCenterMessage
          title={statusTitle || 'Error'}
          subtitle={statusSubtitle || 'Failed to load'}
          color={emptyTextColor}
          status="error"
        />
        {statusAction ? (
          <div style={{ display: 'flex', justifyContent: 'center', paddingBottom: 12 }}>
            {statusAction}
          </div>
        ) : null}
      </div>
    );
  } else if (status === 'waiting') {
    plotBody = (
      <CustomGraphCardCenterMessage
        title={statusTitle || 'Waiting for data'}
        subtitle={statusSubtitle || 'Chart will appear when results are ready'}
        color={emptyTextColor}
        status="waiting"
      />
    );
  } else if (status === 'empty') {
    plotBody = (
      <CustomGraphCardCenterMessage
        title={statusTitle || 'No data'}
        subtitle={statusSubtitle || 'No data for the selected configuration'}
        color={emptyTextColor}
        status="empty"
      />
    );
  }

  return (
    <div
      style={chrome.shell}
      data-custom-graph-shell={shellVariant}
      data-testid="cg-widget-card"
      data-widget-title={title}
      data-widget-id={widgetId != null ? String(widgetId) : undefined}
      data-graph-id={graphId != null ? String(graphId) : undefined}
      data-status={status || 'ready'}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '14px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', minWidth: 0, flex: 1 }}>
          <h3
            style={{
              ...(chartHeaderStyle || {}),
              margin: 0,
              flex: 1,
              minWidth: 0,
              fontSize: 16,
              letterSpacing: 0.2,
              lineHeight: 1.25,
              overflowWrap: 'anywhere',
              whiteSpace: 'normal',
              color: headerColor,
              fontWeight: chartHeaderStyle?.fontWeight ?? 600,
            }}
            data-testid="cg-widget-title"
          >
            {title}
          </h3>
        </div>
        {headerActions ? (
          <div style={{ position: 'relative', flexShrink: 0 }}>{headerActions}</div>
        ) : null}
      </div>

      <div
        style={{
          height: plotHeight,
          minHeight: plotHeight,
          flexShrink: 0,
          display: 'flex',
          alignItems: 'stretch',
          justifyContent: 'center',
          width: '100%',
          backgroundColor: chrome.plot.backgroundColor,
          borderRadius: shellVariant === 'customized' ? '14px' : '4px',
          color: chrome.plot.color,
          fontSize: '14px',
          padding: typeof plotPadding === 'number' ? plotPadding : 12,
          border: chrome.plot.border,
          boxSizing: 'border-box',
        }}
        data-custom-graph-plot=""
        data-testid="cg-widget-plot"
      >
        {plotBody}
      </div>
    </div>
  );
}
