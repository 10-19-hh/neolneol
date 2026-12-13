import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MODEL, DEFAULT_REGION, Interpreter, MAX_OUTPUT_TOKENS, TOOL_NAME, buildRequest, readOutput,
  type ConverseResult, type ModelClient, type ModelOutput,
} from './interpret'

const OUT: ModelOutput = { places: [{ raw: '서울숲', corrected: null }, { raw: '뚝섬', corrected: null }], start: 16, end: 19, stayHours: null, day: 'today', activities: [], intent: 'compare', ambiguities: [] }
const NOW = Date.parse('2026-12-13T07:10:00Z') // 16:10 KST

/** Converse 응답 모양(Haiku 4.5, 도구 강제 호출) */
const toolReply = (input: unknown, stopReason = 'tool_use'): ConverseResult => ({
  stopReason,
  output: { message: { content: [{ toolUse: { name: TOOL_NAME, input } }] } },
  usage: { inputTokens: 900, outputTokens: 80 },
  metrics: { latencyMs: 700 },
})

function counting(impl?: () => Promise<ConverseResult>) {
  const calls: any[] = []
  const client: ModelClient = { converse: async (input, opts) => { calls.push({ input, opts }); return impl ? impl() : toolReply(OUT) } }
  return { client, calls }
}

describe('Bedrock 설정', () => {
  it('기본은 us-east-1 + Haiku 4.5 미국 교차 리전 프로필', () => {
    const prev = { m: process.env.BEDROCK_MODEL_ID, r: process.env.AWS_REGION }
    delete process.env.BEDROCK_MODEL_ID; delete process.env.AWS_REGION
    try {
      const it = new Interpreter()
      expect(it.model).toBe('us.anthropic.claude-haiku-4-5-20251001-v1:0')
      expect(it.model).toBe(DEFAULT_MODEL)
      expect(it.region).toBe('us-east-1')
      expect(it.region).toBe(DEFAULT_REGION)
    } finally {
      if (prev.m !== undefined) process.env.BEDROCK_MODEL_ID = prev.m
      if (prev.r !== undefined) process.env.AWS_REGION = prev.r
    }
  })
  it('환경 변수로 모델·리전·시간 제한·상한을 바꾼다', () => {
    const keys = ['BEDROCK_MODEL_ID', 'AWS_REGION', 'BEDROCK_TIMEOUT_MS', 'BEDROCK_DAILY_LIMIT'] as const
    const prev = Object.fromEntries(keys.map(k => [k, process.env[k]]))
    Object.assign(process.env, { BEDROCK_MODEL_ID: 'm-x', AWS_REGION: 'us-west-2', BEDROCK_TIMEOUT_MS: '4500', BEDROCK_DAILY_LIMIT: '7' })
    try {
      const it = new Interpreter()
      expect([it.model, it.region, it.timeoutMs, it.dailyLimit]).toEqual(['m-x', 'us-west-2', 4500, 7])
    } finally {
      for (const k of keys) prev[k] === undefined ? delete process.env[k] : (process.env[k] = prev[k])
    }
  })
})

describe('Converse 요청 형식 (Haiku 4.5 호환)', () => {
  const req = buildRequest(DEFAULT_MODEL, '서울숲 뚝섬 4시', NOW)
  it('도구 하나를 강제로 부르고, 사용자 문장 하나만 보낸다', () => {
    expect(req.modelId).toBe(DEFAULT_MODEL)
    expect(req.messages).toEqual([{ role: 'user', content: [{ text: '서울숲 뚝섬 4시' }] }])
    expect(req.toolConfig?.toolChoice).toEqual({ tool: { name: TOOL_NAME } })
    expect(req.toolConfig?.tools).toHaveLength(1)
    expect(req.inferenceConfig).toEqual({ maxTokens: MAX_OUTPUT_TOKENS, temperature: 0 })
    expect(req.system?.[0]).toHaveProperty('text')
    expect((req.system![0] as any).text).toContain('2026-12-13')
  })
  it('Haiku 5.5·Anthropic Messages 전용 필드를 보내지 않는다', () => {
    const body = JSON.stringify(req)
    for (const k of ['output_config', 'effort', 'thinking', 'max_tokens', 'anthropic_version', 'additionalModelRequestFields']) expect(body).not.toContain(`"${k}"`)
  })
  it('도구 입력 스키마는 해석 스키마와 같은 필드를 요구한다', () => {
    const schema = (req.toolConfig!.tools![0] as any).toolSpec.inputSchema.json
    expect(schema.$schema).toBeUndefined()
    expect(schema.type).toBe('object')
    expect(schema.required.sort()).toEqual(['activities', 'ambiguities', 'day', 'end', 'intent', 'places', 'start', 'stayHours'])
    expect(schema.properties.intent.enum).toContain('fromHere')
  })
  it('요청 날짜는 서버 시간대가 아니라 서울 날짜다', () => {
    // 2026-12-13 15:30 UTC = 미국 동부 10:30(13일), 서울 00:30(14일)
    const r = buildRequest(DEFAULT_MODEL, '서울숲', Date.parse('2026-12-13T15:30:00Z'))
    expect((r.system![0] as any).text).toContain('2026-12-14')
  })
})

