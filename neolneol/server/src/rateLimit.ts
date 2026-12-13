import type { RequestHandler } from 'express'

/** IP당 분당 요청 수 제한(메모리). EC2 한 대 기준 */
export function rateLimit(perMinute: number): RequestHandler {
  const hits = new Map<string, { n: number; reset: number }>()
  return (req, res, next) => {
    const now = Date.now()
    const ip = req.ip ?? 'unknown'
    let h = hits.get(ip)
    if (!h || h.reset <= now) { h = { n: 0, reset: now + 60_000 }; hits.set(ip, h) }
    h.n++
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset <= now) hits.delete(k)
    if (h.n > perMinute) {
      res.setHeader('Retry-After', Math.ceil((h.reset - now) / 1000))
      return res.status(429).json({ error: { code: 'RATE_LIMIT', message: '요청이 너무 많아요. 잠시 뒤 다시 시도해 주세요.' } })
    }
    next()
  }
}
