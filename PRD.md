# Stripe Tax Test App — PRD

## 1. Overview

Stripe Tax가 정상적으로 세금을 계산·기록하는지 검증하기 위한 **내부 테스트용 체크아웃 앱**이다.
테스터는 국가·고객·상품·배송 방식·결제 PG를 골라 테스트 결제를 실행하고, 그 결과가 **Stripe Sandbox Dashboard → Tax** (Overview / Locations / Transactions)에 기대한 세금으로 반영되는지 확인한다.

PG 구성은 두 가지 모드를 지원한다.

| 모드 | 결제 처리 | 세금 계산·기록 |
|---|---|---|
| **Mode A — Stripe PG** | Stripe PaymentIntent (Payment Element) | Stripe Tax Calculation → Tax Transaction |
| **Mode B — 타사 PG** | Worldpay (M1: Mock, M2: 실제 Sandbox) / Checkout.com (M3) | Stripe Tax Calculation → Tax Transaction (Stripe Tax를 단독 API로 사용) |

두 모드 모두 **같은 Tax API 흐름**(계산 → 결제 → 기록 → 환불 시 reversal)을 사용하므로 PG만 다르고 세금 결과는 같은 방식으로 비교할 수 있다.

UI는 기존 사내 테스트 앱 **"EBP V2 API" 체크아웃 화면**의 레이아웃을 따른다.

## 2. Problem & Target Users

- **사용자**: Stripe Tax 도입을 검증하는 내부 개발자·QA *(가정)*
- **문제**
  - Stripe PG가 아닌 PG(Worldpay 등)로 결제할 때 Stripe Tax를 단독 API로 연동하는 흐름을 검증할 도구가 없다.
  - 국가별 세율, 세금 포함/별도 가격, 배송비 과세, 환불 reversal이 Dashboard에 정확히 반영되는지 하나하나 수동으로 맞춰 보기 어렵다.

## 3. Goals & Success Metrics

| 목표 | 성공 기준 |
|---|---|
| 세금 계산 정확성 | 앱 주문 요약의 tax 금액 = Tax Calculation `tax_amount_exclusive` / `tax_amount_inclusive` = Dashboard Tax Transaction 금액 |
| 기록 누락 없음 | 결제에 성공한 주문마다 Tax Transaction이 정확히 1건 생성됨 (reference = 주문 ID) |
| 환불 정합성 | 환불한 금액만큼 reversal transaction이 생성되고, Dashboard 순 과세액이 맞음 |
| 모드 간 동일성 | 같은 장바구니·주소라면 Mode A와 Mode B의 세금 계산 결과가 같음 |
| 추적성 | 모든 Stripe/PG API 요청·응답을 Logs 탭에서 볼 수 있음 |

## 4. Scope

### 4.1 마일스톤별 범위

| 항목 | M1 | M2 | M3 |
|---|:-:|:-:|:-:|
| Mode A: Stripe PG + Stripe Tax (카드) | ✅ | | |
| Mode B: Worldpay **Mock** + Stripe Tax | ✅ | | |
| Mode B: Worldpay **실제 Sandbox API** | | ✅ | |
| Mode B: **Checkout.com** Sandbox + Stripe Tax | | | ✅ |
| 전체 환불 + Tax full reversal | ✅ | | |
| 부분 환불 + Tax partial reversal | | ✅ | |
| 국가 프리셋 / 상품·tax code / 고객 설정 (Settings) | ✅ | | |
| Transactions · Logs 탭 (SQLite) | ✅ | | |
| 세금 포함/별도 토글 | ✅ | | |

### 4.2 범위 제외 (명시)

- Live 결제 (UI의 LIVE 환경 탭은 비활성화) *(가정)*
- Apple Pay / Google Pay — UI에는 보이지만 비활성화 *(가정)*
- 승인/매입 분리(Auto Capture 해제), 승인 취소(void) — 항상 자동 매입 *(가정, 4.3 참고)*
- 세금 신고·납부(Collect and file) 자동화
- B2B Tax ID, reverse charge, 면세 고객 *(가정)*
- 구독/Invoice 기반 과금
- 사용자 인증, 다중 사용자 권한 — 로컬에서 실행하는 단일 사용자 도구

