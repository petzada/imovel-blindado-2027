# Contrato da API — Funil B (`/saas`, Calculadora Express & Checkout SaaS) (`IB-026` / `IB-027`)

> **Consumidor:** Agente de UI (`src/worker/pages/lp-funil-b.tsx`, `src/web/components/ExpressCalculator.tsx`, `src/web/routes/CheckoutSaas.tsx`).  
> **Implementação:** `src/worker/routes/express.ts` e `src/worker/routes/checkout.ts` (montados em `src/worker/index.ts`).

---

## 1. `POST /api/express/lead`

Captura o lead da Calculadora Express 60s (`/saas#calculadora`), persiste em `quiz_sessions` (`funnel = 'SAAS_EXPRESS'`), grava cookies `ib_lead` (HttpOnly, 30d) e `ib_gclid` (90d, quando presente), e dispara de forma assíncrona:
- **Meta CAPI:** `Lead` (`event_id = lead_{leadId}`, `content_name = 'express_calc'`)
- **Google Ads EC:** `Lead_Express` (somente se `gclid` estiver presente; deduplicado em `tracking_claims`)

### Proteções
- Cloudflare Turnstile (`body.turnstileToken` ou header `cf-turnstile-response`)
- Rate limit por IP (`QUIZ_RATE_LIMITER`)

### Request Body (`application/json`)

```ts
{
  email: string;              // obrigatório, e-mail válido
  whatsapp?: string;          // opcional (alias: `phone`), max 30 chars
  name?: string;              // opcional, max 120 chars
  inputs: {
    monthlyRevenue: number;   // obrigatório, receita bruta mensal total em BRL (> 0)
    properties: number | Array<unknown>; // obrigatório, inteiro 1..100 ou lista de imóveis
    rentalType?: "SHORT_STAY" | "RESIDENTIAL_LONG" | "COMMERCIAL"; // default: "SHORT_STAY"
    otherMonthlyIncome?: number; // opcional, BRL/mês, default: 0
  };
  turnstileToken?: string;    // obrigatório em produção (ou header `cf-turnstile-response`)
  tracking?: {
    utm_source?: string;      // também aceita camelCase (`utmSource`, etc.)
    utm_medium?: string;
    utm_campaign?: string;
    utm_content?: string;
    utm_term?: string;
    fbp?: string;             // fallback: cookie `_fbp`
    fbc?: string;             // fallback: cookie `_fbc`
    gclid?: string;           // fallback: cookie `ib_gclid`
    eventSourceUrl?: string;  // fallback: header `Referer`
  };
}
```

### Response `200 OK`

```ts
{
  leadId: string;       // UUID da sessão gravada em `quiz_sessions`
  leadEventId: string;  // `lead_${leadId}` (usar como `eventID` no Meta Pixel `fbq('track', 'Lead', ...)`)
  preview: {
    ipcaReferenceMonth: string;      // ex.: "2026-11"
    ipcaFactor: number;              // ex.: 1.0892
    pfTriggerStatus: "GREEN" | "YELLOW" | "RED";
    isPfTaxpayerIbsCbs: boolean;
    pfThresholdAnnualBrl: number;
    pfTotal2027AnnualBrl: number;
    pfTotal2033AnnualBrl: number;
    holdingTotal2027AnnualBrl: number;
    holdingTotal2033AnnualBrl: number;
    verdict: "STAY_PF" | "OPEN_HOLDING" | "WAIT_FOR_FUTURE_YEAR";
  };
}
```

### Erros
- `400 { code: "TURNSTILE_FAILED", errorCodes: string[] }`
- `400 { code: "VALIDATION_ERROR", issues: string[] }`
- `429 { code: "RATE_LIMITED" }`

---

## 2. `POST /api/checkout/saas`

Checkout transparente do Funil B (AbacatePay v2), espelhando exatamente o contrato e as garantias de segurança de `POST /api/checkout/front`:
- **Preços 100% server-side:**
  - `SAAS_ANNUAL_397`: **R$ 397,00** (`39700` centavos) — Cartão até **12x** (`passFeesToCustomer` se `installments > 1`) **ou** Pix avulso (`expiresIn = 900s`)
  - `SAAS_MONTHLY_49`: **R$ 49,00** (`4900` centavos) — **Somente Cartão (1x)**; salva `cardToken` criptografado (AES-GCM) e cria assinatura `CARD_TOKEN_CRON` (`cycle = 'MONTHLY'`, renovada pelo cron `IB-025`). Para Pix Automático mensal/anual recorrente, usar `POST /api/checkout/pix-auto` (sem bump).
  - `bump: true` (opcional): adiciona **Kit Blindagem (+ R$ 47,00 = `4700` centavos)** na cobrança inicial (nunca cobrado nas renovações).
