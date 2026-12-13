import { describe, expect, it } from 'vitest'
import { decodeShare, encodeShare, type ShareState } from './shareLink'

const s: ShareState = { mode: 'live', codes: ['POI101', 'POI093'], start: 17, end: 19, shift: false, tags: ['산책'], pick: { code: 'POI093', start: 17 }, src: '202612131600' }

describe('공유 링크', () => {
  it('왕복 변환', () => expect(decodeShare(new URLSearchParams(encodeShare(s)))).toEqual(s))
  it('PRD 예시를 읽는다', () => {
    const d = decodeShare(new URLSearchParams('m=live&p=POI101,POI093&s=17&e=19&pick=POI093-17&src=202612131600'))
    expect(d).toMatchObject({ mode: 'live', codes: ['POI101', 'POI093'], start: 17, end: 19, pick: { code: 'POI093', start: 17 } })
  })
  it('위치·검색어를 담지 않는다', () => {
    const q = encodeShare(s)
    expect(q).not.toMatch(/lat|lng|q=/)
  })
  it.each([
    ['m=foo&p=POI101&s=17&e=19'],
    ['m=live&p=POI999&s=17&e=19'],
    ['m=live&p=POI101,POI093,POI095,POI094&s=17&e=19'],
    ['m=live&p=POI101&s=19&e=17'],
    ['m=live&p=POI101&s=17&e=19&lat=37.5'],
    ['m=live&p=POI101&s=17&e=19&pick=POI093-17'],
    ['m=live&p=POI101,POI101&s=17&e=19'],
    ['m=live&p=POI101&s=17&e=19&t=수영'],
  ])('잘못된 링크는 null: %s', q => expect(decodeShare(new URLSearchParams(q))).toBeNull())
})
