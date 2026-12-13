const KST_OFFSET_MS = 9 * 3600_000

export interface KstNow {
  date: string // YYYY-MM-DD
  hour: number
  minute: number
  /** 오늘 00시부터 지난 분 */
  minutes: number
  stamp: string // YYYYMMDDHHmm
}

export function kstNow(ms: number = Date.now()): KstNow {
  const iso = new Date(ms + KST_OFFSET_MS).toISOString()
  const hour = +iso.slice(11, 13), minute = +iso.slice(14, 16)
  return { date: iso.slice(0, 10), hour, minute, minutes: hour * 60 + minute, stamp: iso.slice(0, 16).replace(/[-T:]/g, '') }
}

/** 'YYYY-MM-DD HH:mm' (서울 시각) → epoch ms */
export function parseKst(text: string): number {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/.exec(text)
  if (!m) return NaN
  return Date.parse(`${m[1]}T${m[2]}:${m[3]}:00+09:00`)
}

/** 서울 시각 문자열을 기준 날짜 00시부터의 절대 시각(시)로. 정각이 아니면 null */
export function hourIndex(text: string, baseDate: string): number | null {
  const t = parseKst(text), base = Date.parse(`${baseDate}T00:00:00+09:00`)
  if (Number.isNaN(t) || Number.isNaN(base)) return null
  const h = (t - base) / 3600_000
  return Number.isInteger(h) ? h : null
}

export const stampOf = (text: string) => text.replace(/[^0-9]/g, '').slice(0, 12)

export function hourLabel(h: number): string {
  return h < 24 ? `${h}시` : `다음날 ${h - 24}시`
}
export function clockLabel(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24, m = minutes % 60
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0')
}
export const hours = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i)
