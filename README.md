# 늘품동네 — 동작·관악 복지관 모집 + 서울형 키즈카페 빈자리 (통합 MVP 1차 초안)

2026-12-30 · **로컬 독립 프로젝트 초안** (`work/neulpum-dongnae/`) · GitHub 공개 저장소 <https://github.com/et993382-droid/neulpum-dongnae> · GitHub Pages 라이브 <https://et993382-droid.github.io/neulpum-dongnae/> (`gh-pages` 브랜치 = `web/` 내용 그대로)
기존 실서비스/프로젝트(`care-app-*`, `modumoa`, `boxing-vr`, `galmanhande`, `neulpum-*` 등)는 건드리지 않았고, AWS 배포(`sam deploy`)는 하지 않았습니다.

- 웹: 빌드 없는 모바일 PWA (순수 HTML/CSS/JS + Pretendard 로컬 폰트, 2탭)
- 서버: AWS SAM (리전 `ap-northeast-2` 기본) — DynamoDB 온디맨드 1개 + HTTP API 3경로 + 수집 Lambda 2종 + EventBridge 스케줄
- 데이터: **가짜 더미 0건.** 1주일 복지관 수집 PoC(`work/welfare-poc/items.json`, 76건)와 서울형 키즈카페 실측 PoC(`work/kids-outing-poc/sample.json`, 25곳)를 그대로 정제한 실측 스냅샷

---

## 1. 폴더 구조

```
work/neulpum-dongnae/
├── README.md
├── .gitignore
├── aws/                              # AWS SAM (로컬 검증 완료 · 배포는 PC에서)
│   ├── template.yaml                 # DynamoDB + HTTP API + Lambda 3개 + EventBridge 스케줄 4개
│   ├── samconfig.toml.example        # region = "ap-northeast-2" 기본
│   ├── package.json                  # 외부 npm 의존성 없음 (node --test만)
│   ├── src/
│   │   ├── collect-kidscafe.mjs      # 우리동네키움포털 목록·상세·예약 캘린더 + 숨은 AJAX(ND_selectResveTmeList.do)
│   │   ├── collect-welfare.mjs       # 활성 7개 게시판 읽기 전용 1 GET + 1.5s 간격 + contentHash 중복 skip + 키워드 행정 제외
│   │   ├── api.mjs                   # GET /kidscafe, /welfare, /health (+ OPTIONS 사전요청, CORS 헤더)
│   │   └── lib/
│   │       ├── common.mjs            # 해시·텍스트 정규화·행정 필터·상태 판정·KST 날짜·TTL
│   │       ├── kidscafe-parse.mjs    # 포털 HTML/JSON 파서 (목록·상세·캘린더·잔여석)
│   │       ├── welfare-sites.mjs     # 8개 기관 정의 + 7개 CMS 목록 파서 (PoC XPath 파서의 정규식 이식)
│   │       ├── coords.mjs            # OA-21716 실측 좌표 25곳(상도역 직선거리) — 수집기가 fcltyId로 매칭
│   │       ├── http.mjs              # 읽기 전용 fetch 헬퍼(타임아웃·쿠키·인코딩)
│   │       └── ddb.mjs               # 최소 AttributeValue 변환기
│   └── tests/                        # node --test 36개 (실측 원문 HTML 픽스처 포함)
│       ├── fixtures/                 # raw/day7·day5 게시판 HTML, umppa 목록·상세·캘린더·AJAX JSON 원문
│       └── *.test.mjs
├── web/                              # 모바일 웹 PWA (빌드 없음)
│   ├── index.html
│   ├── styles.css                    # 늘품 v0.4 톤: 순백 바탕 · 버터옐로우 #FFD447 · 딥차콜 #191F28 · 테두리 없는 플랫 리스트
│   ├── app.js                        # 2탭 렌더 · 필터/정렬 · 상세 펼치기 · API 자동 전환
│   ├── config.js                     # API_BASE 설정 (비우면 스냅샷)
│   ├── manifest.json · sw.js         # PWA 설치 + 오프라인 캐시
│   ├── icons/                        # icon-192/512, apple-touch-icon (버터 배경 + '늘')
│   ├── assets/fonts/PretendardVariable.woff2
│   └── data/
│       ├── welfare-seed.json         # 실측 76건 (2026-12-30 09:38 KST 수집 · 상태 기준일 2026-12-30)
│       └── kidscafe-seed.json        # 실측 25곳 × 3일(12/29~31) 잔여석 (2026-12-29 00:52 KST 스냅샷)
├── scripts/
│   ├── build_seed.py                 # PoC 실측 JSON → web/data/*-seed.json 재생성
│   ├── qc_screenshot.py              # 로컬 서버 + Playwright(Chromium) 390×844 스크린샷 → qc/
│   └── live_check.py                 # GitHub Pages 라이브 URL 390×844 렌더·콘솔 오류·서비스워커 검증
└── qc/
    ├── tab1-kidscafe-390x844.png     # 탭1 키즈카페 (뷰포트 캡처)
    ├── tab2-welfare-390x844.png      # 탭2 복지관 모집 (뷰포트 캡처)
    ├── tab1-kidscafe-full.png · tab2-welfare-full.png   # 전체 길이 캡처(검수용)
    ├── extra-detail-expanded-390x844.png · extra-welfare-open-filter-390x844.png
    └── README.md                     # QC 결과 요약
```

