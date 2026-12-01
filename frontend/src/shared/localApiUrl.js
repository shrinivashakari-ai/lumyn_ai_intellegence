const LOCAL_API_DEFAULT = 'http://127.0.0.1:8000';

export function isLoopbackHost(hostname) {
  if (hostname === 'localhost' || hostname === '[::1]') return true;
  const octets = hostname.split('.').map(Number);
  return (
    octets.length === 4
    && octets.every((octet) => Number.isInteger(octet) && octet >= 0 && octet <= 255)
    && octets[0] === 127
  );
}

export function resolveLocalApiUrl(configuredUrl = process.env.REACT_APP_API_URL) {
  if (!configuredUrl) return LOCAL_API_DEFAULT;
  let url;
  try {
    url = new URL(configuredUrl);
  } catch {
    throw new Error('REACT_APP_API_URL must be a valid local Lumyn API URL.');
  }
  if (
    url.protocol !== 'http:'
    || !isLoopbackHost(url.hostname)
    || url.username
    || url.password
    || !['', '/'].includes(url.pathname)
    || url.search
    || url.hash
  ) {
    throw new Error('Lumyn only allows a local API URL on a loopback address.');
  }
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
  return url.origin;
}
