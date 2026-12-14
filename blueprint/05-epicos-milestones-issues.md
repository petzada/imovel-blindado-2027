# 05 — Backlog Executável para Agentes de Código (Épicos, Milestones e Issues)

> **Propósito:** Servir como especificação pronta para execução por agentes de código (ou dev solo + subagentes paralelos). Cada issue possui **escopo atômico**, **arquivos exatos**, **dependências (`blockedBy`)**, **critérios de aceite verificáveis** e **comando de validação**.  
> **Estrutura:** **2 Releases** (Corte Adversarial 1%) · **7 Milestones** · **8 Épicos** · **30 Issues (`IB-001` a `IB-030`)**.

---

## 1. Mapa de Milestones e Épicos

| Release | Milestone | Dias | Meta de Entrega | Épicos | Issues |
|---|---|---:|---|---|---|
| **Release 1** | **M1 — Fundação & Motor Fiscal** | D1–D3 | Monorepo Cloudflare + D1 + Auth + `tax-engine` 100% testado + IPCA BCB | E1, E2 | `IB-001` a `IB-008` |
| **Release 1** | **M2 — Pagamentos AbacatePay, Turnstile & CAPI** | D4–D5 | Checkout Transparente Cartão/Pix + `cardToken` OTO 1-Click + HMAC + Estorno + Meta CAPI | E3 | `IB-009` a `IB-013` |
| **Release 1** | **M3 — Web App Core (Lite & Pro), CSV Airbnb, PDF & Guia** | D6–D8 | Dashboard, Imóveis, PF×Holding, 90d×91d, Cônjuges 2 modos, CSV Airbnb, PDF lazy, MDX + 1 Vídeo HLS | E4, E5 | `IB-014` a `IB-020` |
| **Release 1** | **M4 — Funil A Web2App DR & Go-Live Meta Ads** | D9–D10 | `/quiz`, LP `/` Hono SSR, Checkout→OTO→Downsell→Auto-login, E-mails R1, E2E real | E6 | `IB-021` a `IB-023` |
| **Release 2** | **M5 — Woovi Pix Automático & Renovação Cron** | D11–D12 | Woovi `PIX_RECURRING` + `PAYMENT_ON_APPROVAL` + RSA-SHA256 + ViaCEP + Cron renovação | E7 | `IB-024` a `IB-025` |
| **Release 2** | **M6 — Funil B (`/saas`), Google EC & Páginas GEO** | D13–D15 | LP `/saas` + Calc. Express 60s + Google Enhanced Conversions + E4 Downsell Ponte + 4 páginas GEO | E6, E8 | `IB-026` a `IB-028` |
| **Release 2** | **M7 — Booking CSV, Art. 487 & 5 Vídeos HLS Extras** | D16–D18 | Parser Booking + Aba Art. 487 + 5 aulas extras HLS no R2 | E4, E5 | `IB-029` a `IB-030` |

---

## 2. Grafo de Paralelização para Agentes de Código (Zero Conflito de Arquivos)

```mermaid
flowchart LR
    IB001["IB-001 Scaffold Monorepo"] --> IB002["IB-002 Schema D1 + Drizzle"]
    IB001 --> IB004["IB-004 tax-engine: Tabelas + Gatilho + CBS/IBS"]
    IB004 --> IB005["IB-005 tax-engine: IRPF/Lei 15.270 + Carnê-Leão"]
    IB005 --> IB006["IB-006 tax-engine: Holding + 90d×91d + Cônjuges + Markup + Art.487"]
    IB006 --> IB007["IB-007 Vitest: 4 Casos Fechados"]

    IB002 --> IB003["IB-003 Better Auth + MillionSend"]
    IB002 --> IB008["IB-008 Cron IPCA BCB SGS 433"]
    IB003 --> IB009["IB-009 Turnstile + AbacatePay Client + Crypto"]
    IB009 --> IB010["IB-010 Checkout Front/Bump + OTO 1-Click"]
    IB009 --> IB011["IB-011 Webhook AbacatePay HMAC + Idempotência"]
    IB010 --> IB012["IB-012 Estorno 7d + Meta CAPI Server-Side"]
    IB011 --> IB013["IB-013 Provisionamento Auto-Login + Migração Quiz"]

    IB007 --> IB014["IB-014 App Shell + Dashboard/Semáforo + CRUD Imóveis"]
    IB014 --> IB015["IB-015 Telas PF×Holding + 90d×91d + Cônjuges + Markup"]
    IB014 --> IB016["IB-016 Importador CSV Airbnb + Carnê-Leão"]
    IB014 --> IB017["IB-017 Dossiê PDF Client-Side Lazy"]
    IB003 --> IB018["IB-018 Rota HLS R2 + Player hls.js"]
    IB018 --> IB019["IB-019 6 Módulos MDX + Kit Bump R$47"]
    IB015 --> IB020["IB-020 Cadeados Upgrade In-App Lite→Pro"]

    IB013 --> IB021["IB-021 Hono SSR LP / + Quiz Web2App"]
    IB021 --> IB022["IB-022 Fluxo Checkout→OTO→Downsell→Auto-Login"]
    IB022 --> IB023["IB-023 E-mails R1 + Smoke E2E Produção"]
```

* **Trilhas paralelizáveis imediatamente após `IB-001`:**
  * **Agente A (Fiscal):** `IB-004` → `IB-005` → `IB-006` → `IB-007` (toca apenas `packages/tax-engine/**`).
  * **Agente B (Backend/Infra):** `IB-002` → `IB-003` + `IB-008` → `IB-009`..`IB-013` (toca apenas `src/worker/**`).
  * **Agente C (Conteúdo/MDX):** `IB-019` pode ser escrito em paralelo assim que a estrutura `src/web/content/mdx/**` existir!

---

