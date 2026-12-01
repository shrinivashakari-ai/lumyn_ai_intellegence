"""Pre-rendered floor plan images.

CAD floor-plan PDFs can hold hundreds of thousands of vector operations; painting
them with pdf.js blocks the browser main thread for seconds on every floor load.
The PDF is rendered once here (pdfium) to a cached WebP and the heat map shows
that image under its SVG overlay. The PDF route stays as the fallback.
"""

from __future__ import annotations

import logging
import os
import threading
from typing import Any, Dict, Optional
from urllib.parse import quote

from fastapi import HTTPException

from app.utils.floor_plan_media import FLOOR_PLANS_DIR, resolve_floor_plan_disk_path

logger = logging.getLogger(__name__)

RASTER_VERSION = 1
RASTER_SCALE = 2.0
RASTER_MAX_EDGE_PX = 6000
RASTER_WEBP_QUALITY = 85
RASTER_DIR = os.path.join(FLOOR_PLANS_DIR, ".raster")

_render_locks: Dict[str, threading.Lock] = {}
_render_locks_guard = threading.Lock()
_meta_cache: Dict[str, Dict[str, Any]] = {}
_warming: set[str] = set()


def _raster_key(pdf_path: str) -> Optional[str]:
    try:
        st = os.stat(pdf_path)
    except OSError:
        return None
    base = os.path.splitext(os.path.basename(pdf_path))[0]
    return f"{base}.{int(st.st_mtime)}.{st.st_size}.v{RASTER_VERSION}"


def _raster_path(key: str) -> str:
    return os.path.join(RASTER_DIR, f"{key}.webp")


def _lock_for(key: str) -> threading.Lock:
    with _render_locks_guard:
        lock = _render_locks.get(key)
        if lock is None:
            lock = threading.Lock()
            _render_locks[key] = lock
        return lock


def _is_pdf(path: str) -> bool:
    return path.lower().endswith(".pdf")


def _page_view(page) -> list[float]:
    """Visible page box like pdf.js `page.view`: CropBox ∩ MediaBox as [x1, y1, x2, y2]."""
    mx1, my1, mx2, my2 = page.get_mediabox()
    cx1, cy1, cx2, cy2 = page.get_cropbox()
    x1, y1 = max(min(mx1, mx2), min(cx1, cx2)), max(min(my1, my2), min(cy1, cy2))
    x2, y2 = min(max(mx1, mx2), max(cx1, cx2)), min(max(my1, my2), max(cy1, cy2))
    if x2 <= x1 or y2 <= y1:
        x1, y1, x2, y2 = min(mx1, mx2), min(my1, my2), max(mx1, mx2), max(my1, my2)
    return [round(float(v), 3) for v in (x1, y1, x2, y2)]


def floor_plan_page_meta(pdf_path: str) -> Optional[Dict[str, Any]]:
    """Page 1 visible box (PDF points) + /Rotate, or None if unreadable."""
    if not _is_pdf(pdf_path):
        return None
    key = _raster_key(pdf_path)
    if key is None:
        return None
    cached = _meta_cache.get(key)
    if cached is not None:
        return cached
    try:
        import pypdfium2 as pdfium

        doc = pdfium.PdfDocument(pdf_path)
        try:
            page = doc[0]
            view = _page_view(page)
            rotate = int(page.get_rotation() or 0) % 360
        finally:
            doc.close()
    except Exception as exc:
        logger.warning("[FloorPlanRaster] cannot read %s: %s", pdf_path, exc)
        return None
    meta = {"view": view, "rotate": rotate, "version": key}
    _meta_cache[key] = meta
    return meta


def _remove_stale_rasters(pdf_path: str, keep_key: str) -> None:
    base = os.path.splitext(os.path.basename(pdf_path))[0]
    try:
        for name in os.listdir(RASTER_DIR):
            if name.startswith(f"{base}.") and name != f"{keep_key}.webp":
                try:
                    os.remove(os.path.join(RASTER_DIR, name))
                except OSError:
                    pass
    except OSError:
        pass


def ensure_floor_plan_raster(pdf_path: str) -> Optional[str]:
    """Return the cached WebP for ``pdf_path``, rendering it on first use."""
    if not _is_pdf(pdf_path):
        return None
    key = _raster_key(pdf_path)
    if key is None:
        return None
    out_path = _raster_path(key)
    if os.path.isfile(out_path):
        return out_path

    with _lock_for(key):
        if os.path.isfile(out_path):
            return out_path
        try:
            import pypdfium2 as pdfium

            os.makedirs(RASTER_DIR, exist_ok=True)
            doc = pdfium.PdfDocument(pdf_path)
            try:
                page = doc[0]
                width, height = page.get_size()
                rotate = int(page.get_rotation() or 0) % 360
                if rotate in (90, 270):
                    width, height = height, width
                scale = min(RASTER_SCALE, RASTER_MAX_EDGE_PX / max(width, height, 1))
                bitmap = page.render(scale=scale, fill_color=(255, 255, 255, 255))
                image = bitmap.to_pil()
            finally:
                doc.close()
            tmp_path = f"{out_path}.{threading.get_ident()}.tmp"
            image.save(tmp_path, "WEBP", quality=RASTER_WEBP_QUALITY, method=4)
            os.replace(tmp_path, out_path)
        except Exception as exc:
            logger.warning("[FloorPlanRaster] render failed for %s: %s", pdf_path, exc)
            return None
        _remove_stale_rasters(pdf_path, key)
        return out_path


def warm_floor_plan_raster(pdf_path: str) -> None:
    """Render in the background so the first image request does not wait."""
    key = _raster_key(pdf_path)
    if key is None or not _is_pdf(pdf_path) or os.path.isfile(_raster_path(key)):
        return
    with _render_locks_guard:
        if key in _warming:
            return
        _warming.add(key)

    def _run() -> None:
        try:
            ensure_floor_plan_raster(pdf_path)
        finally:
            with _render_locks_guard:
                _warming.discard(key)

    threading.Thread(target=_run, name="floor-plan-raster", daemon=True).start()


def floor_plan_image_fields(floor_id: int, image_path: Optional[str]) -> Dict[str, Any]:
    """Extra floor map fields: image URL (versioned) + page size. Empty when unavailable."""
    try:
        disk_path = resolve_floor_plan_disk_path(image_path)
    except HTTPException:
        return {}
    meta = floor_plan_page_meta(disk_path)
    if not meta:
        return {}
    warm_floor_plan_raster(disk_path)
    return {
        "floor_plan_image": f"/floor/{int(floor_id)}/plan_image?v={quote(meta['version'])}",
        "floor_plan_page": {"view": meta["view"], "rotate": meta["rotate"]},
    }
