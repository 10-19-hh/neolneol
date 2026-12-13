import type { Alternative, Excluded, Explanation, Interpretation, KstNow, Level, Mode, Origin, Row, ServedRow, Tag } from '@neolneol/shared'

export interface Meta {
  mode: Mode
  available: boolean
  sourceTime?: string | null
  fetchedAt?: string | null
  now?: KstNow
  horizon?: { first: number; last: number }
  comparable?: number
}
export interface PlaceInfo { code: string; name: string; aliases: string[]; tags: Tag[]; featured: boolean; lat: number; lng: number; wide: boolean }
export type BoardRow = Row & { cells: (Level | null)[]; wide: boolean; arr?: number }
interface Base { mode: Mode; sourceTime: string | null; fetchedAt: string | null; now: KstNow; horizon: { first: number; last: number }; excluded: Excluded[] }
export interface CompareResult extends Base {
  rows: BoardRow[]
  span: { from: number; to: number } | null
  explanation: Explanation | null
  bad: boolean
  partial: boolean
  alternatives: Alternative[]
  alternativesOffered: boolean
  radiusKm: number
}
export interface RankResult extends Base { rows: BoardRow[]; span: { from: number; to: number } | null; total: number; comparable: number }
export interface HereResult extends Base { rows: BoardRow[]; total: number; bad: boolean; explanation: Explanation }
/** 서버 응답: 코드·구간·등급만. 순위와 설명은 브라우저에서 rankHere로 만든다 */
export interface HereServed extends Base { rows: ServedRow[] }

export class ApiFailure extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } })
  } catch {
    throw new ApiFailure(0, 'NETWORK', '연결이 끊겼어요. 잠시 뒤 다시 시도해 주세요.')
  }
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new ApiFailure(res.status, body?.error?.code ?? 'ERROR', body?.error?.message ?? '지금은 전망을 가져오지 못했어요.')
  return body as T
}
const post = <T,>(path: string, body: unknown) => call<T>(path, { method: 'POST', body: JSON.stringify(body) })

export const api = {
  places: () => call<{ places: PlaceInfo[] }>('/api/places'),
  origins: () => call<{ origins: Origin[] }>('/api/origins'),
  meta: (mode: Mode) => call<Meta>('/api/meta?mode=' + mode),
  interpret: (text: string) => post<Interpretation>('/api/interpret', { text }),
  compare: (b: { mode: Mode; codes: string[]; start: number; end: number; shift: boolean; tags: Tag[]; allowed?: string[] }) => post<CompareResult>('/api/compare', b),
  rankings: (q: { mode: Mode; start: number; end: number; shift: boolean; tags: Tag[] }) =>
    call<RankResult>(`/api/rankings?mode=${q.mode}&start=${q.start}&end=${q.end}&shift=${q.shift ? 1 : 0}&tags=${encodeURIComponent(q.tags.join(','))}`),
  /** 장소 코드와 구간만 보낸다. 거리·이동 시간·도착 시각은 위치를 역산할 수 있어 보내지 않는다 */
  nearbyRank: (b: { mode: Mode; items: { code: string; start: number; end: number }[] }) => post<HereServed>('/api/nearby-rank', b),
}
