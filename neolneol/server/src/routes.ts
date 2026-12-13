import { Router, type Request, type Response } from 'express'
import { z } from 'zod'
import {
  FEATURED, MODES, ORIGINS, PLACES, TAGS, bestPerPlace, byCode, evaluate, explain, hours, isBad, isCode,
  levelsFor, nearbyAlternatives, shouldOfferAlternatives, NEARBY_RADIUS_KM, type Alternative, type Candidate, type Mode, type Row, type Tag,
} from '@neolneol/shared'
import type { DataSources, Snapshot } from './modes'
import type { Interpreter } from './interpret'
import type { SeoulClient } from './seoul'
import { rateLimit } from './rateLimit'
import { log } from './log'

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}
const fail = (res: Response, e: unknown) => {
  if (e instanceof ApiError) return res.status(e.status).json({ error: { code: e.code, message: e.message } })
  if (e instanceof z.ZodError) return res.status(400).json({ error: { code: 'BAD_REQUEST', message: '요청 조건을 확인해 주세요.' } })
  log.error('api.error', { error: String((e as Error)?.message ?? e) })
  return res.status(500).json({ error: { code: 'INTERNAL', message: '지금은 결과를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.' } })
}

const mode = z.enum(MODES as [Mode, ...Mode[]])
const code = z.string().refine(isCode)
const hour = z.number().int().min(0).max(47)
const tags = z.array(z.enum(TAGS)).max(6).default([])

const CompareBody = z.object({
  mode, codes: z.array(code).min(1).max(3), start: hour, end: hour, shift: z.boolean().default(false), tags,
  /** ‘지금 여기서’에서 넘어온 경우 이동 범위 안인 대표 장소 코드(좌표 아님) */
  allowed: z.array(code).max(20).optional(),
}).strict().refine(b => b.start < b.end && b.end - b.start <= 12).refine(b => new Set(b.codes).size === b.codes.length)

/**
 * ‘지금 여기서’: 장소 코드와 방문 구간만 받는다. 거리·이동 시간·도착 시각은 여러 장소에 대해 모이면
 * 사용자 위치를 역산할 수 있으므로 받지 않는다(strict로 거부). 순위와 설명은 브라우저가 만든다.
 */
const NearbyRankBody = z.object({
  mode,
  items: z.array(z.object({ code, start: hour, end: hour }).strict()).min(1).max(20),
}).strict()

const RankQuery = z.object({
  mode, start: z.coerce.number().int().min(0).max(47), end: z.coerce.number().int().min(0).max(47),
  shift: z.enum(['0', '1']).default('0'),
  tags: z.string().default('').transform(s => s.split(',').filter(Boolean)).pipe(z.array(z.enum(TAGS))),
}).refine(q => q.start < q.end)

/** 행마다 공통 시간 축(span)의 칸 */
function withCells(rows: Row[], snap: Snapshot) {
  const from = Math.min(...rows.map(r => r.start)), to = Math.max(...rows.map(r => r.end))
  return {
    span: rows.length ? { from, to } : null,
    rows: rows.map(r => ({ ...r, cells: hours(from, to).map(h => snap.forecasts[r.code]?.levels[h] ?? null), wide: byCode(r.code)?.wide ?? false })),
  }
}

function checkMode(m: Mode, data: DataSources) {
  if (m === 'live' && !data.liveAvailable())
    throw new ApiError(503, 'LIVE_OFF', '실시간 데이터를 쓸 수 없어요. 저장 전망이나 가상 체험을 골라 주세요.')
}

function windowsFor(codes: string[], start: number, end: number, shift: boolean, snap: Snapshot): Candidate[] {
  const out: Candidate[] = []
  for (const c of codes) for (const d of shift ? [0, 1] : [0]) {
    const a = start + d, b = end + d
    if (a < snap.horizon.first || b > snap.horizon.last) continue
    out.push({ code: c, name: byCode(c)!.name, start: a, end: b })
  }
  return out
}

const meta = (snap: Snapshot) => ({ mode: snap.mode, sourceTime: snap.sourceTime, fetchedAt: snap.fetchedAt, now: snap.now, horizon: snap.horizon })

function alternativesFor(top: Row | undefined, snap: Snapshot, exclude: string[], userTags: Tag[], allowed?: string[]): { offered: boolean; items: Alternative[] } {
  if (!top || snap.mode === 'saved' || !shouldOfferAlternatives(top.key)) return { offered: false, items: [] }
  const base = byCode(top.code)!
  if (!base.tags.length) return { offered: false, items: [] }
  const items = nearbyAlternatives({
    base, start: top.start, end: top.end, baseKey: top.key, candidates: FEATURED,
    levelsOf: (c, s, e) => levelsFor(snap.forecasts[c], s, e), userTags, exclude,
    allowed: allowed ? new Set(allowed) : undefined,
  })
  return { offered: true, items }
}

