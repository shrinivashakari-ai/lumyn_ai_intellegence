import { resolveLocalApiUrl } from '../localApiUrl';

/**
 * Public asset URLs for LMS media (/background_image|/logo_image|/help_files).
 * Resolves local API paths to the loopback backend origin (:8000).
 */
export function resolvePublicAssetUrl(path) {
  return resolveApiAssetUrl(path);
}

/**
 * API origin for local fetch/WebSocket requests.
 */
export function resolveApiOrigin() {
  return resolveLocalApiUrl();
}

/** Resolve local API paths; reject absolute URLs that target another origin. */
export function resolveApiAssetUrl(path) {
  if (path == null) return null;
  const p = String(path).trim();
  if (!p) return null;
  if (/^(blob:|data:)/i.test(p)) return p;
  if (/^https?:/i.test(p)) {
    try {
      const url = new URL(p);
      const configuredOrigin = resolveApiOrigin();
      const candidateOrigin = resolveLocalApiUrl(url.origin);
      if (candidateOrigin !== configuredOrigin) return null;
      url.hostname = new URL(candidateOrigin).hostname;
      return url.toString();
    } catch {
      return null;
    }
  }
  const origin = resolveApiOrigin();
  return `${origin}${p.startsWith("/") ? p : `/${p}`}`;
}