### 4.3 Auto Capture 처리

UI의 "Auto Capture" 체크박스는 표시하되 **체크된 상태로 고정**한다. 승인/매입을 분리하는 테스트는 이후 마일스톤 후보로 남겨 둔다(Open Questions 참고).

## 5. UI 구성 (참고 이미지 기반)

### 5.1 Global Header
- 로고 + 앱 이름(예: "Stripe Tax Tester") + 버전
- 상단 탭: **Checkout · Payment Methods · Transactions · Logs · Settings**
- 환경 탭: `TEST` · `SANDBOX` (`LIVE` 비활성화) — 각 탭에 거래 건수 배지
- 우측: Language, Currency (국가 프리셋 값으로 자동 설정, 수동 변경 가능), **PG 모드 선택**(Stripe / Worldpay / Checkout.com — 원래 "SDK" 칩 자리)
- 국가 프리셋 탭 줄 (◀ ▶ 스크롤): Settings에서 정의한 프리셋(예: TH, GB, AU, AE …)

### 5.2 Checkout 탭 (2단 레이아웃)

**좌측**
1. **Customer** — 고객 칩 캐러셀(◀ ▶). 선택한 고객의 User No, Name, Email, **배송지 주소**(Tax 계산에 쓰임)를 보여 준다.
2. **Items** — 상품 목록(이름, 가격, `+` 버튼). 스크롤 가능.
3. **Delivery Method** — Standard (Free), Express (+금액), Professional Delivery & Installation (+금액). 배송비는 `shipping_cost`로 세금을 계산한다.
4. **Payment Method** — `Direct Pay` / `Saved Methods(n)` 토글
   - Mode A: Credit/Debit Card (Stripe Payment Element 펼침), 라벨 `STRIPE`
   - Mode B: Credit/Debit Card, 라벨 `WORLDPAY_AWP` (M1에서는 `WORLDPAY_MOCK` 배지) / `CHECKOUT_COM`
   - Save Payment Method: `Save` / `Do not save` / `User select` (UI만 표시, M1에서는 `Do not save`로 동작) *(가정)*
   - Apple Pay / Google Pay: 비활성화된 상태로 표시

**우측 — Order Summary**
- 장바구니 품목(수량 스테퍼, 삭제)
- **Tax behavior 토글**: `Tax Included` / `Tax Excluded` (기본값은 국가 프리셋 값)
- Subtotal, Shipping Fee, **Tax (rate %, 관할지역명)**, Service Fee, **Order Total**
  - 장바구니·주소·배송·토글이 바뀌면 Tax Calculation API를 다시 호출한다(debounce 300ms)
  - 계산 중에는 스피너를 띄우고, 오류(예: 해당 지역 미등록 → 세금 0)는 경고 배지로 보여 준다
- **Place order** 버튼(빨간색)
- **Edit Request Body JSON** — Tax Calculation 요청 본문을 보고 직접 편집해 보낼 수 있다(고급 테스트용)
- Auto Capture 체크박스(고정)
- Reset Form 버튼(카드 우측 상단)

**결제 완료 후 Result 패널**
- 주문 ID, PG 결제 ID, Tax Calculation ID, Tax Transaction ID
- 세금 상세(`tax_breakdown`: 관할지역, 세율, 세액)
- Stripe Dashboard 바로가기 링크: Tax Transaction 상세, PaymentIntent(Mode A)

### 5.3 Transactions 탭
- 주문 목록: 일시, 국가, 모드/PG, 고객, 총액, 세액, tax behavior, 상태(Paid / Refunded / Partially refunded / Failed), Tax Transaction ID
- 행 상세: 품목별 세금, reversal 이력, Dashboard 링크
- 동작: **Full Refund**(M1), **Partial Refund**(M2: 품목·수량 또는 금액 지정)
- **Verify** 버튼: Stripe에서 `GET /v1/tax/transactions/{id}`로 다시 조회해 로컬에 저장한 값과 비교하고, 일치/불일치를 표시한다

