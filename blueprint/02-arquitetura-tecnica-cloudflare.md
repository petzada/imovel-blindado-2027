# 02 — Arquitetura Técnica 100% Cloudflare (`Vite + React + Hono + D1 + R2`)

> **Premissa operacional:** 1 único projeto e 1 único deploy em **Cloudflare Workers with Static Assets**, custo próximo de **$0 a $5/mês** no MVP, zero CORS entre LPs/API/App, cookies `HttpOnly` no mesmo domínio, PDF 100% client-side (zero CPU no Worker) e vídeos HLS no R2 com **$0 de banda (egress gratuito)**.

---

## 1. Visão Macro da Arquitetura

```mermaid
flowchart TB
    User["Usuário (Mobile/Desktop)"] --> CF["Cloudflare Edge (Domínio Único)"]

    subgraph CFWorker["Cloudflare Worker (Hono + Static Assets)"]
        SSR["LPs Públicas & Quiz (Hono JSX SSR)<br/>/  /quiz  /saas  /llms.txt  /sitemap.xml"]
        SPA["/app/* — Vite + React SPA<br/>Simulador + Guia MDX + PDF Client-Side + CSV PapaParse"]
        API["/api/* — Hono REST API<br/>Better Auth + Webhooks + Checkout + Quiz Session + HLS Signer"]
        CRON["Cloudflare Cron Trigger<br/>Todo dia 12 (IPCA IBGE/BCB SGS 433) + Alertas"]
    end

    CF --> SSR
    CF --> SPA
    CF --> API

    API --> D1[("Cloudflare D1 (SQLite + Drizzle ORM)<br/>users, sessions, orders, subscriptions, properties,<br/>quiz_sessions, monthly_ledger, ipca_history")]
    API --> R2[("Cloudflare R2 ($0 egress)<br/>Vídeos HLS (.m3u8/.ts), PDFs opcionais, Kits")]
    API --> TURN["Cloudflare Turnstile (Grátis)<br/>Anti card-testing no Checkout & Quiz"]
    API --> CAPI["Meta Conversions API (R1)<br/>+ Google Enhanced Conversions (R2)"]
    API --> MS["MillionSend API (REST compatível Resend)<br/>Magic Link + Alertas Gatilho/IPCA + Onboarding"]
    API --> ABA["AbacatePay API v2 (R1 — Cartão Aprovado)<br/>POST /v2/transparents/create (CARD + PIX)<br/>cardToken 1-Click Parcelado + Webhooks HMAC"]
    API --> WOO["Woovi (OpenPix) API v1 (R2)<br/>Exclusivo Pix Automático Recorrente<br/>PAYMENT_ON_APPROVAL + Webhooks RSA-SHA256"]
    CRON --> BCB["Banco Central API Pública<br/>SGS Série 433 (IPCA Mensal)"]
    CRON --> D1
    CRON --> MS
```

---

## 2. Estrutura de Monorepo / Pastas (Enxuta para Builder Solo)

