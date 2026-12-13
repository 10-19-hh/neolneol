import * as z from 'zod/v4'
import { BedrockRuntimeClient, ConverseCommand, type ConverseCommandInput } from '@aws-sdk/client-bedrock-runtime'
import { MAX_INPUT, MAX_PLACES, TAGS, hasBatchim, jo, joRo, kstNow, parseRules, type Interpretation, type PlaceMention, type Tag } from '@neolneol/shared'
import { log } from './log'

/**
 * Bedrock Runtime Converse API + Claude Haiku 4.5 (미국 교차 리전 추론 프로필).
 * 교육 계정 정책으로 리전은 us-east-1 고정. 인증은 EC2 인스턴스 역할(기본 자격 증명 체인)만 쓴다.
 * Haiku 4.5에는 effort·output_config(구조화 출력)를 보내지 않는다. 대신 도구 하나를 강제로 부르게 해
 * 도구 입력(JSON)을 받고, 같은 zod 스키마로 다시 검사한다.
 */
export const DEFAULT_MODEL = 'us.anthropic.claude-haiku-4-5-20251001-v1:0'
export const DEFAULT_REGION = 'us-east-1'
export const MODEL_TIMEOUT_MS = 3_000
/** 하루(서울 날짜 기준) 모델 호출 상한. 넘으면 규칙 해석만 쓴다(비용 완화 장치, 절대 상한은 아님) */
export const DAILY_LIMIT = 1_000
export const MAX_OUTPUT_TOKENS = 512
export const TOOL_NAME = 'record_interpretation'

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

/** 도구 입력 스키마(JSON Schema). $schema 표기는 뺀다 */
export const TOOL_INPUT_SCHEMA = (() => {
  const { $schema: _drop, ...rest } = z.toJSONSchema(InterpretSchema) as Record<string, unknown>
  return rest
})()

/** Converse 응답 중 여기서 쓰는 부분 */
export interface ConverseResult {
  stopReason?: string
  output?: { message?: { content?: Array<{ text?: string; toolUse?: { name?: string; input?: unknown } }> } }
  usage?: { inputTokens?: number; outputTokens?: number }
  metrics?: { latencyMs?: number }
}
export interface ModelClient {
  converse: (input: ConverseCommandInput, opts: { timeoutMs: number }) => Promise<ConverseResult>
}

/** 기본 클라이언트: SDK 재시도 없음, 시간 제한을 넘기면 요청을 끊는다 */
export function bedrockClient(region: string): ModelClient {
  const client = new BedrockRuntimeClient({ region, maxAttempts: 1 })
  return {
    async converse(input, { timeoutMs }) {
      const ac = new AbortController()
      const timer = setTimeout(() => ac.abort(), timeoutMs)
      try {
        return (await client.send(new ConverseCommand(input), { abortSignal: ac.signal })) as ConverseResult
      } finally {
        clearTimeout(timer)
      }
    },
  }
}

function systemPrompt(today: string) {
  return [
    '너는 서울 나들이 검색 문장을 JSON으로 바꾸는 해석기다. 결과는 반드시 ' + TOOL_NAME + ' 도구로만 낸다.',
    `오늘은 서울 기준 ${today}이다. 모든 시각은 서울 시각 정각(0~24)으로 쓴다.`,
    '오후·저녁 맥락의 1~11시는 13~23시로 바꾼다. 오전인지 오후인지 불분명하면 ambiguities에 적는다.',
    '"16~19시"는 16시 도착, 19시 귀가다. 머무는 시간만 있으면 stayHours에 쓴다. 시간이 없으면 null.',
    `activities는 ${TAGS.join('·')} 중에서만 고른다. 일몰은 노을이다.`,
    'places에는 사용자가 쓴 지명 원문을 그대로 넣고, 오타가 분명하면 corrected에 고친 말을 넣는다. 지명을 다른 지역으로 바꾸지 않는다.',
    'intent: 장소 2곳 이상 compare, 1곳 whenToGo, 지금·여기서·근처처럼 출발지 기준이면 fromHere, 그 밖은 explore.',
  ].join('\n')
}

/** Converse 요청 본문. 사용자 입력은 150자로 자른 문장 하나뿐이다 */
export function buildRequest(model: string, input: string, nowMs: number): ConverseCommandInput {
  return {
    modelId: model,
    system: [{ text: systemPrompt(kstNow(nowMs).date) }],
    messages: [{ role: 'user', content: [{ text: input }] }],
    inferenceConfig: { maxTokens: MAX_OUTPUT_TOKENS, temperature: 0 },
    toolConfig: {
      tools: [{ toolSpec: { name: TOOL_NAME, description: '검색 문장에서 뽑은 지명·시간·활동·의도', inputSchema: { json: TOOL_INPUT_SCHEMA as any } } }],
      toolChoice: { tool: { name: TOOL_NAME } },
    },
  }
}

