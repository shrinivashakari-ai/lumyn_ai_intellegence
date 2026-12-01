/**
 * Shared Export header actions for custom graph cards (Phase 8.5).
 * Same UI contract as EnergyCustomGraphCard — calls parent onExport(action, graph, context?).
 */

import React, { useState } from 'react';
import { resolveCustomGraphCardChrome } from './CustomGraphCardShell';

/**
 * @param {object} props
 * @param {(action: 'email'|'download', graph: object, context?: object) => Promise<void>|void} props.onExport
 * @param {object} props.graph
 * @param {object} [props.exportContext] — optional result/frame payload for semantic/floor
 * @param {string} [props.shellVariant]
 * @param {object|null} [props.advancedSurface]
 * @param {object|null} [props.chartHeaderStyle]
 * @param {string} [props.chartSurface]
 */
export default function CustomGraphExportHeaderActions({
  onExport,
  graph,
  exportContext = null,
  shellVariant = 'customized',
  advancedSurface = null,
  chartHeaderStyle = null,
  chartSurface = 'dark',
}) {
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState({ email: false, download: false });

  if (typeof onExport !== 'function') return null;

  const chrome = resolveCustomGraphCardChrome({
    shellVariant,
    advancedSurface,
    chartHeaderStyle,
    chartSurface,
  });

  const handleExportClick = async (action) => {
    setExportBusy((prev) => ({ ...prev, [action]: true }));
    try {
      await onExport(action, graph, exportContext || undefined);
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error(e);
    } finally {
      setExportBusy((prev) => ({ ...prev, [action]: false }));
      setExportMenuOpen(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setExportMenuOpen((v) => !v)}
        style={{
          background: 'none',
          color: chrome.exportColor,
          border: chrome.exportBorder,
          borderRadius: 10,
          padding: '7px 12px',
          fontWeight: 800,
          cursor: 'pointer',
          fontSize: 13,
          letterSpacing: 0.2,
        }}
        aria-haspopup="menu"
        aria-expanded={exportMenuOpen}
        title="Export this graph"
      >
        Export
      </button>
      {exportMenuOpen ? (
        <div
          style={{
            position: 'absolute',
            top: 'calc(100% + 10px)',
            right: 0,
            backgroundColor: '#CDC0A0',
            border: '1px solid #444',
            borderRadius: '8px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
            zIndex: 1000,
            minWidth: 200,
            padding: '8px 0',
          }}
        >
          <button
            type="button"
            onClick={() => handleExportClick('email')}
            disabled={exportBusy.email}
            style={{
              width: '100%',
              padding: '12px 16px',
              border: 'none',
              background: 'none',
              textAlign: 'left',
              cursor: exportBusy.email ? 'not-allowed' : 'pointer',
              color: exportBusy.email ? '#999' : '#fff',
              fontWeight: 700,
              opacity: exportBusy.email ? 0.7 : 1,
            }}
          >
            {exportBusy.email ? 'Sending…' : 'Email report'}
          </button>
          <button
            type="button"
            onClick={() => handleExportClick('download')}
            disabled={exportBusy.download}
            style={{
              width: '100%',
              padding: '12px 16px',
              border: 'none',
              background: 'none',
              textAlign: 'left',
              cursor: exportBusy.download ? 'not-allowed' : 'pointer',
              color: exportBusy.download ? '#999' : '#fff',
              fontWeight: 700,
              opacity: exportBusy.download ? 0.7 : 1,
            }}
          >
            {exportBusy.download ? 'Preparing…' : 'Download report'}
          </button>
        </div>
      ) : null}
    </>
  );
}
