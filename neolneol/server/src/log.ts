/** 서울시 키가 들어간 경로를 지운다. 로그·에러 메시지 어디에도 키를 남기지 않는다. */
export function mask(text: string): string {
  let out = text.replace(/(openapi\.seoul\.go\.kr:8088\/)[^/\s"']+/g, '$1***')
  const key = process.env.SEOUL_API_KEY?.trim()
  if (key && key.length >= 6) out = out.split(key).join('***')
  return out
}

type Fields = Record<string, unknown>
function write(level: 'info' | 'warn' | 'error', msg: string, fields: Fields = {}) {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields })
  ;(level === 'error' ? console.error : console.log)(mask(line))
}
export const log = {
  info: (m: string, f?: Fields) => write('info', m, f),
  warn: (m: string, f?: Fields) => write('warn', m, f),
  error: (m: string, f?: Fields) => write('error', m, f),
}
