import * as z from 'zod/v4'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { AnthropicBedrockMantle } from '@anthropic-ai/bedrock-sdk'
import { MAX_INPUT, MAX_PLACES, TAGS, hasBatchim, jo, joRo, kstNow, parseRules, type Interpretation, type PlaceMention, type Tag } from '@neolneol/shared'
import { log } from './log'

export const MODEL_TIMEOUT_MS = 3_000

/** 모델은 원문 지명·시간·활동만 뽑는다. 장소 코드와 혼잡도는 정하지 않는다. */
export const InterpretSchema = z.object({
  places: z.array(z.object({ raw: z.string(), corrected: z.string().nullable() })),
  start: z.number().int().nullable(),
  end: z.number().int().nullable(),
  stayHours: z.number().int().nullable(),
  day: z.enum(['today', 'tomorrow', 'other']),
  activities: z.array(z.enum(TAGS)),
  intent: z.enum(['compare', 'whenToGo', 'explore', 'fromHere']),
  ambiguities: z.array(z.string()),
})
export type ModelOutput = z.infer<typeof InterpretSchema>

export interface ModelClient {
  messages: { parse: (body: any, opts?: any) => Promise<{ parsed_output: ModelOutput | null; stop_reason: string | null }> }
}

function systemPrompt(today: string) {
  return [
    '너는 서울 나들이 검색 문장을 JSON으로 바꾸는 해석기다.',
    `오늘은 서울 기준 ${today}이다. 모든 시각은 서울 시각 정각(0~24)으로 쓴다.`,
    '오후·저녁 맥락의 1~11시는 13~23시로 바꾼다. 오전인지 오후인지 불분명하면 ambiguities에 적는다.',
    '"16~19시"는 16시 도착, 19시 귀가다. 머무는 시간만 있으면 stayHours에 쓴다. 시간이 없으면 null.',
    `activities는 ${TAGS.join('·')} 중에서만 고른다. 일몰은 노을이다.`,
    'places에는 사용자가 쓴 지명 원문을 그대로 넣고, 오타가 분명하면 corrected에 고친 말을 넣는다. 지명을 다른 지역으로 바꾸지 않는다.',
    'intent: 장소 2곳 이상 compare, 1곳 whenToGo, 지금·여기서·근처처럼 출발지 기준이면 fromHere, 그 밖은 explore.',
  ].join('\n')
}

/** 모델이 뽑은 지명 하나를 공식 목록과 대조한다(규칙 해석기의 대조 규칙을 그대로 쓴다) */
function resolveTerm(raw: string, corrected: string | null): { mentions: PlaceMention[]; notices: string[] } {
  const term = (corrected || raw).slice(0, 30)
  const notices = corrected && corrected !== raw
    ? [`‘${raw}’${hasBatchim(raw) ? '을' : '를'} ‘${corrected}’${joRo(corrected).slice(corrected.length)} 읽었어요.`]
    : []
  const r = parseRules(term)
  if (r.places.length) return { mentions: r.places, notices }
  return { mentions: [{ raw: term, status: 'unsupported', note: `${jo(term, '은', '는')} 서울시 제공 구역이 아니에요.` }], notices }
}