---

## 2. 데이터(실측 스냅샷) 출처와 상태 규칙

| 데이터 | 원본 | 기준 시각 | 규모 |
|---|---|---|---|
| 복지관 모집·프로그램 | `work/welfare-poc/items.json` (1주일 수집 PoC 7회, 활성 7개 게시판 + 중앙 정적) | 수집 `2026-12-30 09:38 KST` | 76건 (관악 52 · 동작 24) |
| 키즈카페 잔여석 | `work/kids-outing-poc/sample.json` (우리동네키움포털 예약 캘린더 실측) | 스냅샷 `2026-12-29 00:52 KST` (실측 00:30~01:00) | 25곳(동작 18 · 관악 7) × 12/29·30·31 |

- 키즈카페 날짜별 합계 잔여: **12/29 611석(20곳) · 12/30 684석(21곳) · 12/31 775석(22곳)** — 실측값과 일치.
- 서울가족플라자점은 캘린더에 ‘예약가능’ 표시만 있고 회차 줄이 비어 있어 **회차 미표시**, 성현동점은 캘린더 자체가 없어 **정보 없음**으로 구분했습니다.
- 복지관 상태는 게시된 모집기간 문구를 기준일(2026-12-30)에 대입해 계산합니다(`scripts/build_seed.py`, `aws/src/lib/common.mjs#deriveStatus` 동일 규칙 · 테스트로 76건 전부 일치 확인).
  - **접수중 2** (기간이 기준일 이후까지 / 상시 / 정원 마감 시) · **예정 14** (접수일 추후 공고, 2027년 1월 일정) · **안내 9** · **기간 미상 23** (목록 메타 수준 수집으로 기간 미표기) · **마감 28**
  - 해석이 갈리는 1건(`관악육아종합 부모-자녀 체험활동(영아대상)`: 12-16 10:00 ~ 선착순 마감, 본문 행사일 12-29 경과)은 `STATUS_OVERRIDES`에 근거와 함께 마감 처리.
- 시드 재생성: `python3 scripts/build_seed.py` (원본 PoC JSON은 읽기 전용).

---

## 3. 로컬 미리보기 (빌드 없음)

```bash
cd work/neulpum-dongnae/web
python3 -m http.server 8000
# 브라우저(모바일 뷰포트 390×844): http://localhost:8000/#kidscafe  ·  http://localhost:8000/#welfare
```

