import React, { useEffect, useMemo, useRef, useState } from "react";
import { Document, Page } from "react-pdf";
import { buildPdfDocumentFile, resolveFloorPlanImageUrl } from "../pdf/floorPlanPdf";
import { pageDimsEqual, resolveFloorPlanPageDims } from "../utils/resolveFloorPlanPageDims";

const A4_WIDTH = 794;

/**
 * Overlay page size for the pre-rendered image, identical to what react-pdf
 * reports for an unrotated page (originalWidth/Height = view[2]/view[3]).
 * Rotated pages return null and keep using the PDF path.
 */
export function imagePageLayout(floorPlanPage) {
  const view = floorPlanPage?.view;
  if (!Array.isArray(view) || view.length !== 4) return null;
  if ((Number(floorPlanPage.rotate) || 0) % 360 !== 0) return null;
  const [x1, y1, x2, y2] = view.map(Number);
  if (![x1, y1, x2, y2].every(Number.isFinite) || x2 <= x1 || y2 <= y1) return null;
  return {
    pageDims: { width: x2, height: y2, rotate: 0, source: "media" },
    // react-pdf scales the visible box to `width`, so the drawing is this tall.
    drawHeight: (y2 - y1) * (x2 / (x2 - x1)),
  };
}

/**
 * Floor plan background: pre-rendered image when the backend provides one,
 * otherwise the PDF via react-pdf. Reports page size through setPageDims.
 */
function FloorPlanLayer({
  pdfUrl,
  imagePath,
  floorPlanPage,
  pageDims,
  areas,
  setPageDims,
  setPdfLoaded,
  loadingFallback = null,
}) {
  const imageUrl = useMemo(() => resolveFloorPlanImageUrl(imagePath), [imagePath]);
  // Keyed on values: the payload object is new on every floor refetch.
  const viewKey = Array.isArray(floorPlanPage?.view) ? floorPlanPage.view.join(",") : "";
  const pageRotate = floorPlanPage?.rotate;
  const layout = useMemo(
    () => (viewKey ? imagePageLayout({ view: viewKey.split(","), rotate: pageRotate }) : null),
    [viewKey, pageRotate]
  );
  const [failedImageUrl, setFailedImageUrl] = useState(null);
  const useImage = Boolean(imageUrl && layout && failedImageUrl !== imageUrl);

  useEffect(() => {
    if (!useImage) return;
    if (pageDims && pageDimsEqual(pageDims, layout.pageDims) && pageDims.source === "media") return;
    // Parent effects (e.g. the reset on pdfUrl change) run after this one in the
    // same commit and clear pageDims, so report on the next frame instead.
    const frame = requestAnimationFrame(() => {
      setPageDims(layout.pageDims);
      setPdfLoaded(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [useImage, layout, pageDims, setPageDims, setPdfLoaded]);

  const pdfFile = useMemo(() => buildPdfDocumentFile(pdfUrl), [pdfUrl]);
  const pdfPageRef = useRef(null);

  useEffect(() => {
    pdfPageRef.current = null;
  }, [pdfUrl]);

  useEffect(() => {
    if (useImage || !pdfPageRef.current) return;
    const next = resolveFloorPlanPageDims(pdfPageRef.current, areas);
    setPageDims((prev) => (pageDimsEqual(prev, next) ? prev : next));
  }, [areas, setPageDims, useImage]);

  const handlePdfPageLoad = (page) => {
    // Prefer rotated viewport when CSV coords match the visible page (/Rotate 90|270).
    // Falls back to MediaBox for unrotated floors so existing CSVs stay aligned.
    pdfPageRef.current = page;
    setPageDims(resolveFloorPlanPageDims(page, areas));
    setPdfLoaded(true);
  };

  if (useImage) {
    return (
      <img
        key={imageUrl}
        src={imageUrl}
        alt=""
        crossOrigin="use-credentials"
        decoding="async"
        draggable={false}
        data-floorplan-image=""
        // Full-size decode up front; otherwise the first zoom-in stalls on it.
        onLoad={(e) => e.currentTarget.decode?.().catch(() => {})}
        onError={() => setFailedImageUrl(imageUrl)}
        style={{
          display: "block",
          width: `${layout.pageDims.width}px`,
          height: `${layout.drawHeight}px`,
          maxWidth: "none",
          backgroundColor: "#fff",
          userSelect: "none",
        }}
      />
    );
  }

  if (!pdfUrl) return loadingFallback;

  return (
    <Document file={pdfFile} key={pdfUrl}>
      <Page
        pageNumber={1}
        width={pageDims ? pageDims.width : A4_WIDTH}
        rotate={pageDims?.source === "rotated" ? Number(pageDims.rotate) || 0 : 0}
        renderAnnotationLayer={false}
        renderTextLayer={false}
        onLoadSuccess={handlePdfPageLoad}
      />
    </Document>
  );
}

export default FloorPlanLayer;