## 3. Detalhamento Completo das Issues — RELEASE 1 (M1 a M4)

### ÉPICO E1 — Fundação Cloudflare (`Vite + React + Hono + D1 + R2`)

#### `IB-001` — Scaffold do Monorepo Unificado Cloudflare Workers with Static Assets
* **Milestone:** M1 | **Release:** R1 | **Depende de:** nenhuma
* **Arquivos:** `package.json`, `pnpm-workspace.yaml` (ou npm workspaces), `tsconfig.json`, `wrangler.jsonc`, `vite.config.ts`, `src/worker/index.ts`, `src/web/main.tsx`, `.dev.vars.example`
* **Especificação:**
  * Configurar `wrangler.jsonc` exatamente conforme Doc 02: `compatibility_flags: ["nodejs_compat"]`, `assets: { directory: "./dist/web", binding: "ASSETS", not_found_handling: "single-page-application", run_worker_first: ["/", "/saas", "/quiz", "/llms.txt", "/sitemap.xml", "/api/*", ...] }`, bindings `DB` (D1), `MEDIA_BUCKET` (R2) e `triggers.crons`.
  * Configurar `vite.config.ts` com React, Tailwind CSS, `@mdx-js/rollup` e `vite-plugin-node-polyfills` (apenas `buffer` para `@react-pdf/renderer`).
  * Configurar `tsconfig` estrito com path alias `@tax-engine/*` → `packages/tax-engine/src/*`.
* **Critérios de Aceite:**
  * [ ] `npm run typecheck` passa com 0 erros.
  * [ ] `npm run build` gera `dist/web` sem warnings críticos.
  * [ ] `wrangler dev` serve `/api/health` (`200 { ok: true }`) e `/app/qualquer-rota` retorna `index.html` (SPA fallback sem 404).

#### `IB-002` — Schema D1 Completo + Migrations Drizzle ORM
* **Milestone:** M1 | **Release:** R1 | **Depende de:** `IB-001`
* **Arquivos:** `drizzle.config.ts`, `src/worker/db/schema.ts`, `src/worker/db/index.ts`, `src/worker/db/migrations/0001_initial.sql`
* **Especificação:**
  * Implementar todas as tabelas do Doc 02: Better Auth (`user`, `session`, `account`, `verification`) + domínio (`quiz_sessions`, `orders`, `entitlements`, `payment_methods`, `subscriptions`, `webhook_events`, `properties`, `monthly_ledger`, `ipca_history`, `email_logs`).
  * Incluir seed inicial em `ipca_history` até nov/2026 (`cumulative_factor = 1.0892`) para o app nunca iniciar sem fator IPCA.
* **Critérios de Aceite:**
  * [ ] `wrangler d1 migrations apply imovelblindado-db --local` aplica com sucesso.
  * [ ] Índices criados para `orders.provider_charge_id`, `orders.idempotency_key`, `subscriptions.provider_sub_id`, `properties.user_id`, `monthly_ledger(user_id, year_month)`.

#### `IB-003` — Better Auth (Magic Link via MillionSend + Google OAuth) no Hono + D1
* **Milestone:** M1 | **Release:** R1 | **Depende de:** `IB-002`
* **Arquivos:** `src/worker/auth.ts`, `src/worker/lib/millionsend.ts`, `src/worker/middleware/require-auth.ts`, `src/web/lib/auth-client.ts`
* **Especificação:**
  * Factory `createAuth(c.env.DB, c.env)` por request (obrigatório em Workers).
  * `ipAddressHeaders: ["cf-connecting-ip"]`, plugin `magicLink` disparando `POST https://api.millionsend.com/emails` com `Authorization: Bearer ms_...` e `Idempotency-Key` (em `devMode`, se `MILLIONSEND_API_KEY` vazio, loga URL do magic link no console local).
  * Helper `createSessionForUser(userId)` para **auto-login imediato pós-checkout Web2App**.
  * Middleware `requireAuth` e `requireTier('LITE' | 'PRO')` lendo `entitlements` (validando `pro_expires_at > Date.now()`).
* **Critérios de Aceite:**
  * [ ] Rotas `/api/auth/*` respondem corretamente em `wrangler dev`.
  * [ ] Middleware bloqueia `/api/portfolio/*` sem sessão (`401`) e rotas exclusivas Pro para usuário Lite (`403 { code: "PRO_REQUIRED" }`).

---

### ÉPICO E2 — Motor Fiscal Auditado (`packages/tax-engine`) & Cron IPCA

#### `IB-004` — Tabelas Legais Versionadas, Gatilho PF (Art. 251) e Motor CBS/IBS (Art. 253/255/260/261/263)
* **Milestone:** M1 | **Release:** R1 | **Depende de:** `IB-001`
* **Arquivos:** `packages/tax-engine/src/types.ts`, `packages/tax-engine/src/tables/tax-tables.ts`, `packages/tax-engine/src/modules/pf-trigger.ts`, `packages/tax-engine/src/modules/ibs-cbs.ts`
* **Especificação:**
  * Implementar exatamente as tabelas do Doc 01 (2027–2028 fixo `10,40% + 0,10% = 10,50%`; 2029–2033 parametrizado Conservador `26,5%` / Base `27,5%` / Estressado `28,5%`).
  * `evaluatePfTrigger`: `> 3 imóveis` AND `> 240.000 * ipcaFactor` (ano anterior) OR `> 3 imóveis` AND `> 240.000 * ipcaFactor * 1.20` (ano corrente), retornando semáforo `GREEN | YELLOW | RED`.
  * `calculatePropertyIbsCbs`: redução 70% (`0.30`) longa duração / 40% (`0.60`) Short-Stay ≤ 90d; Redutor Social `600 * ipcaFactor * fracaoTributada` apenas para residencial > 90d; créditos diferenciados por regime regular (`~10,4%`) × Simples (`~2%`) × PF/MEI (`0%`).