/** 응답에서 도구 입력을 꺼내 검사한다. 쓸 수 없으면 원인을 돌려준다 */
export function readOutput(res: ConverseResult): { ok: true; value: ModelOutput } | { ok: false; reason: string } {
  if (res.stopReason === 'max_tokens') return { ok: false, reason: 'max_tokens' }
  if (res.stopReason && res.stopReason !== 'tool_use' && res.stopReason !== 'end_turn') return { ok: false, reason: `stop_${res.stopReason}` }
  const block = res.output?.message?.content?.find(c => c.toolUse?.name === TOOL_NAME)
  if (!block?.toolUse) return { ok: false, reason: 'no_tool_use' }
  const parsed = InterpretSchema.safeParse(block.toolUse.input)
  if (!parsed.success) {
    const where = parsed.error.issues.slice(0, 3).map(i => i.path.join('.') || '(root)').join(',')
    return { ok: false, reason: `invalid_output ${where}` }
  }
  return { ok: true, value: parsed.data }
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

export interface InterpreterOptions {
  modelId?: string
  region?: string
  client?: ModelClient
  disabled?: boolean
  timeoutMs?: number
  dailyLimit?: number
}

const envInt = (v: string | undefined, d: number) => (v && /^\d+$/.test(v) ? Number(v) : d)

export interface CallMeta { stopReason?: string; inputTokens?: number; outputTokens?: number; latencyMs?: number }

export class Interpreter {
  private client: ModelClient | null = null
  status: 'untested' | 'ok' | 'fail' | 'capped' = 'untested'
  private day = ''
  private calls = 0
  readonly model: string
  readonly region: string
  readonly timeoutMs: number
  readonly dailyLimit: number
  /** 마지막 실패 원인(프로브·진단용). 사용자 입력은 담지 않는다 */
  lastError: string | null = null
  /** 마지막 응답의 종료 사유·토큰 수(프로브용) */
  lastMeta: CallMeta | null = null

  constructor(private opts: InterpreterOptions = {}) {
    this.client = opts.client ?? null
    this.model = opts.modelId || process.env.BEDROCK_MODEL_ID || DEFAULT_MODEL
    this.region = opts.region || process.env.AWS_REGION || DEFAULT_REGION
    this.timeoutMs = opts.timeoutMs ?? envInt(process.env.BEDROCK_TIMEOUT_MS, MODEL_TIMEOUT_MS)
    this.dailyLimit = opts.dailyLimit ?? envInt(process.env.BEDROCK_DAILY_LIMIT, DAILY_LIMIT)
  }

  private getClient(): ModelClient | null {
    if (this.opts.disabled) return null
    if (!this.client) {
      try {
        this.client = bedrockClient(this.region)
      } catch (e) {
        log.warn('bedrock.init_failed', { error: String((e as Error)?.name ?? e) })
        this.opts.disabled = true
        return null
      }
    }
    return this.client
  }

  /** 오늘(서울 날짜) 호출 수를 세고, 상한을 넘었으면 false. 서버 시간대와 무관하다 */
  private take(nowMs: number): boolean {
    const d = kstNow(nowMs).date
    if (d !== this.day) { this.day = d; this.calls = 0; if (this.status === 'capped') this.status = 'untested' }
    if (this.calls >= this.dailyLimit) return false
    this.calls++
    return true
  }

  /** 모델 해석 → 실패·지연·잘림·형식 오류·상한 초과면 규칙 해석. 원문은 저장하거나 로그에 남기지 않는다. */
  async interpret(text: string, nowMs = Date.now()): Promise<Interpretation> {
    const input = text.slice(0, MAX_INPUT).trim()
    if (!input) return parseRules('')
    const client = this.getClient()
    if (!client) return parseRules(input)
    if (!this.take(nowMs)) {
      if (this.status !== 'capped') log.warn('bedrock.daily_limit', { limit: this.dailyLimit })
      this.status = 'capped'
      return parseRules(input)
    }
    const started = Date.now()
    try {
      const res = await client.converse(buildRequest(this.model, input, nowMs), { timeoutMs: this.timeoutMs })
      this.lastMeta = { stopReason: res.stopReason, inputTokens: res.usage?.inputTokens, outputTokens: res.usage?.outputTokens, latencyMs: res.metrics?.latencyMs }
      const out = readOutput(res)
      if (!out.ok) {
        this.status = 'fail'
        this.lastError = out.reason
        log.warn('bedrock.fallback', { reason: out.reason, ...this.lastMeta, ms: Date.now() - started })
        return parseRules(input)
      }
      this.status = 'ok'
      this.lastError = null
      log.info('bedrock.ok', { ...this.lastMeta, ms: Date.now() - started })
      return fromModel(out.value)
    } catch (e) {
      this.status = 'fail'
      const err = e as { name?: string; message?: string; $metadata?: { httpStatusCode?: number } }
      const status = err?.$metadata?.httpStatusCode
      // AWS 오류 문구(권한·모델·리전)는 원인 파악에 필요하다. 사용자 입력은 들어가지 않는다
      this.lastError = [err?.name ?? 'error', status, String(err?.message ?? '').slice(0, 300)].filter(Boolean).join(' ')
      log.warn('bedrock.fallback', { reason: err?.name ?? 'error', status, detail: String(err?.message ?? '').slice(0, 300), ms: Date.now() - started })
      return parseRules(input)
    }
  }
}
