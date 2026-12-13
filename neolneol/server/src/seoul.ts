import { levelOf, parseKst, type Level } from '@neolneol/shared'
import { log, mask } from './log'

export const MAX_AGE_MIN = 60
export const TTL_MS = 10 * 60_000
export const FAIL_TTL_MS = 60_000
export const TIMEOUT_MS = 5_000
export const REFRESH_GAP_MS = 300

/** 응답에서 쓰는 필드만 */
export interface SeoulRow {
  AREA_CD?: string
  AREA_NM?: string
  AREA_CONGEST_LVL?: string
  PPLTN_TIME?: string
  REPLACE_YN?: string
  FCST_YN?: string
  FCST_PPLTN?: { FCST_TIME?: string; FCST_CONGEST_LVL?: string }[]
}

export interface SeoulPoint { ms: number; level: Level }
export type SeoulResult =
  | { ok: true; code: string; sourceTime: string; fetchedAt: string; points: SeoulPoint[] }
  | { ok: false; code: string; reason: string; fetchedAt: string }

/** 서울시 응답 한 건을 검증한다. 하나라도 걸리면 그 장소는 비교에서 뺀다. */
export function validateRow(row: SeoulRow | undefined, code: string, nowMs: number): { ok: true; sourceTime: string; points: SeoulPoint[] } | { ok: false; reason: string } {
  if (!row) return { ok: false, reason: '응답을 읽지 못했어요' }
  if (row.AREA_CD !== code) return { ok: false, reason: '응답 구역이 요청과 달라요' }
  if (row.REPLACE_YN !== 'N') return { ok: false, reason: '대체값이라 쓰지 않아요' }
  if (row.FCST_YN !== 'Y' || !Array.isArray(row.FCST_PPLTN) || !row.FCST_PPLTN.length) return { ok: false, reason: '전망을 제공하지 않아요' }
  const basis = parseKst(row.PPLTN_TIME ?? '')
  if (Number.isNaN(basis)) return { ok: false, reason: '기준 시각을 읽지 못했어요' }
  const age = nowMs - basis
  if (age >= MAX_AGE_MIN * 60_000 || age < -5 * 60_000) return { ok: false, reason: `기준 시각이 ${MAX_AGE_MIN}분 넘게 지났어요` }
  const points: SeoulPoint[] = []
  for (const p of row.FCST_PPLTN) {
    const ms = parseKst(p.FCST_TIME ?? ''), level = levelOf(p.FCST_CONGEST_LVL ?? '')
    if (Number.isNaN(ms)) return { ok: false, reason: '전망 시각을 읽지 못했어요' }
    if (level === null) return { ok: false, reason: '알 수 없는 등급이 있어요' }
    if (ms % 3600_000 !== 0) continue
    if (!points.some(x => x.ms === ms)) points.push({ ms, level })
  }
  return { ok: true, sourceTime: row.PPLTN_TIME!, points }
}

export interface SeoulClientOptions {
  key: string | undefined
  fetchImpl?: typeof fetch
  now?: () => number
}

export type SeoulApiErrorKind = 'auth' | 'quota' | 'no_data' | 'server' | 'request'
/**
 * 서울시 API 자체 결과 코드(INFO-000 정상). XML `<CODE>INFO-100</CODE>` 와 JSON `"RESULT.CODE"` / `"CODE"` 둘 다 읽는다.
 * 정상(INFO-000)이거나 코드가 없으면 null. 메시지 원문은 돌려주지 않는다(로그에 남기지 않기 위해).
 */
export function seoulApiError(text: string): { code: string; kind: SeoulApiErrorKind; reason: string } | null {
  const m = /<CODE>\s*((?:INFO|ERROR)-\d{3})\s*<\/CODE>/.exec(text) ?? /"(?:RESULT\.)?CODE"\s*:\s*"((?:INFO|ERROR)-\d{3})"/.exec(text)
  if (!m || m[1] === 'INFO-000') return null
  const code = m[1]
  if (code === 'INFO-100') return { code, kind: 'auth', reason: '서울시 인증키 오류(INFO-100)' }
  if (code === 'INFO-200') return { code, kind: 'no_data', reason: '서울시에 해당 데이터가 없어요(INFO-200)' }
  if (code === 'ERROR-337') return { code, kind: 'quota', reason: '서울시 호출 한도를 넘었어요(ERROR-337)' }
  if (/^ERROR-[56]\d\d$/.test(code)) return { code, kind: 'server', reason: `서울시 서버 오류(${code})` }
  return { code, kind: 'request', reason: `서울시 요청 오류(${code})` }
}

