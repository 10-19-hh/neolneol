// 0단계: 서울시 실시간 인구데이터 연동 확인 (배포 서버에서 실행)
//   pnpm probe:seoul            # .env 의 SEOUL_API_KEY 사용, 대표 20곳 + PRD 5쌍 20건 집계
//   SEOUL_API_KEY=sample node --import tsx scripts/probe-seoul.ts --sample   # 공개 샘플 키(광화문만 응답)
import { writeFileSync } from 'node:fs'
import { FEATURED, byCode, evaluate, kstNow, hours, type Forecast } from '@neolneol/shared'
import { SeoulClient, type SeoulResult } from '../server/src/seoul'

const sample = process.argv.includes('--sample')
const key = process.env.SEOUL_API_KEY?.trim()
if (!key) { console.error('SEOUL_API_KEY 가 없습니다'); process.exit(1) }
const client = new SeoulClient({ key })
const now = kstNow()
const toForecast = (r: Extract<SeoulResult, { ok: true }>): Forecast => {
  const levels: Forecast['levels'] = {}
  for (const p of r.points) {
    const h = Math.round((p.ms - Date.parse(`${now.date}T00:00:00+09:00`)) / 3600_000)
    if (h >= 0 && h <= 47) levels[h] = p.level
  }
  return { code: r.code, levels, sourceTime: r.sourceTime, fetchedAt: r.fetchedAt }
}

const results: Record<string, SeoulResult> = {}
const first = sample ? ['POI009'] : ['POI009', 'POI101', 'POI105']
for (const code of first) {
  const r = await client.get(code)
  results[code] = r
  console.log(code, byCode(code)?.name, r.ok ? `OK 기준 ${r.sourceTime} · 전망 ${r.points.length}개 정각` : `제외: ${r.reason}`)
}
if (!sample && first.every(c => !results[c].ok)) { console.error('첫 세 코드가 모두 실패했습니다. 키·네트워크를 확인하고 중단합니다.'); process.exit(2) }

if (!sample) {
  for (const p of FEATURED) {
    if (results[p.code]) continue
    results[p.code] = await client.get(p.code)
    await new Promise(r => setTimeout(r, 300))
  }
  const ok = FEATURED.filter(p => results[p.code]?.ok)
  console.log(`\n대표 20곳 전망 제공: ${ok.length}/20`)
  for (const p of FEATURED) { const r = results[p.code]; if (!r.ok) console.log(' -', p.name, r.reason) }

  // PRD §10: 5쌍 × (첫 두 정각 시작) × (1·2시간 머묾) = 20건
  const pairs = [['POI101', 'POI105'], ['POI095', 'POI093'], ['POI007', 'POI068'], ['POI003', 'POI116'], ['POI009', 'POI008']]
  const fc: Record<string, Forecast> = {}
  for (const [c, r] of Object.entries(results)) if (r.ok) fc[c] = toForecast(r)
  const h0 = now.hour + 1
  const tally = { 단독우세: 0, 동점: 0, 양쪽붐빔: 0, 비교불가: 0 }
  for (const [a, b] of pairs) for (const start of [h0, h0 + 1]) for (const stay of [1, 2]) {
    const end = start + stay
    if (end > 23) { tally.비교불가++; continue }
    const ev = evaluate([a, b].map(code => ({ code, name: byCode(code)!.name, start, end })), fc)
    if (ev.rows.length < 2) tally.비교불가++
    else if (ev.rows[0].key[0] === 3 && ev.rows[1].key[0] === 3) tally.양쪽붐빔++
    else if (ev.rows[0].rank === ev.rows[1].rank) tally.동점++
    else tally.단독우세++
  }
  console.log('\nPRD 5쌍 20건:', tally, tally.단독우세 >= 11 ? '→ 장소 비교 유지' : '→ 10건 이하: 범위 축소 검토 (PRD §10)')
  writeFileSync(new URL('./probe-result.json', import.meta.url), JSON.stringify({
    at: new Date().toISOString(), coverage: ok.length, tally,
    areas: Object.fromEntries(Object.entries(results).map(([c, r]) => [c, r.ok ? { ok: true, sourceTime: r.sourceTime, hours: r.points.length } : { ok: false, reason: r.reason }])),
    window: hours(h0, h0 + 3),
  }, null, 2))
  console.log('scripts/probe-result.json 에 저장했어요')
}
