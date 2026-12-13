import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import { createApp, shareTitle } from './app'
import { DataSources } from './modes'
import { Interpreter, TOOL_NAME, type ModelClient, type ModelOutput } from './interpret'
import { SeoulClient } from './seoul'

const NOW = Date.parse('2026-12-13T07:10:00Z') // 16:10 KST
function live(levels: Record<string, number[]>) {
  const names = ['여유', '보통', '약간 붐빔', '붐빔']
  const fetchImpl = vi.fn(async (url: string | URL | Request) => {
    const code = String(url).split('/').pop()!
    const v = levels[code]
    if (!v) return new Response('{}', { status: 200 })
    return new Response(JSON.stringify({ 'SeoulRtd.citydata_ppltn': [{
      AREA_CD: code, PPLTN_TIME: '2026-12-13 16:00', REPLACE_YN: 'N', FCST_YN: 'Y',
      FCST_PPLTN: v.map((l, i) => ({ FCST_TIME: `2026-12-13 ${17 + i}:00`, FCST_CONGEST_LVL: names[l] })),
    }] }), { status: 200 })
  })
  return new SeoulClient({ key: 'TESTKEY1234', fetchImpl: fetchImpl as unknown as typeof fetch, now: () => NOW })
}
function make(opts: { seoul?: SeoulClient; client?: ModelClient } = {}) {
  const seoul = opts.seoul ?? new SeoulClient({ key: '' })
  return createApp({ data: new DataSources(seoul, () => NOW), interpreter: new Interpreter({ client: opts.client, disabled: !opts.client }), seoul })
}

describe('비교 API', () => {
  it('가상: 16~19시 광화문광장 vs 종로·청계', async () => {
    const r = await request(make()).post('/api/compare').send({ mode: 'syn', codes: ['POI006', 'POI088'], start: 16, end: 19 })
    expect(r.status).toBe(200)
    expect(r.body.rows.map((x: any) => x.code)).toEqual(['POI088', 'POI006'])
    expect(r.body.explanation.headline).toBe('16시, 광화문광장')
    expect(r.body.span).toEqual({ from: 16, to: 19 })
  })
  it('저장 전망: 한 시간 늦게 비교 → 18시', async () => {
    const r = await request(make()).post('/api/compare').send({ mode: 'saved', codes: ['POI009'], start: 17, end: 19, shift: true })
    expect(r.body.rows[0].start).toBe(18)
    expect(r.body.sourceTime).toBe('2026-12-12 16:00')
    expect(r.body.alternativesOffered).toBe(false)
  })
  it('가상: 붐비면 근처 대안을 함께 준다', async () => {
    // 성수카페거리 14~16시: 3,3,2 → 붐빔
    const r = await request(make()).post('/api/compare').send({ mode: 'syn', codes: ['POI068'], start: 14, end: 16 })
    expect(r.body.alternativesOffered).toBe(true)
    for (const a of r.body.alternatives) {
      expect(a.d).toBeLessThanOrEqual(2)
      expect(a.start).toBe(14)
    }
  })
  it('가상 체험에 없는 구역은 사유와 함께 제외', async () => {
    const r = await request(make()).post('/api/compare').send({ mode: 'syn', codes: ['POI088', 'POI014'], start: 16, end: 18 })
    expect(r.body.excluded).toEqual([{ code: 'POI014', name: '강남역', reason: '가상 체험에는 대표 20곳만 있어요' }])
    expect(r.body.partial).toBe(true)
  })
  it('잘못된 요청은 400, 범위 밖은 422', async () => {
    const app = make()
    expect((await request(app).post('/api/compare').send({ mode: 'syn', codes: ['POI999'], start: 16, end: 18 })).status).toBe(400)
    expect((await request(app).post('/api/compare').send({ mode: 'syn', codes: ['POI088'], start: 18, end: 16 })).status).toBe(400)
    const out = await request(app).post('/api/compare').send({ mode: 'syn', codes: ['POI088'], start: 21, end: 23 })
    expect(out.status).toBe(422)
    expect(out.body.error.message).toContain('전망 범위')
  })
  it('실시간 키가 없으면 503, 다른 모드로 바꾸지 않는다', async () => {
    const r = await request(make()).post('/api/compare').send({ mode: 'live', codes: ['POI088'], start: 17, end: 19 })
    expect(r.status).toBe(503)
    expect(r.body.error.code).toBe('LIVE_OFF')
  })
  it('실시간: 응답 시각으로 비교하고, 응답이 비면 제외', async () => {
    const app = make({ seoul: live({ POI101: [2, 2, 1], POI105: [1, 1, 0] }) })
    const r = await request(app).post('/api/compare').send({ mode: 'live', codes: ['POI101', 'POI105', 'POI095'], start: 17, end: 19 })
    expect(r.status).toBe(200)
    expect(r.body.rows.map((x: any) => x.code)).toEqual(['POI105', 'POI101'])
    expect(r.body.excluded[0]).toMatchObject({ code: 'POI095', reason: '응답을 읽지 못했어요' })
    expect(r.body.sourceTime).toBe('2026-12-13 16:00')
  })
})

