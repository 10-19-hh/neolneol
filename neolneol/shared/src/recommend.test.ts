import { describe, expect, it } from 'vitest'
import { cmp, evaluate, explain, key, levelsFor } from './recommend'
import type { Forecast, Level } from './types'
import { syntheticForecasts } from './testkit'

const f = (code: string, from: number, values: number[]): Forecast => ({
  code, sourceTime: null, fetchedAt: null,
  levels: Object.fromEntries(values.map((v, i) => [from + i, v as Level])),
})

describe('비교 키', () => {
  it('[1,0,0]이 [1,1,0]을 이긴다', () => expect(cmp(key([1, 0, 0]), key([1, 1, 0]))).toBeLessThan(0))
  it('최고 등급 우선: [2,0,0,0]은 [1,1,1,1]에 진다', () => expect(cmp(key([2, 0, 0, 0]), key([1, 1, 1, 1]))).toBeGreaterThan(0))
  it('길이가 다른 키는 비교하지 않는다', () => expect(() => cmp([1, 0], [1, 0, 0])).toThrow())
  it('빠진 정각이 있으면 null', () => expect(levelsFor(f('A', 17, [1, 1]), 17, 19)).toBeNull())
})

describe('순위', () => {
  it('동점 2곳은 둘 다 1위, 이름순', () => {
    const fc = { A: f('A', 16, [1, 0, 0]), B: f('B', 16, [0, 1, 0]) }
    const { rows } = evaluate([{ code: 'B', name: '뚝섬', start: 16, end: 18 }, { code: 'A', name: '가로수길', start: 16, end: 18 }], fc)
    expect(rows.map(r => [r.name, r.rank])).toEqual([['가로수길', 1], ['뚝섬', 1]])
    expect(explain(rows)!.kind).toBe('tie')
    expect(explain(rows)!.headline).toBe('2곳이 같아요')
    expect(explain(rows)!.why).toBe('가장 붐비는 정도가 보통으로 같아요. 이동하기 편한 쪽을 고르세요.')
  })
  it('모든 후보가 붐빔을 포함하면 bad', () => {
    const fc = { A: f('A', 16, [3, 0, 0]), B: f('B', 16, [0, 3, 3]) }
    const { rows } = evaluate([{ code: 'A', name: 'A', start: 16, end: 18 }, { code: 'B', name: 'B', start: 16, end: 18 }], fc)
    const e = explain(rows, { hasAlternatives: true })!
    expect(e.kind).toBe('bad')
    expect(e.why).toContain('근처 대안')
  })
  it('정각 하나가 빠진 후보는 제외되고 사유가 남는다', () => {
    const fc = { A: f('A', 16, [1, 0, 0]), B: f('B', 16, [1, 0]) }
    const r = evaluate([{ code: 'A', name: 'A', start: 16, end: 18 }, { code: 'B', name: 'B', start: 16, end: 18 }], fc)
    expect(r.rows.map(x => x.code)).toEqual(['A'])
    expect(r.excluded).toEqual([{ code: 'B', name: 'B', reason: '필요한 정각 전망이 없어요' }])
  })
  it('1시간 구간과 2시간 구간을 같은 순위에 넣으면 에러', () => {
    expect(() => evaluate([{ code: 'A', name: 'A', start: 16, end: 17 }, { code: 'B', name: 'B', start: 16, end: 18 }], {})).toThrow()
  })
  it('거리 동점 정리: 키가 같으면 가까운 순', () => {
    const fc = { A: f('A', 16, [1, 0]), B: f('B', 16, [1, 0]) }
    const { rows } = evaluate([{ code: 'A', name: 'A', start: 16, end: 17, d: 5 }, { code: 'B', name: 'B', start: 16, end: 17, d: 2 }], fc, { tieBreak: 'distance' })
    expect(rows.map(r => r.code)).toEqual(['B', 'A'])
  })
})

describe('시나리오', () => {
  it('저장 전망: 17~19시 [1,1,0] vs 18~20시 [1,0,0] → 18시 승', () => {
    const fc = { POI009: f('POI009', 17, [1, 1, 0, 0, 0, 0]) }
    const c = [17, 18].map(s => ({ code: 'POI009', name: '광화문·덕수궁', start: s, end: s + 2 }))
    const { rows } = evaluate(c, fc)
    expect(rows[0].start).toBe(18)
    const e = explain(rows)!
    expect(e.headline).toBe('18시, 광화문·덕수궁')
    expect(e.why).toBe('둘 다 가장 붐빌 때 ‘보통’이에요. 18시에 가면 ‘보통’ 시각이 1번, 17시에 가면 2번이에요.')
  })
  it('가상: 16~19시 광화문광장(최고 2) vs 종로·청계(최고 3) → 광화문광장', () => {
    const fc = syntheticForecasts()
    const { rows } = evaluate([
      { code: 'POI006', name: '종로·청계 관광특구', start: 16, end: 19 },
      { code: 'POI088', name: '광화문광장', start: 16, end: 19 },
    ], fc)
    expect(rows.map(r => r.code)).toEqual(['POI088', 'POI006'])
    const e = explain(rows)!
    expect(e.headline).toBe('16시, 광화문광장')
    expect(e.why).toBe('가장 붐빌 때도 ‘약간 붐빔’이에요. 종로·청계 관광특구는 16~19시에 ‘붐빔’까지 올라가요.')
    expect(e.relative).toBe(true)
  })
  it('단독 전망은 정각 순서를 그대로 말한다', () => {
    const { rows } = evaluate([{ code: 'A', name: 'A', start: 17, end: 19 }], { A: f('A', 17, [1, 1, 0]) })
    expect(explain(rows)!.why).toBe('정각별 전망은 보통 → 보통 → 여유예요.')
  })
})
