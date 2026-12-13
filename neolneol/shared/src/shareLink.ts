import { z } from 'zod'
import { MODES, TAGS, type Mode, type Tag } from './types'
import { isCode } from './places'

export interface ShareState {
  mode: Mode
  codes: string[]
  start: number
  end: number
  shift: boolean
  tags: Tag[]
  pick?: { code: string; start: number }
  /** 보낸 시점의 전망 기준 시각 YYYYMMDDHHmm */
  src?: string
}

const hour = z.coerce.number().int().min(0).max(47)
const QuerySchema = z
  .object({
    m: z.enum(MODES as [Mode, ...Mode[]]),
    p: z.string().transform(s => s.split(',').filter(Boolean)).pipe(z.array(z.string().refine(isCode)).min(1).max(3)),
    s: hour,
    e: hour,
    sh: z.enum(['0', '1']).optional().default('0'),
    t: z.string().optional().default('').transform(s => s.split(',').filter(Boolean)).pipe(z.array(z.enum(TAGS))),
    pick: z.string().regex(/^POI\d{3}-\d{1,2}$/).optional(),
    src: z.string().regex(/^\d{12}$/).optional(),
  })
  .strict()
  .refine(v => v.s < v.e && v.e - v.s <= 12, '시간 범위')
  .refine(v => new Set(v.p).size === v.p.length, '중복 장소')

export function encodeShare(s: ShareState): string {
  const q = new URLSearchParams({ m: s.mode, p: s.codes.join(','), s: String(s.start), e: String(s.end) })
  if (s.shift) q.set('sh', '1')
  if (s.tags.length) q.set('t', s.tags.join(','))
  if (s.pick) q.set('pick', `${s.pick.code}-${s.pick.start}`)
  if (s.src) q.set('src', s.src)
  return q.toString()
}

export function decodeShare(input: URLSearchParams | Record<string, unknown>): ShareState | null {
  const obj = input instanceof URLSearchParams ? Object.fromEntries(input) : input
  const r = QuerySchema.safeParse(obj)
  if (!r.success) return null
  const v = r.data
  let pick: ShareState['pick']
  if (v.pick) {
    const [code, h] = v.pick.split('-')
    pick = { code, start: Number(h) }
    if (!v.p.includes(code)) return null
  }
  return { mode: v.m, codes: v.p, start: v.s, end: v.e, shift: v.sh === '1', tags: v.t as Tag[], pick, src: v.src }
}
