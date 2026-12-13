import type { Excluded, Explanation, Forecast, Level, Place, Row, Tag } from './types'
import { haversineKm, travelMinutes } from './geo'
import { clockLabel, hourLabel } from './kst'
import { levelName } from './levels'
import { joIeyo } from './korean'
import { evaluate, isBad, tiedTop } from './recommend'

export const RANGES = [30, 60] as const
export const STAYS = [1, 2] as const
export const HERE_LIMIT = 10

export interface HereItem {
  code: string
  name: string
  start: number
  end: number
  /** 이동 시간(분), 직선거리(km), 도착 시각(오늘 00시부터 분) */
  t: number
  d: number
  arrival: number
  wide: boolean
}

export interface HereSkip {
  code: string
  name: string
  reason: 'far' | 'midnight' | 'horizon'
}

export interface HerePlanInput {
  origin: { lat: number; lng: number }
  nowMinutes: number
  rangeMin: number
  stayHours: number
  places: Pick<Place, 'code' | 'name' | 'lat' | 'lng' | 'tags' | 'wide'>[]
  tags: Tag[]
  horizon: { first: number; last: number }
}

/**
 * 출발지에서 장소마다 이동 시간과 방문 구간을 계산한다. 브라우저에서만 실행한다(좌표를 서버로 보내지 않는다).
 * 도착 시각을 정각으로 올려 방문을 시작하고, 머무는 시간만큼 뒤 정각까지 비교한다.
 */
export function planFromOrigin(i: HerePlanInput): { items: HereItem[]; skipped: HereSkip[] } {
  const items: HereItem[] = []
  const skipped: HereSkip[] = []
  for (const p of i.places) {
    if (!i.tags.every(t => p.tags.includes(t))) continue
    const d = haversineKm(i.origin.lat, i.origin.lng, p.lat, p.lng)
    const t = travelMinutes(d)
    if (t > i.rangeMin) { skipped.push({ code: p.code, name: p.name, reason: 'far' }); continue }
    const arrival = i.nowMinutes + t
    const start = Math.max(i.horizon.first, Math.ceil(arrival / 60))
    const end = start + i.stayHours
    if (end >= 24) { skipped.push({ code: p.code, name: p.name, reason: 'midnight' }); continue }
    if (end > i.horizon.last) { skipped.push({ code: p.code, name: p.name, reason: 'horizon' }); continue }
    items.push({ code: p.code, name: p.name, start, end, t, d: Math.round(d * 10) / 10, arrival, wide: p.wide })
  }
  return { items, skipped }
}

/** 서버가 돌려준 전망. 장소 코드와 구간, 등급뿐이다(거리·이동 시간 없음). */
export interface ServedRow { code: string; start: number; end: number; levels: Level[] }

/**
 * 서버가 붙여 준 등급에 브라우저의 이동 정보(이동 시간, 거리, 도착 시각)를 합쳐 순위와 설명을 만든다.
 * 거리와 이동 시간은 사용자 위치를 역산할 수 있으므로 서버로 보내지 않고 여기서만 쓴다.
 */
export function rankHere(items: HereItem[], served: ServedRow[], rangeMin: number, servedExcluded: Excluded[] = []): {
  rows: Row[]; excluded: Excluded[]; bad: boolean; explanation: Explanation
} {
  const forecasts: Record<string, Forecast> = {}
  for (const r of served) {
    const levels: Record<number, Level> = {}
    r.levels.forEach((l, i) => { levels[r.start + i] = l })
    forecasts[r.code] = { code: r.code, levels, sourceTime: null, fetchedAt: null }
  }
  const reasons = Object.fromEntries(servedExcluded.map(e => [e.code, e.reason]))
  const ev = evaluate(items.map(({ code, name, start, end, t, d }) => ({ code, name, start, end, t, d })), forecasts, { tieBreak: 'distance', reasons })
  const arrival = new Map(items.map(i => [i.code, i.arrival]))
  return { rows: ev.rows, excluded: ev.excluded, bad: isBad(ev.rows), explanation: explainHere(ev.rows, { rangeMin, arrivalOf: c => arrival.get(c) ?? 0 }) }
}

export const rangeLabel = (m: number) => (m >= 60 ? `${m / 60}시간` : `${m}분`)

export function explainHere(rows: Row[], ctx: { rangeMin: number; arrivalOf: (code: string) => number }): Explanation {
  const first = rows[0]
  const rng = rangeLabel(ctx.rangeMin)
  const widen = ctx.rangeMin < 60 ? '이동 범위를 1시간으로 넓혀 보세요.' : ''
  if (!first) {
    return { kind: 'bad', hour: null, place: null, relative: false, headline: `${rng} 안에 갈 곳이 없어요`, why: widen || '출발 지역이나 활동을 바꿔 보세요.' }
  }
  if (first.key[0] === 3) {
    return { kind: 'bad', hour: null, place: null, relative: false, headline: '덜 붐비는 곳이 없어요', why: '갈 수 있는 곳 모두 붐비는 시각이 있어요. ' + (widen || '머무는 시간을 줄이거나 다른 시간을 골라 보세요.') }
  }
  const top = levelName(first.key[0])
  const tied = tiedTop(rows).length
  const window = first.end < 24 ? `${first.start}~${first.end}시` : `${hourLabel(first.start)}~${hourLabel(first.end)}`
  return {
    kind: 'win', hour: first.start, place: first.name, relative: first.key[0] === 2,
    headline: `${clockLabel(ctx.arrivalOf(first.code))} 도착, ${first.name}`,
    why: `약 ${first.t}분 걸려요. ${window}에 가장 붐빌 때도 ${joIeyo(top, '‘' + top + '’')}.` + (tied > 1 ? ` 같은 등급인 ${tied}곳 중 가장 가까워요.` : ''),
  }
}