describe('지금 여기서 API', () => {
  const items = [
    { code: 'POI088', start: 16, end: 18 },
    { code: 'POI009', start: 16, end: 18 },
  ]
  it('장소 코드와 구간만 받아 등급을 돌려준다(순위·설명은 브라우저 몫)', async () => {
    const r = await request(make()).post('/api/nearby-rank').send({ mode: 'syn', items })
    expect(r.status).toBe(200)
    expect(r.body.rows.length).toBe(2)
    for (const row of r.body.rows) expect(Object.keys(row).sort()).toEqual(['code', 'end', 'levels', 'start'])
    expect(r.body.explanation).toBeUndefined()
  })
  it('좌표가 들어오면 거절한다', async () => {
    const r = await request(make()).post('/api/nearby-rank').send({ mode: 'syn', items, lat: 37.5, lng: 127 })
    expect(r.status).toBe(400)
    const r2 = await request(make()).post('/api/nearby-rank').send({ mode: 'syn', items: [{ ...items[0], lat: 37.5 }] })
    expect(r2.status).toBe(400)
  })
  it('거리·이동 시간·도착 시각도 거절한다(여러 장소의 거리로 위치를 역산할 수 있다)', async () => {
    for (const extra of [{ d: 1.2 }, { t: 20 }, { arr: 940 }]) {
      const r = await request(make()).post('/api/nearby-rank').send({ mode: 'syn', items: [{ ...items[0], ...extra }, items[1]] })
      expect(r.status).toBe(400)
    }
    const r = await request(make()).post('/api/nearby-rank').send({ mode: 'syn', items, rangeMin: 60 })
    expect(r.status).toBe(400)
  })
  it('머무는 시간이 다른 구간은 섞지 않는다', async () => {
    const r = await request(make()).post('/api/nearby-rank').send({ mode: 'syn', items: [items[0], { ...items[1], end: 17 }] })
    expect(r.status).toBe(400)
  })
})

describe('순위 API', () => {
  it('가상: 한강 + 노을, 공동 순위', async () => {
    const r = await request(make()).get('/api/rankings?mode=syn&start=16&end=18&tags=한강,노을')
    expect(r.status).toBe(200)
    expect(r.body.total).toBe(4) // 여의도·반포·망원·이촌
    expect(r.body.rows.length).toBeLessThanOrEqual(10)
    expect(r.body.rows[0].rank).toBe(1)
  })
})

describe('입력 해석', () => {
  it('모델 없이 규칙 해석', async () => {
    const r = await request(make()).post('/api/interpret').send({ text: '성수 vs 홍대 17~19시' })
    expect(r.body.via).toBe('rules')
    expect(r.body.places.map((p: any) => p.code)).toEqual(['POI068', 'POI007'])
  })
  it('모델 응답을 서버에서 다시 대조한다', async () => {
    const client: ModelClient = { converse: vi.fn(async () => ({ stopReason: 'tool_use', output: { message: { content: [{ toolUse: { name: TOOL_NAME, input: {
      places: [{ raw: '광하문', corrected: '광화문' }, { raw: '서울숲', corrected: null }], start: 16, end: 19, stayHours: null,
      day: 'today', activities: ['노을'], intent: 'compare', ambiguities: [],
    } as ModelOutput } }] } } })) }
    const r = await request(make({ client })).post('/api/interpret').send({ text: '광하문 서울숲 4시부터 7시 노을' })
    expect(r.body.via).toBe('model')
    expect(r.body.places.map((p: any) => p.status)).toEqual(['confirm', 'ok'])
    expect(r.body.notices[0]).toBe('‘광하문’을 ‘광화문’으로 읽었어요.')
    expect([r.body.start, r.body.end]).toEqual([16, 19])
  })
  it('모델 실패·잘림·형식 오류면 규칙 해석', async () => {
    for (const converse of [
      vi.fn(async () => { throw new Error('timeout') }),
      vi.fn(async () => ({ stopReason: 'max_tokens', output: { message: { content: [] } } })),
      vi.fn(async () => ({ stopReason: 'end_turn', output: { message: { content: [{ text: '?' }] } } })),
    ]) {
      const r = await request(make({ client: { converse } })).post('/api/interpret').send({ text: '성수 vs 홍대 17~19시' })
      expect(r.body.via).toBe('rules')
    }
  })
  it('모델 요청은 150자로 자르고 Haiku 4.5에 없는 필드를 보내지 않는다', async () => {
    const converse = vi.fn(async () => ({ stopReason: 'end_turn' }))
    await request(make({ client: { converse } })).post('/api/interpret').send({ text: '가'.repeat(300) })
    const body = (converse.mock.calls[0] as any)[0]
    expect(body.messages).toHaveLength(1)
    expect(body.messages[0].content[0].text).toHaveLength(150)
    expect(body.output_config).toBeUndefined()
    expect(body.inferenceConfig.temperature).toBe(0)
  })
})