* **Critérios de Aceite:**
  * [ ] Funções puras, sem `Date.now()` ou I/O interno, tipagem estrita em centavos/reais documentados.
  * [ ] Zero dependências de runtime no `packages/tax-engine/package.json`.

#### `IB-005` — Motor IRPF 2026/2027 (Lei 15.270/2025) + Carnê-Leão Airbnb (IN 1.500/2014) + IRPFM
* **Milestone:** M1 | **Release:** R1 | **Depende de:** `IB-004`
* **Arquivos:** `packages/tax-engine/src/modules/irpf-2026.ts`, `packages/tax-engine/src/modules/carne-leao.ts`
* **Especificação:**
  * Tabela progressiva oficial (`2.428,80 / 2.826,65 / 3.751,05 / 4.664,68`, deduções `182,16 / 394,16 / 675,49 / 908,73`, desconto simplificado `607,20`).
  * Redutor Lei 15.270/2025: zera até `R$ 5.000,00`; `max(0, 978,62 - 0,133145 * renda)` entre `R$ 5.000,01` e `R$ 7.350,00`; zero acima de `R$ 7.350,00`.
  * `calculateCarneLeao`: soma `diarias + taxaLimpeza` na receita bruta; deduz apenas IPTU, condomínio, taxa Airbnb/adm. e contas; retorna `auditWarnings` se houver diarista/enxoval; calcula **DARF 0190 isolado** + **IRPF marginal real** + **Ajuste Anual**.
  * `calculateIrpfm`: `0%` até `R$ 600k`; `((Renda / 60.000) - 10) / 100` de `600k` a `1,2M`; `10%` acima de `1,2M`; IRRF `10%` sobre dividendos mensais `> R$ 50.000` da mesma PJ.
* **Critérios de Aceite:**
  * [ ] `calcIrpfMensal(5000) === 0`, `calcIrpfMensal(7350)` igual à tabela padrão sem redutor, `calcIrpfmRate(750000) === 0.025`, `calcIrpfmRate(900000) === 0.05`.

#### `IB-006` — Motor Holding Lucro Presumido + Payback ITBI + 90d×91d + Cônjuges (2 Modos Art. 263 §3º) + Markup + Art. 487
* **Milestone:** M1 | **Release:** R1 | **Depende de:** `IB-005`
* **Arquivos:** `packages/tax-engine/src/modules/holding.ts`, `packages/tax-engine/src/modules/stay-91d.ts`, `packages/tax-engine/src/modules/spouse-split.ts`, `packages/tax-engine/src/modules/markup.ts`, `packages/tax-engine/src/modules/art487.ts`, `packages/tax-engine/src/index.ts`
* **Especificação:**
  * `comparePfVsHolding`: IRPJ `4,80%` + adicional `10%` sobre base presumida `> R$ 20k/mês` (faturamento `> R$ 62,5k/mês`) + CSLL `2,88%` + CBS/IBS desde o 1º imóvel + contabilidade + ITBI/cartório/abertura + payback em meses + projeção completa `2027..2033` + camada Lei 15.270/IRPFM.
  * `simulateSpouseSplit`: **Modo A (Copropriedade 50%/50%)** contando cada imóvel em ambos os CPFs, dividindo receita 50/50 e aplicando tributação parcial + Redutor Social proporcional (Art. 263 §3º); **Modo B (Titularidade Individual/Usufruto)** otimizando alocação para manter `<= 3 imóveis` por CPF.
  * `simulate90vs91Days`, `calculateDailyMarkup` e `compareArt487` (já pronto no motor mesmo que a UI do Art. 487 suba no R2).
* **Critérios de Aceite:**
  * [ ] Export único `runFullSimulation(input)` retornando objeto JSON serializável para UI e PDF.

#### `IB-007` — Suíte de Testes Unitários Vitest (4 Casos Fechados do Doc 01 + Edge Cases)
* **Milestone:** M1 | **Release:** R1 | **Depende de:** `IB-006`
* **Arquivos:** `packages/tax-engine/tests/*.test.ts`
* **Especificação:**
  * Implementar testes automatizados cobrindo exatamente os **Casos 1, 2, 3 e 4 (4A e 4B)** do Doc 01 + edge cases (receita zero, redutor social maior que aluguel nunca gera base negativa, estouro +20% com 3 vs 4 imóveis, adicional IRPJ acima de R$ 62,5k/mês, dividendos R$ 49.999 vs R$ 50.001/mês).
* **Critérios de Aceite:**
  * [ ] `npm run test --workspace=@imovelblindado/tax-engine` passa 100% com tolerância `<= R$ 0,05`.

#### `IB-008` — Cloudflare Cron Trigger IPCA (Banco Central SGS Série 433) + Alerta Pro
* **Milestone:** M1 | **Release:** R1 | **Depende de:** `IB-002`, `IB-003`
* **Arquivos:** `src/worker/routes/cron-ipca.ts`, `src/worker/index.ts` (handler `scheduled`)
* **Especificação:**
  * Consultar `GET https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados?formato=json&dataInicial=01/01/2025`, calcular produtória acumulada e fazer upsert em `ipca_history`.
  * Expor `GET /api/public/ipca-latest` (cacheado 12h) retornando `{ referenceMonth, cumulativeFactor, pfThresholdBrl, pfSurgeThresholdBrl, socialReducerBrl }`.
  * No dia 12, se houver novo mês publicado, checar usuários PRO ativos no `monthly_ledger` e disparar alerta MillionSend (E7) se cruzarem 75%, 90% ou 100% do teto.
* **Critérios de Aceite:**
  * [ ] Teste unitário com payload mockado do BCB confirma cálculo de `cumulativeFactor` e idempotência do upsert.

---

