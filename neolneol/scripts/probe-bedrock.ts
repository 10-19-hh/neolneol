// 0단계: EC2 인스턴스 역할로 널널 앱의 Bedrock 연동(Converse + Haiku 4.5)을 확인한다.
//   pnpm probe:bedrock            설정(.env 또는 환경 변수)대로 두 번 호출
//   pnpm probe:bedrock --all      실패하면 다른 추론 프로필 ID도 같은 리전에서 차례로 시도한다
// 호출 한 번은 입력 150자 이하·출력 수백 토큰 이하라 비용은 1센트 미만이다.
import { Interpreter, DEFAULT_MODEL } from '../server/src/interpret'

const SAMPLE = '광하문이랑 서울숲 4시부터 7시까지 노을'
const all = process.argv.includes('--all')

const base = new Interpreter()
const models = [base.model, DEFAULT_MODEL, 'global.anthropic.claude-haiku-4-5-20251001-v1:0']
  .filter((m, i, a) => a.indexOf(m) === i)

async function probe(model: string) {
  // 진단용이라 시간 제한을 넉넉히 둔다. 운영 제한(BEDROCK_TIMEOUT_MS)과 걸린 시간을 같이 보여 준다
  const it = new Interpreter({ modelId: model, region: base.region, timeoutMs: 15_000, dailyLimit: 10 })
  const runs: { ms: number; via: string; meta: unknown }[] = []
  let result
  for (let i = 0; i < 2; i++) {
    const t0 = Date.now()
    result = await it.interpret(SAMPLE)
    runs.push({ ms: Date.now() - t0, via: result.via, meta: it.lastMeta })
    if (result.via !== 'model') break
  }
  return { model, ok: result!.via === 'model', runs, error: it.lastError, result }
}

console.log(`리전 ${base.region} · 운영 시간 제한 ${base.timeoutMs}ms · 하루 상한 ${base.dailyLimit}회`)
for (const m of all ? models : [base.model]) {
  const r = await probe(m)
  console.log(JSON.stringify({ region: base.region, model: r.model, ok: r.ok, runs: r.runs, error: r.error }, null, 2))
  if (r.ok) {
    console.log('\n해석 결과:', JSON.stringify(r.result, null, 2))
    if (r.runs.some(x => x.ms > base.timeoutMs))
      console.log(`\n주의: 응답이 운영 시간 제한(${base.timeoutMs}ms)보다 느린 적이 있어요. BEDROCK_TIMEOUT_MS를 올리거나 규칙 해석으로 대체되는 걸 감안하세요.`)
    if (r.model !== base.model) console.log(`\n/etc/neolneol.env 를 이렇게 바꾸세요:\nBEDROCK_MODEL_ID=${r.model}`)
    process.exit(0)
  }
}
console.error('\n모델 호출에 실패했어요. 위 error를 보고 확인하세요:')
console.error('- AccessDenied / not authorized: 인스턴스 프로파일 연결(aws sts get-caller-identity)과 역할 권한')
console.error('- ValidationException / model identifier: AWS_REGION(us-east-1)과 BEDROCK_MODEL_ID 조합')
console.error('- CredentialsProviderError: 인스턴스 메타데이터(IMDS) 접근, 역할 연결')
console.error('- max_tokens / no_tool_use / invalid_output: 모델 응답 형식 문제(규칙 해석으로 대체됨)')
if (!all) console.error('\n다른 추론 프로필도 시도하려면: --all')
console.error('해결 전까지는 BEDROCK_DISABLED=1 로 규칙 해석만 써도 서비스는 동작해요.')
process.exit(1)
