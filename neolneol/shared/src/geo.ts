export const ROUTE_FACTOR = 1.4
export const WALK_MAX_KM = 1.5
export const WALK_KMH = 4.5
export const TRANSIT_KMH = 20
export const TRANSIT_WAIT_MIN = 10
export const ROUND_MIN = 5
/** 서울 경계 상자(여유 포함) */
export const SEOUL_BOX = { minLat: 37.41, maxLat: 37.72, minLng: 126.76, maxLng: 127.19 }
export const MAX_ACCURACY_M = 1000

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = (x: number) => (x * Math.PI) / 180
  const h = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h))
}

/** 직선거리(km)로 추정한 이동 시간(분, 5분 단위 올림) */
export function travelMinutes(straightKm: number): number {
  const route = ROUTE_FACTOR * straightKm
  const raw = route <= WALK_MAX_KM ? (route / WALK_KMH) * 60 : TRANSIT_WAIT_MIN + (route / TRANSIT_KMH) * 60
  return Math.max(ROUND_MIN, Math.ceil(raw / ROUND_MIN - 1e-9) * ROUND_MIN)
}

export const travelMode = (straightKm: number) => (ROUTE_FACTOR * straightKm <= WALK_MAX_KM ? 'walk' : 'transit')

export function inSeoul(lat: number, lng: number): boolean {
  const b = SEOUL_BOX
  return lat >= b.minLat && lat <= b.maxLat && lng >= b.minLng && lng <= b.maxLng
}