### ÉPICO E3 — Pagamentos AbacatePay v2, Turnstile, Estorno e Meta CAPI (R1)

#### `IB-009` — Cloudflare Turnstile + Client AbacatePay API v2 + Criptografia AES-GCM de `cardToken`
* **Milestone:** M2 | **Release:** R1 | **Depende de:** `IB-003`
* **Arquivos:** `src/worker/lib/turnstile.ts`, `src/worker/lib/abacatepay.ts`, `src/worker/lib/crypto.ts`
* **Especificação:**
  * `verifyTurnstileToken(token, ip, secret)` validando em `https://challenges.cloudflare.com/turnstile/v0/siteverify` (bypass configurável apenas em `ENVIRONMENT === 'dev'`).
  * `abacatePayClient`: wrappers tipados para `POST /v2/transparents/create` (`method: "CARD"` com `token` **OU** `cardToken`, nunca ambos, mais `installmentCount`; e `method: "PIX"` retornando `brCode` e `brCodeBase64`).
  * `encryptCardToken` / `decryptCardToken` usando WebCrypto `AES-GCM` com `ENCRYPTION_KEY` do Worker.
* **Critérios de Aceite:**
  * [ ] Testes unitários validam erro imediato se alguém tentar passar `token` e `cardToken` simultaneamente, além de roundtrip AES-GCM.

#### `IB-010` — Rotas de Checkout Front/Bump + OTO 1-Click Parcelável + Downsell (AbacatePay)
* **Milestone:** M2 | **Release:** R1 | **Depende de:** `IB-009`
* **Arquivos:** `src/worker/routes/checkout.ts`
* **Especificação:**
  * `POST /api/checkout/front`: exige Turnstile; aceita `{ quizSessionId, includeBump, paymentMethod: 'CARD' | 'PIX', cardSingleUseToken?, installments?, customer }`; grava `orders` com `idempotency_key` e `tracking_event_id`; no Cartão já aprova síncrono, salva `encrypted_card_token`, cria usuário/entitlement `LITE` (+ `has_bump_kit`), migra imóveis do quiz e retorna cookie de sessão + `{ orderId, status: 'PAID', nextStep: 'OTO' }`; no Pix retorna `{ orderId, brCode, brCodeBase64, expiresAt }`.
  * `GET /api/orders/:id/status`: usado no polling do Pix até webhook confirmar (e ao confirmar, emite cookie de sessão para auto-login!).
  * `POST /api/checkout/oto`: exige sessão ativa; aceita `{ plan: 'PRO_ANNUAL_297' | 'PRO_SEMI_197' | 'PRO_MONTHLY_39', paymentMethod: 'SAVED_CARD' | 'NEW_CARD' | 'PIX', installments }`. Quando `SAVED_CARD`, descriptografa `cardToken` e debita em 1 clique via `POST /v2/transparents/create` sem 3DS, atualizando `entitlements.tier = 'PRO'`, `pro_expires_at` e `subscriptions` (`CARD_TOKEN_CRON`, `auto_renew = 1`).
* **Critérios de Aceite:**
  * [ ] Fluxo Front R$ 97 + Bump R$ 47 → OTO 1-Click R$ 297 validado em sandbox/devMode da AbacatePay com atualização correta em `orders`, `entitlements` e `subscriptions`.

#### `IB-011` — Webhook AbacatePay v2 (Verificação HMAC-SHA256 Base64 + Idempotência)
* **Milestone:** M2 | **Release:** R1 | **Depende de:** `IB-009`, `IB-010`
* **Arquivos:** `src/worker/routes/webhooks.ts`
* **Especificação:**
  * Ler **sempre** `const rawBody = await c.req.text()` antes do parse.
  * Validar `?webhookSecret=` **E** `X-Webhook-Signature` = HMAC-SHA256 Base64 do `rawBody` usando `ABACATE_WEBHOOK_PUBLIC_KEY` via WebCrypto `crypto.subtle` com comparação em tempo constante.
  * Inserir `(provider='ABACATEPAY', event_id)` em `webhook_events`; se violar PK, retornar `200 { duplicate: true }` sem efeitos colaterais.
  * Tratar `transparent.completed` e `checkout.completed`: marcar `orders.status = 'PAID'`, provisionar usuário/entitlements, migrar `quiz_sessions`, disparar e-mail E1 (MillionSend) e evento `Purchase` (Meta CAPI).
* **Critérios de Aceite:**
  * [ ] Assinatura inválida retorna `401`.
  * [ ] Reenvio do mesmo webhook retorna `200` sem duplicar `entitlements`, e-mail nem evento CAPI.

#### `IB-012` — Meta Conversions API (CAPI Server-Side) + Fluxo Técnico de Estorno (Garantia 7 Dias)
* **Milestone:** M2 | **Release:** R1 | **Depende de:** `IB-010`, `IB-011`
* **Arquivos:** `src/worker/lib/tracking-capi.ts`, `src/worker/routes/refunds.ts`
* **Especificação:**
  * `sendMetaCapiEvent`: envia `POST https://graph.facebook.com/v21.0/{PIXEL_ID}/events` com SHA-256 normalizado de `em`, `ph`, `fn`, `client_ip_address`, `client_user_agent`, `fbp`, `fbc`, `event_id` (deduplicado com Pixel!), `event_source_url` e `custom_data { currency: 'BRL', value }` — executado em `c.executionCtx.waitUntil(...)` para nunca atrasar resposta do checkout!
  * `POST /api/admin/refunds` (protegido por `ADMIN_API_SECRET`): valida janela de 7 dias de `orders.paid_at`, chama reembolso AbacatePay, marca `orders.refund_status = 'REFUNDED'`, rebaixa `entitlements` (se reembolsou Front → `FREE`; se reembolsou apenas OTO → mantém `LITE`), desliga `subscriptions.auto_renew = 0` e envia confirmação MillionSend.
