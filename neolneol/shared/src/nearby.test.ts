import { describe, expect, it } from 'vitest'
import { nearbyAlternatives, shouldOfferAlternatives, NEARBY_RADIUS_KM } from './nearby'
import { haversineKm } from './geo'
import { key, levelsFor } from './recommend'
import { FEATURED } from './places'
import { syntheticForecasts } from './testkit'
import type { Level, Place } from './types'

const P = (code: string, lat: number, lng: number, tags: Place['tags']): Place => ({
  code, name: code, category: '', lat, lng, coordSource: 'manual', areaKm2: 0.1, wide: false, featured: true, aliases: [], tags,
})
const base = P('BASE', 37.5, 127.0, ['산책', '데이트'])
const L: Record<string, Level[]> = {
  BASE: [2, 1, 2], A: [1, 1, 0], B: [1, 0, 0], C: [0, 0, 0], FAR: [0, 0, 0], CAFE: [0, 0, 0], SAME: [2, 2, 1],
}
const levelsOf = (code: string) => L[code] ?? null
const cands = [
  P('A', 37.505, 127.0, ['산책']), // 0.56km
  P('B', 37.51, 127.0, ['데이트']), // 1.1km
  P('C', 37.515, 127.0, ['산책']), // 1.7km
  P('FAR', 37.53, 127.0, ['산책']), // 3.3km
  P('CAFE', 37.501, 127.0, ['카페']), // 태그 안 겹침
  P('SAME', 37.502, 127.0, ['산책']), // 키 같음
]
const run = (extra: Partial<Parameters<typeof nearbyAlternatives>[0]> = {}) =>
  nearbyAlternatives({ base, start: 17, end: 19, baseKey: key(L.BASE), candidates: cands, levelsOf, userTags: [], exclude: [], ...extra })

describe('근처 대안', () => {
  it('약간 붐빔 이상일 때만 찾는다', () => {
    expect(shouldOfferAlternatives([2, 1, 0])).toBe(true)
    expect(shouldOfferAlternatives([1, 1, 0])).toBe(false)
  })
  it('2km 안, 태그 겹침, 엄격하게 낮은 키, 키 낮은 순 최대 2곳', () => {
    expect(run().map(a => a.code)).toEqual(['C', 'B'])
  })
  it('사용자 활동 태그를 모두 충족해야 한다', () => {
    expect(run({ userTags: ['데이트'] }).map(a => a.code)).toEqual(['B'])
  })
  it('같은 키면 가까운 순', () => {
    L.A = [0, 0, 0]
    expect(run().map(a => a.code)).toEqual(['A', 'C'])
    L.A = [1, 1, 0]
  })
  it('이동 범위 밖·이미 비교 중인 곳은 뺀다', () => {
    expect(run({ allowed: new Set(['B']) }).map(a => a.code)).toEqual(['B'])
    expect(run({ exclude: ['C'] }).map(a => a.code)).toEqual(['B', 'A'])
  })
  it('없으면 빈 목록', () => {
    expect(nearbyAlternatives({ base, start: 17, end: 19, baseKey: [0, 0, 0], candidates: cands, levelsOf, userTags: [], exclude: [] })).toEqual([])
  })
  it('대표 20곳 기준 2km 안 후보 수 (PRD §10 근처 대안 검증용 기록)', () => {
    const counts = FEATURED.map(b => FEATURED.filter(p => p.code !== b.code && haversineKm(b.lat, b.lng, p.lat, p.lng) <= NEARBY_RADIUS_KM && p.tags.some(t => b.tags.includes(t))).length)
    const zero = counts.filter(c => c === 0).length
    console.log('근처 후보 수', Object.fromEntries(FEATURED.map((b, i) => [b.name, counts[i]])), '후보 0곳:', zero)
    expect(counts.length).toBe(20)
  })
  it('가상 데이터: 서울숲 14~16시(약간 붐빔)의 대안은 같은 구간 기준', () => {
    const fc = syntheticForecasts()
    const seoulForest = FEATURED.find(p => p.code === 'POI101')!
    const lv = (c: string, s: number, e: number) => levelsFor(fc[c], s, e)
    const alts = nearbyAlternatives({ base: seoulForest, start: 14, end: 16, baseKey: key(lv('POI101', 14, 16)!), candidates: FEATURED, levelsOf: lv, userTags: [], exclude: ['POI101'] })
    for (const a of alts) expect(a.d).toBeLessThanOrEqual(2)
  })
})