```text
imovelblindado/
├── wrangler.jsonc                   # Worker + Static Assets + D1 + R2 + Cron Triggers
├── package.json
├── packages/
│   └── tax-engine/                  # 100% TypeScript puro, zero deps externas
│       ├── src/
│       │   ├── tables/              # Tabelas versionadas (LC 214, IRPF 2026, Lei 15.270)
│       │   ├── modules/
│       │   │   ├── pf-trigger.ts    # Gatilho >3 imóveis + R$240k*IPCA + +20% ano corrente
│       │   │   ├── ibs-cbs.ts       # 6,30% Temp / 3,15% Longa / Redutor Social / Créditos
│       │   │   ├── carne-leao.ts    # IRPF marginal + DARF 0190 + alerta malha fina faxina
│       │   │   ├── holding.ts       # LP 7,68%–10,88% + ITBI Payback + Dividendos 10% + IRPFM
│       │   │   ├── stay-91d.ts      # Simulador 90d vs. 91d + Ponto de Indiferença
│       │   │   ├── spouse-split.ts  # Otimizador de divisão entre cônjuges (≤3 imóveis/CPF)
│       │   │   ├── markup.ts        # Calculadora de Markup de Diária
│       │   │   └── art487.ts        # Comparativo 3,65% irretratável vs. Regular
│       │   └── index.ts
│       └── tests/                   # Suíte Vitest com os Casos Fechados do Doc 01
├── src/
│   ├── worker/                      # Backend Hono (Cloudflare Worker)
│   │   ├── index.ts                 # Entrypoint: SSR LPs + /api/* + fallback SPA + scheduled()
│   │   ├── auth.ts                  # Factory Better Auth (Drizzle D1 + Magic Link + Google)
│   │   ├── db/
│   │   │   ├── schema.ts            # Drizzle SQLite schema completo
│   │   │   └── migrations/
│   │   ├── pages/                   # Hono JSX SSR (SEO + GEO JSON-LD + OG tags)
│   │   │   ├── lp-funil-a.tsx       # / (LP Infoproduto + Web App Lite)
│   │   │   ├── lp-funil-b.tsx       # /saas (LP Direta Micro-SaaS + Calc. Express)
│   │   │   └── llms-txt.ts          # /llms.txt (GEO para ChatGPT/Perplexity/Gemini)
│   │   ├── routes/
│   │   │   ├── quiz.ts              # Sessão anônima (session_id) Web2App DR
│   │   │   ├── checkout.ts          # AbacatePay v2 (R1) + Woovi Pix Auto (R2) + Turnstile
│   │   │   ├── webhooks.ts          # Handlers idempotentes AbacatePay HMAC + Woovi RSA
│   │   │   ├── refunds.ts           # Fluxo administrativo/self-service estorno 7 dias
│   │   │   ├── portfolio.ts         # CRUD imóveis, simulações e importações CSV
│   │   │   ├── media.ts             # Proxy/Signed URL autenticada para HLS no R2
│   │   │   └── cron-ipca.ts         # Sync BCB SGS 433 + renovação cardToken + alertas MillionSend
│   │   └── lib/
│   │       ├── abacatepay.ts        # Client REST API v2 + verifyHmacSignature()
│   │       ├── woovi.ts             # Client REST Pix Automático + verifyRsaSignature()
│   │       ├── turnstile.ts         # Validação server-side Cloudflare Turnstile
│   │       ├── tracking-capi.ts     # Meta CAPI (R1) + Google Enhanced Conversions (R2)
│   │       └── millionsend.ts       # Client REST MillionSend (Bearer ms_...)
│   └── web/                         # Frontend Vite + React + Tailwind + shadcn/ui (/app/*)
│       ├── main.tsx
│       ├── routes/
│       │   ├── QuizFlow.tsx         # Web2App DR: Quiz 6 etapas → Oferta → Checkout → OTO
│       │   ├── Dashboard.tsx        # Termômetro de Gatilho + Semáforo + Resumo 2027–2033
│       │   ├── Portfolio.tsx        # Cadastro de imóveis + Simulador 90d×91d + Cônjuges
│       │   ├── HoldingCompare.tsx   # PF × Holding (Lite básico vs. Pro completo)
│       │   ├── CsvImporter.tsx      # PapaParse Airbnb/Booking + Fechamento Carnê-Leão
│       │   ├── GuideViewer.tsx      # Guia Interativo em MDX + Player hls.js (R2)
│       │   ├── Art487Tool.tsx       # Aba avançada contratos antigos (Pro)
│       │   └── AccountBilling.tsx   # Upgrade in-app, status Woovi/AbacatePay
│       ├── pdf/
│       │   └── DossierDocument.tsx  # @react-pdf/renderer (100% client-side)
│       └── content/mdx/             # Capítulos do Guia + Kit Order Bump (MDX compilado)
```

---

## 3. Decisões Críticas de Engenharia (100% Cloudflare)

### 3.1 `wrangler.jsonc` e Deploy Único (`Workers with Static Assets`)