* **Critérios de Aceite:**
  * [ ] Testes unitários validam hashing SHA-256 da Meta CAPI e rebaixamento exato de `entitlements` no estorno parcial (só OTO) vs. total (Front + OTO).

#### `IB-013` — Serviço Unificado de Provisionamento Pós-Compra & Migração do Quiz
* **Milestone:** M2 | **Release:** R1 | **Depende de:** `IB-003`, `IB-011`
* **Arquivos:** `src/worker/lib/provisioning.ts`
* **Especificação:**
  * Função transacional/idempotente `provisionAfterPaidOrder(db, env, orderId)`: cria/localiza `user` por e-mail, eleva `entitlements` (nunca rebaixa `PRO` para `LITE` se o usuário comprar outro item!), converte rascunho de `quiz_sessions` em imóveis iniciais na tabela `properties` (se ainda não houver imóveis cadastrados) e envia Magic Link E1 via MillionSend.
* **Critérios de Aceite:**
  * [ ] Comprador que paga Pix no celular e abre o Magic Link no notebook já encontra seus imóveis do quiz pré-preenchidos no `/app`.

---

### ÉPICO E4 — Web App Core (`Vite + React`), CSV Airbnb e Dossiê PDF

#### `IB-014` — App Shell (`/app/*`), Dashboard/Semáforo IPCA e CRUD de Imóveis (Trava Lite 4 Imóveis)
* **Milestone:** M3 | **Release:** R1 | **Depende de:** `IB-003`, `IB-007`, `IB-008`
* **Arquivos:** `src/worker/routes/portfolio.ts`, `src/web/components/AppLayout.tsx`, `src/web/routes/Dashboard.tsx`, `src/web/routes/Portfolio.tsx`
* **Especificação:**
  * API CRUD `/api/portfolio/properties` com validação server-side: usuário `LITE` limitado a **4 imóveis** (retorna `403 { code: 'LIMIT_4_PROPERTIES' }` ao tentar criar o 5º, abrindo modal de upgrade in-app!).
  * Dashboard com **Semáforo de Gatilho Art. 251** (verde/amarelo/vermelho), barra de progresso contra teto IPCA dinâmico (`BCB SGS 433`), resumo de carga 2027 e disclaimer jurídico no rodapé.
* **Critérios de Aceite:**
  * [ ] Usuário Lite consegue cadastrar e editar até 4 imóveis com recálculo instantâneo client-side via `@imovelblindado/tax-engine`.
  * [ ] Tentativa de 5º imóvel no Lite é bloqueada no backend E exibe CTA de upgrade no front.

#### `IB-015` — Telas PF × Holding (Lite vs. Pro), Simulador 90d × 91d, Cônjuges (2 Modos) e Markup de Diária
* **Milestone:** M3 | **Release:** R1 | **Depende de:** `IB-014`
* **Arquivos:** `src/web/routes/HoldingCompare.tsx`, `src/web/routes/Stay91Simulator.tsx`, `src/web/routes/SpouseOptimizer.tsx`, `src/web/routes/MarkupCalculator.tsx`
* **Especificação:**
  * **PF × Holding:** no `LITE`, mostra tabela/veredito **2027 básico** e renderiza a **curva 2027–2033 (Recharts)** + bloco **Lei 15.270/IRPFM + Payback ITBI** com blur/cadeado de upgrade; no `PRO`, tudo 100% interativo com sliders de cenário 2033 (`26,5% / 27,5% / 28,5%`), ITBI e créditos CBS.
  * **90d × 91d:** no `LITE`, permite testar 1 imóvel; no `PRO`, portfólio inteiro + exibe **Ponto de Indiferença** em % de desconto.
  * **Cônjuges (`PRO`):** abas explícitas **Modo A: Copropriedade 50%/50% (Art. 263 §3º)** e **Modo B: Titularidade Individual/Usufruto**, com alerta de validação jurídica visível.
  * **Markup de Diária (`PRO`):** cálculo instantâneo de nova diária mínima por anúncio.
* **Critérios de Aceite:**
  * [ ] Todos os cálculos exibidos na UI consomem diretamente `@imovelblindado/tax-engine` sem lógica fiscal duplicada em componentes React.

#### `IB-016` — Importador CSV do Airbnb (`PapaParse`) + Fechamento Mensal Carnê-Leão (DARF 0190)
* **Milestone:** M3 | **Release:** R1 | **Depende de:** `IB-014`
* **Arquivos:** `src/web/lib/parsers/airbnb-csv.ts`, `src/web/routes/CsvImporter.tsx`, `src/worker/routes/ledger.ts`
* **Especificação:**
  * Parser resiliente (PT-BR e EN) para o CSV oficial de histórico de transações do Airbnb (`Tipo/Type`, `Data de início/Start Date`, `Noites/Nights`, `Anúncio/Listing`, `Valor/Amount`, `Taxa de serviço/Service Fee`, `Taxa de limpeza/Cleaning Fee`).
  * Detecta automaticamente `noites <= 90` vs `> 90`, conta anúncios distintos, separa diária + limpeza + taxa plataforma e alerta sobre o peso da taxa de limpeza no teto.
  * Persiste resumo mensal em `monthly_ledger` (D1) e gera o painel **Fechamento Carnê-Leão (DARF 0190)** com alertas vermelhos para despesas não dedutíveis (diarista/enxoval).
* **Critérios de Aceite:**
  * [ ] Testes unitários com fixtures reais de CSV Airbnb (PT-BR e EN) passam 100%.
  * [ ] Upload alimenta o Termômetro Acumulado no Ano no Dashboard.