### 5.4 Logs 탭
- 외부 API 호출을 시간순으로 기록: 서비스(Stripe/Worldpay/Checkout.com), method, endpoint, status, 소요 시간, 요청/응답 JSON(시크릿 마스킹)
- 주문 ID로 필터링

### 5.5 Payment Methods 탭
- PG별 테스트 카드 목록(Stripe 테스트 카드, Worldpay·Checkout.com sandbox 카드)과 복사 버튼
- Saved Methods 목록(M2 이후, 선택 사항)

### 5.6 Settings 탭
- **API 키**: 서버 `.env`에서 읽은 값의 설정 여부만 표시한다(키 값 자체는 화면에 노출하지 않음)
- **국가 프리셋 CRUD**: 코드, 표시 이름, 통화, 기본 tax behavior, 기본 고객, 국기
- **고객 CRUD**: 이름, 이메일, User No, 주소(line1, city, state, postal_code, country)
- **상품 CRUD**: 이름, 단가(통화별), tax code (기본값 `txcd_99999999`)
- **배송 방식 CRUD**: 이름, 금액, tax code (기본값 `txcd_92010001`)
- **Tax 등록 상태 확인**: `GET /v1/tax/registrations`로 Stripe에 등록된 Locations를 보여 주고, 등록되지 않은 국가 프리셋에는 경고를 표시한다
- Mock 동작 설정(M1): Worldpay Mock 결과를 성공 / 거절 / 타임아웃 중에서 선택

## 6. 핵심 흐름

### 6.1 공통 — 세금 계산
```
[UI 변경] → POST /api/tax/calculate
  → Stripe POST /v1/tax/calculations
      currency, customer_details.address (+ address_source=shipping),
      line_items[]: { amount, quantity, reference(SKU), tax_code, tax_behavior },
      shipping_cost: { amount, tax_code, tax_behavior }
  ← calculation.id, amount_total, tax_amount_exclusive/inclusive, line_items.tax_breakdown
→ Order Summary 갱신 (calculation.id를 클라이언트에 보관)
```

### 6.2 Mode A — Stripe PG
1. Place order → `POST /api/orders` (calculation_id 전달)
2. 서버: calculation을 다시 조회해 만료 여부와 금액을 확인하고, `amount = amount_total`로 PaymentIntent를 생성한다(`metadata.order_id`, `metadata.tax_calculation`). `client_secret`을 반환한다.
3. 클라이언트: Payment Element로 `stripe.confirmPayment` (테스트 카드)
4. 성공 → `POST /api/orders/{id}/complete` → 서버가 PaymentIntent `status=succeeded`를 확인한다
5. 서버: `POST /v1/tax/transactions/create_from_calculation` (`calculation`, `reference=order_id`, `metadata.payment_intent`)
6. 로컬 DB에 저장하고 Result 패널을 보여 준다
- 보조 경로: `payment_intent.succeeded` webhook을 받으면 Tax Transaction이 아직 없을 때만 생성한다(멱등). 로컬에서는 Stripe CLI `stripe listen`을 사용한다. *(가정)*

### 6.3 Mode B — Worldpay / Checkout.com
1. Place order → `POST /api/orders` (calculation_id, 카드 정보 토큰/테스트 카드)
2. 서버: PG 어댑터로 `amount_total`을 결제한다
   - **M1 Worldpay Mock**: 설정에 따라 성공·거절·타임아웃 응답을 돌려주고, 가짜 `paymentId`를 생성한다
   - **M2 Worldpay 실제 Sandbox**: Access Worldpay(AWP) Payments API (try 환경), 카드는 Worldpay 테스트 카드
   - **M3 Checkout.com Sandbox**: `POST /payments` (sandbox), 카드는 Frames 토큰 또는 테스트 카드
3. 결제 성공 시: `create_from_calculation` (`reference=order_id`, `metadata.pg=worldpay`, `metadata.pg_payment_id`)
4. 결제 실패 시: Tax Transaction을 생성하지 않는다(로그에만 남김)