describe('공유 링크 /c', () => {
  it('미리보기 제목을 넣는다(등급 없음)', async () => {
    const r = await request(make()).get('/c?m=syn&p=POI101,POI093&s=17&e=19&pick=POI093-17')
    expect(r.status).toBe(200)
    expect(r.text).toContain('<meta property="og:title" content="널널 · 뚝섬한강공원 17~19시">')
    expect(r.text).not.toMatch(/여유|보통|붐빔/)
  })
  it('잘못된 링크는 첫 화면으로', async () => {
    const r = await request(make()).get('/c?m=syn&p=POI999&s=17&e=19')
    expect(r.status).toBe(302)
    expect(r.headers.location).toBe('/?err=link')
  })
  it('비교 제목', () => expect(shareTitle(new URLSearchParams('m=live&p=POI068,POI007&s=17&e=19'))).toBe('널널 · 성수카페거리 vs 홍대 관광특구 17~19시'))
})

describe('공개 서버: 정적 파일과 숨김 경로', () => {
  // web/dist 흉내: index.html, assets/app.js, 그리고 일부러 넣은 숨김 파일. dist 바깥에는 비밀 파일
  const root = mkdtempSync(join(tmpdir(), 'neolneol-dist-'))
  const dist = join(root, 'dist')
  mkdirSync(join(dist, 'assets'), { recursive: true })
  writeFileSync(join(dist, 'index.html'), '<!doctype html><html><head><title>널널</title></head><body><div id="root">APP_SHELL</div></body></html>')
  writeFileSync(join(dist, 'assets', 'app.js'), 'console.log("app")')
  writeFileSync(join(dist, '.env'), 'SEOUL_API_KEY=LEAK_IN_DIST')
  writeFileSync(join(dist, 'assets', '.secret'), 'LEAK_IN_ASSETS')
  writeFileSync(join(root, 'secret.txt'), 'LEAK_OUTSIDE')
  const app = () => {
    const seoul = new SeoulClient({ key: '', fetchImpl: vi.fn() as unknown as typeof fetch })
    return createApp({ data: new DataSources(seoul, () => NOW), interpreter: new Interpreter({ disabled: true }), seoul, webDist: dist })
  }
  const LEAKS = ['LEAK_IN_DIST', 'LEAK_IN_ASSETS', 'LEAK_OUTSIDE', 'SEOUL_API_KEY', 'APP_SHELL']

  it('첫 화면·공유 링크·빌드 파일은 그대로 나온다', async () => {
    const a = app()
    const home = await request(a).get('/')
    expect(home.status).toBe(200)
    expect(home.text).toContain('APP_SHELL')
    expect((await request(a).get('/?m=syn&q=x')).status).toBe(200)
    expect((await request(a).head('/')).status).toBe(200)
    const share = await request(a).get('/c?m=syn&p=POI101,POI093&s=17&e=19')
    expect(share.status).toBe(200)
    expect(share.text).toContain('og:title')
    expect(share.text).toContain('APP_SHELL')
    expect((await request(a).get('/c?m=syn&p=POI999&s=17&e=19')).headers.location).toBe('/?err=link')
    const js = await request(a).get('/assets/app.js')
    expect(js.status).toBe(200)
    expect(js.text).toContain('console.log')
    expect((await request(a).get('/api/health')).status).toBe(200)
  })

  it('스캐너가 찾는 경로·숨김 파일·dist 바깥은 404이고 내용이 새지 않는다', async () => {
    const a = app()
    const paths = [
      '/.env', '/.env.local', '/.git/HEAD', '/.git/config', '/.ssh/id_rsa', '/.aws/credentials', '/backup.sql', '/secrets.json',
      '/package.json', '/server/src/index.ts', '/etc/passwd', '/assets/.secret', '/assets/%2e%2e/%2e%2e/secret.txt',
      '/%2e%2e/secret.txt', '/%2eenv', '/assets/../.env', '/wp-login.php', '/favicon.ico', '/random/page', '/index.php',
    ]
    for (const p of paths) {
      const r = await request(a).get(p)
      expect(r.status, p).toBe(404)
      for (const leak of LEAKS) expect(r.text, `${p} → ${leak}`).not.toContain(leak)
    }
  })

  it('없는 API 경로는 JSON 404', async () => {
    const r = await request(app()).get('/api/does-not-exist')
    expect(r.status).toBe(404)
    expect(r.body.error.code).toBe('NOT_FOUND')
    expect((await request(app()).post('/api/.env')).status).toBe(404)
  })
})