- **Proteções:** Turnstile + `CHECKOUT_RATE_LIMITER` + `Idempotency-Key` (header `Idempotency-Key` ou `body.idempotencyKey`).
- **Cookies:** emite `ib_order` assinado (HMAC) para polling em `GET /api/orders/:id/status` e replay idempotente; emite sessão Better Auth somente quando a conta é recém-criada por este pedido (regra anti-takeover).

### Request Body (`application/json`)

```ts
{
  plan: "SAAS_ANNUAL_397" | "SAAS_MONTHLY_49"; // obrigatório
  bump?: boolean;           // opcional (alias: `includeBump`), default: false (+ R$ 47)
  method: "CARD" | "PIX";   // obrigatório (alias: `paymentMethod`); PIX só permitido em SAAS_ANNUAL_397
  card?: {
    cardToken?: string;     // token single-use `abacatepay.js` (aliases: `card.token`, `cardSingleUseToken`)
    installments?: number;  // 1..12 em SAAS_ANNUAL_397; 1 em SAAS_MONTHLY_49 (alias: top-level `installments`)
  };
  cardSingleUseToken?: string; // alias compatível com `/api/checkout/front`
  installments?: number;       // alias compatível com `/api/checkout/front`
  customer: {
    name: string;           // obrigatório
    email: string;          // obrigatório
    phone?: string;         // opcional
    taxId?: string;         // opcional (CPF/CNPJ)
  };
  leadId?: string;          // opcional (fallback automático para cookie `ib_lead` / `ib_quiz`)
  turnstileToken?: string;  // obrigatório em produção (ou header `cf-turnstile-response`)
  idempotencyKey?: string;  // opcional (preferir header `Idempotency-Key`)
  tracking?: {
    utm_source?: string;
    utm_medium?: string;
    utm_campaign?: string;
    utm_content?: string;
    utm_term?: string;
    fbp?: string;
    fbc?: string;
    gclid?: string;
    eventSourceUrl?: string;
  };
}
```

### Response `200 OK` — Cartão Aprovado (`PAID`)

```ts
{
  orderId: string;           // usar como `transaction_id` no Google Ads gtag
  status: "PAID";
  nextStep: "APP" | "CHECK_EMAIL";
  autoLogin: boolean;        // true apenas se conta foi criada por este pedido
  proExpiresAt: number | null;
  trackingEventId: string;   // usar como `eventID` no Meta Pixel `Purchase`
}
```

### Response `200 OK` — Pix Avulso Criado (`PENDING`)

```ts
{
  orderId: string;
  status: "PENDING";
  brCode: string;
  brCodeBase64: string;
  expiresAt: string;
  pix: {
    brCode: string;
    brCodeBase64: string;
    expiresAt: string;
  };
  nextStep: null;
  trackingEventId: string;
}
```

### Polling Pix (`GET /api/orders/:id/status`)
Mesmo endpoint e cookie `ib_order` do checkout Front. Ao confirmar `status === "PAID"` via webhook AbacatePay:
- Provisiona `entitlements.tier = "PRO"`, `pro_expires_at` (+12 meses) e `has_bump_kit = 1` (se `bump: true`).
- Migra imóveis da Calculadora Express (`quiz_sessions`) caso o usuário ainda não possua imóveis.
- Dispara Meta CAPI `Purchase` e Google Ads EC `Purchase_Pro` (com `order_id = orderId`).
- Retorna `{ orderId, status: "PAID", nextStep: autoLogin ? "APP" : "CHECK_EMAIL", autoLogin, trackingEventId }`.

### Polling Pix Automático (`GET /api/subscriptions/:id/status`)
Também retorna `orderId: string | null` (do pedido pago criado pelo webhook Woovi) para deduplicação do Google Ads gtag (`transaction_id: orderId`) na página de obrigado.

### Erros
- `400 { code: "TURNSTILE_FAILED", errorCodes: string[] }`
- `400 { code: "VALIDATION_ERROR", issues: string[] }`
- `402 { code: "PAYMENT_NOT_APPROVED", orderId, status, trackingEventId }`
- `409 { code: "IDEMPOTENCY_KEY_CONFLICT" }`
- `429 { code: "RATE_LIMITED" }`

---

## 3. Variáveis Google Ads Públicas para a LP (`/saas`)

A LP SSR `src/worker/pages/lp-funil-b.tsx` pode ler de `c.env`:
- `GOOGLE_ADS_TAG_ID` (ex.: `AW-123456789`)
- `GOOGLE_ADS_CONVERSION_LABEL_LEAD`
- `GOOGLE_ADS_CONVERSION_LABEL_PRO`
- `GOOGLE_ADS_CONVERSION_LABEL_FRONT`

Ou usar o helper `getPublicGoogleAdsConfig(c.env)` de `src/worker/lib/tracking-google.ts`.
