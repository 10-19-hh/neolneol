# 널널 데이터 검증

Node 20.19 기준. 프로젝트 루트에서 실행한다. 설치할 외부 패키지는 없다.

- 저장된 광화문·덕수궁 공개 샘플 재현 (네트워크 사용 없음) — `node validation/check.mjs --replay validation/sample.json`
- 회귀 테스트 — `node --test validation/test.mjs`. 공개 샘플 1건과 인위적으로 만든 경계 조건을 검사한다. 121곳 모의 응답은 실제 조사 결과에 포함하지 않는다.
- 정식 조사 — 프로젝트 루트의 .env에 SEOUL_API_KEY를 설정하고 `node --env-file=.env validation/check.mjs --full`을 한 번 실행한다. 서울시 원천 구간은 HTTP 8088로 전송된다. 이 제약을 수용할 수 있는 환경에서만 사용한다. 배포 서버의 연결은 별도로 확인한다.
- 재분석 — `node validation/check.mjs --replay validation/live-파일번호.json`에서 파일명을 실제 수집 파일로 바꾼다. 조회 종료 당시의 서울 시각으로 분석한다. 수집 원본 중 필요한 필드만 매 응답마다 저장한다.
- 전체 조사에서 첫 세 코드가 일치하지 않으면 중단한다. 미확인은 지원 불가와 다르다. 데이터가 불완전하면 제품 방향을 확정하지 않는다.

A와 B는 표의 첫째·둘째 장소다. 단일 장소에서는 A가 이른 시작, B가 한 시간 뒤 시작이다. a와 b는 등급을 내림차순으로 정렬한 문자열이다. 0은 여유, 1은 보통, 2는 약간 붐빔, 3은 붐빔이다. diagnostic.valid는 양쪽 시각 모두 비교할 수 있는 쌍, reversals는 장소 반전, later는 늦은 시각 단독 우세, exitChanged는 종료 정각 제외 시 판정이 바뀐 건수다. fixed는 한 장소에서 시간만 바꾼 결과다.

장소 목록 출처는 [서울특별시 열린데이터광장 주요 121장소 정보](https://data.seoul.go.kr/dataVisual/seoul/guide.do)의 AREA_CD와 AREA_NM이다. 전망 출처는 [서울시 실시간 인구데이터](https://data.seoul.go.kr/dataList/OA-21778/A/1/datasetView.do)다. 저장된 전망은 당시의 예측이며 이후 관측값과 구별한다.
