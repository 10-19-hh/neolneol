import { describe, expect, it } from 'vitest'
import { explainHere, planFromOrigin, rankHere, type HereItem } from './here'
import type { Place } from './types'
import { evaluate } from './recommend'
import { syntheticForecasts } from './testkit'
import { FEATURED, byCode } from './places'

const at = (code: string, lat: number, lng: number, tags: Place['tags'] = ['산책']): Place => ({
  code, name: code, category: '', lat, lng, coordSource: 'manual', areaKm2: 0.1, wide: false, featured: true, aliases: [], tags,
})

describe('지금 여기서', () => {
  const origin = { lat: 37.5, lng: 127.0 }
  const near = at('NEAR', 37.5, 127.0) // 5분
  it('도착 16:40이면 17시부터 비교한다', () => {
    const { items } = planFromOrigin({ origin, nowMinutes: 16 * 60 + 35, rangeMin: 60, stayHours: 2, places: [near], tags: [], horizon: { first: 14, last: 22 } })
    expect(items[0]).toMatchObject({ start: 17, end: 19, t: 5, arrival: 16 * 60 + 40 })
  })
  it('정각에 도착하면 그 정각부터', () => {
    const { items } = planFromOrigin({ origin, nowMinutes: 16 * 60 + 55, rangeMin: 60, stayHours: 1, places: [near], tags: [], horizon: { first: 14, last: 22 } })
    expect(items[0]).toMatchObject({ start: 17, end: 18 })
  })
  it('이동 범위를 넘으면 뺀다', () => {
    const far = at('FAR', 37.6, 127.1) // 약 14km → 1시간 넘음
    const r = planFromOrigin({ origin, nowMinutes: 900, rangeMin: 30, stayHours: 2, places: [near, far], tags: [], horizon: { first: 14, last: 22 } })
    expect(r.items.map(i => i.code)).toEqual(['NEAR'])
    expect(r.skipped).toEqual([{ code: 'FAR', name: 'FAR', reason: 'far' }])
  })
  it('전망 범위를 넘거나 자정을 넘으면 사유와 함께 뺀다', () => {
    expect(planFromOrigin({ origin, nowMinutes: 20 * 60 + 20, rangeMin: 60, stayHours: 2, places: [near], tags: [], horizon: { first: 14, last: 22 } }).skipped[0].reason).toBe('horizon')
    expect(planFromOrigin({ origin, nowMinutes: 22 * 60 + 10, rangeMin: 60, stayHours: 2, places: [near], tags: [], horizon: { first: 14, last: 30 } }).skipped[0].reason).toBe('midnight')
  })
  it('활동 태그를 모두 충족해야 한다', () => {
    const r = planFromOrigin({ origin, nowMinutes: 900, rangeMin: 60, stayHours: 2, places: [near], tags: ['카페'], horizon: { first: 14, last: 22 } })
    expect(r.items).toEqual([])
  })
  it('가상 데이터, 서울역 15:20 출발 1시간: 결과와 문구', () => {
    const seoulSt = byCode('POI033')!
    const { items } = planFromOrigin({ origin: seoulSt, nowMinutes: 15 * 60 + 20, rangeMin: 60, stayHours: 2, places: FEATURED, tags: [], horizon: { first: 14, last: 22 } })
    expect(items.length).toBeGreaterThan(5)
    const { rows } = evaluate(items, syntheticForecasts(), { tieBreak: 'distance' })
    const e = explainHere(rows, { rangeMin: 60, arrivalOf: c => items.find(i => i.code === c)!.arrival })
    expect(e.kind).toBe('win')
    expect(e.headline).toMatch(/^\d{2}:\d{2} 도착, /)
    expect(e.why).toMatch(/^약 \d+분 걸려요\./)
  })
  it('갈 곳이 없으면 범위를 넓히라고 한다', () => {
    expect(explainHere([], { rangeMin: 30, arrivalOf: () => 0 }).why).toBe('이동 범위를 1시간으로 넓혀 보세요.')
  })
})

describe('rankHere: 서버 등급 + 브라우저 이동 정보', () => {
  const item = (code: string, d: number, t: number, arrival: number): HereItem => ({ code, name: code, start: 16, end: 18, t, d, arrival, wide: false })
  it('같은 등급이면 가까운 곳이 먼저, 설명은 가장 가까운 곳 기준', () => {
    const items = [item('FAR', 5.0, 35, 15 * 60 + 55), item('NEAR', 1.0, 20, 15 * 60 + 40)]
    const served = [
      { code: 'FAR', start: 16, end: 18, levels: [0, 0, 0] as const },
      { code: 'NEAR', start: 16, end: 18, levels: [0, 0, 0] as const },
    ].map(r => ({ ...r, levels: [...r.levels] }))
    const r = rankHere(items, served, 60)
    expect(r.rows.map(x => x.code)).toEqual(['NEAR', 'FAR'])
    expect(r.rows.map(x => x.rank)).toEqual([1, 1])
    expect(r.explanation.headline).toBe('15:40 도착, NEAR')
    expect(r.explanation.why).toContain('약 20분')
  })
  it('등급이 낮으면 멀어도 먼저', () => {
    const items = [item('NEAR', 1.0, 20, 940), item('FAR', 5.0, 35, 955)]
    const r = rankHere(items, [
      { code: 'NEAR', start: 16, end: 18, levels: [1, 0, 0] },
      { code: 'FAR', start: 16, end: 18, levels: [0, 0, 0] },
    ], 60)
    expect(r.rows[0].code).toBe('FAR')
  })
  it('서버가 등급을 주지 못한 장소는 서버 사유로 제외', () => {
    const r = rankHere([item('A', 1, 20, 940), item('B', 2, 25, 945)], [{ code: 'A', start: 16, end: 18, levels: [0, 0, 0] }], 60, [{ code: 'B', name: 'B', reason: '응답 지연' }])
    expect(r.rows.map(x => x.code)).toEqual(['A'])
    expect(r.excluded).toEqual([{ code: 'B', name: 'B', reason: '응답 지연' }])
  })
  it('모두 붐빔이면 bad', () => {
    const r = rankHere([item('A', 1, 20, 940)], [{ code: 'A', start: 16, end: 18, levels: [3, 0, 0] }], 60)
    expect(r.bad).toBe(true)
  })
})
