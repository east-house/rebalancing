# TM Reports

시장 리포트, VR 적립식, 포트폴리오 보고서 세 화면으로 구성된 정보 사이트입니다.
상단 탭에는 `리포트`, `VR 적립식`, `포트폴리오 보고서`가 공통으로 표시됩니다.


포트폴리오 보고서는 시작 보고일·초기 투자금으로 만든 정수 주식 가상계좌를 추적합니다.
최초 매수와 월간 종목 교체·비중 조정은 보고서의 `proposed_execution_date` 종가가
확인될 때 처리하며, 편도 비용 0.10%와 정수 수량을 적용하고 잔액은 현금으로 남깁니다.
총자산·총손익·실현손익·평가손익, 종목별 매수일·평균단가, 거래원장과 일별 계좌를
표시합니다. 새 보고서만 순차 반영하고 이미 저장한 거래는 재실행하지 않습니다.
기존 소수점 보유 기록은 별도 보존하며 자동 변환하지 않습니다. 초기 투자금 변경은
기존 원장을 보관한 후 새 계좌로 시작합니다. 실제 증권사 주문·입출금은 수행하지 않습니다.

운영 보고서를 로컬 코드 화면에서 확인하려면 `npm run dev`를 실행하고
`http://127.0.0.1:5173/`를 엽니다. 이 서버는 최신 운영 보고서 API를
연결하므로 시작 시점의 과거 스냅샷에 고정되지 않습니다. 자세한 내용은 [로컬 실행](#로컬-실행)을 참고하세요.

과거 보고서 2일분과 매매 기록 불일치의 수정·운영 검증 결과는
[2026-09-13 복구 완료 보고서](./docs/history/HISTORY_REPAIR_2026-09-13.md)에 정리되어 있습니다.

`포트폴리오 보고서`는 미국 5종목 모델의 초기 매수안과 매일의 유지·추가 매수·
일부 매도·전량 매도·교체 검토 결과를 보여줍니다.
날짜 목록에는 한국 평일 07:30을 기준으로 한 보고일이 추가되며, 실제 생성 시각은 별도로 기록합니다. 각 화면에는
가장 최근 미국 거래일 자료가 연결됩니다. 주말에는 새 리포트를 만들지 않고,
월요일과 미국 휴장일 다음 평일에는 가장 최근 미국장 자료를 사용합니다.

리포트 데이터는 이 저장소의 독립 패키지 `market_report_pipeline`이 수집·계산·생성한 뒤
GitHub Actions가 기존 R2 버킷에 날짜별 JSON·HTML·시장 구조 PNG와 목록을 불변 객체로 저장하고,
`report-publications/{morning|trading}/current.json`을 조건부 갱신하여 한 묶음으로 게시합니다. 다른 로컬 저장소나 Windows 예약 작업은
사용하지 않습니다. Worker는 `GET /api/market-reports`,
`GET /api/market-reports/{YYYY-MM-DD}`, 날짜별 `/dashboard` 이미지 경로로
이를 전달하며, R2 바인딩이 없는 로컬 개발 환경에서는
`public/data/market-reports`의 검증된 스냅샷을 사용합니다.
2026-09-11까지는 같은 워크플로가 현재 저장소의 `market_report_pipeline.us_daily_portfolio_report`를
실행해 `portfolio-reports/{YYYY-MM-DD}.json`, 목록과 최신본을 시장 보고서와 함께 게시합니다.
이 경로들은 게시 manifest가 불변 R2 객체로 연결하는 논리 경로입니다. 운영 R2 오류 시 정적 스냅샷으로 성공을 가장하지 않습니다. 종목 추천 계산과 화면은
다른 로컬 저장소를 참조하지 않습니다. 이용자의 투자금·수량·반영 기록은
`stock_strategy.us_portfolio.integer.v3` 키로 브라우저에만 보관됩니다.

포트폴리오 전략은 `stock_strategy/stock_rank_prediction`의 `i1_core_satellite`를
이식한 I1입니다. `us_institutional_hybrid_research.scored_for_candidate`와
`us_strategy_improvement_research`의 가격 점수·선정 규칙을 기준으로 IVV와 최대
4개 주식을 동일비중으로 구성합니다. 5종목이면 각각 20%이며, 엄격한 섹터·절대상관
제약으로 5개를 채우지 못하면 선정된 종목에 동일비중을 배분합니다. 테마·섹터는
과거 초과수익률과 ETF의 상관으로 분류하고, 고정 손절·추적 손절은 사용하지 않습니다.
자동 보고서는 원본 연구의 과거 월말 백테스트를 실행하는 방식은 아니며,
기존 보고일·거래일·가격 기준일 규칙은 유지합니다. C1 계좌는 사용자 요청에 따라
2027-01-01 보고서부터 월말·월중 두 묶음으로 점검하고(월중은 미국장 15일 이전 마지막 거래일),
평균 매수단가보다 10% 이상 오른 종목은 절반을 팝니다(`profitTaking.ts`). 그 전 기록은 월 1회 규칙 그대로입니다. 과거 게시 원본은 불변 객체로 보존합니다.
원본 대조용 연구 파일은 `docs/history/i1-original/`에 보관하며, 이 저장소는
외부 `stock_strategy` 폴더 없이 동작합니다(과거 v3 내보내기 명령은 제거했습니다).
포트폴리오 보고서는 사용자 요청에 따라 2026-12-29 보고서부터 한국 평일 07:00 생성으로
바꿨습니다(2026-09-14~12-28 보고서는 19:00). Cloudflare Worker가 07:00에
`daily-portfolio-report.yml` 시작을 요청하고, 08:15에 빠진 발행이 있으면 다시 시작시킵니다. GitHub 예약(07:30·09:00·19:00)은
예비로 미완료 날짜를 재확인합니다. C1 계좌는 보유 종목의 배당(미국 원천징수 15%를 뺀 세후)을 배당락일이 지난 첫 보고서에
현금으로 더합니다(`c1_dividends.py`). `npm run portfolio-report:i1`은 같은
`market_report_pipeline.portfolio_evening` 경로를 사용하며 R2 자격증명이 필요합니다.
시장 보고서의 기존 아침 스케줄은 유지됩니다. 보고일·미국장 기준일·체결일 규칙은
유지하고 포트폴리오 생성 예정 시각만 변경했습니다. 실제 시작·완료 시각은 별도 기록합니다.
기존 20개 보고서는 별도 portfolio 게시 manifest에 원문 그대로 보존합니다.

8월 17일부터의 I1 과거 보고서는 `repair-portfolio-history.yml` 수동 워크플로로
재구성합니다. 한국 평일 슬롯을 빠짐없이 생성하고 XNYS 휴장일에 맞는 최근 종가와
다음 체결일을 사용합니다. 보고일 전날까지 보관된 구성종목 스냅샷과 해당 미국장
종가까지의 가격만 계산에 사용하며, 재구성 여부·실제 생성 시각·스냅샷 해시를 기록합니다.
최신 종가가 있어도 중간 거래일 가격이 없으면 보완·검증합니다. 이전 원본과 manifest를
보존하고 포트폴리오 날짜별 보고서·목록·최신본을 하나의 조건부 게시로 교체합니다.
UI 코드 배포는 기존 Git/Cloudflare 연결을 그대로 사용하고, 매일의 데이터 갱신은
날짜별 리포트 묶음만 갱신합니다. 새 시장 리포트가 발행되면 워크플로가 Cloudflare Deploy Hook
(GitHub Secret `CLOUDFLARE_DEPLOY_HOOK`)을 호출해 종목·섹터·테마 정적 페이지를 다시 빌드합니다.

일일 리포트 워크플로는 `.github/workflows/daily-market-report.yml`이며 한국시간
월~금요일 07:30에 Cloudflare Worker가 시작을 요청하고, 08:15에 발행되지 않았으면 다시 요청합니다.
GitHub 예약(07:30, 09:30, 11:30)은 예비입니다. 예약 시각은
실제 실행 시각을 보장하지 않습니다. 이미 처리한 보고일은 건너뜁니다. 지연 실행도 고정된 한국 보고일과 XNYS 거래일을 사용합니다.
수동 검증은 Actions의 `workflow_dispatch` 또는 다음 명령으로
실행할 수 있습니다.

```bash
npm run report:test
npm run report:generate
npm run report:publish-local
npm run portfolio-report:i1
```

R2 환경변수가 설정된 운영 환경에서는 `npm run report:publish-r2`로 누락분을 생성·검증·게시합니다.
`npm run report:repair-index`는 원본이 남아 있는 시장 보고서를 목록에 복구합니다.
일일 운영 시작일은 첫 정상 게시 기록(없으면 최신 기존 보고일)을 기준으로 한 번만 저장합니다.
그 이후 누락분은 자동 재시도하며, 이전 누락분은 별도 `recoveryDates` 목록에 보존합니다.
과거 자료 재구성은 수동 실행의 `Retry historical recovery only (not daily publication)` 옵션 또는
`python -m market_report_pipeline.daily_reports morning --recover-history`로 별도 실행합니다.
과거 복구 실패는 일일 작업 성공 여부와 분리되지만 화면과 상태 API에서 미완료로 계속 표시됩니다.
개별 생성기의 직접 R2 업로드는 차단했습니다. GitHub Actions는 기존 종가 수집 작업과 동일한
`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`을
사용합니다.

날짜·기록 개선 내용, 검증 결과와 운영 전환 순서는
[DATE_RELIABILITY_COMPLETION_2026-09-09.md](./docs/history/DATE_RELIABILITY_COMPLETION_2026-09-09.md)를 참고하세요.

## 현재 범위

상단 메뉴는 방문 목적별 5개 영역입니다. 주소 규칙은 [src/app/routes.ts](./src/app/routes.ts) 한 곳에서 정합니다.

| 메뉴 | 주소 | 내용 |
|---|---|---|
| 홈 | `/` | 최신 리포트 요약(시장 상태·지수·강한 섹터/테마·대장주·뉴스·일정), 도구·가이드 바로가기 |
| 시장 | `/market`, `/market/{YYYY-MM-DD}`, `/calendar` | 날짜별 미국 시장 리포트(기존 `/report` 주소도 유지), 공식 경제 발표 일정 |
| 종목·ETF | `/stocks`, `/stocks/{티커}`, `/sectors/{slug}`, `/themes/{slug}`, `/watchlist` | 리포트의 섹터·테마 순위와 대장주 선정 기록을 종목별로 모은 페이지, 브라우저 저장 관심 종목 |
| 투자 도구 | `/tools`, `/vr`, `/portfolio-report`, `/tools/dca`, `/tools/dividend`, `/tools/fx-return` | VR 적립식, 매매법 모의투자(기존 포트폴리오 보고서), 적립식·배당·환율 반영 수익률 계산기 |
| 투자 가이드 | `/guide`, `/guide/{slug}`, `/guide/glossary` | 리포트 읽는 법, 이동평균선·차트 단계, 섹터·테마 강도, 매크로 지표, 적립식·VR·모의투자, 세금·환율 글과 용어사전 |

- 가이드 글은 [src/content/guides.ts](./src/content/guides.ts)와 [src/content/guidesMore.ts](./src/content/guidesMore.ts)(두 번째 묶음), 용어사전은 [src/content/glossary.ts](./src/content/glossary.ts)에 있습니다. `GUIDES`는 두 파일을 합쳐 분류(시장 읽기 → 지표와 차트 → 투자 방법 → 세금과 환율) 순으로 정렬하며, 이전·다음 글 순서도 이를 따릅니다. 관련 링크가 실제 있는 페이지인지는 `src/content/guides.test.ts`가 검사합니다. 홈 화면의 가이드 카드 3개는 본문 전체를 받지 않도록 [src/content/featuredGuides.ts](./src/content/featuredGuides.ts)에 제목·설명만 따로 두며, `GUIDES` 앞 3편과 같은지 같은 테스트가 검사합니다(가이드 순서를 바꾸면 이 파일도 함께 고쳐야 합니다).
- 휴대폰(768px 미만)에서 목록형 표는 `<Table stack>`으로 행마다 카드로 바뀝니다. 첫 칸이 카드 제목이 되고 나머지 칸은 열 제목을 라벨로 붙입니다. 날짜별 수치를 비교하는 표(종목 일별 기록, 계산기 연차표 등)는 가로 스크롤을 유지합니다.
- 종목·섹터·테마 페이지의 자료는 배포할 때 만든 정적 파일 `/data/site/snapshot.json`에서 읽습니다. 새 리포트는 다음 배포 때 반영되며, 화면에 기준 보고일을 표시합니다.
- 없어진 주소(`/rebalancing`, `/etf-research` 등)와 잘못된 주소는 홈으로 연결됩니다.
- 미국 지정 100종목의 최근 1년 종가를 R2에 증분 수집하는 GitHub Actions
  (VR 적립식의 전일 종가 자동 입력에 사용)

증권사 주문 실행 기능은 포함하지 않습니다.

## 사용자 데이터 보관

회원가입은 없으며, 이용자가 입력한 값은 브라우저 `localStorage`에만 저장합니다.
앱 코드는 투자금·수량·평단가와 계산 이력을 서버, R2 또는 외부 시세 제공자에게 전송하지 않습니다.

- 관심 종목: `tm.watchlist.v1`
- 포트폴리오 보고서 가상계좌: `stock_strategy.us_portfolio.integer.v3`
  (기존 기록 `stock_strategy.us_portfolio.device.v1`은 별도 보존)
- VR 적립식 원장: `tm.vr-installment`
- 다른 브라우저, 브라우저 프로필, 기기와는 자동 동기화하지 않습니다.
- 시크릿 창 종료, 사이트 데이터 삭제, 브라우저 제거 시 정보가 사라질 수 있습니다.

## 활성 종가 수집

한국시간 화~토요일 07:30에 Cloudflare Worker가 `collect-close-prices.yml` 시작을 요청하고, 08:15에 새 종가가 없으면
다시 요청합니다. GitHub 예약은 예비입니다.

전체 검색 목록은 `public/data/instruments.json`에 그대로 유지합니다. 실제 종가를
수집할 대상은 `config/active-close-prices.json`에서 관리합니다. 현재 설정은
시가총액 기준일 스냅샷의 미국 주식 50개와 `SOXL`·`TQQQ`·`QLD`를 포함한 미국
ETF 50개로 총 100개를 선택합니다. 사이트에서 종가 이력을 읽는 기능은 VR 적립식의
미국 종목뿐이라 한국 주식·ETF는 수집하지 않습니다(R2에 이미 저장된 한국 이력 파일은
더 이상 갱신되지 않습니다).

새 종목은 R2에 이력이 없으면 최근 1년을 최초 수집합니다. 기존 종목은 마지막
가격 이후 구간과 확인되지 않은 짧은 누락 구간만 요청하고, 중복 날짜를 병합한 뒤
최근 1년을 초과한 가격은 제거합니다. 종목별 압축 파일은
`market-data/history/{country}/{ticker}.json.gz`에 저장합니다.

각 샤드는 화면용 최근 두 종가를
`market-data/latest/quotes/shards/{index}.json.gz`에 저장합니다. 수집 작업이
끝나면 집계 작업이 8개 샤드와 최근 1년 USD/KRW 종가를 합쳐 Worker API가 읽는
`market-data/latest/quotes/all.json.gz` 한 개를 갱신합니다. 특정 종목 수집이
일시 실패하면 해당 샤드의 이전 정상 종가를 유지합니다.

예약 실행(`cron: 30 22 * * 1-5`, UTC 월~금 22:30)은 전체 목록을 8개 샤드로 나누고
최대 2개 샤드만 동시에 실행합니다. GitHub 예약 실행은 지연되거나 건너뛸 수 있으므로
예약 시각이 실제 실행 시각을 보장하지 않습니다. 각 샤드는 12~13개를 담당하며 요청 간
지연, 재시도, 연속 오류 차단 장치를 적용합니다. 미국 그룹은 `selection: "explicit"`
목록을 사용합니다. 설정을 변경한 뒤 다음 명령으로
검증합니다.

공개 저장소에서 60일 동안 저장소 활동이 없으면 GitHub가 예약 워크플로를
자동 비활성화할 수 있습니다. 이 경우 Actions 화면에서 워크플로를 다시
활성화하거나 저장소에 정상적인 유지보수 커밋을 추가해야 합니다. 수동 실행을
위한 `workflow_dispatch`도 열어 두었습니다.

```bash
python -m unittest \
  scripts/test_collect_close_prices.py \
  scripts/test_aggregate_latest_quotes.py
```

## 종목 목록 데이터

`public/data/instruments.json`은 종가 수집 작업이 `--catalog`로 읽는 한국·미국 종목 목록입니다.
화면에서 직접 쓰지는 않지만 수집 대상 해석에 필요하므로 유지합니다. 목록을 갱신하려면
`npm run catalog:update`를 실행한 뒤 변경된 JSON을 커밋합니다.

## 로컬 실행

```bash
npm install
npm run dev
```

운영과 로컬은 같은 프런트엔드 코드를 쓰고, `/api/*`를 처리하는 곳만 다릅니다.

| 환경 | 명령 | `/api/*` 처리 | 인증 |
|---|---|---|---|
| 운영 (`tm-reports.com`) | `npm run deploy` | 같은 도메인의 Worker(`worker/index.js`)가 R2(`closeprice`)에서 직접 응답 | 불필요 |
| 로컬 미리보기 (기본) | `npm run dev` | Vite 개발 서버가 운영 Worker(`https://tm-reports.com`)로 읽기 전용 프록시 | 불필요 |
| 로컬 Worker 실행 | `npm run preview` | 빌드한 `dist`와 로컬 Worker가 원격 R2를 직접 읽음 | `npx wrangler login` 또는 `CLOUDFLARE_API_TOKEN` |

- `npm run dev`는 로컬에서 고친 화면 코드에 운영 데이터를 붙여 확인하는 용도입니다. 운영 Worker나 R2에 쓰지 않습니다.
- 로컬 Worker 코드를 바꿨다면 `npm run preview`로 확인해야 합니다. `npm run dev`는 운영에 배포된 Worker를 호출합니다.
- 종목·섹터·테마 페이지를 로컬에서 보려면 먼저 `npm run site:data`로 `public/data/site/snapshot.json`(Git 제외)을 만듭니다. 운영 Worker에서 읽기만 합니다.
- 개발 모드에서 API 요청이 실패하면 `public/data/market-reports`, `public/data/portfolio-reports`의
  정적 스냅샷을 대신 시도합니다. 운영 빌드는 정적 스냅샷으로 성공을 가장하지 않습니다.

## 검증과 빌드

```bash
npm run typecheck
npm test
npm run build
npm run deploy:check
```

## Cloudflare 배포

이 프로젝트는 [wrangler.jsonc](./wrangler.jsonc)의 Workers Static Assets 설정을 사용합니다. 존재하지 않는 경로는 SPA 진입점인 `index.html`로 연결되고
`/api/*`만 Worker 코드를 먼저 실행합니다.

Action의 `R2_BUCKET_NAME`과 동일한 기존 버킷을 Worker의 `MARKET_DATA`에
바인딩해야 합니다. 버킷 이름은 비밀값이 아니므로 아래 항목은
`wrangler.jsonc`에 커밋하고, S3 호환 Access Key는 계속 GitHub Actions
Secrets에만 둡니다.

```json
{
  "r2_buckets": [
    {
      "binding": "MARKET_DATA",
      "bucket_name": "closeprice"
    }
  ]
}
```

```bash
npm run deploy
```

`npm run build`는 Vite 빌드 뒤 [scripts/site/buildSite.tsx](./scripts/site/buildSite.tsx)를 실행합니다.
이 단계는 운영 API(`SITE_DATA_SOURCE`, 기본 `https://tm-reports.com`)에서 공개된 시장 리포트를 읽기만 하고 다음을 `dist`에 씁니다.

- 페이지별 정적 HTML(`market/2026-11-20.html`, `stocks/AMD.html`, `guide/vr-method.html` 등): 제목·설명·canonical·구조화 데이터와 본문을 담아 검색엔진이 JS 실행 없이 읽을 수 있게 합니다. 브라우저에서는 React가 같은 화면으로 바꿔 그립니다.
- `data/site/snapshot.json`: 종목·섹터·테마 페이지 자료
- `sitemap.xml`: 위 페이지 전체 목록(`public/sitemap.xml`은 데이터 없이 빌드할 때의 대체본)

리포트 선택은 앱과 같은 `reportsAvailableForKoreaDate` 규칙을 그대로 쓰며, 빌드 스크립트가 날짜를 따로 계산하지 않습니다.

종목(`/stocks/{티커}`), 섹터(`/sectors/*`), 테마(`/themes/*`) 페이지는 리포트 표를 같은 틀로 모은 자동 생성 페이지라 검색엔진에 노출하지 않습니다. 방문자는 그대로 열 수 있고 내부 링크도 유지되지만, `noindex,follow`가 붙고 `sitemap.xml`에서 빠집니다(애드센스 "가치가 별로 없는 콘텐츠" 대응). 기준은 [src/app/routes.ts](./src/app/routes.ts)의 `GENERATED_PAGE_NOINDEX`입니다.
일반 `npm run build`는 데이터를 못 읽으면 경고 후 정적 페이지만 만들고, `npm run deploy`는 `--require-data`로 실패시킵니다.
새 리포트의 정적 페이지와 종목 기록은 다음 배포 때 생기며, 시장 리포트가 발행될 때마다 Deploy Hook이 다시 배포합니다.

`npm run deploy`는 위 빌드 후 `wrangler deploy`를 실행합니다. 빌드와 Wrangler 설정만 확인하고 업로드하지 않으려면 `npm run deploy:check`를 사용합니다.

Cloudflare Workers Builds의 Git 연동 설정은 다음 조합을 권장합니다.

- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`

또는 Build command를 비워 두고 Deploy command를 `npm run deploy`로 설정할 수 있습니다. `dist`는 Git에 올리지 않으므로 Build command 없이 `npx wrangler deploy`만 실행하면 새 빌드 환경에서 `dist`를 찾지 못합니다.

Cloudflare 배포 설정:

- Worker 이름: `rebalancing`
- 정적 자산 디렉터리: `dist`
- Worker API: `GET /api/market-data/latest`
- 종목 이력 API: `GET /api/market-data/history/{country}/{ticker}`
- 시장 리포트: `GET /api/market-reports`, `GET /api/market-reports/{YYYY-MM-DD}`
- 포트폴리오 보고서: `GET /api/portfolio-reports`, `GET /api/portfolio-reports/{YYYY-MM-DD}`
- R2 객체: `market-data/latest/quotes/all.json.gz`
- 로컬 Workers 실행: `wrangler dev`
- 배포: `wrangler deploy`

최신 종가 API는 압축된 통합 객체 한 개를 전달하고, 이력 API는 요청한 공개
Ticker의 최근 1년 압축 이력을 전달합니다. 두 API 모두 Cloudflare Cache API를
사용합니다. 일반 정적 파일 요청은 Worker 스크립트를 거치지 않습니다.

리포트 API도 R2 읽기를 줄이기 위해 Cache API를 씁니다.

- 공개 포인터(`report-publications/{product}/current.json`)는 데이터센터별로 30초 동안 재사용합니다. 그래서 새 리포트가 공개된 뒤 화면에 보이기까지 최대 30초 더 걸릴 수 있습니다.
- 공개 상태 API(`/api/portfolio-reports/status`)는 캐시하지 않고 매번 R2를 읽습니다.
- 내용 해시로 저장된 리포트 본문(`objects/{sha256}`)은 바뀌지 않으므로 한 번 읽은 뒤 캐시에서 전달합니다.
- Cache API는 사용자 도메인(`tm-reports.com`)에서만 동작하며 `*.workers.dev` 주소에서는 매번 R2를 읽습니다.

### R2 보관 규칙

리포트 공개마다 감사용 사본 `report-publications/{product}/releases/{releaseId}.json`이 쌓입니다.
이 파일은 Worker와 파이프라인 어디에서도 읽지 않습니다.
[scripts/r2-lifecycle.sh](./scripts/r2-lifecycle.sh)는 이 사본을 90일 뒤 자동 삭제하는 R2 수명 주기 규칙 3개(morning, portfolio, trading)를 추가합니다.
`current.json`과 `objects/`는 규칙 대상이 아닙니다.

```bash
npx wrangler login
bash scripts/r2-lifecycle.sh --list   # 현재 규칙만 확인
bash scripts/r2-lifecycle.sh          # 규칙 추가
```

같은 파일을 다시 공개하면 새 `objects/{sha256}`가 생기고 `current.json`은 더 이상 옛 객체를 가리키지 않습니다.
[scripts/r2/prune.ts](./scripts/r2/prune.ts)는 어느 제품의 `current.json`도 가리키지 않고 7일이 지난 객체를 찾아 지웁니다(공개 작업이 진행 중인 객체를 보호하려고 7일을 둡니다).
기본은 시험 실행이며 삭제 후보 목록을 `r2-prune-candidates.txt`에 씁니다. 객체 1만 개 기준 목록 조회에 10분쯤 걸립니다.

```bash
npm run r2:prune                       # 시험 실행: 후보와 용량만 출력
npm run r2:prune -- --diagnostics      # 더는 쓰지 않는 price-diagnostics/ 폴더도 후보에 포함
npm run r2:prune -- --apply            # 실제 삭제(삭제 직전 current.json을 다시 읽어 확인)
```

무료 한도(저장 10GB/월)를 넘으면 넘은 만큼 과금되므로 Cloudflare 대시보드 Billing → Notifications에서 사용량 알림을 켜 둡니다.

## Google AdSense 활성화 준비

사이트에는 소개, 개인정보처리방침, 이용약관·투자 유의사항, 문의 페이지와
사이트 전체 푸터, `robots.txt`, `sitemap.xml`이 포함되어 있습니다. 사이트
소유권 확인용 `google-adsense-account` meta 태그는 `index.html`에 있으며,
승인 전에는 광고 스크립트를 불러오지 않습니다.

광고 위치는 [src/components/AdSlot.tsx](./src/components/AdSlot.tsx)로 미리 정해 두었습니다(홈 요약 사이, 종목·섹터 표 아래, 가이드 본문 중간, 계산기 결과 아래).
`VITE_ADSENSE_SLOT_IN_ARTICLE`(필요하면 `VITE_ADSENSE_SLOT_SIDEBAR`)에 광고 단위 ID를 넣고 `index.html`에 AdSense 스크립트를 추가하기 전까지는 아무것도 그리지 않습니다.
입력칸·버튼 바로 옆과 내용이 없는 화면(로딩·오류)에는 광고를 두지 않습니다.

`https://tm-reports.com/ads.txt`는 `public/ads.txt`의 Google 판매자 레코드를
정적 파일로 제공합니다. 실제 광고를 시작하기 전 AdSense의 Privacy &
messaging에서 유럽 규정용 Google CMP와 필요한 미국 주 규정 메시지를
게시해야 합니다.

## 문서

과거 검증·감사·복구 보고서는 [docs/history](./docs/history)에 보관합니다.
작성 시점의 기록이므로 현재 화면 구성(매매테스트 보고서·ETF비교·포트폴리오 관리 제거 이전)과 다를 수 있습니다.

## 화면 그림과 글꼴

- 홈 첫 화면의 풍경은 IVV의 최근 1년 종가로 그립니다. 능선은 종가, 수면은 200일 평균, 깃발은 1년 최고 종가이며 리포트의 미국장 날짜 이후 종가는 쓰지 않습니다(`src/features/scene/`). 이력을 받지 못하면 능선과 숫자 없이 배경만 보입니다.
- 하늘은 시장 국면과 위험 수준을 따라 맑음·구름·비로 바뀝니다(`weatherOf`). 판정 자체는 항상 글자로 표시합니다.
- 화면 머리글·가이드·도구의 그림은 `src/components/SceneArt.tsx`의 SVG이고 색은 `src/index.css`의 `--scene-*` 값입니다. 주가의 상승(빨강)·하락(파랑) 색은 그림에 쓰지 않습니다.
- 글꼴은 Pretendard(SIL OFL 1.1)이며 라이선스는 `public/licenses/pretendard-OFL.txt`에 있습니다.