```jsonc
{
  "$schema": "./node_modules/wrangler/config-schema.json",
  "name": "imovelblindado",
  "main": "src/worker/index.ts",
  "compatibility_date": "2026-12-14",
  "compatibility_flags": ["nodejs_compat"],
  "assets": {
    "directory": "./dist/web",
    "binding": "ASSETS",
    "not_found_handling": "single-page-application",
    "run_worker_first": [
      "/",
      "/saas",
      "/quiz",
      "/reforma-tributaria-airbnb-2027",
      "/pf-ou-holding-aluguel-2027",
      "/regra-90-dias-locacao-temporada",
      "/carne-leao-airbnb-taxa-limpeza",
      "/llms.txt",
      "/sitemap.xml",
      "/api/*"
    ]
  },
  "d1_databases": [
    { "binding": "DB", "database_name": "imovelblindado-db", "database_id": "<ID>" }
  ],
  "r2_buckets": [
    { "binding": "MEDIA_BUCKET", "bucket_name": "imovelblindado-media" }
  ],
  "triggers": {
    "crons": ["0 12 12 * *", "0 12 1 * *", "0 14 * * *"]
  }
}
```
* **Por que `not_found_handling: "single-page-application"` + `run_worker_first` é obrigatório:** garante que rotas públicas/SEO/GEO (`/`, `/saas`, `/quiz`, artigos GEO, `/llms.txt`, `/sitemap.xml`) e `/api/*` passem primeiro pelo **Hono Worker** (SSR + API em `<15ms`), enquanto navegações diretas ou F5 em `/app/holding`, `/app/csv` ou `/app/guia` caiam automaticamente no `index.html` do Vite SPA sem 404 — tudo no mesmo domínio (zero CORS + cookies `HttpOnly` lisos para Better Auth + Safari HLS!).
* **Cron Triggers (3 agendamentos):** dia 12 (`0 12 12 * *`) = sync IPCA BCB SGS 433; dia 1 (`0 12 1 * *`) = lembrete mensal de upload do CSV Airbnb; diário (`0 14 * * *`) = envio de avisos prévios de renovação (7 dias antes) e cobrança de renovação programada via `cardToken` salvo.

### 3.2 Autenticação + Auto-Login Web2App DR (`Better Auth + Drizzle D1 + MillionSend`)

* **Sem login antes do pagamento (Regra de Ouro do DR):**
  1. No Quiz (`/quiz`), o browser cria um `quizSessionId` (UUID gravado em cookie `HttpOnly` + tabela `quiz_sessions` no D1) armazenando respostas (nº imóveis, receita estimada, tipo de locação, outra renda, e-mail/WhatsApp).
  2. No Checkout Transparente do Front (R$ 97 + Bump R$ 47), o usuário só informa **Nome, E-mail, CPF, Telefone e pagamento** (Pix avulso ou Cartão — **sem pedir senha e sem pedir endereço!**).
  3. Assim que o pagamento é confirmado (síncrono no cartão / polling curto + webhook no Pix), o backend Hono:
     * Cria ou localiza o registro em `users` no D1;
     * Provisiona `entitlements` (`plan = 'LITE'`, `has_bump_kit = true/false`);
     * **Migra automaticamente os imóveis rascunhados no `quiz_sessions`** para a tabela `properties` do usuário;
     * Emite um **session token do Better Auth** (`Set-Cookie` seguro) para a tela de **OTO 1-Click** e entrada imediata no `/app` **já logado**, enquanto envia em paralelo um **e-mail de boas-vindas com Magic Link via MillionSend** (`POST https://api.millionsend.com/emails` com header `Idempotency-Key`) para acessos futuros ou troca de dispositivo + opção de vincular **Google OAuth** com 1 clique no perfil.

### 3.3 Arquitetura Híbrida de Pagamentos Auditada: AbacatePay API v2 (R1) + Woovi (R2) + Turnstile

> **Segurança Anti-Fraude Obrigatória (R1):** toda rota `POST /api/checkout/*` e `POST /api/quiz/capture` exige validação server-side de token **Cloudflare Turnstile** (invisível/managed, custo `$0`) + rate limiting por IP (`cf-connecting-ip`) para bloquear *card testing attacks* e proteger sua conta de cartão aprovada na AbacatePay.

> **Regra de separação limpa por Release:**  
> * **Release 1 (100% AbacatePay API v2):** controla Front + Bump (Cartão 12x ou Pix avulso R$ 0,80 sem endereço) e OTO/Downsell **1-Click parcelável** via `POST /v2/transparents/create` usando `cardToken` salvo (sem novo 3DS), além de Pix avulso anual/semestral.  
> * **Release 2 (+ Woovi API v1):** adiciona **Pix Automático recorrente** (`POST /api/v1/subscriptions`, `type: "PIX_RECURRING"`, `PAYMENT_ON_APPROVAL`, pedindo endereço via ViaCEP só na tela de upgrade/SaaS Pro) e assinatura de cartão gerenciada para o Funil B mensal.

#### Contratos EXATOS da API verificados nas docs oficiais:

