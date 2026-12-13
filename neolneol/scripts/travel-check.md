# 이동 시간 추정 검증 (PRD §10)

발표 전에 대표 경로 5개를 지도 앱 대중교통 시간과 비교한다. 평균 오차가 ±15분을 넘으면 30분 범위를 숨기고 1시간만 제공한다(`shared/src/here.ts`의 `RANGES`).

널널 추정값은 `node --import tsx -e "import('./shared/src/index.ts').then(m=>{const o=m.ORIGINS.find(x=>x.name==='강남역'),p=m.byCode('POI101');console.log(m.travelMinutes(m.haversineKm(o.lat,o.lng,p.lat,p.lng)))})"` 처럼 구한다.

| 출발 → 도착 | 직선(km) | 널널 추정(분) | 지도 앱(분) | 오차 |
|---|---|---|---|---|
| 강남역 → 서울숲공원 | 5.0 | 35 | | |
| 홍대입구역 → 여의도한강공원 | 3.1 | 25 | | |
| 서울역 → 광화문광장 | 1.9 | 20 | | |
| 잠실역 → 올림픽공원 | 2.1 | 20 | | |
| 건대입구역 → 뚝섬한강공원 | 1.2 | 20 | | |
