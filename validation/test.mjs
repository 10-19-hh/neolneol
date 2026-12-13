import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import {analyze} from './check.mjs'
import {compare,score,levels} from './rank.mjs'
const read=f=>JSON.parse(readFileSync(new URL(f,import.meta.url)))
const sample=read('sample.json')
const places=read('places.json')
function synthetic(){
  const rows={}
  for(const code of Object.keys(places)){
    const r=structuredClone(sample.rows.POI009)
    r.AREA_CD=code
    r.AREA_NM=places[code]
    rows[code]=r
  }
  return {...sample,mode:'full',rows}
}
test('공개 샘플의 기준 시각을 재사용한다',()=>{
  const r=analyze(sample)
  assert.deepEqual(r.areas.POI009.values,[1,1,0,0])
  assert.deepEqual(r.single.map(x=>x.decision),['B','B'])
  assert.equal(r.cases,undefined)
})
test('가상 전체 동점과 늦은 시각 쏠림',()=>{
  const r=analyze(synthetic())
  assert.equal(r.complete,121)
  assert.equal(r.counts['동점'],20)
  assert.equal(r.diagnostic.valid,10)
  assert.equal(r.diagnostic.later,10)
  assert.equal(r.fixed.later,20)
})
test('가상 반전과 종료 시점 영향',()=>{
  const s=synthetic()
  for(const [code,seq] of [['POI101',[0,1,2,3]],['POI105',[2,1,0,0]]]){
    seq.forEach((n,i)=>s.rows[code].FCST_PPLTN[i].FCST_CONGEST_LVL=levels[n])
  }
  const r=analyze(s)
  assert.deepEqual(r.cases.slice(0,4).map(v=>v.winner),['A','B','동점','B'])
  assert.equal(r.diagnostic.reversals,1)
  assert.equal(r.diagnostic.exitChanged,2)
})
test('코드 불일치, 대체값, 누락, 60분 경과, 미지원',()=>{
  const s=synthetic()
  s.rows.POI101.AREA_CD='POI009'
  s.rows.POI105.REPLACE_YN='Y'
  s.rows.POI093.FCST_PPLTN=[]
  s.rows.POI007.PPLTN_TIME='2026-12-12 15:32'
  s.rows.POI008.FCST_YN='N'
  const r=analyze(s)
  assert.deepEqual(r.flags,{Y:119,N:1,unknown:1})
  assert.equal(r.complete,116)
  assert.equal(r.counts['비교 불가'],16)
})
test('자정과 극단값',()=>{
  const s=synthetic()
  s.ended='2026-12-12T14:30:00Z'
  for(const row of Object.values(s.rows)) row.PPLTN_TIME='2026-12-12 23:00'
  assert.equal(analyze(s).counts['비교 불가'],20)
  assert.equal(compare(score([3,0]),score([3,3])),'양쪽 붐빔')
  assert.equal(compare(score([0,null]),'01'),'비교 불가')
})