1. **Funil A — Checkout Front (R$ 97) + Order Bump opcional (R$ 47) [AbacatePay v2]:**
   * **Cartão (1ª cobrança com 3DS via `abacatepay.js`):**
     * Front chama `checkoutInstance.tokenize({ name, email, taxId, cellphone })` → abre 3DS quando necessário e devolve `token` (`ctok_...`, válido por 60s).
     * Backend envia `POST https://api.abacatepay.com/v2/transparents/create`:
       ```json
       {
         "method": "CARD",
         "data": {
           "amount": 14400,
           "token": "ctok_...",
           "installmentCount": 1,
           "customer": { "name": "...", "email": "...", "taxId": "...", "cellphone": "..." }
         }
       }
       ```
       *(Habilitar `passFeesToCustomer: true` quando `installmentCount > 1`; mínimo R$ 10/parcela).*
     * Na resposta `status: "APPROVED"`, o Worker criptografa `data.cardToken` (AES-GCM via WebCrypto com `ENCRYPTION_KEY`) e salva em `payment_methods`, grava `orders` (`status = 'PAID'`), ativa `entitlements.tier = 'LITE'` e dispara evento `Purchase` para **Meta CAPI**.
   * **Pix Avulso (sem endereço!):**
     * Backend envia `POST https://api.abacatepay.com/v2/transparents/create` com `method: "PIX"`, `data: { amount, description, expiresIn: 900, externalId: orderId, metadata: { orderId, quizSessionId } }`.
     * Renderiza `data.brCode` (Copia-e-Cola) e `data.brCodeBase64` (`<img src={brCodeBase64} />`). Taxa fixa: **R$ 0,80**. Front faz polling leve (a cada 3s) em `GET /api/orders/:id/status` até o webhook `transparent.completed` marcar como `PAID`.
2. **Funil A — Tela OTO 1-Click (R$ 297/ano) & Downsell (R$ 197/semestre ou R$ 39/mês):**
   * **Se o cliente pagou o Front no Cartão (1-Click REAL, com parcelamento até 12x, sem novo 3DS):**
     * Backend envia `POST https://api.abacatepay.com/v2/transparents/create` com `method: "CARD"` e **`data.cardToken`** (NUNCA enviar `token` e `cardToken` juntos!) + `installmentCount` escolhido (`1` a `12`) + `amount: 29700` (ou `19700` no semestral).
     * **Renovação Anual/Semestral transparente:** grava `subscriptions` (`provider = 'ABACATEPAY'`, `billing_method = 'CARD_TOKEN_CRON'`, `auto_renew = 1`, `current_period_end = now + 365d`). O Cron diário envia aviso prévio **7 dias antes** via MillionSend (com link de cancelamento em 1 clique) e, se não cancelado, renova usando o `cardToken` salvo.
   * **Se o cliente pagou o Front no Pix:**
     * **Release 1:** Pix à vista AbacatePay (Anual R$ 297 ou Semestral R$ 197 — R$ 0,80, zero endereço, renovação via link Pix 7 dias antes do vencimento) OU opção de pagar com Cartão (abre mini-form `abacatepay.js`).
     * **Release 2 (+ Woovi Pix Automático):** ativa opção de **Pix Automático recorrente** (Mensal R$ 39 / Semestral R$ 197 / Anual R$ 297) expandindo **CEP + número** (auto-preenchido via ViaCEP) → `POST https://api.woovi.com/api/v1/subscriptions` com `type: "PIX_RECURRING"` e `pixRecurringOptions.journey: "PAYMENT_ON_APPROVAL"` → exibe `brCode` do mandato.
3. **Funil B (`/saas` — Release 2) — Checkout SaaS Direto (R$ 397/ano ou R$ 49/mês + Bump R$ 47):**
   * Cartão → AbacatePay API v2 (`POST /v2/transparents/create` anual/12x ou `POST /v2/subscriptions/create` mensal).
   * Pix Anual à vista → AbacatePay `method: "PIX"` (R$ 0,80, sem endereço).
   * Pix Automático Recorrente → Woovi (`PIX_RECURRING`, `PAYMENT_ON_APPROVAL` + ViaCEP).
