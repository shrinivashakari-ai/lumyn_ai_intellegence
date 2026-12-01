export function getApiBaseUrl(): string {
  const configuredUrl = import.meta.env.VITE_API_BASE_URL ?? ""
  if (!configuredUrl) return ""

  let apiUrl: URL
  try {
    apiUrl = new URL(configuredUrl)
  } catch {
    throw new Error("VITE_API_BASE_URL must be an absolute local API URL.")
  }
  const hostname = apiUrl.hostname.toLowerCase()
  const octets = hostname.split(".").map(Number)
  const ipv4Loopback =
    octets.length === 4 &&
    octets.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) &&
    octets[0] === 127
  if (
    apiUrl.protocol !== "http:" ||
    (!["localhost", "[::1]"].includes(hostname) && !ipv4Loopback) ||
    apiUrl.username ||
    apiUrl.password ||
    apiUrl.pathname !== "/" ||
    apiUrl.search ||
    apiUrl.hash
  ) {
    throw new Error("Lumyn only allows a local API URL on a loopback address.")
  }
  if (hostname === "localhost") apiUrl.hostname = "127.0.0.1"
  return apiUrl.origin
}

export function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const requestUrl = input instanceof Request ? input.url : String(input)
  const requestOrigin = new URL(requestUrl, window.location.href).origin
  const configuredApiUrl = getApiBaseUrl()
  const apiOrigin = configuredApiUrl
    ? new URL(configuredApiUrl, window.location.href).origin
    : window.location.origin
  if (requestOrigin !== apiOrigin && requestOrigin !== window.location.origin) {
    return Promise.reject(new Error("Lumyn requests must remain on the local application origin."))
  }
  const headers = new Headers(init?.headers)
  const authorization = headers.get("Authorization")
  // session_hint only marks a frontend session; it is not a valid bearer token.
  if (authorization?.startsWith("Bearer ") && authorization.slice(7).endsWith(".session-hint")) {
    headers.delete("Authorization")
  }

  return fetch(input, {
    ...init,
    headers,
    ...(requestOrigin === apiOrigin ? { credentials: "include" } : {}),
  })
}
