import { TAGS, type Tag } from './types'
import { PLACES, byCode } from './places'
import { jo } from './korean'

export type Intent = 'compare' | 'whenToGo' | 'explore' | 'fromHere'

export interface PlaceOption { code: string | null; name: string }
export interface PlaceMention {
  raw: string
  status: 'ok' | 'confirm' | 'unsupported'
  code?: string
  options?: PlaceOption[]
  note?: string
}

export interface Interpretation {
  via: 'model' | 'rules'
  places: PlaceMention[]
  start: number | null
  end: number | null
  stayHours: number | null
  timeGiven: boolean
  activities: Tag[]
  intent: Intent
  notices: string[]
  /** 처리할 수 없는 입력. 화면은 결과 대신 이 문구를 보여준다 */
  error?: string
}

export const MAX_INPUT = 150
export const MAX_PLACES = 3

/** 공식 이름·별칭 → 코드. 긴 말부터 대조한다 */
/** 이름이 겹쳐 사용자에게 고르게 할 말. 대조 목록에서는 뺀다 */
const AMBIGUOUS_TERMS: Record<string, { options: PlaceOption[]; note: string }> = {
  여의도: { options: [{ code: 'POI105', name: '여의도한강공원' }, { code: 'POI072', name: '여의도' }], note: '여의도는 어느 구역인가요?' },
}

const TERMS: [string, string][] = (() => {
  const t = new Map<string, string>()
  for (const k of Object.keys(AMBIGUOUS_TERMS)) t.set(k, '')
  for (const p of PLACES) {
    const variants = [p.name, p.name.replace(/\s+/g, ''), p.name.replace(/\(.*?\)/g, '').trim()]
    for (const v of variants) if (v.length >= 2 && !t.has(v)) t.set(v, p.code)
  }
  for (const p of PLACES) for (const a of p.aliases) if (!t.has(a)) t.set(a, p.code)
  return [...t.entries()].filter(([, c]) => c).sort((a, b) => b[0].length - a[0].length)
})()

/** 장소를 직접 확인받아야 하는 표현 */
export const AMBIGUOUS: Record<string, { pattern: RegExp; options: PlaceOption[]; note: string }> = {
  종로3가: {
    pattern: /종로\s*3\s*가/g,
    options: [{ code: 'POI006', name: '종로·청계 관광특구' }, { code: null, name: '빼고 비교' }],
    note: '종로3가는 따로 제공되지 않아요. 주변의 넓은 구역으로 볼까요?',
  },
  광화문: {
    pattern: /광화문(?!광장|[·ㆍ]덕수궁)/g,
    options: [{ code: 'POI088', name: '광화문광장' }, { code: 'POI009', name: '광화문·덕수궁' }],
    note: '광화문은 어느 구역인가요?',
  },
}

const TYPO: [RegExp, string, string][] = [[/광하문/g, '광화문', '‘광하문’을 ‘광화문’으로 읽었어요.']]
const UNSUPPORTED_HINT = /([가-힣]{2,6}(?:동|역|공원|시장|거리))/g
const HERE_WORDS = /지금|여기서|여기|근처|주변|가까운/
const EXPLORE_WORDS = /추천|핫플|어디|한적|덜 ?붐/
const WHEN_WORDS = /언제|몇 ?시/
const UNSUPPORTED_TIME = /내일|모레|다음\s?주|주말|\d+\s*분|반부터|시\s*반|오전|새벽/

const norm = (n: number, pm: boolean) => (pm && n < 12 ? n + 12 : n >= 1 && n < 12 ? n + 12 : n)

