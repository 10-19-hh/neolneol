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
app.listen(port, host, () => {
  log.info('listen', { port, live: seoul.enabled, model: process.env.BEDROCK_MODEL_ID ?? 'anthropic.claude-haiku-5-5' })
  seoul.start(FEATURED.map(p => p.code))
})