- `file://`로 직접 열면 seed JSON fetch가 막히므로 위처럼 정적 서버로 여세요.
- 상단 배지: 기본은 **`API 미연결 · 실측 스냅샷 표시 중`**. `web/config.js`의 `API_BASE`(또는 주소에 `?api=https://...`)를 넣으면 실서버 `/kidscafe`·`/welfare`로 자동 전환하고, 연결되면 **`실시간 연결 · HH:MM 수집`**, 실패하면 **`API 연결 실패 · 실측 스냅샷 표시 중`**으로 폴백합니다.
- 탭 1: 구(전체/동작구/관악구) · 날짜(12/29·30·31) · 연령(전체/0~6세/초등) · 정렬(거리순/잔여석순), 잔여석 숫자 강조, **우리동네키움포털 직행 예약 버튼**(`reserve_url`), 행을 누르면 주소·전화·운영일·이용료·포털 안내 펼침, 상단 “매주 화 11:00 오픈” 배너.
  - 연령 필터 의미: `0~6세` = 시설 이용연령 범위가 0~6세와 겹침, `초등` = 7세 이상 이용 가능(25곳 중 5곳: 4~10·3~9·5~12·0~7·3~7세).
- 탭 2: 구(전체/동작구/관악구) · 상태(접수중만/전체 — 마감은 아카이브로 뒤에 정렬), 기관 배지, 원문 링크, 하단에 **중앙사회복지관 정적 안내 카드**(자동 수집 제외 사유)와 흑석 재검증 메모.
- PWA: `manifest.json` + `sw.js` 등록(localhost/https에서 동작). 아이콘은 버터 배경의 ‘늘’.

---

## 4. AWS SAM — 검증 결과와 배포(PC에서)

### 로컬 검증(이번 작업에서 실행)
| 검사 | 결과 |
|---|---|
| `node --test tests/` | **36/36 통과** (해시·분류·상태·응답 포맷·필터·실측 HTML 파서 7종·포털 파서·가짜 fetcher 흐름·템플릿) |
| `sam validate --lint --region ap-northeast-2` | `is a valid SAM Template` |
| `cfn-lint template.yaml` | 오류 0 (2026-12-30 기준 `nodejs20.x` deprecated 경고 W2531 때문에 런타임을 **`nodejs24.x`**로 설정) |
| `sam build` | Build Succeeded (의존성 없음) |

### 리소스
- **DynamoDB `neulpum-dongnae`** (온디맨드, PK/SK/ttl, TTL Enabled)
  - `KIDSCAFE / META#<fcltyId>` 시설 메타(TTL 90일) · `KIDSCAFE / AVAIL#<yyyy-mm-dd>#<fcltyId>` 날짜별 잔여석(TTL 14일)
  - `WELFARE / ITEM#<contentHash>` 모집·프로그램 · `WELFARE / HASH#<contentHash>` 중복 skip용 seen 해시
  - `SYSTEM / RUN#kidscafe|RUN#welfare` 실행 요약 · `SYSTEM / SOURCE#<siteKey>` 기관별 수집 상태(흑석 재검증 로그 포함)
- **HTTP API** `GET /kidscafe?date=&gu=&age=`, `GET /welfare?gu=&status=open&asOf=`, `GET /health` + 각 경로 `OPTIONS`(Lambda가 CORS 헤더 직접 반환, `AllowedOrigin` 파라미터로 잠금 가능)
- **Lambda 3개**(nodejs24.x, arm64): `collect-kidscafe`, `collect-welfare`, `api`
- **EventBridge 스케줄 4개** (KST → UTC 환산)

| 작업 | KST | cron (UTC) |
|---|---|---|
| 키즈카페 매일 | 08:30 | `cron(30 23 * * ? *)` (전날 23:30 UTC) |
| 키즈카페 화요일(오픈 직후) | 11:05 | `cron(5 2 ? * TUE *)` |
| 키즈카페 화요일(오후 재확인) | 17:00 | `cron(0 8 ? * TUE *)` |
| 복지관 매일 | 09:30 | `cron(30 0 * * ? *)` |

