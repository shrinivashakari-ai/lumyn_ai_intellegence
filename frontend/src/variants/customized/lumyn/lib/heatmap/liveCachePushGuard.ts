/**
 * Drop WS area_status while a sidebar/area status fetch is in flight
 * (avoids cache ON vs live OFF flicker).
 */

let areaStatusFetchInflight = 0

export function beginAreaStatusFetch(): void {
  areaStatusFetchInflight += 1
}

export function endAreaStatusFetch(): void {
  areaStatusFetchInflight = Math.max(0, areaStatusFetchInflight - 1)
}

export function isAreaStatusFetchInflight(): boolean {
  return areaStatusFetchInflight > 0
}

export function shouldDropLiveAreaStatusPush(): boolean {
  return isAreaStatusFetchInflight()
}
