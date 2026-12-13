import placesJson from './data/places.json'
import originsJson from './data/origins.json'
import type { Origin, Place } from './types'

export const PLACES = placesJson as Place[]
export const ORIGINS = originsJson as Origin[]
const BY_CODE = new Map(PLACES.map(p => [p.code, p]))
export const byCode = (code: string) => BY_CODE.get(code)
export const FEATURED = PLACES.filter(p => p.featured)
export const isCode = (code: string) => BY_CODE.has(code)