describe('Converse 응답 처리', () => {
  it('정상 도구 응답', () => {
    expect(readOutput(toolReply(OUT))).toEqual({ ok: true, value: OUT })
    expect(readOutput(toolReply(OUT, 'end_turn')).ok).toBe(true)
  })
  it('잘림(max_tokens)은 내용이 있어도 쓰지 않는다', () => {
    expect(readOutput(toolReply(OUT, 'max_tokens'))).toEqual({ ok: false, reason: 'max_tokens' })
  })
  it('가드레일·필터 종료는 쓰지 않는다', () => {
    expect(readOutput(toolReply(OUT, 'guardrail_intervened'))).toEqual({ ok: false, reason: 'stop_guardrail_intervened' })
    expect(readOutput(toolReply(OUT, 'content_filtered')).ok).toBe(false)
  })
  it('도구 호출이 없거나 다른 도구면 쓰지 않는다', () => {
    expect(readOutput({ stopReason: 'end_turn', output: { message: { content: [{ text: '{"places":[]}' }] } } })).toEqual({ ok: false, reason: 'no_tool_use' })
    expect(readOutput({ stopReason: 'tool_use', output: { message: { content: [{ toolUse: { name: 'other', input: OUT } }] } } }).ok).toBe(false)
    expect(readOutput({}).ok).toBe(false)
  })
  it('형식이 틀린 입력(문자열 시각, 없는 태그, 빠진 필드)은 쓰지 않는다', () => {
    for (const bad of [{ ...OUT, start: '16' }, { ...OUT, activities: ['쇼핑'] }, { ...OUT, day: undefined }, null, 'text']) {
      const r = readOutput(toolReply(bad))
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.reason.startsWith('invalid_output')).toBe(true)
    }
  })
})

describe('Interpreter', () => {
  it('모델 ID와 시간 제한을 넘기고 결과를 서버 규칙으로 다시 검사한다', async () => {
    const { client, calls } = counting()
    const it = new Interpreter({ client, modelId: 'm-1', timeoutMs: 1234 })
    const r = await it.interpret('서울숲 뚝섬 4시부터 7시', NOW)
    expect(r.via).toBe('model')
    expect(r.places.map(p => p.code)).toEqual(['POI101', 'POI093'])
    expect(calls[0].input.modelId).toBe('m-1')
    expect(calls[0].opts).toEqual({ timeoutMs: 1234 })
    expect(it.lastMeta).toEqual({ stopReason: 'tool_use', inputTokens: 900, outputTokens: 80, latencyMs: 700 })
  })

  it('잘림·형식 오류·시간 초과면 규칙 해석으로 대체하고 원인을 남긴다', async () => {
    const cases: [() => Promise<ConverseResult>, string][] = [
      [async () => toolReply(OUT, 'max_tokens'), 'max_tokens'],
      [async () => toolReply({ ...OUT, start: 'x' }), 'invalid_output'],
      [async () => ({ stopReason: 'end_turn', output: { message: { content: [{ text: '모르겠어요' }] } } }), 'no_tool_use'],
      [async () => { throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }) }, 'AbortError'],
    ]
    for (const [impl, reason] of cases) {
      const it = new Interpreter({ client: counting(impl).client })
      const r = await it.interpret('성수 vs 홍대 17~19시', NOW)
      expect(r.via).toBe('rules')
      expect(r.places.map(p => p.code)).toEqual(['POI068', 'POI007'])
      expect(it.status).toBe('fail')
      expect(it.lastError).toContain(reason)
    }
  })

  it('하루 상한을 넘으면 규칙 해석으로 바꾸고, 서울 자정에 다시 연다(서버 시간대 무관)', async () => {
    const { client, calls } = counting()
    const it = new Interpreter({ client, dailyLimit: 2 })
    // 2026-12-13 23:59:59 KST = 14:59:59 UTC = 09:59:59 미국 동부(같은 날)
    const beforeMidnight = Date.parse('2026-12-13T14:59:59Z')
    const atMidnight = Date.parse('2026-12-13T15:00:00Z') // 2026-12-14 00:00 KST, 미국 동부는 아직 13일
    expect((await it.interpret('서울숲 뚝섬', beforeMidnight - 3600_000)).via).toBe('model')
    expect((await it.interpret('서울숲 뚝섬', beforeMidnight)).via).toBe('model')
    expect((await it.interpret('서울숲 뚝섬', beforeMidnight)).via).toBe('rules')
    expect(it.status).toBe('capped')
    expect(calls.length).toBe(2)
    expect((await it.interpret('서울숲 뚝섬', atMidnight)).via).toBe('model')
    expect(it.status).toBe('ok')
    expect(calls.length).toBe(3)
  })

  it('미국 동부 자정(서울 14시)에는 상한이 풀리지 않는다', async () => {
    const { client, calls } = counting()
    const it = new Interpreter({ client, dailyLimit: 1 })
    await it.interpret('서울숲 뚝섬', Date.parse('2026-12-14T04:59:00Z')) // 13:59 KST, 미국 동부 13일 23:59
    expect((await it.interpret('서울숲 뚝섬', Date.parse('2026-12-14T05:01:00Z'))).via).toBe('rules') // 미국 동부 14일 00:01, 서울은 같은 14일
    expect(calls.length).toBe(1)
  })

  it('오류 원인은 남기되 사용자 입력은 담지 않는다', async () => {
    const { client } = counting(async () => { throw Object.assign(new Error('User is not authorized to perform: bedrock:InvokeModel'), { name: 'AccessDeniedException', $metadata: { httpStatusCode: 403 } }) })
    const it = new Interpreter({ client })
    const r = await it.interpret('비밀 장소 성수 4시', NOW)
    expect(r.via).toBe('rules')
    expect(it.lastError).toBe('AccessDeniedException 403 User is not authorized to perform: bedrock:InvokeModel')
    expect(it.lastError).not.toContain('비밀')
  })

  it('빈 입력은 호출하지 않는다', async () => {
    const { client, calls } = counting()
    await new Interpreter({ client }).interpret('   ', NOW)
    expect(calls.length).toBe(0)
  })
})