#### `IB-017` — Gerador de Dossiê Executivo PDF 4 Páginas (`@react-pdf/renderer` Lazy Client-Side)
* **Milestone:** M3 | **Release:** R1 | **Depende de:** `IB-015`
* **Arquivos:** `src/web/pdf/DossierDocument.tsx`, `src/web/components/ExportDossierButton.tsx`
* **Especificação:**
  * Carregado exclusivamente via `const { generateDossierPdf } = await import('../pdf/DossierDocument')` ao clicar no botão (exclusivo `PRO`; no `LITE`, abre modal de upgrade com preview visual da página 1).
  * 4 páginas estruturadas conforme Doc 02 (Capa + Semáforo + IPCA BCB + Disclaimer CRC/OAB; Memória 2027–2033 PF×Holding + Lei 15.270 + ITBI; Otimizações 90d×91d + Cônjuges Art. 263 §3º + Markup; Checklist técnico para o Contador/Advogado).
* **Critérios de Aceite:**
  * [ ] Bundle inicial de `/app` não inclui `@react-pdf/renderer` (chunk separado verificado no output do `vite build`).
  * [ ] Download do PDF funciona em Chrome, Safari iOS e Firefox sem erro de `Buffer is not defined`.

---

### ÉPICO E5 — Guia Interativo (MDX + HLS no Cloudflare R2) e Kit Order Bump

#### `IB-018` — Rota Autenticada HLS no R2 + Player `hls.js` / Safari Nativo + Script `ffmpeg`
* **Milestone:** M3 | **Release:** R1 | **Depende de:** `IB-003`
* **Arquivos:** `src/worker/routes/media.ts`, `src/web/components/SecureVideoPlayer.tsx`, `scripts/encode-hls.ps1`
* **Especificação:**
  * `GET /api/media/hls/:path+`: valida sessão + `tier` (`LITE` ou `PRO`), valida path contra directory traversal, faz streaming do R2 com suporte a header `Range` e `Cache-Control: private, max-age=3600`.
  * Player detecta `video.canPlayType('application/vnd.apple.mpegurl')` (Safari/iOS nativo) e usa `hls.js` com `xhrSetup: (xhr) => { xhr.withCredentials = true; }` nos demais browsers.
  * Script PowerShell `scripts/encode-hls.ps1` + comando `wrangler r2 object put` para publicar o **Vídeo-Tour (5 min)** no R1 e as 5 aulas extras no R2.
* **Critérios de Aceite:**
  * [ ] Request direto sem cookie em `/api/media/hls/...` retorna `401`.
  * [ ] Seeking funciona no vídeo HLS sem baixar o arquivo inteiro.

#### `IB-019` — Conteúdo MDX: 6 Módulos do Guia + Kit Order Bump (R$ 47) + Botões Contextuais de Upgrade
* **Milestone:** M3 | **Release:** R1 | **Depende de:** `IB-018`
* **Arquivos:** `src/web/content/mdx/modulo-01..06.mdx`, `src/web/content/mdx/kit-bump-carne-leao.mdx`, `src/web/content/mdx/kit-bump-clausulas-91d.mdx`, `src/web/routes/GuideViewer.tsx`
* **Especificação:**
  * 6 módulos completos, objetivos e ricos (tabelas comparativas, callouts legais LC 214 / Lei 15.270, componente `<UpgradeCallout />` inserido estrategicamente ao fim dos módulos 4 e 5 para usuários Lite).
  * Aba **Kit Blindagem (Order Bump R$ 47):** liberada apenas se `has_bump_kit === 1` (se `0`, exibe mini-oferta in-app para comprar o Kit por R$ 47 com 1 clique!).
* **Critérios de Aceite:**
  * [ ] Navegação fluida entre módulos no mobile, progresso salvo em localStorage/D1 e controle de acesso validado para o Kit Bump.

#### `IB-020` — Paywalls In-App, Página de Conta/Assinatura e Upgrade 1-Click Lite → Pro
* **Milestone:** M3 | **Release:** R1 | **Depende de:** `IB-010`, `IB-015`, `IB-019`
* **Arquivos:** `src/web/components/ProUpgradeModal.tsx`, `src/web/routes/AccountBilling.tsx`
* **Especificação:**
  * Modal contextual único que recebe `triggerFeature` (ex.: `'5TH_PROPERTY'`, `'PROJECTION_2033'`, `'PDF_DOSSIER'`, `'CSV_IMPORT'`, `'SPOUSE_SPLIT'`) e adapta a headline mantendo o preço especial de upgrade para clientes Lite (**R$ 297/ano** abatendo os R$ 97 pagos, ou **R$ 197/semestre** / **R$ 39/mês**).
  * Se usuário já tem `payment_methods` salvo, oferece upgrade com 1 clique via `cardToken`; caso contrário, abre Pix ou Cartão AbacatePay.
  * Tela `AccountBilling` permite vincular **Google OAuth**, ver validade do plano e **cancelar renovação automática em 1 clique** (seta `auto_renew = 0`).
* **Critérios de Aceite:**
  * [ ] Usuário Lite consegue fazer upgrade in-app e os cadeados somem imediatamente sem relogar.

---

### ÉPICO E6 — Funil A Web2App DR (Hono JSX SSR + Quiz + Checkout→OTO→Downsell)

#### `IB-021` — LP Funil A (`/`) em Hono JSX SSR (SEO/OG) + Quiz Interativo 6 Perguntas (`/quiz`)
* **Milestone:** M4 | **Release:** R1 | **Depende de:** `IB-002`, `IB-007`
* **Arquivos:** `src/worker/pages/lp-funil-a.tsx`, `src/worker/routes/quiz.ts`, `src/web/routes/QuizFlow.tsx`
* **Especificação:**
  * LP `/` renderizada em Hono JSX SSR com copy do Doc 04, Open Graph tags, JSON-LD `Course`/`FAQPage` e captura de UTMs + `_fbp` + `_fbc` + `gclid`.
  * `/quiz`: 6 etapas fluidas mobile-first sem login; `POST /api/quiz/session` cria/atualiza `quiz_sessions` no D1 com cookie `HttpOnly`, calcula o **Pré-Diagnóstico Parcial** no `tax-engine` e dispara evento `Lead` deduplicado (Pixel + Meta CAPI).
