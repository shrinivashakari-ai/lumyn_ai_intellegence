/**
 * FloorRuntime — chart-runtime analogue for floor visualizations (Phase 5).
 * Static PDF + overlay. No playback / animation.
 *
 * Alignment matches HeatMap: PDF page and SVG share the same pixel size
 * (page originalWidth × originalHeight); the pair is CSS-scaled to fit the
 * widget. Do not stretch the SVG to a different box than the PDF.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Typography } from '@mui/material';
import { Document, Page } from 'react-pdf';
import 'react-pdf/dist/esm/Page/AnnotationLayer.css';
import 'react-pdf/dist/esm/Page/TextLayer.css';
import {
  loadFloorGeometry,
  prepareFloorDocument,
} from './geometry/floorGeometry';
import { createFillResolver } from './color/colorEngine';
import { DEFAULT_FLOOR_THEME, FloorDisplayModes } from './constants';
import AreaOverlayEngine from './overlay/AreaOverlayEngine';

const DEFAULT_PAGE_WIDTH = 794;
const DEFAULT_PAGE_HEIGHT = 1123;

/**
 * @param {object} props
 * @param {string} [props.floorPlanUrl]
 * @param {object[]} [props.areas]
 * @param {object|null} [props.geometry] — preloaded loadFloorGeometry() result
 * @param {string} [props.displayMode]
 * @param {object} [props.theme]
 * @param {(area: object) => string} [props.getFill] — override color engine
 * @param {(area: object) => void} [props.onSelect]
 * @param {(area: object|null) => void} [props.onHover]
 * @param {string|number|null} [props.selectedId]
 * @param {number|string} [props.height]
 * @param {string} [props.surfaceBg] — canvas background behind the PDF
 * @param {boolean} [props.showLabels]
 */
export default function FloorRuntime({
  floorPlanUrl = null,
  areas = null,
  geometry = null,
  displayMode = FloorDisplayModes.LIGHT,
  theme = DEFAULT_FLOOR_THEME,
  getFill: getFillProp = null,
  onSelect,
  onHover,
  selectedId = null,
  height = 360,
  surfaceBg = '#f5f5f5',
  showLabels = false,
}) {
  const containerRef = useRef(null);
  const [pageDims, setPageDims] = useState({
    width: DEFAULT_PAGE_WIDTH,
    height: DEFAULT_PAGE_HEIGHT,
  });
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const [pdfError, setPdfError] = useState('');

  useEffect(() => {
    prepareFloorDocument();
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setContainerSize({
        width: Math.max(0, rect.width),
        height: Math.max(0, rect.height),
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const model = useMemo(() => {
    if (geometry) return geometry;
    return loadFloorGeometry({
      floorPlanUrl,
      areas: areas || [],
    });
  }, [geometry, floorPlanUrl, areas]);

  const getFill = useMemo(() => {
    if (typeof getFillProp === 'function') return getFillProp;
    return createFillResolver(displayMode, theme);
  }, [getFillProp, displayMode, theme]);

  const overlayAreas = useMemo(
    () => (model.areas?.length ? model.areas.map((a) => a.source || a) : areas || []),
    [model.areas, areas]
  );

  const pageWidth = pageDims.width || DEFAULT_PAGE_WIDTH;
  const pageHeight = pageDims.height || DEFAULT_PAGE_HEIGHT;

  // Fit PDF+overlay into the widget without distorting aspect ratio.
  const fitScale = useMemo(() => {
    if (!containerSize.width || !containerSize.height) return 1;
    const sx = containerSize.width / pageWidth;
    const sy = containerSize.height / pageHeight;
    const next = Math.min(sx, sy);
    return Number.isFinite(next) && next > 0 ? next : 1;
  }, [containerSize.width, containerSize.height, pageWidth, pageHeight]);

  const stageWidth = pageWidth * fitScale;
  const stageHeight = pageHeight * fitScale;

  if (!model.floorPlanUrl && !(overlayAreas && overlayAreas.length)) {
    return (
      <Box
        data-testid="floor-runtime-empty"
        sx={{
          height,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          bgcolor: 'rgba(0,0,0,0.04)',
          borderRadius: 1,
        }}
      >
        <Typography sx={{ fontSize: 13, opacity: 0.7 }}>
          Floor runtime ready — no geometry loaded
        </Typography>
      </Box>
    );
  }

  return (
    <Box
      data-testid="floor-runtime"
      ref={containerRef}
      sx={{
        position: 'relative',
        height: typeof height === 'number' ? height : height || '100%',
        width: '100%',
        overflow: 'hidden',
        bgcolor: surfaceBg,
        borderRadius: 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {pdfError ? (
        <Typography color="error" sx={{ p: 2, fontSize: 13, position: 'absolute', zIndex: 3 }}>
          {pdfError}
        </Typography>
      ) : null}
      <Box
        data-testid="floor-runtime-stage"
        sx={{
          position: 'relative',
          width: stageWidth || '100%',
          height: stageHeight || '100%',
          flexShrink: 0,
        }}
      >
        <Box
          sx={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: pageWidth,
            height: pageHeight,
            transform: `scale(${fitScale})`,
            transformOrigin: 'top left',
          }}
        >
          {model.pdfFile ? (
            <Document
              file={model.pdfFile}
              loading={
                <Typography sx={{ p: 2, fontSize: 13, opacity: 0.7 }}>Loading floor plan…</Typography>
              }
              onLoadError={(err) => setPdfError(err?.message || 'Failed to load floor plan PDF')}
              onLoadSuccess={() => setPdfError('')}
            >
              <Page
                pageNumber={1}
                width={pageWidth}
                onLoadSuccess={(page) =>
                  setPageDims({
                    width: page.originalWidth || DEFAULT_PAGE_WIDTH,
                    height: page.originalHeight || DEFAULT_PAGE_HEIGHT,
                  })
                }
                renderTextLayer={false}
                renderAnnotationLayer={false}
              />
            </Document>
          ) : null}
          <AreaOverlayEngine
            areas={overlayAreas}
            getFill={getFill}
            width={pageWidth}
            height={pageHeight}
            onSelect={onSelect ? (area) => onSelect(area) : undefined}
            onHover={onHover ? (area) => onHover(area) : undefined}
            selectedId={selectedId}
            showLabels={showLabels}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              zIndex: 2,
              width: pageWidth,
              height: pageHeight,
            }}
          />
        </Box>
      </Box>
    </Box>
  );
}

/**
 * Factory used by registry runtime adapter.
 * @param {object} [options]
 */
export function createFloorRuntime(options = {}) {
  return {
    ready: true,
    rendererKey: 'FloorRuntime',
    loaderKey: options.loaderKey || 'floorGeometry',
    Component: FloorRuntime,
    createFillResolver,
    loadFloorGeometry,
    displayModes: FloorDisplayModes,
  };
}
