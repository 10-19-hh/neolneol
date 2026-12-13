export type Level = 0 | 1 | 2 | 3
export type Mode = 'live' | 'saved' | 'syn'
export const MODES: Mode[] = ['live', 'saved', 'syn']
export const TAGS = ['산책', '노을', '데이트', '카페', '야경', '한강'] as const
export type Tag = (typeof TAGS)[number]

export interface Place {
  code: string
  name: string
  category: string
  lat: number
  lng: number
  coordSource: 'polygon-centroid' | 'manual'
  areaKm2: number
  wide: boolean
  featured: boolean
  aliases: string[]
  tags: Tag[]
}

export interface Origin {
  id: string
  kind: 'gu' | 'station'
  name: string
  lat: number
  lng: number
  coordSource: 'polygon-centroid' | 'manual'
}

/** 한 장소의 정각별 전망. 시각은 기준 날짜 00시부터 센 절대 시각(24 = 다음날 0시). */
export interface Forecast {
  code: string
  levels: Record<number, Level>
  sourceTime: string | null // PPLTN_TIME (서울 시각, 'YYYY-MM-DD HH:mm')
  fetchedAt: string | null // ISO
}

export interface Excluded {
  code: string
  name: string
  reason: string
}

export interface Window {
  code: string
  start: number
  end: number
}

export interface Row extends Window {
  name: string
  levels: Level[]
  key: Level[]
  rank: number
  /** 이동 시간(분)과 직선거리(km). ‘지금 여기서’에서만 */
  t?: number
  d?: number
}

export interface Alternative extends Window {
  name: string
  d: number
  levels: Level[]
  key: Level[]
  wide: boolean
}

export type AnswerKind = 'win' | 'tie' | 'bad' | 'single'
export interface Explanation {
  kind: AnswerKind
  /** 답 블록 한 줄. 시각 부분은 따로 강조할 수 있게 나눈다. */
  hour: number | null
  place: string | null
  headline: string
  why: string
  /** 1등이 가장 붐빌 때 ‘약간 붐빔’이면 상대 표현을 붙인다 */
  relative: boolean
}
