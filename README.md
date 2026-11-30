# Stripe Tax Tester (M1)

Stripe Tax 계산·기록을 검증하는 로컬 테스트 앱입니다. 자세한 요구사항은 [PRD.md](PRD.md)를 참고하세요.

| 모드 | 결제 | 세금 |
|---|---|---|
| Stripe PG | PaymentIntent + Payment Element (deferred intent) | Tax Calculation → `create_from_calculation` |
| Worldpay | **M1: Mock** (Settings에서 성공/거절/타임아웃 선택) | 같은 흐름 |

환불: 전체 환불 + `create_reversal mode=full` (부분 환불은 M2).

## 실행

```powershell
Copy-Item .env.example .env.local
```

`.env.local`에 Stripe **sandbox/test** 키(`sk_test_…`, `pk_test_…`)를 넣습니다. Live 키를 넣으면 앱이 키를 거부합니다.

```powershell
npm install
```

```powershell
npm run dev
```

→ http://localhost:3100

### 사전 준비 (Stripe Dashboard)
1. Tax 활성화 + Origin(Head office) 주소 설정
2. **Tax → Locations**에서 테스트할 국가를 등록합니다. 등록되지 않은 국가는 `not_collecting`으로 처리되어 세금이 0입니다.
3. 앱의 **Settings → Check registrations**로 프리셋별 등록 여부를 확인할 수 있습니다.

### 선택: Webhook
결제 완료는 동기 처리(`/api/orders/{id}/complete`)가 기본 경로입니다. 보조 경로로 webhook을 쓰려면 다음을 실행하고, 출력된 `whsec_…`을 `STRIPE_WEBHOOK_SECRET`에 넣습니다.

```powershell
stripe listen --forward-to localhost:3100/api/webhooks/stripe
```

## 검증 방법
1. Checkout에서 결제 → 결과 화면에 Order ID(=Tax Transaction `reference`), Tax Transaction ID, 세금 상세가 표시됩니다.
2. Dashboard **Tax → Transactions**에서 같은 reference와 세액인지 확인합니다.
3. Transactions 탭 → 주문 → **Verify with Stripe**: Stripe에서 거래를 다시 조회해 로컬 기록과 필드별로 비교합니다.
4. Overview의 Tax liability 집계는 다음 날 반영될 수 있습니다.

## 구조
- `lib/stripe.ts`: fetch 기반 Stripe 클라이언트. 모든 요청과 응답을 `api_log`에 마스킹해서 저장합니다.
- `lib/tax.ts`: 계산 요청 생성(line items, shipping_cost, tax_behavior)
- `lib/orders.ts`: 주문 생성 → PG 결제 → Tax Transaction, 환불·reversal, 검증
- `lib/pg/worldpayMock.ts`: Access Worldpay 형식의 Mock (M2에서 실제 어댑터로 교체)
- `lib/db.ts`: Node 내장 `node:sqlite`, `data/app.db` (첫 실행 시 시드 데이터 생성)
- `STRIPE_API_BASE`: 선택 사항. Stripe API 주소를 로컬 스텁으로 바꿔 오프라인에서 테스트할 때 사용합니다(기본값은 실제 API).
