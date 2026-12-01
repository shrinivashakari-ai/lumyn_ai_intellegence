export function shouldSkipDashboardFetch({
  paramsUnchanged,
  tabUnchanged,
  requestInProgress,
  reloadUnchanged,
}) {
  if (reloadUnchanged && paramsUnchanged && tabUnchanged) return true;

  return requestInProgress && reloadUnchanged && tabUnchanged;
}