4. **Webhooks Idempotentes + Verificação Criptográfica Real (Worker Hono):**
   * **IMPORTANTE:** ler **SEMPRE** `const rawBody = await c.req.text()` antes de qualquer `JSON.parse()`!
   * **`POST /api/webhooks/abacatepay`:**
     * Valida `?webhookSecret=` (ou `X-Webhook-Secret`) **E** verifica `X-Webhook-Signature` = **HMAC-SHA256 Base64** do `rawBody` usando a **chave pública de webhook da AbacatePay** (`ABACATE_WEBHOOK_PUBLIC_KEY` via WebCrypto `crypto.subtle` — não a API key!).
     * Eventos: `transparent.completed`, `checkout.completed`, `subscription.completed`, `subscription.renewed`, `subscription.cancelled`.
   * **`POST /api/webhooks/woovi` (Release 2):**
     * Verifica `x-webhook-signature` = **RSA-SHA256 Base64** do `rawBody` contra as chaves públicas obtidas em `GET https://api.woovi.com/api/v1/webhook/public-keys` (cacheadas no Worker/D1 via WebCrypto `RSASSA-PKCS1-v1_5`).
     * **Tratamento obrigatório da armadilha `PAYMENT_ON_APPROVAL`:**
       * `PIX_AUTOMATIC_COBR_COMPLETED` / `OPENPIX:CHARGE_COMPLETED` → libera/estende `entitlements.pro_expires_at` pelo ciclo pago (mesmo que o mandato ainda não tenha confirmado!).
       * `PIX_AUTOMATIC_APPROVED` / `OPENPIX:SUBSCRIPTION_AUTHORIZED` → marca `subscriptions.auto_renew = 1` e `status = 'ACTIVE'`.
       * `PIX_AUTOMATIC_REJECTED` / `OPENPIX:SUBSCRIPTION_CANCELLED` → marca `subscriptions.auto_renew = 0` e `status = 'CANCELLED'`, **preservando o acesso já pago até `pro_expires_at`**!
       * `PIX_AUTOMATIC_COBR_REJECTED` → entra em *grace period* de 5 dias (`status = 'PAST_DUE'`) + dispara e-mail MillionSend de regularização.
   * **Idempotência:** tabela `webhook_events (provider, event_id PRIMARY KEY)` rejeita duplicatas antes de mutar `orders`/`subscriptions`/`entitlements`.
5. **Fluxo Técnico de Reembolso (Garantia 7 Dias — R1):**
   * Endpoint protegido `POST /api/admin/refunds` (ou ação no painel admin com token secreto): valida janela de 7 dias em `orders.created_at`, chama reembolso na AbacatePay (ou Woovi no R2), atualiza `orders.refund_status = 'REFUNDED'`, revoga `entitlements.tier` (rebaixando para `'FREE'` ou `'LITE'` caso estorne só o OTO), cancela `subscriptions.auto_renew = 0` e envia confirmação por e-mail via MillionSend.

### 3.4 Vídeos HLS no Cloudflare R2 ($0 de Banda)

* **Workflow de publicação (script local com `ffmpeg`):**
  ```bash
  # Gera HLS 720p (1.8 Mbps) + 480p (800 kbps) leve para 4G, sem precisar de Cloudflare Stream
  ffmpeg -i aula01.mp4 -c:v libx264 -profile:v main -crf 23 -sc_threshold 0 -g 48 -keyint_min 48 \
    -hls_time 6 -hls_playlist_type vod -hls_segment_filename "aula01_%03d.ts" aula01.m3u8
  ```
* Sobe os arquivos `.m3u8` e `.ts` para o bucket privado `MEDIA_BUCKET` no R2 (`guides/modulo-01/aula01/...`).
* **Proteção contra vazamento de link e compatibilidade Safari iOS:** a rota `GET /api/media/hls/:path+` no Hono verifica a sessão do Better Auth + entitlement (`LITE` ou `PRO`), lê o objeto no R2 (`c.env.MEDIA_BUCKET.get(key)`) e responde com `Cache-Control: private, max-age=3600` + suporte a `Range`. No frontend, Safari/iOS usa HLS nativo do `<video>` (enviando o cookie de sessão Same-Site automaticamente no domínio único!) e Chrome/Android/Desktop usa **`hls.js`** configurado com `xhrSetup: (xhr) => { xhr.withCredentials = true; }`.
* **Divisão por Release:** no **Release 1**, sobe apenas **1 Vídeo-Tour HLS (5 min)** + 6 módulos completos em MDX interativo; no **Release 2**, sobem as **5 aulas gravadas extras em HLS**.

### 3.5 Importador CSV Airbnb & Booking (100% Client-Side + Persistência Estruturada)

