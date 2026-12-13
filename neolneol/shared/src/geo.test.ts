import { describe, expect, it } from 'vitest'
import { haversineKm, inSeoul, travelMinutes, travelMode } from './geo'

describe('이동 시간 추정', () => {
  it('경로 1.5km 이하는 도보 시속 4.5km', () => {
    expect(travelMode(1.0)).toBe('walk')
    expect(travelMinutes(1.0)).toBe(20) // 1.4km → 18.7분 → 20분
    expect(travelMinutes(1.5 / 1.4)).toBe(20) // 경계: 1.5km → 20분
  })
  it('그보다 멀면 대기 10분 + 시속 20km, 5분 단위 올림', () => {
    expect(travelMode(6.2)).toBe('transit')
    expect(travelMinutes(6.2)).toBe(40) // 8.68km → 36.0분 → 40분
    expect(travelMinutes(10)).toBe(55) // 14km → 52분 → 55분
  })
  it('0km도 최소 5분', () => expect(travelMinutes(0)).toBe(5))
  it('하버사인: 서울역↔강남역 약 8km', () => {
    const d = haversineKm(37.5547, 126.9707, 37.4979, 127.0276)
    expect(d).toBeGreaterThan(7.5)
    expect(d).toBeLessThan(8.5)
  })
  it('서울 경계 상자', () => {
    expect(inSeoul(37.5665, 126.978)).toBe(true)
    expect(inSeoul(37.2636, 127.0286)).toBe(false) // 수원
  })
})
