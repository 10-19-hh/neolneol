import {readFileSync,writeFileSync,existsSync,renameSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {score,compare,levels} from './rank.mjs'
const places=JSON.parse(readFileSync(new URL('places.json',import.meta.url)))
const pairs=[['POI101','POI105'],['POI095','POI093'],['POI007','POI068'],['POI003','POI116'],['POI009','POI008']]
const kst = ms => new Date(ms+9*3600000).toISOString().slice(0,16).replace('T',' ')
const localMs = t => Date.parse(String(t).replace(' ','T')+'+09:00')
const inc=(obj,k)=>obj[k]=(obj[k]||0)+1
export function analyze(snapshot){
  const {rows,ended}=snapshot
  const now=Date.parse(ended), base=kst(now), h=Number(base.slice(11,13))+1
  const times=Array.from({length:4},(_,i)=>base.slice(0,11)+String(h+i).padStart(2,'0')+':00')
  const all=snapshot.mode==='full'
  const result={source:snapshot.mode,startedKST:kst(Date.parse(snapshot.started)),endedKST:base,times,
    flags:{Y:0,N:0,unknown:0},complete:0,excluded:{},areas:{}}
  for(const code of all?Object.keys(places):['POI009']){
    const row=rows[code],ok=row?.AREA_CD===code
    const flag=ok && ['Y','N'].includes(row.FCST_YN)?row.FCST_YN:'unknown'
    inc(result.flags,flag)
    const age=now-localMs(row?.PPLTN_TIME)
    const reason=!ok?(row?.error || (row?'코드 불일치':'미수집')):
      flag!=='Y'?'전망 미제공 또는 미확인':row.REPLACE_YN!=='N'?'대체 여부 확인 필요':
      !(age>=0 && age<3600000)?'기준 시각 오류 또는 만료':null
    const values=times.map((time,i)=>{
      if(reason||h+i>=24||!Array.isArray(row.FCST_PPLTN))return null
      const points=row.FCST_PPLTN.filter(p=>p.FCST_TIME===time)
      const n=points.length===1?levels.indexOf(points[0].FCST_CONGEST_LVL):-1
      return n<0?null:n
    })
    const exclusion=reason || (values.includes(null)?'정각 누락 또는 자정 경계':null)
    if(exclusion)inc(result.excluded,exclusion)
    else result.complete++
    result.areas[code]={name:places[code],basis:row?.PPLTN_TIME,values,exclusion}
  }
  if(!all){
    const v=result.areas.POI009.values
    result.single=[1,2].map(hours=>{
      const a=score(v.slice(0,hours+1)),b=score(v.slice(1,hours+2))
      return {hours,a,b,decision:compare(a,b)}
    })
    return result
  }
  const counts={'우세':0,'동점':0,'양쪽 붐빔':0,'비교 불가':0},cases=[]
  const diagnostic={valid:0,reversals:0,later:0,exitChanged:0,exitComparable:0}
  const fixed={valid:0,earlier:0,later:0}
  for(const codes of pairs)for(const hours of [1,2]){
    const tests=[0,1].map(start=>{
      const values=codes.map(c=>result.areas[c].values.slice(start,start+hours+1))
      const keys=values.map(score), winner=compare(...keys)
      const withoutExit=compare(...values.map(v=>score(v.slice(0,-1))))
      if(winner!=='비교 불가'){
        diagnostic.exitComparable++
        if(winner!==withoutExit) diagnostic.exitChanged++
      }
      inc(counts,['A','B'].includes(winner)?'우세':winner)
      const entry={codes,hours,start:times[start],values,keys,winner,withoutExit}
      cases.push(entry)
      return entry
    })
    for(const i of [0,1]){
      const choice=compare(...tests.map(t=>t.keys[i]))
      if(choice!=='비교 불가')fixed.valid++
      if(choice==='A')fixed.earlier++
      if(choice==='B')fixed.later++
    }
    if(tests.some(t=>t.winner==='비교 불가'))continue
    diagnostic.valid++
    if(['AB','BA'].includes(tests.map(t=>t.winner).join('')))diagnostic.reversals++
    if(compare(...tests.map(t=>[...t.keys].sort()[0]))==='B')diagnostic.later++
  }
  return {...result,counts,diagnostic,fixed,cases}
}
async function collect(mode){
  const key=mode==='sample'?'sample':process.env.SEOUL_API_KEY?.trim()
  if(!key || (mode==='full' && !/^[a-zA-Z0-9]{10,}$/.test(key)))throw Error('정식 키 설정 필요')
  const target=fileURLToPath(new URL(mode==='sample'?'sample.json':'live-'+Date.now()+'.json',import.meta.url))
  if(existsSync(target))throw Error('기존 파일 보호. --replay로 기존 자료를 사용하세요.')
  const data={mode,started:new Date().toISOString(),rows:{}}
  const first=['POI009','POI101','POI105']
  const codes=mode==='sample'?['POI009']:[...new Set([...first,...Object.keys(places)])]
  for(const code of codes){
    let row
    try{
      const res=await fetch('http://openapi.seoul.go.kr:8088/'+key+'/json/citydata_ppltn/1/5/'+code,{signal:AbortSignal.timeout(5000),redirect:'error'})
      const body=res.ok?await res.json():null
      const r=body?.['SeoulRtd.citydata_ppltn']?.[0]
      if(!r)row={error:'응답 오류'}
      else row=Object.fromEntries(['AREA_CD','AREA_NM','AREA_CONGEST_LVL','PPLTN_TIME','REPLACE_YN','FCST_YN','FCST_PPLTN'].map(k=>[k,r[k]]))
    }catch{row={error:'연결 또는 응답 오류'}}
    data.rows[code]=row
    data.ended=new Date().toISOString()
    writeFileSync(target+'.part',JSON.stringify(data,null,2))
    renameSync(target+'.part',target)
    if(first.includes(code) && row.AREA_CD!==code)break
    if(mode==='full')await new Promise(r=>setTimeout(r,300))
  }
  console.log(target)
  return data
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [, ,cmd,file]=process.argv
  const data=cmd==='--replay'?JSON.parse(readFileSync(file)):cmd==='--sample'?await collect('sample'):cmd==='--full'?await collect('full'):null
  if(!data)throw Error('--sample | --full | --replay FILE')
  const {areas,cases,...report}=analyze(data)
  console.log(report)
  if(cases)console.table(cases.map(x=>({A:places[x.codes[0]],B:places[x.codes[1]],start:x.start,hours:x.hours,result:x.winner,withoutExit:x.withoutExit})))
  else console.log(areas.POI009,'공개 샘플 1곳 · 다지역 검증 미실시')
  if(!report.flags.Y&&!report.flags.N)process.exitCode=1
}