> PG 연동은 `PaymentGateway` 인터페이스(`authorizeAndCapture`, `refund`)로 추상화해서 M2·M3에서는 어댑터만 추가한다.

### 6.4 환불
- **전체 환불 (M1)**: PG 환불(Stripe Refund / Worldpay Mock·실제 / Checkout.com) 성공 → `POST /v1/tax/transactions/create_reversal` (`mode=full`, `original_transaction`, `reference=order_id-refund-n`)
- **부분 환불 (M2)**: 품목·수량 또는 금액을 지정 → PG 부분 환불 → `create_reversal` `mode=partial`에 `line_items[]`(`original_line_item`, `amount`, `amount_tax`, `quantity`, `reference`)와 `shipping_cost`를 넣거나, 금액만 환불하는 경우 `flat_amount`를 사용한다
- reversal 금액은 부호에 주의한다(음수). 누적 환불액이 원 거래 금액을 넘지 않도록 막는다.

### 6.5 Dashboard 검증 절차 (테스터 가이드)
1. Dashboard → Tax → **Locations**에 테스트 국가가 등록되어 있는지 확인한다(앱 Settings에서도 확인 가능)
2. 앱에서 결제 → Result 패널의 Tax Transaction 링크를 연다
3. Dashboard → Tax → **Transactions**에서 같은 reference/금액/세액인지 확인한다
4. 환불 후 reversal 행이 생기고 순 세액이 맞는지 확인한다
5. Overview의 **Tax liability** 집계는 늦게 반영될 수 있다(화면에 "Last updated yesterday" 표시). 즉시 검증할 때는 Transactions를 기준으로 본다.

## 7. Data Model (SQLite)

| 엔티티 | 주요 필드 |
|---|---|
| `country_preset` | id, code, name, currency, default_tax_behavior, flag, sort |
| `customer` | id, preset_id, user_no, name, email, address_json |
| `product` | id, name, tax_code, prices_json(`{currency: amount}`) |
| `delivery_method` | id, name, amount, tax_code, badge |
| `order` | id(ULID), env, mode(stripe/worldpay/checkout_com), pg_mock(bool), preset_id, customer_snapshot_json, currency, tax_behavior, subtotal, shipping, tax_amount, total, status, tax_calculation_id, tax_transaction_id, pg_payment_id, created_at |
| `order_item` | id, order_id, product_id, name, qty, unit_amount, tax_code, line_reference, tax_amount, tax_breakdown_json |
| `refund` | id, order_id, type(full/partial), amount, pg_refund_id, tax_reversal_id, lines_json, created_at |
| `api_log` | id, order_id(nullable), service, method, url, status, duration_ms, request_json, response_json, created_at |

금액은 모두 **통화의 최소 단위 정수**로 저장한다(Stripe 규칙과 같음). 0-decimal 통화도 고려한다.

## 8. Platform & Technical Requirements

- **스택**: Next.js (App Router) + TypeScript, Route Handlers로 서버 API 구현
- **라이브러리**: `stripe`(node), `@stripe/stripe-js`, `@stripe/react-stripe-js`, SQLite(`better-sqlite3` + Drizzle 또는 Prisma), Tailwind CSS
- **실행**: 로컬 `npm run dev`, webhook은 Stripe CLI로 수신
- **환경변수 (.env.local)**
  - `STRIPE_SECRET_KEY` (sk_test_ / sandbox 키), `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`
  - `WORLDPAY_MODE=mock|sandbox`, `WORLDPAY_USERNAME`, `WORLDPAY_PASSWORD`, `WORLDPAY_ENTITY` (M2)
  - `CHECKOUT_SECRET_KEY`, `NEXT_PUBLIC_CHECKOUT_PUBLIC_KEY`, `CHECKOUT_PROCESSING_CHANNEL_ID` (M3)
