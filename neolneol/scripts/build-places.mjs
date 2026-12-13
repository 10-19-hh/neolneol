// 서울시 주요 121장소 영역 파일(tmp/areas.zip)에서 구역 중심점을 계산해
// shared/src/data/places.json 과 origins.json 을 만든다. 외부 패키지 없음.
//   node scripts/build-places.mjs [areas.zip 경로]
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const zip = process.argv[2] ?? join(root, '..', 'tmp', 'areas.zip')
const WIDE_AREA_KM2 = 1.0
const WIDE_REACH_KM = 1.2

function member(ext) {
  // 압축 안 파일명이 EUC-KR이라 와일드카드로 꺼낸다.
  const out = execFileSync('unzip', ['-p', zip, '*' + ext], { maxBuffer: 64 << 20 })
  if (!out.length) throw new Error('영역 파일에 ' + ext + ' 가 없습니다')
  return out
}

function readDbf(buf) {
  const n = buf.readUInt32LE(4), headerLen = buf.readUInt16LE(8), recLen = buf.readUInt16LE(10)
  const fields = []
  for (let i = 32; buf[i] !== 0x0d; i += 32) fields.push({ name: buf.toString('latin1', i, i + 11).replace(/\0.*$/, ''), len: buf[i + 16] })
  const rows = []
  for (let r = 0; r < n; r++) {
    let off = headerLen + r * recLen + 1
    const row = {}
    for (const f of fields) { row[f.name] = buf.toString('utf8', off, off + f.len).trim(); off += f.len }
    rows.push(row)
  }
  return rows
}

function readShp(buf) {
  const shapes = []
  let off = 100
  while (off < buf.length) {
    const len = buf.readInt32BE(off + 4) * 2
    const c = off + 8
    const type = buf.readInt32LE(c)
    if (type !== 5) throw new Error('폴리곤이 아닌 도형: ' + type)
    const numParts = buf.readInt32LE(c + 36), numPoints = buf.readInt32LE(c + 40)
    const parts = Array.from({ length: numParts }, (_, i) => buf.readInt32LE(c + 44 + i * 4))
    const pts = c + 44 + numParts * 4
    const points = Array.from({ length: numPoints }, (_, i) => [buf.readDoubleLE(pts + i * 16), buf.readDoubleLE(pts + i * 16 + 8)])
    shapes.push(parts.map((s, i) => points.slice(s, parts[i + 1] ?? numPoints)))
    off = c + len
  }
  return shapes
}

const R = 6371.0088
const hav = (a, b, c, d) => { const r = x => x * Math.PI / 180, h = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)) }

// 국지 평면(km)으로 투영해 부호 있는 면적으로 중심을 구한다. 구멍(반시계)은 자동으로 빠진다.
function centroid(rings) {
  const all = rings.flat()
  const lng0 = all.reduce((s, p) => s + p[0], 0) / all.length, lat0 = all.reduce((s, p) => s + p[1], 0) / all.length
  const kx = Math.cos(lat0 * Math.PI / 180) * 111.32, ky = 110.574
  let A = 0, cx = 0, cy = 0
  for (const ring of rings) for (let i = 0; i < ring.length - 1; i++) {
    const x0 = (ring[i][0] - lng0) * kx, y0 = (ring[i][1] - lat0) * ky, x1 = (ring[i + 1][0] - lng0) * kx, y1 = (ring[i + 1][1] - lat0) * ky
    const f = x0 * y1 - x1 * y0
    A += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f
  }
  A /= 2
  if (Math.abs(A) < 1e-9) return { lat: lat0, lng: lng0, areaKm2: 0 }
  return { lng: lng0 + cx / (6 * A) / kx, lat: lat0 + cy / (6 * A) / ky, areaKm2: Math.abs(A) }
}

// 대표 20곳: 별칭·활동 태그 (체험판·목업과 같은 값)
const FEATURED = {
  POI101: { aliases: ['서울숲', '서울숲공원'], tags: ['산책', '데이트'] },
  POI105: { aliases: ['여의도한강', '여의도 한강', '여의도'], tags: ['노을', '산책', '한강', '야경'] },
  POI095: { aliases: ['반포', '반포한강'], tags: ['노을', '한강', '야경', '데이트'] },
  POI093: { aliases: ['뚝섬', '뚝섬한강'], tags: ['한강', '산책', '데이트'] },
  POI094: { aliases: ['망원', '망원한강'], tags: ['한강', '산책', '노을'] },
  POI092: { aliases: ['노들섬', '노들'], tags: ['노을', '산책', '데이트', '야경'] },
  POI068: { aliases: ['성수', '성수동'], tags: ['카페', '데이트'] },
  POI007: { aliases: ['홍대'], tags: ['카페', '데이트'] },
  POI088: { aliases: ['광화문광장'], tags: ['노을', '산책'] },
  POI009: { aliases: ['덕수궁'], tags: ['산책', '야경'] },
  POI006: { aliases: ['종로', '청계천'], tags: ['산책', '야경'] },
  POI008: { aliases: ['경복궁'], tags: ['산책', '데이트'] },
  POI116: { aliases: ['익선', '익선동'], tags: ['카페', '데이트'] },
  POI073: { aliases: ['연남', '연남동'], tags: ['산책', '카페'] },
  POI091: { aliases: ['남산', '남산공원'], tags: ['야경', '노을', '산책'] },
  POI066: { aliases: ['북촌', '북촌한옥마을'], tags: ['산책', '카페'] },
  POI003: { aliases: ['명동'], tags: ['데이트', '야경'] },
  POI078: { aliases: ['인사동'], tags: ['카페', '산책'] },
  POI127: { aliases: ['올림픽공원'], tags: ['산책', '데이트'] },
  POI108: { aliases: ['이촌', '이촌한강'], tags: ['산책', '한강', '노을'] },
}