export function apiRouter(deps: { data: DataSources; interpreter: Interpreter; seoul: SeoulClient }) {
  const r = Router()
  const scale = Number(process.env.RATE_LIMIT_SCALE ?? 1) || 1
  r.use(rateLimit(60 * scale))

  r.get('/health', (_req, res) => {
    res.json({ seoul: deps.seoul.enabled ? (deps.seoul.lastOk ? 'ok' : 'fail') : 'off', bedrock: deps.interpreter.status, cacheSize: deps.seoul.size })
  })

  r.get('/places', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=3600')
    res.json({ places: PLACES.map(p => ({ code: p.code, name: p.name, aliases: p.aliases, tags: p.tags, featured: p.featured, lat: p.lat, lng: p.lng, wide: p.wide, coordSource: p.coordSource })) })
  })

  r.get('/origins', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=3600')
    res.json({ origins: ORIGINS })
  })

  r.get('/meta', async (req, res) => {
    try {
      const m = mode.parse(req.query.mode)
      if (m === 'live' && !deps.data.liveAvailable()) return res.json({ mode: m, available: false })
      const snap = await deps.data.snapshot(m, [], { includeFeatured: true })
      res.json({ ...meta(snap), available: m !== 'live' || Object.keys(snap.forecasts).length > 0, comparable: Object.keys(snap.forecasts).length })
    } catch (e) { fail(res, e) }
  })

  r.post('/interpret', rateLimit(10 * scale), async (req, res) => {
    try {
      const { text } = z.object({ text: z.string().max(500) }).parse(req.body)
      res.json(await deps.interpreter.interpret(text))
    } catch (e) { fail(res, e) }
  })

  r.post('/compare', async (req, res) => {
    try {
      const b = CompareBody.parse(req.body)
      checkMode(b.mode, deps.data)
      const snap = await deps.data.snapshot(b.mode, b.codes, { includeFeatured: true })
      const cands = windowsFor(b.codes, b.start, b.end, b.shift, snap)
      if (!cands.length) throw new ApiError(422, 'OUT_OF_RANGE', `선택한 시간은 전망 범위(${snap.horizon.first}~${snap.horizon.last}시) 밖이에요.`)
      const ev = evaluate(cands, snap.forecasts, { reasons: snap.reasons })
      const alts = alternativesFor(ev.rows[0], snap, b.codes, b.tags, b.allowed)
      const explanation = explain(ev.rows, { hasAlternatives: alts.items.length > 0 })
      res.json({
        ...meta(snap), ...withCells(ev.rows, snap), explanation, excluded: ev.excluded,
        bad: isBad(ev.rows), partial: ev.rows.length > 0 && ev.excluded.length > 0,
        alternatives: alts.items, alternativesOffered: alts.offered, radiusKm: NEARBY_RADIUS_KM,
      })
    } catch (e) { fail(res, e) }
  })

  r.post('/nearby-rank', async (req, res) => {
    try {
      const b = NearbyRankBody.parse(req.body)
      checkMode(b.mode, deps.data)
      if (b.mode === 'saved') throw new ApiError(422, 'UNSUPPORTED', '저장 전망은 한 곳뿐이라 출발지 기준 비교를 할 수 없어요.')
      if (new Set(b.items.map(i => i.end - i.start)).size > 1) throw new ApiError(400, 'BAD_REQUEST', '머무는 시간이 같은 구간끼리만 비교해요.')
      const snap = await deps.data.snapshot(b.mode, b.items.map(i => i.code))
      const cands = b.items.map(i => ({ ...i, name: byCode(i.code)!.name }))
      const ev = evaluate(cands, snap.forecasts, { reasons: snap.reasons })
      res.json({
        ...meta(snap),
        rows: ev.rows.map(r => ({ code: r.code, start: r.start, end: r.end, levels: r.levels })),
        excluded: ev.excluded,
      })
    } catch (e) { fail(res, e) }
  })

  r.get('/rankings', async (req, res) => {
    try {
      const q = RankQuery.parse(req.query)
      checkMode(q.mode, deps.data)
      const pool = deps.data.poolFor(q.mode).filter(p => q.tags.every(t => p.tags.includes(t as Tag)))
      const snap = await deps.data.snapshot(q.mode, pool.map(p => p.code))
      const cands = windowsFor(pool.map(p => p.code), q.start, q.end, q.shift === '1', snap)
      const ev = evaluate(cands, snap.forecasts, { reasons: snap.reasons })
      const best = bestPerPlace(ev.rows)
      const top = best.slice(0, 10)
      res.json({ ...meta(snap), ...withCells(top, snap), total: pool.length, comparable: best.length, excluded: ev.excluded })
    } catch (e) { fail(res, e) }
  })

  r.use((_req: Request, res: Response) => res.status(404).json({ error: { code: 'NOT_FOUND', message: '없는 경로예요.' } }))
  return r
}
