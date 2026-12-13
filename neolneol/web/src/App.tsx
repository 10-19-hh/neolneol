import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  LEVEL_NAMES, clockLabel, decodeShare, encodeShare, explainHere, rankHere, HERE_LIMIT, hasBatchim, joRo, hourLabel, inSeoul, kstNow, MAX_ACCURACY_M, parseRules,
  planFromOrigin, rangeLabel, stampOf, type Explanation, type HereItem, type HereSkip, type Interpretation, type Mode, type Origin,
  type PlaceMention, type ShareState, type Tag,
} from '@neolneol/shared'
import { api, ApiFailure, type CompareResult, type HereResult, type Meta, type PlaceInfo, type RankResult } from './api'
import {
  Answer, Ask, BoardRowView, ConfirmBox, ExcludedRow, HourSelect, Legend, ModeSheet, OriginPicker, Seg, SOURCE_URL, TagChips, TopBar,
} from './components'

interface OriginPick { name: string; lat: number; lng: number; kind: 'gps' | 'gu' | 'station'; id?: string }
interface HereState { origin: OriginPick | null; choosing: boolean; msg: string; range: 30 | 60; stay: 1 | 2 }
interface State {
  mode: Mode
  query: string
  codes: string[]
  confirm: PlaceMention[]
  start: number
  end: number
  shift: boolean
  tags: Tag[]
  notices: string[]
  error: string | null
  via: 'model' | 'rules' | null
  pick: string[]
  here: HereState | null
  fromHere: { originName: string; allowed: string[] } | null
  shared: ShareState | null
}
type Result =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string; code: string }
  | { kind: 'compare'; data: CompareResult }
  | { kind: 'rank'; data: RankResult }
  | { kind: 'here'; data: HereResult | null; items: HereItem[]; skipped: HereSkip[]; local?: Explanation }

const EXAMPLES: Record<Mode, string[]> = {
  syn: ['서울숲 vs 여의도 16~18시', '종로3가, 광하문 16~19시 노을', '한강 노을', '성수 언제 가면 좋을까?', '명동 16~19시 야경'],
  live: ['성수 vs 홍대', '한강 노을', '서울숲 언제 가면 좋을까?', '광화문 2시간 산책'],
  saved: [],
}
const RECENT_KEY = 'neolneol.origin'
const hhmm = (t: string | null | undefined) => (t ? t.slice(11, 16) : '')
const isoClock = (iso: string | null | undefined) => (iso ? clockLabel(kstNow(Date.parse(iso)).minutes) : '')
const windowText = (a: number, b: number) => (b < 24 ? `${a}~${b}시` : `${hourLabel(a)}~${hourLabel(b)}`)

function readRecent(origins: Origin[]): Origin | null {
  try { const id = localStorage.getItem(RECENT_KEY); return origins.find(o => o.id === id) ?? null } catch { return null }
}
function saveRecent(id: string) { try { localStorage.setItem(RECENT_KEY, id) } catch { /* 저장 불가 환경 */ } }

function defaultWindow(mode: Mode, meta: Meta | null): [number, number] {
  if (mode === 'syn') return [16, 18]
  if (mode === 'saved') return [17, 19]
  const first = meta?.horizon?.first ?? kstNow().hour + 1
  const last = meta?.horizon?.last ?? first + 12
  return [first, Math.min(first + 2, last)]
}

function fresh(mode: Mode, meta: Meta | null): State {
  const [start, end] = defaultWindow(mode, meta)
  return {
    mode, query: '', codes: mode === 'saved' ? ['POI009'] : [], confirm: [], start, end, shift: mode === 'saved', tags: [],
    notices: [], error: null, via: null, pick: [], here: null, fromHere: null, shared: null,
  }
}

