import type { Alternative, Level, Place, Tag } from './types'
import { haversineKm } from './geo'
import { cmp, key } from './recommend'

export const NEARBY_RADIUS_KM = 2
export const NEARBY_MAX = 2
/** 1등이 이 등급 이상을 포함하면 근처 대안을 찾는다(약간 붐빔) */
export const NEARBY_TRIGGER: Level = 2

export const shouldOfferAlternatives = (topKey: Level[] | undefined) => !!topKey && topKey[0] >= NEARBY_TRIGGER

export interface NearbyInput {
  base: Place
  start: number
  end: number
  baseKey: Level[]
  /** 대표 장소 목록(태그가 있는 구역만 대상) */
  candidates: Place[]
  levelsOf: (code: string, start: number, end: number) => Level[] | null
  userTags: Tag[]
  /** 이미 비교 중인 장소 */
  exclude: string[]
  /** ‘지금 여기서’에서 이동 범위 안인 장소 코드. 없으면 제한 없음 */
  allowed?: Set<string>
  radiusKm?: number
  max?: number
}

/** 기준 장소에서 가까우면서 같은 구간에 엄격하게 덜 붐비는 곳 (PRD §3) */
export function nearbyAlternatives(i: NearbyInput): Alternative[] {
  const radius = i.radiusKm ?? NEARBY_RADIUS_KM
  const out: Alternative[] = []
  for (const p of i.candidates) {
    if (p.code === i.base.code || i.exclude.includes(p.code) || !p.tags.length) continue
    if (i.allowed && !i.allowed.has(p.code)) continue
    const d = haversineKm(i.base.lat, i.base.lng, p.lat, p.lng)
    if (d > radius) continue
    if (!p.tags.some(t => i.base.tags.includes(t))) continue
    if (!i.userTags.every(t => p.tags.includes(t))) continue
    const levels = i.levelsOf(p.code, i.start, i.end)
    if (!levels) continue
    const k = key(levels)
    if (cmp(k, i.baseKey) >= 0) continue
    out.push({ code: p.code, name: p.name, start: i.start, end: i.end, d: Math.round(d * 10) / 10, levels, key: k, wide: p.wide })
  }
  out.sort((x, y) => cmp(x.key, y.key) || x.d - y.d)
  return out.slice(0, i.max ?? NEARBY_MAX)
}