export class SeoulClient {
  private cache = new Map<string, { at: number; result: SeoulResult }>()
  private inflight = new Map<string, Promise<SeoulResult>>()
  private timer: NodeJS.Timeout | null = null
  private fetchImpl: typeof fetch
  private now: () => number
  lastOk: number | null = null
  constructor(private opts: SeoulClientOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch
    this.now = opts.now ?? Date.now
  }
  get enabled() { return !!this.opts.key?.trim() }
  get size() { return this.cache.size }

  /** 캐시에 있는 결과만 (조회하지 않음) */
  peek(code: string): SeoulResult | undefined {
    const c = this.cache.get(code)
    if (!c) return undefined
    const ttl = c.result.ok ? TTL_MS : FAIL_TTL_MS
    return this.now() - c.at < ttl ? c.result : undefined
  }

  /** 10분 캐시, 같은 장소 동시 요청은 하나로 합친다 */
  get(code: string): Promise<SeoulResult> {
    const hit = this.peek(code)
    if (hit) return Promise.resolve(hit)
    const pending = this.inflight.get(code)
    if (pending) return pending
    const p = this.fetchOne(code).then(result => {
      this.cache.set(code, { at: this.now(), result })
      return result
    }).finally(() => this.inflight.delete(code))
    this.inflight.set(code, p)
    return p
  }

  private async fetchOne(code: string): Promise<SeoulResult> {
    const fetchedAt = new Date(this.now()).toISOString()
    if (!this.enabled) return { ok: false, code, reason: '실시간 연동이 꺼져 있어요', fetchedAt }
    const url = `http://openapi.seoul.go.kr:8088/${encodeURIComponent(this.opts.key!.trim())}/json/citydata_ppltn/1/5/${code}`
    try {
      const res = await this.fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' })
      // 서울시 API는 인증키 오류 등을 HTTP 200 + XML(또는 JSON RESULT)로 돌려준다. HTTP 상태와 API 결과를 따로 본다
      const text = await res.text()
      const apiErr = seoulApiError(text)
      if (apiErr) {
        log.warn('seoul.api_error', { code, apiCode: apiErr.code, kind: apiErr.kind, http: res.status })
        return { ok: false, code, reason: apiErr.reason, fetchedAt }
      }
      if (!res.ok) {
        log.warn('seoul.http_error', { code, http: res.status })
        return { ok: false, code, reason: '서울시 응답 오류', fetchedAt }
      }
      let body: Record<string, unknown>
      try {
        body = JSON.parse(text) as Record<string, unknown>
      } catch {
        log.warn('seoul.bad_body', { code, http: res.status, contentType: (res.headers.get('content-type') ?? '').split(';')[0] })
        return { ok: false, code, reason: '서울시 응답 형식을 읽지 못했어요', fetchedAt }
      }
      const raw = (body['SeoulRtd.citydata_ppltn'] as SeoulRow[] | undefined)?.[0]
      const row: SeoulRow | undefined = raw && {
        AREA_CD: raw.AREA_CD, AREA_NM: raw.AREA_NM, AREA_CONGEST_LVL: raw.AREA_CONGEST_LVL, PPLTN_TIME: raw.PPLTN_TIME,
        REPLACE_YN: raw.REPLACE_YN, FCST_YN: raw.FCST_YN,
        FCST_PPLTN: raw.FCST_PPLTN?.map(p => ({ FCST_TIME: p.FCST_TIME, FCST_CONGEST_LVL: p.FCST_CONGEST_LVL })),
      }
      const v = validateRow(row, code, this.now())
      if (!v.ok) { log.warn('seoul.invalid', { code, reason: v.reason }); return { ok: false, code, reason: v.reason, fetchedAt } }
      this.lastOk = this.now()
      return { ok: true, code, sourceTime: v.sourceTime, fetchedAt, points: v.points }
    } catch (e) {
      const timeout = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')
      log.warn('seoul.fetch_failed', { code, error: mask(String((e as Error)?.name ?? e)) })
      return { ok: false, code, reason: timeout ? '확인 불가 · 응답 지연' : '서울시에 연결하지 못했어요', fetchedAt }
    }
  }

  /** 대표 장소를 300ms 간격으로 차례로 갱신한다 */
  async refresh(codes: string[]) {
    for (const code of codes) {
      this.cache.delete(code)
      await this.get(code)
      await new Promise(r => setTimeout(r, REFRESH_GAP_MS))
    }
  }

  start(codes: string[]) {
    if (!this.enabled || this.timer) return
    const run = () => this.refresh(codes).catch(e => log.error('seoul.refresh_failed', { error: mask(String(e)) }))
    void run()
    this.timer = setInterval(run, TTL_MS)
    this.timer.unref()
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null }
}
