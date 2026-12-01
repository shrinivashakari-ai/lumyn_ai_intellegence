/** Re-click same area should not spam live=1 when revision unchanged. */

export function shouldSkipAreaStatusRefetch(options: {
  sameAreaOpen: boolean
  revisionChanged: boolean
}): boolean {
  return options.sameAreaOpen && !options.revisionChanged
}