const names = JSON.parse(readFileSync(join(root, '..', 'validation', 'places.json'), 'utf8'))
const dbf = readDbf(member('.dbf')), shp = readShp(member('.shp'))
if (dbf.length !== shp.length) throw new Error('dbf/shp 레코드 수 불일치')
const geo = {}
dbf.forEach((row, i) => {
  const c = centroid(shp[i])
  const reach = Math.max(...shp[i].flat().map(p => hav(c.lat, c.lng, p[1], p[0])))
  geo[row.AREA_CD] = { ...c, reach, category: row.CATEGORY, nm: row.AREA_NM }
})
const codes = Object.keys(names)
const missing = codes.filter(c => !geo[c]), extra = Object.keys(geo).filter(c => !names[c])
if (missing.length || extra.length) throw new Error('코드 불일치 missing=' + missing + ' extra=' + extra)

const round = x => Math.round(x * 1e5) / 1e5
const places = codes.sort().map(code => {
  const g = geo[code], f = FEATURED[code]
  return {
    code, name: names[code], category: g.category,
    lat: round(g.lat), lng: round(g.lng), coordSource: 'polygon-centroid',
    areaKm2: Math.round(g.areaKm2 * 100) / 100,
    wide: g.areaKm2 > WIDE_AREA_KM2 || g.reach > WIDE_REACH_KM,
    featured: !!f, aliases: f?.aliases ?? [], tags: f?.tags ?? [],
  }
})
writeFileSync(join(root, 'shared/src/data/places.json'), JSON.stringify(places, null, 1) + '\n')

const STATIONS = ['POI014', 'POI055', 'POI033', 'POI119', 'POI015', 'POI040', 'POI029', 'POI045', 'POI046', 'POI054', 'POI039', 'POI038', 'POI017', 'POI034', 'POI050', 'POI036', 'POI043', 'POI053', 'POI063', 'POI072']
// 25개 자치구 청사 좌표 (직접 입력, 근사값)
const GU = [
  ['종로구', 37.5735, 126.9790], ['중구', 37.5638, 126.9976], ['용산구', 37.5326, 126.9905], ['성동구', 37.5634, 127.0369],
  ['광진구', 37.5385, 127.0823], ['동대문구', 37.5744, 127.0396], ['중랑구', 37.6066, 127.0927], ['성북구', 37.5894, 127.0167],
  ['강북구', 37.6396, 127.0257], ['도봉구', 37.6688, 127.0471], ['노원구', 37.6542, 127.0568], ['은평구', 37.6027, 126.9291],
  ['서대문구', 37.5791, 126.9368], ['마포구', 37.5663, 126.9019], ['양천구', 37.5169, 126.8664], ['강서구', 37.5509, 126.8495],
  ['구로구', 37.4954, 126.8874], ['금천구', 37.4569, 126.8955], ['영등포구', 37.5264, 126.8962], ['동작구', 37.5124, 126.9393],
  ['관악구', 37.4784, 126.9516], ['서초구', 37.4837, 127.0324], ['강남구', 37.5172, 127.0473], ['송파구', 37.5145, 127.1059],
  ['강동구', 37.5301, 127.1238],
]
const origins = [
  ...GU.map(([name, lat, lng]) => ({ id: 'gu-' + name, kind: 'gu', name, lat, lng, coordSource: 'manual' })),
  ...STATIONS.map(code => ({ id: 'st-' + code, kind: 'station', name: names[code], lat: round(geo[code].lat), lng: round(geo[code].lng), coordSource: 'polygon-centroid' })),
]
writeFileSync(join(root, 'shared/src/data/origins.json'), JSON.stringify(origins, null, 1) + '\n')

console.log('places', places.length, 'featured', places.filter(p => p.featured).length, 'origins', origins.length)
console.log('wide:', places.filter(p => p.wide).map(p => p.name + '(' + p.areaKm2 + ')').join(', '))