* Usa **PapaParse** (MIT) no frontend para ler instantaneamente o CSV de histórico de transações do **Airbnb** (mapeando colunas PT-BR e EN: `Tipo/Type`, `Data de início/Start Date`, `Noites/Nights`, `Anúncio/Listing`, `Valor/Amount`, `Taxa de serviço/Service Fee`, `Taxa de limpeza/Cleaning Fee`, `Pago/Paid Out`) e do **Booking.com**.
* **Regras automáticas do parser:**
  1. Detecta automaticamente se cada reserva tem `noites <= 90` (`SHORT_STAY`) ou `noites > 90` (`RESIDENTIAL_LONG`)!
  2. Agrupa por anúncio único para contar `imoveisDistintos` automaticamente.
  3. Soma `diaria + taxaLimpeza` na Receita Bruta (alertando o anfitrião exatamente quanto a taxa de limpeza pesou no teto!) e extrai `taxaServicoPlataforma` como dedução elegível no Carnê-Leão + potencial crédito de CBS!
  4. Envia apenas o resumo estruturado validado para `POST /api/imports/monthly` no D1 (rápido e enxuto).

### 3.6 Dossiê Executivo PDF (`@react-pdf/renderer` Client-Side — Lazy + Polyfill Vite)

* Renderizado 100% no navegador do usuário via `@react-pdf/renderer` (MIT), usando o mesmo `SimulationResult` produzido pelo `@imovelblindado/tax-engine`.
* **Cuidado técnico obrigatório no Vite:** carregar o módulo do PDF **exclusivamente via `import()` dinâmico (lazy-load)** ao clicar em *"Gerar Dossiê PDF"* (evita somar ~1,5 MB no bundle inicial do `/app`) e configurar polyfill de `Buffer` no `vite.config.ts` (`vite-plugin-node-polyfills` apenas para `buffer`, evitando crash em runtime no browser).
* **Estrutura do Dossiê de 4 páginas:**
  * **Página 1:** Capa executiva + Resumo do Portfólio + Semáforo de Gatilho (Art. 251) + IPCA oficial usado (data/série BCB 433) + Disclaimer CRC/OAB.
  * **Página 2:** Memória de cálculo 2027–2033 (PF vs. Holding Lucro Presumido, incluindo IRPF Lei 15.270, IRRF 10% dividendos, IRPFM e Payback do ITBI).
  * **Página 3:** Cenários de Otimização (Hack 90d × 91d, Divisão entre Cônjuges, Markup de Diária e Art. 487 quando aplicável).
  * **Página 4:** Checklist de Perguntas Técnicas para o Contador/Advogado validar (CNPJ Técnico, CIB, créditos CBS de limpeza/reforma, regime de bens e cláusula de exclusão de IPTU/condomínio).

---

## 4. Schema do Banco de Dados (Cloudflare D1 / Drizzle ORM)