### 배포 — PC에서 3줄
```bash
cd work/neulpum-dongnae/aws
cp samconfig.toml.example samconfig.toml     # region = "ap-northeast-2" (서울 리전 필수)
sam deploy                                     # 첫 배포면 sam deploy --guided
```
배포 출력의 `ApiUrl`을 `web/config.js`의 `API_BASE`에 넣으면 웹이 실서버로 전환됩니다. (지금은 GitHub Pages <https://et993382-droid.github.io/neulpum-dongnae/>에 실측 스냅샷 모드로 공개 중 — `gh-pages` 브랜치를 `web/` 내용으로 다시 푸시하면 갱신됩니다.)

### 흑석종합사회복지관 `hswelfare.kr` 403 복구 확인 절차
PoC 1~5일차 200 → 6·7일차 `HTTP 403 / 40B / 'Access from outside Korea is restricted.'` (해외 IP 지오블록). 차단 우회는 하지 않고 **서울 리전(`ap-northeast-2`, 국내 IP) Lambda에서 1회 재검증**합니다.
1. `sam deploy` 직후 `curl https://<ApiUrl>/health` → `{"ok":true,...,"region":"ap-northeast-2"}` 확인.
2. 흑석만 1회 재검증 호출(서울 리전 Lambda → 국내 IP에서 게시판 GET 1회, 결과는 `SYSTEM / SOURCE#heukseok`에 기록):
   ```bash
   aws lambda invoke --region ap-northeast-2 \
     --function-name <WelfareCollectorName 출력값> \
     --payload '{"recheck":"heukseok"}' --cli-binary-format raw-in-base64-out out.json
   cat out.json
   ```
   (`out.json`의 `sitesOk`·`sitesFailed`·`wrote`에 결과가 남고, CloudWatch 로그에 `{"recheck":{...}}` 줄이 찍힙니다.)
3. 상태 확인:
   ```bash
   curl -s "https://<ApiUrl>/welfare" | python3 -c "import sys,json; d=json.load(sys.stdin); print([s for s in d['sources'] if s['key']=='heukseok'])"
   ```
   - `status: "ok"`, `recheck: "ok"` → **복구 완료** (다음 09:30 정기 수집부터 자동 포함).
   - `status: "http_403_geo_blocked"`, `recheck: "pending_after_seoul_deploy"` → 서울 리전에서도 차단 → 기관 문의·제휴(공문/전화)로 전환.
4. 로컬(해외 IP)에서 미리 확인만 하려면 `node src/collect-welfare.mjs --dry-run --recheck=heukseok` (DynamoDB 쓰기 없음 · 이 작업 환경에서는 403이 정상).

### 로컬 dry-run
```bash
cd work/neulpum-dongnae/aws
node src/collect-kidscafe.mjs --dry-run   # 포털 25곳 목록·상세·AJAX, DynamoDB 쓰기 없음
node src/collect-welfare.mjs --dry-run    # 활성 7개 게시판 1회씩, 1.5초 간격
```

### 수집 원칙(서버 공통)
- 로그인·예약·결제·폼 제출·차단 우회 없음. 공개 페이지만 읽기 전용.
- 복지관: 목록 1회 GET/사이트, 사이트 간 1.5초 간격(`COLLECT_DELAY_MS`), `contentHash = sha256(공백 정규화 제목 + 원문 URL)` 앞 12자(테스트로 PoC 해시 `b69b8351b78c` 일치 확인), 행정 키워드(`채용|입찰|낙찰|식자재|수의계약|업무추진비|기관운영비|예산|추경|운영위원회|회의록|식단|서류전형|계약체결|현장실습|CCTV`) → 제외, `뉴스레터|추첨 결과|설문조사|선정 결과` → 기타 제외. 중앙사회복지관은 `static_source_skipped`로 요청하지 않고 상태만 기록.
- 키즈카페: 목록 POST(q_fcltyStle=2001, q_atdrcCode 11590/11620, 페이지당 5, JSESSIONID 쿠키) → 상세 GET → 날짜(오늘~+2일) × 시설 AJAX POST(`ND_selectResveTmeList.do`, `q_dayNo` 1=일…7=토). 잔여 = `resvePsncpa - resveNmpr`. 요청 간 300ms. AJAX에 CORS 헤더가 없어 서버 수집이 필수.

---

## 5. 월 예상 비용 — **$0.5 ~ 1.5** (약 700 ~ 2,200원, 리전 ap-northeast-2)

| 항목 | 가정 | 월 추정 |
|---|---|---|
| DynamoDB 온디맨드 | 항목 ~400개(키즈카페 25×3×14일 TTL + 복지관 ~200 + SYSTEM) · 쓰기 ~6천/월 · 읽기 ~수만/월 | $0.05 ~ 0.15 |
| Lambda (arm64, 256MB) | 키즈카페 월 ~34회×~120요청(~60초)·복지관 월 30회×~17초·API ~수천 회 | $0.2 ~ 0.8 |
| HTTP API | 월 호출 수천 건 | $0.05 미만 |
| EventBridge + CloudWatch Logs | 스케줄 4개(무료) · 로그 보관 ~1GB 미만 | $0.1 ~ 0.3 |
| **합계** | | **$0.5 ~ 1.5** |

- 비용은 대부분 Lambda 실행 시간이며, 키즈카페 수집은 시설 25곳×3일 AJAX(75회)+상세(25회)가 대부분입니다. 프리 티어 적용 시 $0~0.5 수준. (정적 웹 호스팅 S3/CloudFront는 별도 월 $0.1~0.5)

---

## 6. 2차 확장 후보

MVP 실측(`docs/dongjak-gwanak-welfare-hub-mvp.md`, 2026-12-24 · 28개 출처) 기준:

**즉시 수집 9곳 (서버 렌더 + robots 허용) — 현재 7곳 자동 수집 중**
- 수집 중: 흑석종합사회복지관(서울 리전 재검증 대기) · 서울시립남부장애인종합복지관 · 서울YWCA봉천종합사회복지관 · 신림종합사회복지관 · 실로암시각장애인복지관 · 관악구장애인가족지원센터 · 관악구육아종합지원센터
- 남은 후보: **관악구 통합예약**(1곳 추가 시 8곳 수집) · 중앙사회복지관은 정적 신청서 폼이라 자동 수집 대신 정적 안내 카드(반기 수동 갱신)로 유지(제휴·문의 후 재검토)

**브라우저 렌더 5곳 (JS 렌더·안티봇/WAF → 헤드리스 브라우저 Lambda 또는 별도 수집 경로 필요)**
- 성민종합사회복지관 · 관악구장애인종합복지관(CUPID 챌린지)
- 동작구가족센터 · 관악구가족센터(familynet WAF)
- 동작구육아종합지원센터

**그 밖의 확장 후보**
- 키즈카페: 오늘 3일치 외 주간(월~일) 잔여석·1월 캘린더("예약불가 = 아직 오픈 전" 판별), 편의시설 수동 태그(`overrides.json`: 주차·수유·기저귀·유모차 — 실측 언급률 주차 8/25·수유 9/25·기저귀 1/25·유모차 0/25), 수영장 8곳·박물관 4곳·주요공원 9곳(OA-21779·OA-15272·OA-394, 좌표·유아 정보 지오코딩/수동 큐레이션 필요)
- 알림: 접수중·예정 새 글 D-3 푸시, 화 11:00 예약 오픈 알림
- `robots` 전면 금지 6곳(서울시립발달장애인복지관·상도·사당·대방·동작예약·동작구청 알림)은 자동 수집 대상이 아니며 제휴·수동 등록으로만 다룹니다.

---

## 7. 알려진 한계(초안)
- 배포·실호출은 하지 않았습니다(AWS 자격 증명·배포 금지 지시). 수집기·API는 실측 원문 HTML/JSON 픽스처로 단위 검증했고, 실네트워크 검증은 PC/서울 리전에서 dry-run·배포 후 확인이 필요합니다.
- 복지관 항목 48건은 목록 메타 수준(기간·대상 미표기 → `기간 미상`)이며 상세 본문 확인은 신규 글 발생 시로 한정했습니다.
- 키즈카페 회차 시간 3곳(관악 난곡·난향·보라매동)·행운동점 시간표는 PoC에서 원문 표 구조가 달라 파싱 실패(`hours: []`)라 시드에 회차 시간이 없습니다(잔여석 숫자는 실측).
- 웹 시각 검수는 로컬 Chromium(390×844)으로만 진행했습니다.