export default function App() {
  const [places, setPlaces] = useState<PlaceInfo[]>([])
  const [origins, setOrigins] = useState<Origin[]>([])
  const [meta, setMeta] = useState<Meta | null>(null)
  const [liveAvailable, setLiveAvailable] = useState(false)
  const [s, setS] = useState<State>(() => fresh('syn', null))
  const [result, setResult] = useState<Result>({ kind: 'idle' })
  const [sheet, setSheet] = useState(false)
  const [ready, setReady] = useState(false)
  const [fatal, setFatal] = useState<string | null>(null)
  const [dockMsg, setDockMsg] = useState<{ copied?: boolean; linked?: boolean; fallback?: string }>({})
  const [retry, setRetry] = useState(0)
  const locateToken = useRef(0)
  const featured = useMemo(() => places.filter(p => p.featured), [places])
  const nameOf = useCallback((code: string) => places.find(p => p.code === code)?.name ?? code, [places])

  /** 사용자가 조건을 바꾸면 공유 표시를 지우고 주소를 첫 화면으로 돌린다 */
  const update = useCallback((patch: Partial<State> | ((p: State) => Partial<State>)) => {
    setS(prev => ({ ...prev, ...(typeof patch === 'function' ? patch(prev) : patch), shared: null }))
    setDockMsg({})
    if (location.pathname === '/c' || location.search) history.replaceState(null, '', '/')
  }, [])

  const switchMode = useCallback(async (mode: Mode, opts: { shared?: ShareState | null; q?: string | null; err?: string | null } = {}) => {
    let m: Meta | null = null
    try { m = await api.meta(mode) } catch { m = { mode, available: false } }
    setMeta(m)
    const base = fresh(mode, m)
    if (opts.shared) {
      const sh = opts.shared
      setS({ ...base, codes: mode === 'saved' ? ['POI009'] : sh.codes, start: sh.start, end: sh.end, shift: sh.shift, tags: sh.tags, shared: sh })
    } else {
      setS({ ...base, notices: opts.err === 'link' ? ['열 수 없는 링크예요. 처음 화면을 보여드려요.'] : [] })
    }
    setReady(true)
    return m
  }, [])

  // 첫 로드: 장소·출발 지역, 모드 결정(공유 링크 → ?m → 실시간 가능 여부)
  useEffect(() => {
    (async () => {
      try {
        const [pl, og] = await Promise.all([api.places(), api.origins()])
        setPlaces(pl.places); setOrigins(og.origins)
      } catch { setFatal('서버에 연결하지 못했어요. 잠시 뒤 다시 열어 주세요.'); return }
      const url = new URL(location.href)
      const shared = url.pathname === '/c' ? decodeShare(url.searchParams) : null
      if (url.pathname === '/c' && !shared) history.replaceState(null, '', '/?err=link')
      const live = await api.meta('live').catch(() => null)
      setLiveAvailable(!!live?.available)
      const qm = url.searchParams.get('m') as Mode | null
      const mode: Mode = shared?.mode ?? (qm && ['live', 'syn', 'saved'].includes(qm) ? qm : live?.available ? 'live' : 'syn')
      const m = await switchMode(mode, { shared, err: url.pathname === '/c' && !shared ? 'link' : url.searchParams.get('err') })
      const q = url.pathname !== '/c' ? url.searchParams.get('q') : null
      if (q) void runSearch(q, mode, m)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* ---------- 입력 해석 ---------- */
  const runSearch = useCallback(async (text: string, mode = s.mode, m = meta) => {
    const q = text.trim()
    if (!q) { update(fresh(mode, m)); return }
    setResult({ kind: 'loading' })
    let r: Interpretation
    try { r = await api.interpret(q) } catch { r = parseRules(q) }
    applyInterpretation(r, q, mode, m)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.mode, meta, places])

  function applyInterpretation(r: Interpretation, q: string, mode: Mode, m: Meta | null) {
    const base = fresh(mode, m)
    const notices = [...r.notices]
    if (r.error) { update({ ...base, query: q, codes: [], error: r.error, notices, via: r.via }); return }
    if (r.intent === 'fromHere') { startHere({ tags: r.activities, notices, query: q, via: r.via }); return }
    let codes = r.places.filter(p => p.status === 'ok' && p.code).map(p => p.code!)
    let confirm = r.places.filter(p => p.status === 'confirm')
    if (mode === 'syn') {
      // 후보 둘 이상 중 이 모드에서 볼 수 있는 곳이 하나뿐이면 그곳으로 정한다(‘빼고 비교’ 선택지는 제외)
      const fs = new Set(featured.map(p => p.code))
      confirm = confirm.filter(m => {
        const real = (m.options ?? []).filter(o => o.code)
        const usable = real.filter(o => fs.has(o.code!))
        if (real.length >= 2 && usable.length === 1) {
          if (!codes.includes(usable[0].code!)) codes.push(usable[0].code!)
          notices.push(`‘${m.raw}’${hasBatchim(m.raw) ? '은' : '는'} 체험판에 있는 ${joRo(usable[0].name)} 봤어요.`)
          return false
        }
        return true
      })
      const drop = codes.filter(c => !fs.has(c))
      if (drop.length) notices.push('체험판 20곳에 없는 구역은 뺐어요. ' + drop.map(nameOf).join(', '))
      codes = codes.filter(c => fs.has(c))
      if (!codes.length && !confirm.length && drop.length) {
        update({ ...base, query: q, error: '체험판에는 대표 20곳만 있어요. 실시간 데이터에서 다시 찾아보세요.', notices, via: r.via }); return
      }
    }
    let [start, end] = r.timeGiven && r.start !== null && r.end !== null ? [r.start, r.end] : defaultWindow(mode, m)
    if (!r.timeGiven) {
      if (r.stayHours) end = start + r.stayHours
      notices.push(`시간을 정하지 않아 ${windowText(start, end)}로 비교했어요. 아래에서 바꿀 수 있어요.`)
    }
    const hz = mode === 'syn' ? { first: 14, last: 22 } : m?.horizon
    if (hz && (start < hz.first || end > hz.last)) {
      const len = Math.min(end - start, hz.last - hz.first)
      start = Math.max(hz.first, Math.min(start, hz.last - len)); end = start + len
      notices.push(`지금 비교할 수 있는 시간은 ${windowText(hz.first, hz.last)}예요. ${windowText(start, end)}로 바꿨어요.`)
    }
    update({
      ...base, query: q, codes, confirm, start, end, tags: r.activities, notices, via: r.via,
      shift: codes.length + confirm.length === 1,
    })
  }

  function chooseConfirm(m: PlaceMention, code: string | null) {
    update(p => {
      const confirm = p.confirm.filter(x => x !== m)
      const codes = code && !p.codes.includes(code) && p.codes.length < 3 ? [...p.codes, code] : p.codes
      const notices = code === 'POI006' ? [...p.notices, '종로·청계 관광특구는 종로3가 주변의 넓은 구역이에요.'] : p.notices
      const error = !codes.length && !confirm.length ? '비교할 장소가 없어요. 다른 장소를 입력해 보세요.' : null
      return { confirm, codes, notices, error, shift: codes.length + confirm.length === 1 }
    })
  }

  /* ---------- 지금 여기서 ---------- */
  function startHere(extra: Partial<State> = {}) {
    update(p => ({
      ...fresh(p.mode === 'saved' ? 'syn' : p.mode, meta), ...extra,
      here: { origin: null, choosing: true, msg: '', range: 60, stay: 2 },
    }))
    if (s.mode === 'saved') void switchMode('syn').then(() => locate())
    else locate()
  }

  function locate() {
    const token = ++locateToken.current
    const setMsg = (msg: string, origin: OriginPick | null = null) =>
      setS(p => (p.here && token === locateToken.current ? { ...p, here: { ...p.here, msg, origin: origin ?? p.here.origin, choosing: !origin } } : p))
    if (!('geolocation' in navigator)) { setMsg('이 브라우저는 위치를 지원하지 않아요. 출발 지역을 골라 주세요.'); return }
    setMsg('현재 위치를 확인하고 있어요. 아래에서 출발 지역을 골라도 돼요.')
    navigator.geolocation.getCurrentPosition(pos => {
      const { latitude: lat, longitude: lng, accuracy } = pos.coords
      if (!inSeoul(lat, lng)) { setMsg('서울 밖 위치예요. 출발 지역을 골라 주세요.'); return }
      setMsg(accuracy > MAX_ACCURACY_M ? `위치가 정확하지 않아요(오차 약 ${Math.round(accuracy / 1000)}km). 출발 지역을 직접 골라도 돼요.` : '', { name: '현재 위치', lat, lng, kind: 'gps' })
    }, err => {
      setMsg(err.code === err.PERMISSION_DENIED ? '위치 권한이 꺼져 있어요. 출발 지역을 골라 주세요.' : '위치를 가져오지 못했어요. 출발 지역을 골라 주세요.')
    }, { timeout: 8000, maximumAge: 60_000, enableHighAccuracy: false })
  }

  function pickOrigin(o: Origin) {
    locateToken.current++
    saveRecent(o.id)
    update(p => ({ here: { ...(p.here ?? { range: 60, stay: 2 }), origin: { name: o.name, lat: o.lat, lng: o.lng, kind: o.kind, id: o.id }, choosing: false, msg: '' } as HereState, pick: [] }))
  }

  /* ---------- 결과 불러오기 ---------- */
  const view = s.error ? 'blocked' : s.here && !s.codes.length ? 'here' : s.codes.length ? 'compare' : s.confirm.length ? 'blocked' : 'explore'
  const nowMinutes = s.mode === 'live' ? kstNow().minutes : meta?.now?.minutes ?? 15 * 60 + 20

  useEffect(() => {
    if (!ready || !places.length) return
    let stale = false
    const done = (r: Result) => { if (!stale) setResult(r) }
    const failed = (e: unknown) => done({ kind: 'error', message: e instanceof ApiFailure ? e.message : '지금은 전망을 가져오지 못했어요.', code: e instanceof ApiFailure ? e.code : 'ERROR' })
    if (view === 'blocked') { setResult({ kind: 'idle' }); return }
    if (view === 'here') {
      const h = s.here!
      if (!h.origin) { setResult({ kind: 'idle' }); return }
      const horizon = s.mode === 'syn' ? { first: 14, last: 22 } : meta?.horizon ?? { first: kstNow().hour + 1, last: kstNow().hour + 12 }
      const { items, skipped } = planFromOrigin({ origin: h.origin, nowMinutes, rangeMin: h.range, stayHours: h.stay, places: featured, tags: s.tags, horizon })
      if (!items.length) { setResult({ kind: 'here', data: null, items, skipped, local: explainHere([], { rangeMin: h.range, arrivalOf: () => 0 }) }); return }
      setResult({ kind: 'loading' })
      api.nearbyRank({ mode: s.mode, items: items.map(({ code, start, end }) => ({ code, start, end })) })
        .then(served => {
          const ranked = rankHere(items, served.rows, h.range, served.excluded)
          const byItem = new Map(items.map(i => [i.code, i]))
          const data: HereResult = {
            ...served,
            rows: ranked.rows.slice(0, HERE_LIMIT).map(r => ({ ...r, cells: r.levels, wide: byItem.get(r.code)?.wide ?? false, arr: byItem.get(r.code)?.arrival })),
            total: ranked.rows.length, excluded: ranked.excluded, bad: ranked.bad, explanation: ranked.explanation,
          }
          done({ kind: 'here', data, items, skipped })
        }, failed)
      return () => { stale = true }
    }
    setResult({ kind: 'loading' })
    if (view === 'compare') {
      api.compare({ mode: s.mode, codes: s.codes, start: s.start, end: s.end, shift: s.shift, tags: s.tags, allowed: s.fromHere?.allowed })
        .then(data => done({ kind: 'compare', data }), failed)
    } else {
      api.rankings({ mode: s.mode, start: s.start, end: s.end, shift: s.shift, tags: s.tags }).then(data => done({ kind: 'rank', data }), failed)
    }
    return () => { stale = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, places.length, view, s.mode, s.codes.join(), s.start, s.end, s.shift, s.tags.join(), s.here?.origin, s.here?.range, s.here?.stay, meta, retry])

  /* ---------- 공유·복사 ---------- */
  const top = result.kind === 'compare' && !result.data.bad ? result.data.rows[0] : undefined
  function shareUrl() {
    const src = result.kind === 'compare' && result.data.sourceTime ? stampOf(result.data.sourceTime) : undefined
    return `${location.origin}/c?` + encodeShare({ mode: s.mode, codes: s.codes, start: s.start, end: s.end, shift: s.shift, tags: s.tags, pick: top ? { code: top.code, start: top.start } : undefined, src })
  }
  function basisShort() {
    if (s.mode === 'saved') return '서울시 2026.12.12 16:00 기준 전망'
    if (s.mode === 'syn') return '널널 가상 데이터'
    return `서울시 ${hhmm(result.kind === 'compare' ? result.data.sourceTime : meta?.sourceTime)} 기준 전망`
  }
  async function copyPlan() {
    if (!top) return
    const last = LEVEL_NAMES[top.levels[top.levels.length - 1]]
    const day = s.mode === 'saved' ? '12월 12일' : '오늘'
    const msg = `${day} ${hourLabel(top.start)}에 ${top.name}에서 만나자. ${hourLabel(top.end)}까지 정각별 전망은 ${top.levels.map(l => LEVEL_NAMES[l]).join(' → ')}${hasBatchim(last) ? '이야' : '야'}. (${basisShort()}) ${shareUrl()}`
    try { await navigator.clipboard.writeText(msg); setDockMsg({ copied: true }); setTimeout(() => setDockMsg({}), 2000) }
    catch { setDockMsg({ fallback: msg }) }
  }
  async function shareLink() {
    if (!top) return
    const url = shareUrl()
    try {
      if (navigator.share) { await navigator.share({ title: '널널', text: `${hourLabel(top.start)} ${top.name} 어때?`, url }); return }
      await navigator.clipboard.writeText(url); setDockMsg({ linked: true }); setTimeout(() => setDockMsg({}), 2000)
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return
      setDockMsg({ fallback: url })
    }
  }

  /* ---------- 그리기 ---------- */
  if (fatal) return <main className="wrap"><p className="status">{fatal}</p></main>
  if (!ready) return <main className="wrap"><p className="status">불러오는 중이에요</p></main>

  const hz = s.mode === 'syn' ? { first: 14, last: 22 } : meta?.horizon ?? { first: 0, last: 24 }
  const modeLabel = s.mode === 'live'
    ? <><b>실시간</b>{meta?.available === false ? '연결 안 됨' : hhmm(meta?.sourceTime) ? hhmm(meta?.sourceTime) + ' 기준' : '확인 중'}</>
    : s.mode === 'saved' ? <><b>저장된 전망</b>16:00 기준</> : <><b>가상 체험</b>20곳</>
  const strip = s.mode === 'syn' ? '가상 데이터로 보는 체험판이에요' : s.mode === 'saved' ? '2026년 12월 12일에 저장한 서울시 전망이에요' : ''
  const basis = (r: { sourceTime: string | null; fetchedAt: string | null }) =>
    s.mode === 'saved' ? '서울시 광화문·덕수궁 전망 · 인구 기준 2026.12.12 16:00 · 조회 16:32. 이후 실제 혼잡도가 아니에요.'
      : s.mode === 'syn' ? '가상 데이터예요. 실제 서울의 혼잡도가 아니에요.'
        : `서울시 실시간 인구데이터 · 인구 기준 ${hhmm(r.sourceTime)} / 조회 ${isoClock(r.fetchedAt)}.`
  const setTime = (start: number, end: number) => update({ start, end: Math.min(Math.max(end, start + 1), start + 12, hz.last), pick: [] })
  const toggleTag = (g: Tag) => update(p => ({ tags: p.tags.includes(g) ? p.tags.filter(x => x !== g) : [...p.tags, g], pick: [] }))

  const parsedLine = view !== 'here' && !(s.here && s.here.choosing && !s.codes.length) && (
    <div className="parsed">
      <span><span className="k">장소</span><span className="chip">{s.codes.length ? s.codes.map(nameOf).join(' · ') : s.confirm.length ? '장소 확인 중' : '전체 대표 장소'}</span>
        {s.via === 'rules' && s.query && <span className="via">간단 해석</span>}</span>
      <span><span className="k">시간</span>
        <HourSelect id="from" label="도착 시각" from={hz.first} to={hz.last - 1} value={s.start} onChange={h => setTime(h, s.end)} />→
        <HourSelect id="to" label="떠날 시각" from={s.start + 1} to={Math.min(hz.last, s.start + 12)} value={s.end} onChange={h => setTime(s.start, h)} />
      </span>
      {s.mode !== 'saved' && <TagChips tags={s.tags} onToggle={toggleTag} />}
      {s.end < hz.last && <span><button type="button" className="later" aria-pressed={s.shift} onClick={() => update(p => ({ shift: !p.shift }))}>한 시간 늦게도</button></span>}
    </div>
  )

  const hereLine = s.here && !s.codes.length && (s.here.choosing || !s.here.origin
    ? <OriginPicker msg={s.here.msg} origins={origins} recent={readRecent(origins)} onGps={locate} onPick={pickOrigin} />
    : <>
      <div className="parsed">
        <span><span className="k">출발</span><span className="chip">{s.here.origin.name}</span>
          <button type="button" className="later" onClick={() => setS(p => ({ ...p, here: { ...p.here!, choosing: true, msg: '' } }))}>바꾸기</button></span>
        <Seg label="이동" options={[[30, '30분 안'], [60, '1시간 안']]} value={s.here.range} onChange={v => update(p => ({ here: { ...p.here!, range: v as 30 | 60 }, pick: [] }))} />
        <Seg label="머묾" options={[[1, '1시간'], [2, '2시간']]} value={s.here.stay} onChange={v => update(p => ({ here: { ...p.here!, stay: v as 1 | 2 }, pick: [] }))} />
        <TagChips tags={s.tags} onToggle={toggleTag} />
      </div>
      {s.here.msg && <div className="confirm"><p>{s.here.msg}</p></div>}
    </>)

  return (
    <>
      <TopBar label={modeLabel} onHome={() => { locateToken.current++; history.replaceState(null, '', '/'); void switchMode(s.mode === 'saved' ? (liveAvailable ? 'live' : 'syn') : s.mode) }} onMode={() => setSheet(true)} />
      {strip && <div className="strip">{strip}</div>}
      <main className="wrap">
        {s.mode !== 'saved' && (
          <Ask query={s.query} setQuery={q => setS(p => ({ ...p, query: q }))} onSubmit={q => void runSearch(q)} onHere={() => startHere()} examples={EXAMPLES[s.mode]} hideHere={false} />
        )}
        {s.shared && <SharedBanner shared={s.shared} nameOf={nameOf} result={result} />}
        {hereLine}
        {parsedLine}
        <ConfirmBox notices={s.notices} confirm={s.confirm} onChoose={chooseConfirm} />
        <div id="out">{renderResult()}</div>
      </main>
      {renderDock()}
      <ModeSheet open={sheet} mode={s.mode} liveAvailable={liveAvailable} onClose={() => setSheet(false)} onPick={m => { setSheet(false); history.replaceState(null, '', '/'); void switchMode(m) }} />
    </>
  )

  function renderResult() {
    if (view === 'blocked') return <div className="empty">{s.error ?? '위에서 장소를 확인하면 결과가 나와요.'}</div>
    if (result.kind === 'loading') return <p className="status">전망을 불러오고 있어요</p>
    if (result.kind === 'error') {
      return (
        <section className="answer warn">
          <h1>지금은 전망을 가져오지 못했어요</h1>
          <p>{result.message} <a href={SOURCE_URL} target="_blank" rel="noreferrer">서울시 원문 보기</a></p>
          <button className="retry" onClick={() => setRetry(x => x + 1)}>다시 시도</button>
        </section>
      )
    }
    if (result.kind === 'compare' && view === 'compare') return renderCompare(result.data)
    if (result.kind === 'rank' && view === 'explore') return renderExplore(result.data)
    if (result.kind === 'here' && view === 'here') return renderHere(result)
    return null
  }

  function renderCompare(d: CompareResult) {
    const multi = new Set(d.rows.map(r => r.code)).size > 1
    const first = d.rows[0]
    const eyebrow = (s.fromHere ? `${s.fromHere.originName}에서 출발 · ` : '') +
      (s.mode === 'saved' ? '같은 2시간, 언제 갈까' : multi ? '같은 시간, 어디가 덜 붐빌까' : '같은 길이, 언제 갈까') +
      (first ? ` · ${hourLabel(first.start)} → ${hourLabel(first.end)}` : '')
    if (!first) {
      return <>
        <section className="answer warn"><div className="eyebrow">{eyebrow}</div><h1>비교할 수 있는 구간이 없어요</h1><p>{d.excluded.map(e => `${e.name}: ${e.reason}`).join(' · ') || '시간을 바꿔 보세요.'}</p></section>
        <section className="board">{d.excluded.map(e => <ExcludedRow key={e.code} name={e.name} reason={e.reason} />)}</section>
      </>
    }
    const span = d.span!
    return <>
      <Answer eyebrow={eyebrow} e={d.explanation} />
      {d.partial && <p className="note">{d.rows.length && new Set(d.rows.map(r => r.code)).size === 1 && s.codes.length > 1 ? '한 곳만 확인돼 단독 전망으로 보여드려요.' : '확인 가능한 후보 기준이에요.'}</p>}
      <section className="board" aria-label="정각별 전망표">
        {d.rows.map(r => {
          const win = !d.bad && r.rank === 1
          return <BoardRowView key={r.code + r.start} row={r} from={span.from} to={span.to} win={win} rank={r.rank}
            title={multi ? r.name : `${hourLabel(r.start)}에 가면`}
            meta={<>{multi ? windowText(r.start, r.end) : `${r.name} · ${windowText(r.start, r.end)}`} · 가장 붐빌 때 {LEVEL_NAMES[r.key[0]]}{r.wide && <span className="wide">넓은 구역</span>}</>} />
        })}
        {d.excluded.map(e => <ExcludedRow key={e.code} name={e.name} reason={e.reason} />)}
      </section>
      {d.alternativesOffered && renderAlternatives(d)}
      {s.tags.length > 0 && <p className="note">지정한 장소는 모두 비교해요. 활동 태그는 근처 대안을 고를 때만 써요.</p>}
      {s.tags.includes('노을') && <p className="note">노을은 장소의 특징이에요. 실제 일몰 시각과 날씨는 반영하지 않았어요.</p>}
      <Legend basis={basis(d)} />
    </>
  }

  function renderAlternatives(d: CompareResult) {
    const base = d.rows[0]
    return (
      <section className="alts" aria-label="근처에서 덜 붐비는 곳">
        <div className="alts-h"><h3>근처에서 덜 붐비는 곳</h3><span>{base.name}에서 {d.radiusKm}km 안 · 같은 {windowText(base.start, base.end)}</span></div>
        {!d.alternatives.length && <p className="note">근처에 더 한적한 곳이 없어요. {!s.shift && base.end < hz.last && <button type="button" className="later" onClick={() => update({ shift: true })}>한 시간 늦게도 비교</button>}</p>}
        {d.alternatives.map(a => (
          <div className="brow" key={a.code}>
            <div className="bhead">
              <strong>{a.name}</strong><small>{base.name}에서 {a.d.toFixed(1)}km · 가장 붐빌 때 {LEVEL_NAMES[a.key[0]]}{a.wide && <span className="wide">넓은 구역</span>}</small>
              <button type="button" className="later" style={{ marginLeft: 'auto' }} onClick={() => { update({ codes: [base.code, a.code], start: a.start, end: a.end, shift: false, confirm: [], notices: [], error: null }); scrollTo({ top: 0, behavior: 'smooth' }) }}>같이 비교</button>
            </div>
            <CellsInline a={a} />
          </div>
        ))}
      </section>
    )
  }

  function renderExplore(d: RankResult) {
    const togglePick = (code: string) => update(p => ({ pick: p.pick.includes(code) ? p.pick.filter(x => x !== code) : [...p.pick, code] }))
    return <>
      <div className="listhead"><h2>덜 붐비는 순{s.tags.length ? ' · ' + s.tags.join(' + ') : ''}</h2><span>{d.total}곳 중 {d.rows.length}곳</span></div>
      {!d.rows.length
        ? <div className="empty">{d.total ? '이 시간에 비교할 수 있는 곳이 없어요. 시간을 바꿔 보세요.' : '모든 활동에 맞는 곳이 없어요. 활동을 하나만 골라 보세요.'}</div>
        : <section className="board">
          {d.rows.map(r => <BoardRowView key={r.code} row={r} from={r.start} to={r.end} win={r.rank === 1} rank={r.rank} title={r.name}
            meta={<>{(places.find(p => p.code === r.code)?.tags ?? []).slice(0, 2).join(' · ')}{s.shift ? ' · ' + windowText(r.start, r.end) : ''}</>}
            pick={{ checked: s.pick.includes(r.code), disabled: !s.pick.includes(r.code) && s.pick.length >= 3, onChange: () => togglePick(r.code) }} />)}
        </section>}
      <Legend basis={basis(d)} extra="가장 붐비는 정각부터 차례로 비교해요. 방문자 수 기준 인기 순위는 아니에요." />
    </>
  }

  function renderHere(r: Extract<Result, { kind: 'here' }>) {
    const h = s.here!
    const rng = rangeLabel(h.range)
    const e = r.data?.explanation ?? r.local!
    const togglePick = (code: string) => update(p => ({ pick: p.pick.includes(code) ? p.pick.filter(x => x !== code) : [...p.pick, code] }))
    const late = r.skipped.filter(x => x.reason !== 'far').length
    const extra = (s.mode === 'syn' ? '체험판은 오늘 15:20에 출발한다고 보고 계산해요. ' : '') +
      '이동 시간은 직선거리로 추정한 시간이에요. 실제 경로와 다를 수 있어요.' + (late ? ` ${hourLabel(Math.min(hz.last, 23))} 안에 끝나지 않는 ${late}곳은 뺐어요.` : '')
    const rows = r.data?.rows ?? []
    return <>
      <Answer eyebrow={`지금 ${h.origin!.name}에서 출발하면 · ${rng} 안`} e={e} />
      {rows.length > 0 && <>
        <div className="listhead"><h2>갈 수 있는 곳</h2><span>덜 붐비는 순 · {r.data!.total}곳</span></div>
        <section className="board">
          {rows.map(x => <BoardRowView key={x.code} row={x} from={x.start} to={x.end} win={!r.data!.bad && x.rank === 1} rank={x.rank} title={x.name}
            meta={<>약 {x.t}분 · 직선 {x.d!.toFixed(1)}km · {windowText(x.start, x.end)}{x.wide && <span className="wide">넓은 구역</span>}</>}
            pick={{ checked: s.pick.includes(x.code), disabled: !s.pick.includes(x.code) && s.pick.length >= 3, onChange: () => togglePick(x.code) }} />)}
          {r.data!.excluded.map(x => <ExcludedRow key={x.code} name={x.name} reason={x.reason} />)}
        </section>
      </>}
      <Legend basis={r.data ? basis(r.data) : basis({ sourceTime: meta?.sourceTime ?? null, fetchedAt: meta?.fetchedAt ?? null })} extra={extra} />
    </>
  }

  function renderDock() {
    const fallback = dockMsg.fallback && <div className="fallback">{dockMsg.fallback}</div>
    if ((view === 'explore' || view === 'here') && s.pick.length) {
      const items = result.kind === 'here' ? result.items : []
      return (
        <div className="dock"><div className="in">
          <span className="sum">{s.pick.map(nameOf).join(' · ')}</span>
          <button className="primary" onClick={() => {
            if (view === 'here' && s.here?.origin) {
              const stay = s.here.stay
              const arrStart = Math.max(...s.pick.map(c => items.find(i => i.code === c)?.start ?? hz.first))
              const start = Math.min(arrStart, hz.last - stay)
              update({ codes: [...s.pick], pick: [], start, end: start + stay, shift: false, notices: [`${s.here.origin.name}에서 모두 도착할 수 있는 ${hourLabel(start)}부터 비교해요.`], fromHere: { originName: s.here.origin.name, allowed: items.map(i => i.code) } })
            } else {
              update(p => ({ codes: [...p.pick], pick: [], shift: p.pick.length === 1, notices: [] }))
            }
            scrollTo({ top: 0, behavior: 'smooth' })
          }}>{s.pick.length === 1 ? '시간 비교' : `${s.pick.length}곳 비교`}</button>
        </div>{fallback}</div>
      )
    }
    if (view === 'compare' && top) {
      return (
        <div className="dock"><div className="in">
          <span className="sum">{hourLabel(top.start)} {top.name}</span>
          <button className="secondary" onClick={() => void shareLink()}>{dockMsg.linked ? '복사했어요' : '링크 공유'}</button>
          <button className="primary" onClick={() => void copyPlan()}>{dockMsg.copied ? '복사했어요' : '약속 문구 복사'}</button>
        </div>{fallback}</div>
      )
    }
    return null
  }
}

function CellsInline({ a }: { a: { start: number; end: number; levels: number[] } }) {
  return (
    <div className="cells" style={{ ['--n' as string]: a.levels.length }}>
      {a.levels.map((l, i) => (
        <div className="cell" key={i}><span className="h">{hourLabel(a.start + i)}</span><span className={'b l' + l}>{LEVEL_NAMES[l]}</span></div>
      ))}
    </div>
  )
}

function SharedBanner({ shared, nameOf, result }: { shared: ShareState; nameOf: (c: string) => string; result: Result }) {
  const pickName = shared.pick ? nameOf(shared.pick.code) : null
  const len = shared.end - shared.start
  const lines: string[] = []
  if (result.kind === 'compare') {
    const d = result.data
    if (shared.mode === 'live' && shared.src && d.sourceTime && stampOf(d.sourceTime) !== shared.src) lines.push('보낸 뒤 전망이 바뀌었을 수 있어요. 지금 전망으로 다시 계산했어요.')
    const top = !d.bad ? d.rows[0] : undefined
    if (shared.pick && (!top || top.code !== shared.pick.code || top.start !== shared.pick.start))
      lines.push(top ? `보낸 뒤 결과가 바뀌었어요. 지금은 ${top.name} ${hourLabel(top.start)}가 가장 덜 붐벼요.` : '보낸 뒤 결과가 바뀌었어요. 지금은 덜 붐비는 선택지가 없어요.')
  }
  return (
    <div className="shared" role="status">
      <b>일행이 고른 비교예요</b>{pickName && ` · ${pickName} ${windowText(shared.pick!.start, shared.pick!.start + len)}`}<br />
      <span>{shared.mode === 'live' ? '열 때의 최신 전망으로 다시 계산해요.' : '보낸 사람과 같은 데이터로 보여드려요.'} 조건을 바꾸면 내 비교로 이어져요.</span>
      {lines.map(l => <span key={l}><br />{l}</span>)}
    </div>
  )
}