```sql
-- Tabelas Better Auth: user, session, account, verification (padrão Drizzle adapter)

CREATE TABLE quiz_sessions (
  id TEXT PRIMARY KEY,
  email TEXT,
  phone TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  utm_content TEXT,
  utm_term TEXT,
  fbp TEXT,                            -- Cookie _fbp para Meta CAPI
  fbc TEXT,                            -- Cookie _fbc / fbclid para Meta CAPI
  gclid TEXT,                          -- Click ID para Google Enhanced Conversions (R2)
  answers_json TEXT NOT NULL,          -- nº imóveis, receita, tipo, outra renda
  computed_preview_json TEXT,          -- diagnóstico parcial exibido na oferta
  converted_user_id TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES user(id),
  quiz_session_id TEXT REFERENCES quiz_sessions(id),
  funnel TEXT NOT NULL,                -- 'FUNNEL_A' | 'FUNNEL_B' | 'IN_APP_UPGRADE'
  order_kind TEXT NOT NULL,            -- 'FRONT_LITE' | 'FRONT_PLUS_BUMP' | 'BUMP_ONLY' | 'OTO_PRO_ANNUAL' | 'DOWNSELL_PRO_SEMI' | 'DOWNSELL_PRO_MONTHLY' | 'SAAS_DIRECT'
  provider TEXT NOT NULL,              -- 'ABACATEPAY' | 'WOOVI'
  provider_charge_id TEXT UNIQUE,
  payment_method TEXT NOT NULL,        -- 'CARD' | 'PIX' | 'PIX_AUTO'
  installments INTEGER NOT NULL DEFAULT 1,
  amount_cents INTEGER NOT NULL,
  status TEXT NOT NULL,                -- 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED'
  refund_status TEXT NOT NULL DEFAULT 'NONE', -- 'NONE' | 'REQUESTED' | 'REFUNDED'
  refunded_at INTEGER,
  tracking_event_id TEXT NOT NULL,     -- event_id compartilhado Pixel <-> Meta CAPI
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  paid_at INTEGER
);

CREATE TABLE entitlements (
  user_id TEXT PRIMARY KEY REFERENCES user(id),
  tier TEXT NOT NULL DEFAULT 'FREE',   -- 'FREE' | 'LITE' | 'PRO'
  has_bump_kit INTEGER NOT NULL DEFAULT 0,
  pro_expires_at INTEGER,              -- timestamp UTC (desacoplado de auto_renew!)
  updated_at INTEGER NOT NULL
);

CREATE TABLE payment_methods (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id),
  provider TEXT NOT NULL,              -- 'ABACATEPAY'
  encrypted_card_token TEXT NOT NULL,  -- AES-GCM para 1-Click Upsell / renovação anual
  brand TEXT,
  last4 TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id),
  provider TEXT NOT NULL,              -- 'ABACATEPAY' | 'WOOVI'
  provider_sub_id TEXT NOT NULL UNIQUE,
  billing_method TEXT NOT NULL,        -- 'CARD_TOKEN_CRON' | 'CARD_SUB' | 'PIX_AUTO' | 'PIX_ONE_TIME'
  cycle TEXT NOT NULL,                 -- 'MONTHLY' | 'SEMIANNUALLY' | 'ANNUALLY'
  status TEXT NOT NULL,                -- 'PENDING_MANDATE' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED'
  auto_renew INTEGER NOT NULL DEFAULT 0, -- 1 apenas após PIX_AUTOMATIC_APPROVED ou aceite cartão!
  amount_cents INTEGER NOT NULL,
  renewal_notice_sent_at INTEGER,      -- controle do aviso prévio de 7 dias
  current_period_end INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE webhook_events (
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  processed_at INTEGER NOT NULL,
  PRIMARY KEY (provider, event_id)
);

CREATE TABLE properties (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id),
  ownership_mode TEXT NOT NULL DEFAULT 'INDIVIDUAL_PRIMARY', -- 'INDIVIDUAL_PRIMARY' | 'INDIVIDUAL_SPOUSE' | 'JOINT_50_50'
  primary_share_pct REAL NOT NULL DEFAULT 1.0, -- 1.0 (100%), 0.5 (copropriedade 50/50) ou 0.0 (cônjuge)
  name TEXT NOT NULL,
  rental_type TEXT NOT NULL,           -- 'SHORT_STAY' | 'RESIDENTIAL_LONG' | 'COMMERCIAL'
  monthly_gross_cents INTEGER NOT NULL,
  monthly_cleaning_fee_cents INTEGER NOT NULL DEFAULT 0,
  monthly_deductible_cents INTEGER NOT NULL DEFAULT 0,   -- IPTU, cond., adm., utilidades
  monthly_non_deductible_cents INTEGER NOT NULL DEFAULT 0, -- faxina diarista, enxoval
  monthly_cbs_credit_regular_cents INTEGER NOT NULL DEFAULT 0, -- fornecedor regime regular (~10,4%)
  monthly_cbs_credit_simples_cents INTEGER NOT NULL DEFAULT 0, -- fornecedor Simples puro (~2%)
  market_value_cents INTEGER NOT NULL DEFAULT 0,         -- para cálculo de ITBI Holding
  pre_2025_contract_end TEXT,          -- YYYY-MM-DD (opcional Art. 487 — Release 2)
  pre_2025_registered INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE monthly_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id),
  property_id TEXT REFERENCES properties(id),
  year_month TEXT NOT NULL,            -- '2027-01'
  source TEXT NOT NULL,                -- 'AIRBNB_CSV' | 'BOOKING_CSV' | 'MANUAL'
  gross_rent_cents INTEGER NOT NULL,
  cleaning_fee_cents INTEGER NOT NULL,
  platform_fee_cents INTEGER NOT NULL,
  deductible_expenses_cents INTEGER NOT NULL,
  non_deductible_expenses_cents INTEGER NOT NULL,
  nights_count INTEGER NOT NULL DEFAULT 0,
  stays_over_90d INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE ipca_history (
  year_month TEXT PRIMARY KEY,         -- '2025-01', '2025-02', ...
  monthly_rate REAL NOT NULL,          -- ex: 0.16 (em %)
  cumulative_factor REAL NOT NULL,     -- produtória acumulada desde 2025-01
  synced_at INTEGER NOT NULL
);

CREATE TABLE email_logs (
  recipient_key TEXT NOT NULL,         -- user_id ou quiz_session_id
  template_key TEXT NOT NULL,          -- 'E1_ACCESS', 'E2_ABANDON_1H', 'E4_DOWNSELL_BRIDGE', 'E7_IPCA_2027-01', ...
  millionsend_id TEXT,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (recipient_key, template_key)
);
```

