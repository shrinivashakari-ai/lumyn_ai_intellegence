import { pdfjs } from "react-pdf";
import { resolveApiOrigin } from "../utils/resolveMediaUrl";

/** Runtime API origin (follows page hostname — not baked 127.0.0.1). */
export function getApiMediaBase() {
  return String(resolveApiOrigin()).replace(/\/$/, "");
}

/** @deprecated use getApiMediaBase() — kept for callers that read a constant at load time */
export const API_MEDIA_BASE = (
  resolveApiOrigin()
).replace(/\/$/, "");

/**
 * Turn a backend media path into an absolute URL the PDF viewer can fetch.
 */
export function resolveFloorPlanMediaUrl(rawPath) {
  if (!rawPath || typeof rawPath !== "string") return null;
  const trimmed = rawPath.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const path = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  // Encode each segment so names like "2nd Floor_511.pdf" load reliably.
  const encodedPath = path
    .split("/")
    .map((segment) => (segment ? encodeURIComponent(segment) : ""))
    .join("/");
  return `${getApiMediaBase()}${encodedPath}`;
}

/**
 * Absolute URL for the backend's pre-rendered plan image. The path already
 * carries an encoded `?v=` version, so it must not be re-encoded per segment.
 */
export function resolveFloorPlanImageUrl(rawPath) {
  if (!rawPath || typeof rawPath !== "string") return null;
  const trimmed = rawPath.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `${getApiMediaBase()}${trimmed.startsWith("/") ? trimmed : `/${trimmed}`}`;
}

let workerConfigured = false;

/** Configure pdf.js worker once (version-matched file in /public). */
export function configurePdfJsWorker() {
  if (workerConfigured) return;
  workerConfigured = true;
  const publicUrl = (process.env.PUBLIC_URL || "").replace(/\/$/, "");
  pdfjs.GlobalWorkerOptions.workerSrc = `${publicUrl}/pdf.worker.min.mjs`;
}

/**
 * react-pdf file descriptor with auth headers for protected floor-plan media.
 * Returns a stable object reference per url+token so <Document file={...}> does not
 * reload when callers remount or re-invoke with the same inputs (avoids
 * "File prop changed but equal" + "Worker was terminated" noise).
 */
const pdfDocumentFileCache = new Map();

export function buildPdfDocumentFile(pdfUrl) {
  if (!pdfUrl) return null;
  // Auth is the HttpOnly session cookie, so pdf.js must send credentials.
  const cached = pdfDocumentFileCache.get(pdfUrl);
  if (cached) return cached;

  const file = { url: pdfUrl, withCredentials: true };
  pdfDocumentFileCache.set(pdfUrl, file);
  return file;
}