export function parseRules(input: string): Interpretation {
  const out: Interpretation = { via: 'rules', places: [], start: null, end: null, stayHours: null, timeGiven: false, activities: [], intent: 'explore', notices: [] }
  let t = input.slice(0, MAX_INPUT).trim()
  if (!t) return out
  for (const [re, to, note] of TYPO) if (re.test(t)) { t = t.replace(re, to); out.notices.push(note) }
  if (UNSUPPORTED_TIME.test(t)) return { ...out, error: '오늘 남은 시간의 정각만 비교해요. 아래에서 시간을 직접 골라 주세요.' }
  if (/:\s*(?!00)\d{2}/.test(t)) return { ...out, error: '정각 단위로만 비교해요. 아래에서 시간을 골라 주세요.' }

  // 시간
  const range = t.match(/(오후|저녁)?\s*(\d{1,2})\s*(?:시|:00)?\s*(?:부터|[~～\-–])\s*(오후|저녁)?\s*(\d{1,2})\s*(?:시|:00)?(?:까지)?/)
  const single = t.match(/(오후|저녁)?\s*(\d{1,2})\s*(?:시(?!간)|:00)/)
  const stay = t.match(/(\d+)\s*시간/)
  const ambiguousHours: number[] = []
  const read = (raw: string, pm: string | undefined) => {
    const n = Number(raw)
    if (!pm && n >= 1 && n < 12) ambiguousHours.push(n)
    return norm(n, !!pm)
  }
  if (range) {
    out.start = read(range[2], range[1]); out.end = read(range[4], range[3] ?? range[1]); out.timeGiven = true
    t = t.replace(range[0], ' '.repeat(range[0].length))
  } else if (single) {
    out.start = read(single[2], single[1]); out.end = out.start + (stay ? Number(stay[1]) : 2); out.timeGiven = true
    t = t.replace(single[0], ' '.repeat(single[0].length))
  }
  if (stay) { out.stayHours = Number(stay[1]); t = t.replace(stay[0], ' '.repeat(stay[0].length)) }
  if (out.start !== null && out.end !== null) {
    if (out.start >= out.end || out.end > 24 || out.start < 0) return { ...out, error: '도착과 떠날 시각을 순서대로 골라 주세요.' }
    for (const h of new Set(ambiguousHours)) out.notices.push(`‘${h}시’는 오후 ${h}시로 읽었어요. 아래에서 바꿀 수 있어요.`)
  }

  // 장소: 확인이 필요한 표현 → 공식 이름·별칭 → 미지원 지명
  // 입력 순서를 지키려고 찾은 말은 같은 길이의 공백으로 지운다
  const found: { at: number; m: PlaceMention }[] = []
  const blank = (s: string) => ' '.repeat(s.length)
  const confirm = (key: keyof typeof AMBIGUOUS) => {
    const a = AMBIGUOUS[key]
    a.pattern.lastIndex = 0
    const m = a.pattern.exec(t)
    if (!m) return
    found.push({ at: m.index, m: { raw: key, status: 'confirm', options: a.options, note: a.note } })
    t = t.replace(a.pattern, blank)
  }
  confirm('종로3가')
  for (const [term, code] of TERMS) {
    const at = t.indexOf(term)
    if (at < 0) continue
    if (!found.some(f => f.m.code === code)) found.push({ at, m: { raw: term, status: 'ok', code } })
    t = t.split(term).join(blank(term))
  }
  confirm('광화문')
  for (const [term, a] of Object.entries(AMBIGUOUS_TERMS)) {
    const at = t.indexOf(term)
    if (at < 0) continue
    found.push({ at, m: { raw: term, status: 'confirm', options: a.options, note: a.note } })
    t = t.split(term).join(blank(term))
  }
  for (const m of t.matchAll(UNSUPPORTED_HINT)) {
    const raw = m[1]
    if (TAGS.some(tag => raw.includes(tag))) continue
    found.push({ at: m.index ?? 0, m: { raw, status: 'unsupported', note: `${jo(raw, '은', '는')} 서울시 제공 구역이 아니에요.` } })
  }
  out.places = found.sort((a, b) => a.at - b.at).map(f => f.m)

  // 활동
  for (const tag of TAGS) if (input.includes(tag)) out.activities.push(tag)
  if (/일몰|해질|석양/.test(input) && !out.activities.includes('노을')) out.activities.push('노을')

  const known = out.places.filter(p => p.status !== 'unsupported')
  if (known.length > MAX_PLACES) return { ...out, error: '지정한 장소는 한 번에 세 곳까지 비교할 수 있어요.' }
  const unsupported = out.places.filter(p => p.status === 'unsupported')
  for (const u of unsupported) out.notices.push(u.note!.replace('아니에요.', '아니라 비교에서 뺐어요.'))

  if (!known.length && HERE_WORDS.test(input)) out.intent = 'fromHere'
  else if (known.length >= 2) out.intent = 'compare'
  else if (known.length === 1) out.intent = 'whenToGo'
  else if (unsupported.length) return { ...out, error: unsupported.map(u => u.note).join(' ') }
  else if (!out.activities.length && !EXPLORE_WORDS.test(input)) return { ...out, error: '비교할 장소를 찾지 못했어요. 예시 문구를 누르거나 활동을 골라 보세요.' }
  if (out.intent === 'explore') out.notices.push('특정 장소를 지정하지 않은 검색으로 처리했어요.')
  if (out.intent === 'compare' && WHEN_WORDS.test(input)) out.notices.push('여러 곳을 같은 시간에 비교해요.')
  return out
}

export const placeName = (code: string) => byCode(code)?.name ?? code
