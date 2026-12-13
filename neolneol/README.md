# 널널 MVP (v3.0)

서울에서 **지금 갈 만한, 덜 붐비는 곳과 시간**을 정각별 전망으로 비교하는 모바일 웹. 기획은 `../Neolneol-PRD.md`(v3.0), 동작·디자인 기준은 `../Neolneol-mockup.html`.

- **지금 여기서**: 위치(또는 자치구·역)에서 직선거리로 이동 시간을 추정하고, 이동 범위 안의 대표 장소를 혼잡도 순으로. 좌표는 브라우저에서만 쓰고 서버로 보내지 않는다.
- **붐비면 근처 대안**: 1등이 ‘약간 붐빔’ 이상이면 2km 안, 활동 태그가 겹치고 같은 구간에 엄격하게 덜 붐비는 곳 최대 2곳.
- **공유 링크** `/c?m&p&s&e&pick&src`: 받은 사람도 같은 표. 실시간은 열 때 다시 계산하고 바뀐 점을 알린다.
- 자연어 해석(Bedrock Claude Haiku 5.5, 실패 시 규칙 해석), 장소·시간 비교, 핫플 순위, 약속 문구 복사.

## 구조
```
shared/   추천 규칙·거리·출발지 계획·근처 대안·공유 링크·규칙 해석 (웹과 서버 공용, 순수 함수)
  src/data/places.json   121개 구역: 공식 코드·이름·중심 좌표(영역 파일)·넓은 구역·대표 20곳 별칭/태그
  src/data/origins.json  출발 지역: 25개 자치구 청사(직접 입력) + 주요 역 20곳(영역 중심)
server/   Express: 서울시 중계·검증·10분 캐시·요청 병합, 세 데이터 모드, Bedrock 해석, /c 미리보기, 요청 제한
web/      React 18 + Vite, 순수 CSS(목업 토큰)
scripts/  build-places.mjs(영역 파일 → 좌표), probe-seoul.ts, probe-bedrock.ts, travel-check.md
deploy/   systemd, Caddy(HTTPS), 배포 절차
```

## 실행
```bash
corepack enable
pnpm install
pnpm test                    # shared + server 단위 테스트 (vitest)
pnpm --filter web build      # web/dist
pnpm start                   # http://127.0.0.1:3030 (web/dist 함께 서빙)
pnpm e2e                     # Playwright, 375px, 설치된 Chrome 사용
# 개발: pnpm dev:server 와 pnpm dev:web (http://localhost:5173, /api 프록시)
```
`.env`가 없으면 실시간 모드는 꺼지고 가상 체험과 저장 전망만 열린다(자동 전환 없음).

### 환경 변수 (`.env.example`)
| 이름 | 설명 |
|---|---|
| `SEOUL_API_KEY` | 서울시 실시간 인구데이터 키. 서버에서만 쓰고 로그에서 마스킹 |
| `AWS_REGION` | 기본 `ap-northeast-2` |
| `BEDROCK_MODEL_ID` | 기본 `anthropic.claude-haiku-5-5` |
| `PORT` / `HOST` | 기본 `3030` / `127.0.0.1` (Caddy 뒤) |
| `BEDROCK_DISABLED=1` | 모델 호출 없이 규칙 해석만 |
| `RATE_LIMIT_SCALE` | 요청 제한 배수(기본 1 = 해석 10/분, 나머지 60/분). e2e에서만 올린다 |

### 데모 URL
- `/?m=syn&q=명동 16~19시 야경` — 모두 붐빔 → 근처 대안
- `/?m=syn&q=종로3가, 광하문 16~19시 노을` — 오타 교정, 대체 구역 확인
- `/?m=saved` — 저장 전망 반전(18시 승)
- `/c?m=syn&p=POI101,POI105&s=16&e=18&pick=POI105-16` — 공유 링크로 연 화면

