import synthetic from './fixtures/synthetic.json'
import type { Forecast, Level } from './types'

/** 가상 체험 데이터를 Forecast 형태로 (테스트·서버 공용) */
export function syntheticForecasts(): Record<string, Forecast> {
  const out: Record<string, Forecast> = {}
  for (const [code, values] of Object.entries(synthetic.levels)) {
    const levels: Record<number, Level> = {}
    ;(values as number[]).forEach((v, i) => { levels[synthetic.firstHour + i] = v as Level })
    out[code] = { code, levels, sourceTime: null, fetchedAt: null }
  }
  return out
}
