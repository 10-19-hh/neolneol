import { describe, expect, it } from 'vitest'
import { parseRules } from './parseRules'

const codes = (r: ReturnType<typeof parseRules>) => r.places.filter(p => p.status === 'ok').map(p => p.code)

describe('규칙 기반 해석', () => {
  it('종로3가, 광하문, 문래동 16~19시 노을', () => {
    const r = parseRules('종로3가, 광하문, 문래동 16~19시 노을')
    expect(r.error).toBeUndefined()
    expect(r.places.map(p => [p.raw, p.status])).toEqual([['종로3가', 'confirm'], ['광화문', 'confirm'], ['문래동', 'unsupported']])
    expect(r.places[1].options!.map(o => o.code)).toEqual(['POI088', 'POI009'])
    expect([r.start, r.end]).toEqual([16, 19])
    expect(r.activities).toEqual(['노을'])
    expect(r.notices).toContain('‘광하문’을 ‘광화문’으로 읽었어요.')
    expect(r.notices).toContain('문래동은 서울시 제공 구역이 아니라 비교에서 뺐어요.')
  })
  it('성수 vs 홍대 17~19시', () => {
    const r = parseRules('성수 vs 홍대 17~19시')
    expect(codes(r)).toEqual(['POI068', 'POI007'])
    expect(r.intent).toBe('compare')
    expect([r.start, r.end, r.timeGiven]).toEqual([17, 19, true])
  })
  it('한강 노을 → 탐색', () => {
    const r = parseRules('한강 노을')
    expect(r.intent).toBe('explore')
    expect(r.activities).toEqual(['노을', '한강'])
    expect(r.places).toEqual([])
  })
  it('서울숲 언제 가면 좋을까? → 한 장소 시간 비교, 시간 생략', () => {
    const r = parseRules('서울숲 언제 가면 좋을까?')
    expect(codes(r)).toEqual(['POI101'])
    expect(r.intent).toBe('whenToGo')
    expect(r.timeGiven).toBe(false)
  })
  it('지금 여기서 → 출발지 기반', () => {
    expect(parseRules('지금 여기서 덜 붐비는 데').intent).toBe('fromHere')
    expect(parseRules('근처 한강 산책').intent).toBe('fromHere')
  })
  it('긴 이름을 먼저 대조한다', () => {
    expect(codes(parseRules('여의도한강공원 16~18시'))).toEqual(['POI105'])
    expect(codes(parseRules('광화문광장 16~18시'))).toEqual(['POI088'])
    expect(parseRules('광화문광장 16~18시').places.some(p => p.status === 'confirm')).toBe(false)
    expect(codes(parseRules('홍대입구역 17~19시'))).toEqual(['POI055'])
  })
  it('여의도는 한강공원과 업무지구 중에서 고르게 한다', () => {
    const r = parseRules('서울숲 vs 여의도 16~18시')
    expect(r.places.map(p => [p.raw, p.status])).toEqual([['서울숲', 'ok'], ['여의도', 'confirm']])
    expect(r.places[1].options!.map(o => o.code)).toEqual(['POI105', 'POI072'])
  })
  it('지원하지 않는 지명만 있으면 전체 순위로 바꾸지 않는다', () => {
    expect(parseRules('문래동').error).toBe('문래동은 서울시 제공 구역이 아니에요.')
  })
  it('내일, 30분 단위, 순서 오류, 4곳 이상은 거절', () => {
    expect(parseRules('내일 서울숲').error).toBeDefined()
    expect(parseRules('서울숲 4시 30분').error).toBeDefined()
    expect(parseRules('서울숲 19~17시').error).toBeDefined()
    expect(parseRules('서울숲 여의도 반포 뚝섬 17~19시').error).toBe('지정한 장소는 한 번에 세 곳까지 비교할 수 있어요.')
  })
  it('오후로 읽은 시각을 알린다', () => {
    const r = parseRules('서울숲 4시')
    expect([r.start, r.end]).toEqual([16, 18])
    expect(r.notices[0]).toContain('오후 4시')
  })
  it('n시간 머묾', () => {
    const r = parseRules('반포 저녁 6시 3시간')
    expect([r.start, r.end, r.stayHours]).toEqual([18, 21, 3])
  })
})
