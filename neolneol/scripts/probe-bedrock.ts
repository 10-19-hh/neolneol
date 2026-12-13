// 0단계: EC2 인스턴스 역할로 Bedrock 구조화 출력 한 번 확인
//   pnpm probe:bedrock     (AWS_REGION, BEDROCK_MODEL_ID 사용)
import { Interpreter } from '../server/src/interpret'

const it = new Interpreter()
const started = Date.now()
const r = await it.interpret('광하문이랑 서울숲 4시부터 7시까지 노을')
console.log(JSON.stringify({ ms: Date.now() - started, status: it.status, model: process.env.BEDROCK_MODEL_ID ?? 'anthropic.claude-haiku-5-5', region: process.env.AWS_REGION ?? 'ap-northeast-2', result: r }, null, 2))
if (r.via !== 'model') {
  console.error('\n모델 해석에 실패해 규칙 해석으로 대체됐어요. 리전·모델 접근 권한·인스턴스 역할을 확인하세요.')
  process.exit(1)
}