* **Critérios de Aceite:**
  * [ ] `curl -s http://localhost:8787/` retorna HTML completo SSR com `<title>`, `og:title`, `og:image` e copy sem depender de JS para indexação.
  * [ ] Fluxo completo do Quiz grava `quiz_sessions` no D1 com UTMs e `fbp/fbc`.

#### `IB-022` — Funil de Checkout Transparente → Tela OTO 1-Click → Downsell → Auto-Login `/app`
* **Milestone:** M4 | **Release:** R1 | **Depende de:** `IB-010`, `IB-013`, `IB-021`
* **Arquivos:** `src/web/routes/CheckoutFront.tsx`, `src/web/routes/OtoOffer.tsx`, `src/web/routes/DownsellOffer.tsx`
* **Especificação:**
  * **Checkout Front:** resumo da oferta R$ 97 + checkbox **Order Bump R$ 47** (atualiza total dinâmico R$ 97 ↔ R$ 144) + abas **Pix (R$ 0,80 sem endereço)** e **Cartão (`abacatepay.js` até 12x)** + widget **Cloudflare Turnstile**.
  * **Tela OTO:** exibe oferta R$ 297/ano com botão 1-Click para quem pagou no cartão (com seletor 1x–12x) ou Pix Anual/Cartão para quem pagou no Pix; recusa redireciona para **Downsell** (R$ 197/semestre ou R$ 39/mês); recusa final redireciona já logado para `/app`.
  * Disparo de `InitiateCheckout` e `Purchase` com o mesmo `tracking_event_id` devolvido pelo backend (deduplicação Pixel ↔ CAPI).
* **Critérios de Aceite:**
  * [ ] Jornada completa (Quiz → Front+Bump → OTO 1-Click → `/app` já logado com imóveis pré-carregados) funciona sem pedir senha nenhuma vez.

#### `IB-023` — Automações de E-mail R1 (MillionSend E1–E3, E5–E7) + Smoke Test Real em Produção
* **Milestone:** M4 | **Release:** R1 | **Depende de:** `IB-012`, `IB-022`
* **Arquivos:** `src/worker/lib/email-templates.ts`, `src/worker/routes/cron-lifecycle.ts`
* **Especificação:**
  * Templates HTML limpos e responsivos para E1 (Acesso/Magic Link), E2/E3 (Abandono Quiz/Checkout +1h e +24h), E5/E6 (Upgrade Lite Dia 2 e Dia 6) e E7 (Alerta IPCA Mensal PRO).
  * Tabela `email_logs (recipient_key, template_key PRIMARY KEY)` (já criada na migration `IB-002`) garantindo que cada e-mail de ciclo seja enviado **no máximo 1 vez**.
  * Checklist de teste real em produção (compra teste cartão + 1-Click OTO + Pix + estorno + verificação no Events Manager do Meta).
* **Critérios de Aceite:**
  * [ ] Zero duplicidade de disparos no Cron diário; eventos `Lead`, `InitiateCheckout` e `Purchase` aparecem deduplicados no Meta Events Manager.

---

## 4. Detalhamento Completo das Issues — RELEASE 2 (M5 a M7)

### ÉPICO E7 — Woovi Pix Automático & Renovação Programada

#### `IB-024` — Client Woovi API v1 (`PIX_RECURRING` + `PAYMENT_ON_APPROVAL`) + Webhook RSA-SHA256 + ViaCEP
* **Milestone:** M5 | **Release:** R2 | **Depende de:** `IB-011`
* **Arquivos:** `src/worker/lib/woovi.ts`, `src/worker/routes/webhooks.ts` (rota `/api/webhooks/woovi`), `src/web/components/PixAutoAddressForm.tsx`
* **Especificação:**
  * `createWooviPixAutoSubscription`: `POST https://api.woovi.com/api/v1/subscriptions` com `type: "PIX_RECURRING"`, `frequency: "MONTHLY" | "SEMIANNUALLY" | "ANNUALLY"`, `pixRecurringOptions: { journey: "PAYMENT_ON_APPROVAL", retryPolicy: ... }` e bloco `customer.address` (auto-preenchido via ViaCEP no front).
  * Verificação obrigatória `x-webhook-signature` via **RSA-SHA256** contra chaves de `GET https://api.woovi.com/api/v1/webhook/public-keys` (cacheadas em memória/D1 por 6h).
  * **Separação rigorosa de estados:** `PIX_AUTOMATIC_COBR_COMPLETED` estende `entitlements.pro_expires_at`; `PIX_AUTOMATIC_APPROVED` marca `subscriptions.auto_renew = 1` e `status = 'ACTIVE'`; `PIX_AUTOMATIC_REJECTED` / `CANCELLED` seta `auto_renew = 0` sem revogar o período já pago.
* **Critérios de Aceite:**
  * [ ] Teste unitário simula a sequência `COBR_COMPLETED` seguido de `PIX_AUTOMATIC_REJECTED` e confirma que o acesso do mês pago permanece ativo com `auto_renew = 0`.

#### `IB-025` — Cron de Renovação `cardToken` (Aviso Prévio 7 Dias) + Cancelamento Self-Service Woovi/AbacatePay
* **Milestone:** M5 | **Release:** R2 | **Depende de:** `IB-024`
* **Arquivos:** `src/worker/routes/cron-renewals.ts`, `src/worker/routes/billing-manage.ts`
* **Especificação:**
  * Cron diário (`0 14 * * *`): 7 dias antes de `current_period_end`, envia e-mail MillionSend de aviso prévio com botão de cancelamento em 1 clique (`renewal_notice_sent_at`); no vencimento, se `auto_renew === 1` e `billing_method === 'CARD_TOKEN_CRON'`, cobra `cardToken` via AbacatePay e estende `pro_expires_at` (em caso de falha, 3 retentativas D+1/D+3/D+5 + *grace period*).
  * Botão "Cancelar assinatura" no `AccountBilling` cancela também na API da Woovi quando `provider === 'WOOVI'`.
