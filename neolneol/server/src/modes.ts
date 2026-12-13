import { FEATURED, byCode, hourIndex, kstNow, type Forecast, type Level, type Mode, type KstNow } from '@neolneol/shared'
import synthetic from '@neolneol/shared/fixtures/synthetic.json'
import saved from '@neolneol/shared/fixtures/saved-poi009.json'
import { validateRow, type SeoulClient, type SeoulResult } from './seoul'

export interface Snapshot {
  mode: Mode
  baseDate: string
  now: KstNow
  horizon: { first: number; last: number }
  forecasts: Record<string, Forecast>
  reasons: Record<string, string>
  sourceTime: string | null
  fetchedAt: string | null
}

const SYN_NOW = { hour: 15, minute: 20 }
const SAVED_NOW = { date: '2026-12-12', hour: 16, minute: 32 }

/** 세 데이터 모드. 모드끼리 자료를 섞지 않고, 실시간 실패 시 다른 모드로 자동 전환하지 않는다. */
export class DataSources {
  constructor(private seoul: SeoulClient, private clock: () => number = Date.now) {}

  liveAvailable() { return this.seoul.enabled }

  async snapshot(mode: Mode, codes: string[], opts: { includeFeatured?: boolean } = {}): Promise<Snapshot> {
    if (mode === 'syn') return this.syn(codes, opts)
    if (mode === 'saved') return this.saved(codes)
    return this.live(codes, opts)
  }

  private syn(codes: string[], opts: { includeFeatured?: boolean }): Snapshot {
    const today = kstNow(this.clock())
    const now: KstNow = { ...today, hour: SYN_NOW.hour, minute: SYN_NOW.minute, minutes: SYN_NOW.hour * 60 + SYN_NOW.minute }
    const forecasts: Record<string, Forecast> = {}, reasons: Record<string, string> = {}
    const want = new Set([...codes, ...(opts.includeFeatured ? FEATURED.map(p => p.code) : [])])
    for (const code of want) {
      const values = (synthetic.levels as Record<string, number[]>)[code]
      if (!values) { reasons[code] = '가상 체험에는 대표 20곳만 있어요'; continue }
      const levels: Record<number, Level> = {}
      values.forEach((v, i) => { levels[synthetic.firstHour + i] = v as Level })
      forecasts[code] = { code, levels, sourceTime: null, fetchedAt: null }
    }
    return { mode: 'syn', baseDate: today.date, now, horizon: { first: synthetic.firstHour, last: synthetic.lastHour }, forecasts, reasons, sourceTime: null, fetchedAt: null }
  }

  private saved(codes: string[]): Snapshot {
    const now: KstNow = { date: SAVED_NOW.date, hour: SAVED_NOW.hour, minute: SAVED_NOW.minute, minutes: SAVED_NOW.hour * 60 + SAVED_NOW.minute, stamp: '202612121632' }
    const forecasts: Record<string, Forecast> = {}, reasons: Record<string, string> = {}
    // 저장 응답은 당시 시각 기준으로 검증한다(재현 가능)
    const v = validateRow(saved.response, 'POI009', Date.parse(saved.fetchedAt))
    for (const code of codes) {
      if (code !== 'POI009') { reasons[code] = '저장 전망은 광화문·덕수궁만 있어요'; continue }
      if (!v.ok) { reasons[code] = v.reason; continue }
      forecasts[code] = this.toForecast(code, v.points, v.sourceTime, saved.fetchedAt, SAVED_NOW.date)
    }
    const hours = Object.keys(forecasts.POI009?.levels ?? {}).map(Number)
    return {
      mode: 'saved', baseDate: SAVED_NOW.date, now,
      horizon: { first: Math.min(...hours, 17), last: Math.max(...hours, 22) },
      forecasts, reasons, sourceTime: saved.response.PPLTN_TIME, fetchedAt: saved.fetchedAt,
    }
  }

  private async live(codes: string[], opts: { includeFeatured?: boolean }): Promise<Snapshot> {
    const now = kstNow(this.clock())
    const results = await Promise.all(codes.map(c => this.seoul.get(c)))
    const extra: SeoulResult[] = opts.includeFeatured
      ? FEATURED.filter(p => !codes.includes(p.code)).map(p => this.seoul.peek(p.code)).filter((r): r is SeoulResult => !!r)
      : []
    const forecasts: Record<string, Forecast> = {}, reasons: Record<string, string> = {}
    let sourceTime: string | null = null, fetchedAt: string | null = null
    for (const r of [...results, ...extra]) {
      if (!r.ok) { reasons[r.code] = r.reason; continue }
      forecasts[r.code] = this.toForecast(r.code, r.points, r.sourceTime, r.fetchedAt, now.date)
      if (codes.includes(r.code)) {
        if (!sourceTime || r.sourceTime < sourceTime) sourceTime = r.sourceTime
        if (!fetchedAt || r.fetchedAt < fetchedAt) fetchedAt = r.fetchedAt
      }
    }
    const hrs = Object.values(forecasts).flatMap(f => Object.keys(f.levels).map(Number))
    const horizon = hrs.length ? { first: Math.min(...hrs), last: Math.max(...hrs) } : { first: now.hour + 1, last: now.hour + 12 }
    return { mode: 'live', baseDate: now.date, now, horizon, forecasts, reasons, sourceTime, fetchedAt }
  }

  private toForecast(code: string, points: { ms: number; level: Level }[], sourceTime: string, fetchedAt: string, baseDate: string): Forecast {
    const levels: Record<number, Level> = {}
    for (const p of points) {
      const kst = new Date(p.ms + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ')
      const h = hourIndex(kst, baseDate)
      if (h !== null && h >= 0 && h <= 47) levels[h] = p.level
    }
    return { code, levels, sourceTime, fetchedAt }
  }

  /** 대표 장소 목록(모드별 비교 대상) */
  poolFor(mode: Mode) {
    return mode === 'saved' ? [byCode('POI009')!] : FEATURED
  }
}
