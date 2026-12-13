import { describe, expect, it, vi } from 'vitest'
import saved from '@neolneol/shared/fixtures/saved-poi009.json'
import { SeoulClient, seoulApiError, validateRow, type SeoulRow } from './seoul'
import { mask } from './log'

const NOW = Date.parse('2026-12-13T07:10:00Z') // 16:10 KST
const row = (over: Partial<SeoulRow> = {}): SeoulRow => ({
  AREA_CD: 'POI101', AREA_NM: '서울숲공원', PPLTN_TIME: '2026-12-13 16:00', REPLACE_YN: 'N', FCST_YN: 'Y',
  FCST_PPLTN: [17, 18, 19].map(h => ({ FCST_TIME: `2026-12-13 ${h}:00`, FCST_CONGEST_LVL: '보통' })),
  ...over,
})

describe('서울시 응답 검증', () => {
  it('정상 응답', () => {
    const v = validateRow(row(), 'POI101', NOW)
    expect(v.ok && v.points.length).toBe(3)
  })
  it.each([
    ['코드 불일치', row({ AREA_CD: 'POI009' }), '응답 구역이 요청과 달라요'],
    ['대체값', row({ REPLACE_YN: 'Y' }), '대체값이라 쓰지 않아요'],
    ['전망 없음', row({ FCST_YN: 'N' }), '전망을 제공하지 않아요'],
    ['빈 전망', row({ FCST_PPLTN: [] }), '전망을 제공하지 않아요'],
    ['60분 경과', row({ PPLTN_TIME: '2026-12-13 15:05' }), '기준 시각이 60분 넘게 지났어요'],
    ['모르는 등급', row({ FCST_PPLTN: [{ FCST_TIME: '2026-12-13 17:00', FCST_CONGEST_LVL: '혼잡' }] }), '알 수 없는 등급이 있어요'],
  ])('%s → 제외', (_n, r, reason) => expect(validateRow(r, 'POI101', NOW)).toEqual({ ok: false, reason }))
  it('저장된 실제 응답(광화문·덕수궁)을 당시 시각으로 통과시킨다', () => {
    const v = validateRow(saved.response, 'POI009', Date.parse(saved.fetchedAt))
    expect(v.ok).toBe(true)
  })
})

const okBody = (code: string) => ({ 'SeoulRtd.citydata_ppltn': [{ ...row({ AREA_CD: code }), EXTRA: 'x' }] })
const jsonRes = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

describe('서울시 클라이언트', () => {
  it('같은 장소 동시 요청을 합치고 10분 캐시한다', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => jsonRes(okBody(String(url).split('/').pop()!)))
    let now = NOW
    const c = new SeoulClient({ key: 'SECRETKEY123', fetchImpl: fetchImpl as unknown as typeof fetch, now: () => now })
    const [a, b] = await Promise.all([c.get('POI101'), c.get('POI101')])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(a).toBe(b)
    now += 9 * 60_000; await c.get('POI101')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    now += 2 * 60_000; await c.get('POI101')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })
  it('키가 없으면 호출하지 않는다', async () => {
    const fetchImpl = vi.fn()
    const r = await new SeoulClient({ key: '', fetchImpl: fetchImpl as unknown as typeof fetch }).get('POI101')
    expect(r.ok).toBe(false)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('타임아웃은 ‘응답 지연’으로 남긴다', async () => {
    const fetchImpl = vi.fn(async () => { const e = new Error('t'); e.name = 'TimeoutError'; throw e })
    const r = await new SeoulClient({ key: 'K12345678', fetchImpl: fetchImpl as unknown as typeof fetch, now: () => NOW }).get('POI101')
    expect(r).toMatchObject({ ok: false, reason: '확인 불가 · 응답 지연' })
  })
  it('응답에 키가 섞여도 결과에는 남지 않는다', async () => {
    const fetchImpl = vi.fn(async () => jsonRes(okBody('POI101')))
    const r = await new SeoulClient({ key: 'SECRETKEY123', fetchImpl: fetchImpl as unknown as typeof fetch, now: () => NOW }).get('POI101')
    expect(JSON.stringify(r)).not.toContain('SECRETKEY123')
    expect(JSON.stringify(r)).not.toContain('EXTRA')
  })
  it('로그 마스킹', () => {
    expect(mask('GET http://openapi.seoul.go.kr:8088/SECRETKEY123/json/citydata_ppltn/1/5/POI101')).toBe('GET http://openapi.seoul.go.kr:8088/***/json/citydata_ppltn/1/5/POI101')
  })
})