- **서버 API**
  - `POST /api/tax/calculate`
  - `POST /api/orders`, `POST /api/orders/{id}/complete`, `POST /api/orders/{id}/refund`, `GET /api/orders`, `GET /api/orders/{id}/verify`
  - `GET /api/tax/registrations`
  - `POST /api/webhooks/stripe`
  - `GET /api/logs`
  - Settings CRUD: `/api/presets`, `/api/customers`, `/api/products`, `/api/delivery-methods`
- **사전 설정**: Stripe Sandbox에서 Tax 활성화, Origin(head office) 주소 설정, 테스트 국가 Location 등록

## 9. Non-Functional Requirements

- **보안**: secret key와 PG 자격증명은 서버에서만 사용하고 응답이나 로그에서 마스킹한다. sk_live / 운영 키를 감지하면 서버 시작을 거부한다.
- **멱등성**: Stripe 쓰기 요청에 `Idempotency-Key`(order_id 기반)를 붙이고, Tax Transaction은 주문당 1건만 만든다.
- **만료 처리**: Tax Calculation은 만료 기한(`expires_at`)이 있다. 결제 직전에 다시 확인하고, 만료되었으면 다시 계산한 뒤 사용자에게 다시 확인을 받는다.
- **금액 일치**: PG에 청구할 금액은 반드시 calculation `amount_total`과 같아야 한다. 다르면 결제를 막는다.
- **성능**: 세금 재계산 응답은 p95 기준 1초 이내(Stripe API 지연 포함)
- **로케일**: UI는 영어 기본(참고 이미지와 동일), 통화 표시는 `Intl.NumberFormat`

## 10. Timeline & Milestones

| 마일스톤 | 결과물 |
|---|---|
| **M1** | UI 전체 골격, Settings(프리셋/고객/상품/배송), Mode A(Stripe) 결제 + Tax Transaction, Mode B Worldpay **Mock**, 전체 환불 + full reversal, Transactions/Logs, Verify |
| **M2** | Worldpay **실제 Sandbox(AWP)** 어댑터, 부분 환불 + partial reversal (Stripe·Worldpay) |
| **M3** | **Checkout.com** Sandbox 어댑터 + Stripe Tax, 3개 PG 결과 비교 |

## 11. Open Questions / Assumptions

인터뷰에서 명시적으로 정하지 않아 기본값으로 둔 항목이다. 확인이 필요하다.

1. **대상 사용자**: 내부 개발자/QA용 로컬 단일 사용자 도구로 가정(인증 없음).
2. **Auto Capture**: 항상 자동 매입으로 가정. 승인/매입 분리와 void 테스트는 범위에서 제외(인터뷰에서 선택되지 않음). 이후 마일스톤에 넣을지 결정 필요.
3. **Apple Pay / Google Pay**: 비활성화된 상태로 UI에만 표시.
4. **Save Payment Method / Saved Methods**: M1에서는 UI만 표시. 실제 카드 저장은 미정.
5. **환경 탭(TEST/SANDBOX/LIVE)**: Stripe 계정이 Sandbox 하나뿐이라면 TEST와 SANDBOX를 어떻게 구분할지 미정. 기본안은 서로 다른 Stripe 키 세트(테스트 모드 키 vs Sandbox 키)를 선택하는 것. LIVE는 비활성화.
6. **Webhook**: 동기 완료 처리(`/complete`)를 주 경로로, `payment_intent.succeeded` webhook을 보조 경로로 둔다고 가정.
7. **Tax 등록 지역**: 테스트 국가(TH/GB/AU/AE 등)를 Stripe Dashboard Locations에 미리 등록한다고 가정. 등록되지 않은 국가는 세금 0으로 계산되며 앱에서 경고를 표시한다.
8. **B2B / Tax ID / 면세**: 범위에서 제외.
9. **Worldpay 상품**: M2의 Worldpay는 Access Worldpay(AWP, `WORLDPAY_AWP` 라벨 기준)로 가정. WPG(XML) 등 다른 Worldpay API라면 어댑터 사양을 변경해야 함.
10. **Checkout.com 카드 입력 방식(M3)**: Frames 토큰화 vs 서버 직접 테스트 카드 중 미정. 기본안은 Frames.
11. **UI 언어**: 참고 이미지처럼 영어로 가정.