---

## 5. Cron Trigger IPCA (Banco Central SGS Série 433)

Todo dia 12 (logo após a divulgação mensal do IPCA pelo IBGE), o Cloudflare Cron executa:

```ts
// GET https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados?formato=json&dataInicial=01/01/2025
// Calcula produtória: factor = prod(1 + valor_i / 100)
// Atualiza ipca_history no D1 e checa todos usuários PRO cuja receita acumulada cruzou 75%, 90% ou 100% do novo teto
// Se cruzou um novo degrau, envia alerta personalizado via MillionSend!
```

---

## 6. Matriz de Soluções Open-Source vs. Construção Própria + Custo Mensal Real

| Componente | Solução Escolhida | Licença / Custo | Por que não construir do zero (ou por que construir) |
|---|---|---|---|
| **Motor Fiscal (`tax-engine`)** | **Build próprio (TS puro)** | Proprietário / **$0** | Nenhuma lib cobre LC 214 + Lei 15.270 + Carnê-Leão + Holding + 90d×91d juntos |
| **API + SSR LPs** | **Hono** | MIT / **$0** | Ultra-leve para Cloudflare Workers, JSX SSR nativo para SEO/GEO |
| **Auth (Magic Link + Google)** | **Better Auth + Drizzle ORM** | MIT / **$0** | Adaptador oficial D1, sessões seguras, plugins prontos em 1 hora |
| **UI / Componentes / Gráficos** | **shadcn/ui + Tailwind + Recharts** | MIT / **$0** | Curvas 2027–2033 e semáforos profissionais em horas |
| **Parser CSV Airbnb/Booking** | **PapaParse** + mapeador próprio | MIT / **$0** | Parsing robusto de CSVs com acentos/BOM/vírgulas no browser |
| **Player Vídeos HLS (R2)** | **hls.js** | Apache 2.0 / **$0** | Streaming adaptativo no R2 sem pagar Cloudflare Stream/Vimeo |
| **Gerador Dossiê PDF** | **`@react-pdf/renderer`** | MIT / **$0** | Roda 100% no browser (0ms de CPU no Worker, sem Puppeteer) |
| **Guia Interativo** | **MDX (`@mdx-js/rollup`)** | MIT / **$0** | Compilado no Vite, zero CMS externo, botões de upgrade in-app dentro do texto |
| **IPCA Oficial** | **API Pública BCB (SGS 433)** | Pública / **$0** | Fonte oficial do governo brasileiro em JSON |
| **Proteção Anti-Fraude Checkout** | **Cloudflare Turnstile** | Grátis / **$0** | Impede *card testing* na AbacatePay sem CAPTCHA irritante |
| **Tracking Server-Side DR** | **Meta CAPI (R1) + Google EC (R2)** | Nativo `fetch()` / **$0** | Recupera 30–45% das conversões iOS com deduplicação `event_id` |
| **Hospedagem + DB + Vídeos** | **Cloudflare Workers Paid + D1 + R2** | **$0 (Free) ou $5/mês (Paid)** | $5/mês suporta facilmente >10M requests, milhões de leituras D1 e GBs de vídeos R2 com **$0 de banda** |
| **E-mail (Magic Link + Alertas)** | **MillionSend** (Cloud ou AWS SES self-host) | **$0 a ~$5/mês** | API compatível com Resend, `Idempotency-Key` nativo |

**Custo fixo total de infraestrutura para operar até ~5.000 clientes ativos:** **`$5 a $15/mês`** (menos de R$ 90/mês — margem bruta de software acima de 95% descontando apenas taxas de gateway e tráfego pago!).