* **Critérios de Aceite:**
  * [ ] Nenhuma cobrança de renovação dispara sem que `renewal_notice_sent_at` tenha sido enviado antes.

---

### ÉPICO E8 — Funil B (`/saas`), Google Enhanced Conversions, GEO, Booking CSV & Art. 487

#### `IB-026` — LP Funil B (`/saas` Hono SSR) + Calculadora Express 60s + Checkout Direto SaaS
* **Milestone:** M6 | **Release:** R2 | **Depende de:** `IB-021`, `IB-024`
* **Arquivos:** `src/worker/pages/lp-funil-b.tsx`, `src/web/components/ExpressCalculator.tsx`, `src/web/routes/CheckoutSaas.tsx`
* **Especificação:**
  * Estética patrimonial sóbria (sem visual de curso). Calculadora Express 60s embutida acima da dobra (3 inputs → captura e-mail/WhatsApp → resultado 2027 vs. 2033).
  * Planos **R$ 397/ano** (destaque — AbacatePay Cartão 12x / Pix anual / Woovi Pix Auto) e **R$ 49/mês** (Cartão / Woovi Pix Auto) + **Order Bump opcional R$ 47**.
  * Dispara **E4 (Downsell Ponte R$ 97 Lite)** no Dia 3 via MillionSend para leads da Calculadora Express que não compraram o Pro.
* **Critérios de Aceite:**
  * [ ] Checkout do Funil B provisiona `tier = 'PRO'` + `has_bump_kit` (se marcado) e faz auto-login no `/app`.

#### `IB-027` — Google Ads Tag + Enhanced Conversions Server-Side (`gclid` + SHA-256)
* **Milestone:** M6 | **Release:** R2 | **Depende de:** `IB-026`
* **Arquivos:** `src/worker/lib/tracking-google.ts`, `src/worker/pages/lp-funil-b.tsx`
* **Especificação:**
  * Persistir `gclid` em cookie + `quiz_sessions` e enviar conversões primárias (`Lead_Express`, `Purchase_Pro`, `Purchase_Front`) com dados normalizados em SHA-256 (e-mail/telefone) + `transaction_id = order.id` (deduplicação).
* **Critérios de Aceite:**
  * [ ] Tag Assistant / Google Ads confirma disparo sem duplicação em recarregamento de página de obrigado.

#### `IB-028` — Motor GEO: `/llms.txt`, `sitemap.xml` e 4 Páginas Artigo-Guia Estáticas em Hono SSR
* **Milestone:** M6 | **Release:** R2 | **Depende de:** `IB-026`
* **Arquivos:** `src/worker/pages/llms-txt.ts`, `src/worker/pages/sitemap.ts`, `src/worker/pages/geo-articles.tsx`
* **Especificação:**
  * 4 artigos densos e factuais (tabelas HTML puras + citações literais LC 214/Lei 15.270 + `JSON-LD Article & FAQPage` + CTA para Calculadora Express):
    1. `/reforma-tributaria-airbnb-2027`
    2. `/pf-ou-holding-aluguel-2027`
    3. `/regra-90-dias-locacao-temporada`
    4. `/carne-leao-airbnb-taxa-limpeza`
  * `/llms.txt` indexando todas as páginas, fórmulas oficiais e links públicos para Crawlers de IA.
* **Critérios de Aceite:**
  * [ ] Validador Schema.org passa sem erros; `curl /llms.txt` retorna `text/plain; charset=utf-8` com `200 OK`.

#### `IB-029` — Importador CSV Booking.com + Aba Avançada Art. 487 (3,65% Irretratável)
* **Milestone:** M7 | **Release:** R2 | **Depende de:** `IB-016`, `IB-006`
* **Arquivos:** `src/web/lib/parsers/booking-csv.ts`, `src/web/routes/Art487Tool.tsx`
* **Especificação:**
  * Adicionar seletor `Airbnb | Booking.com` no `CsvImporter` usando o mesmo fluxo de `monthly_ledger`.
  * Ativar a aba **Art. 487 (Contratos Anteriores a 16/01/2025)** exclusiva do Plano Pro, comparando 3,65% fixo irretratável vs. Regime Regular (3,15% → 8,25%) com alerta vermelho para contratos curtos que vencem até 2028/2029.
* **Critérios de Aceite:**
  * [ ] Fixture CSV Booking parseada corretamente; Art. 487 bate com o Caso de Teste 3 do Doc 01.

#### `IB-030` — Produção e Upload das 5 Aulas Extras em Vídeo HLS no Cloudflare R2 + E-mail de Novidade
* **Milestone:** M7 | **Release:** R2 | **Depende de:** `IB-018`, `IB-019`
* **Arquivos:** `src/web/content/mdx/modulo-01..06.mdx` (embutindo players `<SecureVideoPlayer />`), objetos R2 `guides/modulo-01..06/*.m3u8`
* **Especificação:**
  * Transcodificar as 5 aulas extras via `scripts/encode-hls.ps1`, subir no R2, ativar players dentro dos módulos MDX e enviar comunicado único via MillionSend para todos os clientes `LITE` e `PRO` avisando que as aulas em vídeo foram liberadas gratuitamente na conta.
* **Critérios de Aceite:**
  * [ ] Todos os 6 vídeos reproduzem via `/api/media/hls/*` no desktop (Chrome/Firefox) e iOS Safari.
