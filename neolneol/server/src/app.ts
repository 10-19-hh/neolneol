import express from 'express'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { byCode, decodeShare, hourLabel } from '@neolneol/shared'
import { apiRouter } from './routes'
import type { DataSources } from './modes'
import type { Interpreter } from './interpret'
import type { SeoulClient } from './seoul'
import { log } from './log'

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** 공유 링크 미리보기 제목. 전망 등급은 바뀔 수 있으므로 넣지 않는다 */
export function shareTitle(q: URLSearchParams): string | null {
  const s = decodeShare(q)
  if (!s) return null
  const code = s.pick?.code ?? s.codes[0]
  const start = s.pick?.start ?? s.start
  const end = start + (s.end - s.start)
  const when = end < 24 ? `${start}~${end}시` : `${hourLabel(start)}~${hourLabel(end)}`
  const names = s.pick ? byCode(code)!.name : s.codes.map(c => byCode(c)!.name).join(' vs ')
  return `널널 · ${names} ${when}`
}

export function injectOg(html: string, title: string): string {
  const t = esc(title)
  return html
    .replace(/<title>.*?<\/title>/, `<title>${t}</title>`)
    .replace('</head>', `<meta property="og:title" content="${t}">\n<meta property="og:description" content="덜 붐비는 곳과 시간을 같은 표로 봐요.">\n<meta property="og:type" content="website">\n</head>`)
}

function decodePath(p: string) {
  try { return decodeURIComponent(p) } catch { return p }
}
const notFound = (_req: express.Request, res: express.Response) => {
  res.status(404).type('text/plain').set('Cache-Control', 'no-store').send('Not Found')
}

export function createApp(deps: { data: DataSources; interpreter: Interpreter; seoul: SeoulClient; webDist?: string }) {
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', 'loopback')
  app.use((req, res, next) => {
    const t = Date.now()
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader('Permissions-Policy', 'geolocation=(self)')
    res.on('finish', () => { if (req.path.startsWith('/api') || req.path === '/c') log.info('req', { m: req.method, p: req.path, s: res.statusCode, ms: Date.now() - t }) })
    next()
  })
  // /.env, /.git/HEAD, /.ssh/... 같은 숨김 경로는 어디서도 처리하지 않는다
  app.use((req, res, next) => (/(^|\/)\.[^/]/.test(decodePath(req.path)) ? notFound(req, res) : next()))
  app.use(express.json({ limit: '16kb' }))
  app.use('/api', apiRouter(deps))

  const dist = deps.webDist
  const indexPath = dist && join(dist, 'index.html')
  const indexHtml = () => (indexPath && existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : '<!doctype html><html><head><title>널널</title></head><body><div id="root"></div></body></html>')

  app.get('/c', (req, res) => {
    const q = new URLSearchParams(req.url.split('?')[1] ?? '')
    const title = shareTitle(q)
    if (!title) return res.redirect(302, '/?err=link')
    res.type('html').set('Cache-Control', 'no-store').send(injectOg(indexHtml(), title))
  })

  if (dist && existsSync(dist)) {
    // web/dist 안의 빌드 결과만 내보낸다. 숨김 파일은 거부한다
    app.use(express.static(dist, { index: false, maxAge: '1h', dotfiles: 'deny', redirect: false }))
    // 화면은 / 하나뿐이다(공유 링크 /c 는 위에서 처리). 나머지 경로는 SPA로 돌리지 않고 404
    app.get(['/', '/index.html'], (_req, res) => res.type('html').set('Cache-Control', 'no-cache').send(indexHtml()))
  }
  app.use(notFound)
  return app
}