describe('서울시 API 자체 오류와 연결 오류 구분', () => {
  const KEY = 'REALKEY0123456789'
  const xml = (code: string, msg: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<RESULT>\n<CODE>${code}</CODE>\n<MESSAGE><![CDATA[${msg}]]></MESSAGE>\n</RESULT>`
  const get = async (res: () => Response | Promise<Response>) => {
    const fetchImpl = vi.fn(async () => res())
    return new SeoulClient({ key: KEY, fetchImpl: fetchImpl as unknown as typeof fetch, now: () => NOW }).get('POI101')
  }

  it('결과 코드를 읽는다(XML·JSON, 정상은 null)', () => {
    expect(seoulApiError(xml('INFO-100', '인증키가 유효하지 않습니다.'))).toMatchObject({ code: 'INFO-100', kind: 'auth' })
    expect(seoulApiError('{"RESULT":{"RESULT.CODE":"INFO-200","RESULT.MESSAGE":"해당하는 데이터가 없습니다."}}')).toMatchObject({ code: 'INFO-200', kind: 'no_data' })
    expect(seoulApiError('{"RESULT":{"CODE":"ERROR-337","MESSAGE":"x"}}')).toMatchObject({ kind: 'quota' })
    expect(seoulApiError(xml('ERROR-500', '서버 오류'))).toMatchObject({ kind: 'server' })
    expect(seoulApiError(xml('ERROR-300', '필수 값'))).toMatchObject({ kind: 'request' })
    expect(seoulApiError('{"SeoulRtd.citydata_ppltn":[],"RESULT":{"RESULT.CODE":"INFO-000","RESULT.MESSAGE":"정상 처리되었습니다."}}')).toBeNull()
    expect(seoulApiError(JSON.stringify(okBody('POI101')))).toBeNull()
  })

  it('HTTP 200 + XML INFO-100 → 인증키 오류(형식 오류나 연결 실패로 뭉개지 않는다)', async () => {
    const r = await get(() => new Response(xml('INFO-100', '인증키가 유효하지 않습니다.'), { status: 200, headers: { 'content-type': 'application/xml;charset=UTF-8' } }))
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.reason).toBe('서울시 인증키 오류(INFO-100)')
      expect(r.reason).not.toContain(KEY)
    }
  })

  it('JSON으로 온 결과 코드 오류도 구분한다', async () => {
    const r = await get(() => jsonRes({ RESULT: { 'RESULT.CODE': 'INFO-200', 'RESULT.MESSAGE': '해당하는 데이터가 없습니다.' } }))
    expect(r.ok === false && r.reason).toBe('서울시에 해당 데이터가 없어요(INFO-200)')
  })

  it('정상 결과 코드(INFO-000)가 함께 와도 데이터를 쓴다', async () => {
    const r = await get(() => jsonRes({ ...okBody('POI101'), RESULT: { 'RESULT.CODE': 'INFO-000', 'RESULT.MESSAGE': '정상 처리되었습니다.' } }))
    expect(r.ok).toBe(true)
  })

  it('JSON이 아닌 본문(HTML 등) → 형식 오류', async () => {
    const r = await get(() => new Response('<html><body>점검 중</body></html>', { status: 200, headers: { 'content-type': 'text/html' } }))
    expect(r.ok === false && r.reason).toBe('서울시 응답 형식을 읽지 못했어요')
  })

  it('HTTP 오류 상태 → 응답 오류, 네트워크 실패 → 연결 실패, 지연 → 응답 지연', async () => {
    const http = await get(() => new Response('bad gateway', { status: 502 }))
    expect(http.ok === false && http.reason).toBe('서울시 응답 오류')
    const net = await get(() => { throw new TypeError('fetch failed') })
    expect(net.ok === false && net.reason).toBe('서울시에 연결하지 못했어요')
    const slow = await get(() => { const e = new Error('t'); e.name = 'TimeoutError'; throw e })
    expect(slow.ok === false && slow.reason).toBe('확인 불가 · 응답 지연')
  })
})