## API
| 경로 | 설명 |
|---|---|
| `GET /api/places`, `GET /api/origins` | 구역(좌표·태그·넓은 구역), 출발 지역 |
| `GET /api/meta?mode` | 모드별 현재 시각, 전망 범위, 기준 시각, 사용 가능 여부 |
| `POST /api/interpret` `{text}` | 모델 → 실패 시 규칙. `via: model|rules` |
| `POST /api/compare` | 코드 1~3, 구간, 한 시간 늦게, 태그, (`allowed` 이동 범위 안 코드) → 행·설명·제외·근처 대안 |
| `POST /api/nearby-rank` | 장소별 `{code,start,end}`만 (좌표·거리·이동 시간 필드는 400) → 구간별 등급. 순위·설명은 브라우저의 `rankHere` |
| `GET /api/rankings` | 탐색 상위 10곳 |
| `GET /c?...` | 공유 링크 검증, `og:title` 주입. 잘못되면 `/?err=link` |
| `GET /api/health` | 서울시·Bedrock 상태, 캐시 수 |

## 검증 상태 (2026-12-13)
- 단위 테스트 90개, e2e 9개 통과. 구현 프롬프트 §4 필수 테스트 포함.
- **구역 좌표**: `tmp/areas.zip`(서울시 121장소 영역, WGS84)에서 중심점 계산. 121개 코드 모두 일치. 목업 근사 좌표와 0.1~0.6km 차이.
- **서울시 연동**: 정식 키로 `pnpm probe:seoul` 실행(2026-12-13 14:15 기준). 대표 20곳 모두 정각 전망 12개 제공. PRD 5쌍 20건은 단독 우세 12, 동점 8, 양쪽 붐빔·비교 불가 0 → 장소 비교 유지.
- **Bedrock**: 모의 클라이언트로 요청 형식·재검증·대체 경로만 테스트. 실제 호출은 **미확인** → `pnpm probe:bedrock`.
- **근처 대안 후보 수**(2km, 태그 겹침): 대표 20곳 중 5곳(뚝섬·망원·반포·여의도한강공원, 올림픽공원)이 0곳. 절반 미만이라 PRD §10에 따라 반경 2km 유지(`NEARBY_RADIUS_KM`).
- **이동 시간**: 추정값은 `scripts/travel-check.md`에 채움. 지도 앱 비교는 **미실시**. 평균 오차가 ±15분을 넘으면 `RANGES`에서 30을 뺀다.
- 배포(EC2·HTTPS)와 실제 휴대폰 위치 권한 확인은 **미실시** → `deploy/README-deploy.md`.

## 범위에서 뺀 것과 이유
- 실제 일몰·날씨, 지도, 정확한 길찾기, 즐겨찾기, 알림: PRD 후속 기능.
- ‘여의도’는 한강공원(POI105)과 업무지구(POI072)가 겹쳐 확인을 받는다. 가상 체험에선 대표 20곳에 있는 한강공원으로 자동 선택하고 알린다.
- 서버는 `tsx`로 TypeScript를 바로 실행한다(빌드 단계 축소). 시간이 더 있으면 `tsc` 빌드로 바꾼다.

## 시간이 부족할 때 빼는 순서 (PRD §10)
1. `/c` 미리보기 태그(`server/src/app.ts`의 `injectOg`) → 2. ‘모두 붐빔’ 외 근처 대안(`NEARBY_TRIGGER`를 3으로) → 3. 출발 지역의 역 목록(`origins.json`의 station) → 4. 공유 링크 전체(약속 문구만).

## Haiku 4.5로 내리기 (서울 리전에서 5.5를 못 쓸 때만)
4.5는 Mantle이 아니라 `bedrock-runtime` 경로(`AnthropicBedrock`)를 쓰고, `@anthropic-ai/bedrock-sdk`를 1.0 미만으로 고정해야 한다(새 API 버전은 4.7 미만 모델에서 거부). `server/src/interpret.ts`의 클라이언트 생성부만 바꾸고 `effort`를 빼며, 구조화 출력이 안 되면 규칙 해석으로 운영한다.
