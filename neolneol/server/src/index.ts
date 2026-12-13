import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { FEATURED } from '@neolneol/shared'
import { createApp } from './app'
import { DataSources } from './modes'
import { Interpreter } from './interpret'
import { SeoulClient } from './seoul'
import { log } from './log'

const here = dirname(fileURLToPath(import.meta.url))
const seoul = new SeoulClient({ key: process.env.SEOUL_API_KEY })
const data = new DataSources(seoul)
const interpreter = new Interpreter({ disabled: process.env.BEDROCK_DISABLED === '1' })
const app = createApp({ data, interpreter, seoul, webDist: join(here, '../../web/dist') })

const port = Number(process.env.PORT ?? 3030)
const host = process.env.HOST ?? '127.0.0.1'
// Haiku 4.5는 교차 리전 추론 프로필(us. 등)로 호출한다. 기본 모델 ID만 넣으면 호출이 거부될 수 있다
if (process.env.BEDROCK_DISABLED !== '1' && !/^(us|global|eu|apac|jp|au|ca|us-gov)\.|^arn:/.test(interpreter.model))
  log.warn('bedrock.model_id', { model: interpreter.model, hint: 'us.anthropic.claude-haiku-4-5-20251001-v1:0 같은 추론 프로필 ID를 쓰세요' })

app.listen(port, host, () => {
  log.info('listen', { port, live: seoul.enabled, bedrock: 'converse', model: interpreter.model, region: interpreter.region, dailyLimit: interpreter.dailyLimit })
  seoul.start(FEATURED.map(p => p.code))
})
