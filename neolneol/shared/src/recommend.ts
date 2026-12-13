import type { Excluded, Explanation, Forecast, Level, Row } from './types'
import { levelName } from './levels'
import { hourLabel, hours } from './kst'
import { jo, joIeyo, joRo } from './korean'

/** 구간 등급을 높은 순으로 정렬한 비교 키 */
export const key = (levels: Level[]): Level[] => [...levels].sort((a, b) => b - a)

/** 키를 왼쪽부터 비교한다. 음수면 a가 덜 붐빈다. 길이가 다르면 비교하지 않는다. */
export function cmp(a: Level[], b: Level[]): number {
  if (a.length !== b.length) throw new Error('길이가 다른 구간은 비교할 수 없어요')
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]
  return 0
}

/** 구간의 정각별 등급. 하나라도 빠지면 null (현재 등급으로 채우지 않는다) */
export function levelsFor(f: Forecast | undefined, start: number, end: number): Level[] | null {
  if (!f || !(end > start)) return null
  const out: Level[] = []
  for (const h of hours(start, end)) {
    const l = f.levels[h]
    if (l === undefined) return null
    out.push(l)
  }
  return out
}

export interface Candidate {
  code: string
  name: string
  start: number
  end: number
  t?: number
  d?: number
}

export interface Evaluation {
  rows: Row[]
  excluded: Excluded[]
}

/**
 * 후보 구간에 전망을 붙이고 순위를 매긴다.
 * tieBreak: 'name'(이름순) 또는 'distance'(가까운 순). 같은 키 안에서는 이른 시각을 앞에 둔다.
 */
export function evaluate(
  candidates: Candidate[],
  forecasts: Record<string, Forecast | undefined>,
  opts: { tieBreak?: 'name' | 'distance'; reasons?: Record<string, string> } = {},
): Evaluation {
  const lengths = new Set(candidates.map(c => c.end - c.start))
  if (lengths.size > 1) throw new Error('길이가 다른 구간은 같은 순위에 넣을 수 없어요')
  const rows: Row[] = []
  const excluded: Excluded[] = []
  for (const c of candidates) {
    const levels = levelsFor(forecasts[c.code], c.start, c.end)
    if (!levels) {
      if (!excluded.some(e => e.code === c.code))
        excluded.push({ code: c.code, name: c.name, reason: opts.reasons?.[c.code] ?? '필요한 정각 전망이 없어요' })
      continue
    }
    rows.push({ ...c, levels, key: key(levels), rank: 0 })
  }
  // 한 장소의 일부 구간만 남은 경우: 다른 구간이 남았으면 제외 목록에서 뺀다
  const kept = new Set(rows.map(r => r.code))
  const finalExcluded = excluded.filter(e => !kept.has(e.code))
  rows.sort((x, y) =>
    cmp(x.key, y.key) ||
    (opts.tieBreak === 'distance' ? (x.d ?? 0) - (y.d ?? 0) : 0) ||
    x.start - y.start ||
    x.name.localeCompare(y.name, 'ko'))
  rows.forEach((r, i) => { r.rank = i && cmp(r.key, rows[i - 1].key) === 0 ? rows[i - 1].rank : i + 1 })
  return { rows, excluded: finalExcluded }
}

/** 장소마다 가장 덜 붐비는 구간 하나만 남긴다(탐색 순위) */
export function bestPerPlace(rows: Row[]): Row[] {
  const seen = new Set<string>()
  const out = rows.filter(r => (seen.has(r.code) ? false : (seen.add(r.code), true)))
  out.forEach((r, i) => { r.rank = i && cmp(r.key, out[i - 1].key) === 0 ? out[i - 1].rank : i + 1 })
  return out
}

export const isBad = (rows: Row[]) => rows.length > 0 && rows[0].key[0] === 3
export const tiedTop = (rows: Row[]) => rows.filter(r => rows.length && cmp(r.key, rows[0].key) === 0)

const q = (l: Level) => '‘' + levelName(l) + '’'
const qIeyo = (l: Level) => joIeyo(levelName(l), q(l))
const range = (a: number, b: number) => (b < 24 ? `${a}~${b}시` : `${hourLabel(a)}~${hourLabel(b)}`)

/** 답 블록 문구. 1등과 다음 후보의 키에서 처음 차이 나는 자리를 문장으로 설명한다. */
export function explain(rows: Row[], opts: { hasAlternatives?: boolean } = {}): Explanation | null {
  const first = rows[0]
  if (!first) return null
  const top = first.key[0]
  const tied = tiedTop(rows)
  const next = rows.find(r => cmp(r.key, first.key) !== 0)
  const base = { hour: first.start, place: first.name, relative: top === 2 }
  if (top === 3) {
    return {
      ...base, kind: 'bad', hour: null, place: null, relative: false,
      headline: '덜 붐비는 선택지가 없어요',
      why: '비교한 모든 일정에 ‘붐빔’ 시각이 있어요. ' + (opts.hasAlternatives ? '아래 근처 대안을 보거나 다른 시간을 골라 보세요.' : '다른 시간을 골라 보세요.'),
    }
  }
  if (tied.length > 1) {
    const places = new Set(tied.map(r => r.code)).size
    const sameWindow = new Set(tied.map(r => r.start)).size === 1
    return {
      ...base, kind: 'tie', hour: null, place: null,
      headline: places === tied.length && sameWindow ? `${tied.length}곳이 같아요` : `${tied.length}개 일정이 같아요`,
      why: `가장 붐비는 정도가 ${joRo(levelName(top))} 같아요. 이동하기 편한 쪽을 고르세요.`,
    }
  }
  const headline = `${hourLabel(first.start)}, ${first.name}`
  if (!next) {
    const last = levelName(first.levels[first.levels.length - 1])
    return { ...base, kind: 'single', headline, why: `정각별 전망은 ${first.levels.map(levelName).join(' → ')}${joIeyo(last, '')}.` }
  }
  const i = first.key.findIndex((x, j) => x !== next.key[j])
  const same = next.code === first.code
  let why: string
  if (i === 0) {
    const other = same ? `${hourLabel(next.start)}에 가면` : `${jo(next.name, '은', '는')} ${range(next.start, next.end)}에`
    why = `가장 붐빌 때도 ${qIeyo(top)}. ${other} ${q(next.key[0])}까지 올라가요.`
  } else {
    const c1 = first.key.filter(x => x === top).length, c2 = next.key.filter(x => x === top).length
    if (c1 < c2) {
      const a = same ? `${hourLabel(first.start)}에 가면` : `${first.name}에서는`
      const b = same ? `${hourLabel(next.start)}에 가면` : jo(next.name, '은', '는')
      why = `둘 다 가장 붐빌 때 ${qIeyo(top)}. ${a} ${q(top)} 시각이 ${c1}번, ${b} ${c2}번이에요.`
    } else {
      const a = same ? `${hourLabel(first.start)}에 가면` : jo(first.name, '이', '가')
      why = `가장 붐비는 정도는 둘 다 ${q(top)}이지만, ${a} 덜 붐비는 시간이 더 길어요.`
    }
  }
  return { ...base, kind: 'win', headline, why }
}
