import { useEffect, useRef, type ReactNode } from 'react'
import { LEVEL_NAMES, TAGS, hourLabel, hours, type Explanation, type Level, type Mode, type Origin, type PlaceMention, type Tag } from '@neolneol/shared'
import type { BoardRow } from './api'

export const SOURCE_URL = 'https://data.seoul.go.kr/dataList/OA-21778/A/1/datasetView.do'

export function TopBar({ label, onHome, onMode }: { label: ReactNode; onHome: () => void; onMode: () => void }) {
  return (
    <div className="top"><div className="in">
      <button className="logo" onClick={onHome} aria-label="널널 처음으로">널널</button>
      <button className="mode" onClick={onMode} aria-haspopup="dialog">{label}</button>
    </div></div>
  )
}

export function ModeSheet({ open, mode, liveAvailable, onPick, onClose }: { open: boolean; mode: Mode; liveAvailable: boolean; onPick: (m: Mode) => void; onClose: () => void }) {
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (open) first.current?.focus() }, [open])
  if (!open) return null
  const opts: [Mode, string, string, boolean][] = [
    ['live', '실시간', liveAvailable ? '서울시 실시간 인구데이터 · 10분마다 갱신' : '지금은 연결할 수 없어요', !liveAvailable],
    ['syn', '가상 체험', '서울 20곳 · 합성한 혼잡도', false],
    ['saved', '저장된 전망', '광화문·덕수궁 · 2026.12.12 16:00 기준 실제 응답', false],
  ]
  return (
    <div className="sheet" onClick={e => { if (e.target === e.currentTarget) onClose() }} onKeyDown={e => { if (e.key === 'Escape') onClose() }}>
      <div className="panel" role="dialog" aria-modal="true" aria-label="데이터 선택">
        <h3>어떤 데이터로 볼까요</h3>
        {opts.map(([m, title, desc, disabled], i) => (
          <button key={m} ref={i === 0 ? first : undefined} className="opt" aria-pressed={m === mode} disabled={disabled} onClick={() => onPick(m)}>
            <b>{title}</b><span>{desc}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

export function Ask({ query, setQuery, onSubmit, onHere, examples, hideHere }: {
  query: string; setQuery: (q: string) => void; onSubmit: (q: string) => void; onHere: () => void; examples: string[]; hideHere: boolean
}) {
  return (
    <form className="ask" onSubmit={e => { e.preventDefault(); onSubmit(query) }}>
      <label htmlFor="q">어디를, 몇 시부터 몇 시까지?</label>
      <div className="field">
        <input id="q" maxLength={150} autoComplete="off" placeholder="성수 vs 홍대 17~19시" value={query} onChange={e => setQuery(e.target.value)} />
        <button type="submit">비교</button>
      </div>
      <div className="ex">
        {examples.map(t => <button type="button" key={t} onClick={() => { setQuery(t); onSubmit(t) }}>{t}</button>)}
      </div>
      <p className="privacy">개인정보를 입력하지 마세요. 검색어는 저장하지 않아요.</p>
      {!hideHere && <button type="button" className="here" onClick={onHere}>지금 여기서 찾기</button>}
    </form>
  )
}

export function HourSelect({ id, label, from, to, value, onChange }: { id: string; label: string; from: number; to: number; value: number; onChange: (h: number) => void }) {
  return (
    <select id={id} aria-label={label} value={value} onChange={e => onChange(Number(e.target.value))}>
      {hours(from, Math.max(from, to)).map(h => <option key={h} value={h}>{h < 24 ? `${h}:00` : hourLabel(h)}</option>)}
    </select>
  )
}

export function TagChips({ tags, onToggle }: { tags: Tag[]; onToggle: (t: Tag) => void }) {
  return (
    <span><span className="k">활동</span>
      {TAGS.map(g => <button key={g} type="button" className={'chip' + (tags.includes(g) ? '' : ' off')} aria-pressed={tags.includes(g)} onClick={() => onToggle(g)}>{g}</button>)}
    </span>
  )
}

export function Seg<T extends number>({ label, options, value, onChange }: { label: string; options: [T, string][]; value: T; onChange: (v: T) => void }) {
  return (
    <span><span className="k">{label}</span>
      <span className="seg" role="group" aria-label={label}>
        {options.map(([v, t]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{t}</button>)}
      </span>
    </span>
  )
}

export function ConfirmBox({ notices, confirm, onChoose }: { notices: string[]; confirm: PlaceMention[]; onChoose: (m: PlaceMention, code: string | null) => void }) {
  if (!notices.length && !confirm.length) return null
  return (
    <div className="confirm" role="status">
      {notices.map(n => <p key={n}>{n}</p>)}
      {confirm.map(m => (
        <p key={m.raw}>
          <b>{m.raw}</b>{m.note?.startsWith(m.raw) ? m.note.slice(m.raw.length) : ' ' + m.note}
          <span className="opts">
            {m.options!.map(o => <button key={o.name} type="button" className={o.code ? '' : 'ghost'} onClick={() => onChoose(m, o.code)}>{o.name}</button>)}
          </span>
        </p>
      ))}
    </div>
  )
}

export function OriginPicker({ msg, origins, recent, onGps, onPick }: { msg: string; origins: Origin[]; recent: Origin | null; onGps: () => void; onPick: (o: Origin) => void }) {
  const gu = origins.filter(o => o.kind === 'gu'), st = origins.filter(o => o.kind === 'station')
  const pick = (id: string) => { const o = origins.find(x => x.id === id); if (o) onPick(o) }
  return (
    <div className="confirm">
      <p><b>어디서 출발하나요?</b>{msg && <><br />{msg}</>}</p>
      <div className="opts">
        <button type="button" onClick={onGps}>현재 위치</button>
        {recent && <button type="button" className="ghost" onClick={() => onPick(recent)}>{recent.name}</button>}
      </div>
      <div className="origin-sel">
        <select aria-label="자치구에서 출발" value="" onChange={e => pick(e.target.value)}>
          <option value="">자치구 고르기</option>
          {gu.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        {st.length > 0 && (
          <select aria-label="주요 역에서 출발" value="" onChange={e => pick(e.target.value)}>
            <option value="">주요 역 고르기</option>
            {st.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        )}
      </div>
    </div>
  )
}

export function Answer({ eyebrow, e, onRetry }: { eyebrow: string; e: Explanation | null; onRetry?: () => void }) {
  if (!e) return null
  const bad = e.kind === 'bad'
  const hourPart = e.hour !== null && e.headline.includes(', ') ? e.headline.split(', ')[0] : null
  return (
    <section className={'answer' + (bad ? ' warn' : '')} aria-live="polite">
      <div className="eyebrow">{eyebrow}</div>
      <h1>{hourPart ? <><span className="t">{hourPart}</span>, {e.headline.slice(hourPart.length + 2)}</> : e.headline}</h1>
      <p>{e.why}{e.relative && <span className="rel">비교한 구간 중 상대적으로 덜 붐비는 곳이에요.</span>}</p>
      {onRetry && <button className="retry" onClick={onRetry}>다시 시도</button>}
    </section>
  )
}

export function Cells({ row, from, to, highlight }: { row: { start: number; end: number; cells: (Level | null)[] }; from: number; to: number; highlight: boolean }) {
  const n = to - from + 1
  return (
    <div className="cells" style={{ ['--n' as string]: n > 6 ? Math.ceil(n / 2) : n }}>
      {hours(from, to).map((h, i) => {
        const inside = h >= row.start && h <= row.end
        const lv = row.cells[i]
        return (
          <div key={h} className={'cell' + (inside ? '' : ' out')}>
            <span className={'h' + (inside && highlight ? ' in' : '')}>{hourLabel(h)}</span>
            {lv == null ? <span className="b na">-</span> : <span className={'b l' + lv}>{LEVEL_NAMES[lv]}</span>}
          </div>
        )
      })}
    </div>
  )
}

export function BoardRowView({ row, from, to, win, rank, title, meta, pick }: {
  row: BoardRow; from: number; to: number; win: boolean; rank?: number; title: string; meta: ReactNode
  pick?: { checked: boolean; disabled: boolean; onChange: () => void }
}) {
  return (
    <div className={'brow' + (win ? ' win' : '')}>
      <div className="bhead">
        {rank !== undefined && <span className="rank">{rank}</span>}
        <strong>{title}</strong><small>{meta}</small>
        {pick && (
          <label className="pick">
            <input type="checkbox" checked={pick.checked} disabled={pick.disabled} onChange={pick.onChange} aria-label={`${title} 비교 선택`} /> 비교
          </label>
        )}
      </div>
      <Cells row={row} from={from} to={to} highlight={win} />
    </div>
  )
}

export function ExcludedRow({ name, reason }: { name: string; reason: string }) {
  return (
    <div className="brow na"><div className="bhead"><span className="rank">-</span><strong>{name}</strong><small>확인 불가 · {reason}</small></div></div>
  )
}

export function Legend({ basis, extra }: { basis: string; extra?: string }) {
  return (
    <div>
      <div className="legend">
        {LEVEL_NAMES.map((l, i) => <span key={l}><i style={{ background: `var(--lv${i})` }} />{l}</span>)}
      </div>
      <p className="basis">
        {extra ? extra + ' ' : ''}{basis} 정각 기준 구역 전망이라 매장 대기나 좌석은 알 수 없어요. 떠나는 정각까지 비교해요. 출처 <a href={SOURCE_URL} target="_blank" rel="noreferrer">서울특별시 열린데이터광장</a>
      </p>
    </div>
  )
}

export const levelText = (l: Level) => LEVEL_NAMES[l]