/** 모델 출력을 서버 규칙으로 다시 검사해 화면용 해석으로 바꾼다 */
export function fromModel(m: ModelOutput): Interpretation {
  const out: Interpretation = { via: 'model', places: [], start: null, end: null, stayHours: null, timeGiven: false, activities: [], intent: 'explore', notices: [] }
  if (m.day !== 'today') return { ...out, error: '오늘 남은 시간의 정각만 비교해요. 아래에서 시간을 직접 골라 주세요.' }
  for (const p of m.places.slice(0, MAX_PLACES + 2)) {
    const r = resolveTerm(p.raw, p.corrected)
    for (const mm of r.mentions) if (!out.places.some(x => x.code && x.code === mm.code)) out.places.push(mm)
    out.notices.push(...r.notices)
  }
  out.activities = [...new Set(m.activities.filter((t): t is Tag => (TAGS as readonly string[]).includes(t)))]
  const okHour = (h: number | null) => h === null || (Number.isInteger(h) && h >= 0 && h <= 24)
  if (!okHour(m.start) || !okHour(m.end)) return { ...out, error: '도착과 떠날 시각을 0~24시 사이에서 골라 주세요.' }
  if (m.start !== null) {
    out.start = m.start
    out.end = m.end ?? m.start + (m.stayHours ?? 2)
    out.timeGiven = true
    if (out.end > 24 || out.start >= out.end) return { ...out, error: '도착과 떠날 시각을 순서대로 골라 주세요.' }
  }
  if (m.stayHours !== null && m.stayHours >= 1 && m.stayHours <= 12) out.stayHours = m.stayHours
  out.notices.push(...m.ambiguities.slice(0, 3).map(a => a.slice(0, 80)))
  const known = out.places.filter(p => p.status !== 'unsupported')
  const unsupported = out.places.filter(p => p.status === 'unsupported')
  if (known.length > MAX_PLACES) return { ...out, error: '지정한 장소는 한 번에 세 곳까지 비교할 수 있어요.' }
  for (const u of unsupported) out.notices.push(u.note!.replace('아니에요.', '아니라 비교에서 뺐어요.'))
  if (known.length >= 2) out.intent = 'compare'
  else if (known.length === 1) out.intent = 'whenToGo'
  else if (unsupported.length) return { ...out, error: unsupported.map(u => u.note).join(' ') }
  else out.intent = m.intent === 'fromHere' ? 'fromHere' : 'explore'
  return out
}

export class Interpreter {
  private client: ModelClient | null = null
  status: 'untested' | 'ok' | 'fail' = 'untested'
  constructor(private opts: { modelId?: string; region?: string; client?: ModelClient; disabled?: boolean } = {}) {
    this.client = opts.client ?? null
  }
  private get model() { return this.opts.modelId || process.env.BEDROCK_MODEL_ID || 'anthropic.claude-haiku-5-5' }
  private getClient(): ModelClient | null {
    if (this.opts.disabled) return null
    if (!this.client) {
      try {
        this.client = new AnthropicBedrockMantle({ awsRegion: this.opts.region || process.env.AWS_REGION || 'ap-northeast-2' }) as unknown as ModelClient
      } catch (e) {
        log.warn('bedrock.init_failed', { error: String((e as Error)?.name ?? e) })
        this.opts.disabled = true
        return null
      }
    }
    return this.client
  }

  /** 모델 해석 → 실패·지연·거절이면 규칙 해석. 원문은 저장하거나 로그에 남기지 않는다. */
  async interpret(text: string, nowMs = Date.now()): Promise<Interpretation> {
    const input = text.slice(0, MAX_INPUT).trim()
    if (!input) return parseRules('')
    const client = this.getClient()
    if (!client) return parseRules(input)
    const started = Date.now()
    try {
      const res = await client.messages.parse({
        model: this.model,
        max_tokens: 1024,
        system: systemPrompt(kstNow(nowMs).date),
        messages: [{ role: 'user', content: input }],
        output_config: { format: zodOutputFormat(InterpretSchema), effort: 'low' },
      }, { timeout: MODEL_TIMEOUT_MS, maxRetries: 0 })
      if (res.stop_reason === 'refusal' || !res.parsed_output) {
        log.warn('bedrock.fallback', { reason: res.stop_reason === 'refusal' ? 'refusal' : 'unparsed', ms: Date.now() - started })
        return parseRules(input)
      }
      this.status = 'ok'
      log.info('bedrock.ok', { ms: Date.now() - started })
      return fromModel(res.parsed_output)
    } catch (e) {
      this.status = 'fail'
      log.warn('bedrock.fallback', { reason: String((e as Error)?.name ?? 'error'), ms: Date.now() - started })
      return parseRules(input)
    }
  }
}
