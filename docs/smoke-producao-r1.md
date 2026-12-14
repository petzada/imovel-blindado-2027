# Checklist de Smoke Test & Go-Live em Produção — Release 1 (`IB-023`)

> **Escopo:** Publicação e validação ponta a ponta em produção do **Release 1** (Funil A Web2App DR: `/` + `/quiz` → Checkout Transparente AbacatePay Cartão/Pix + Order Bump + OTO 1-Click + Estorno 7 dias + Meta Pixel/CAPI deduplicados + E-mails MillionSend + Crons Cloudflare).

---

## 1. Provisionamento Cloudflare (D1, R2 e Migrations Remotas)

1. Autenticar no Cloudflare:
   ```powershell
   npx wrangler login
   npx wrangler whoami
   ```
2. Criar o banco D1 de produção (caso ainda não exista) e copiar o `database_id` retornado para `wrangler.jsonc`:
   ```powershell
   npx wrangler d1 create imovelblindado-db
   ```
3. Aplicar todas as migrations remotas em produção (`0001_initial.sql`, `0002_entitlements_lite_lifetime.sql`, `0003_monthly_ledger_unique.sql`):
   ```powershell
   npx wrangler d1 migrations list imovelblindado-db --remote
   npx wrangler d1 migrations apply imovelblindado-db --remote
   ```
4. Verificar o seed inicial de IPCA (`2026-11`, `1.0892`) no D1 remoto:
   ```powershell
   npx wrangler d1 execute imovelblindado-db --remote --command "SELECT year_month, cumulative_factor FROM ipca_history ORDER BY year_month DESC LIMIT 3;"
   ```
5. Criar o bucket privado R2 para mídia HLS (caso ainda não exista) e subir o Vídeo-Tour HLS (5 min):
   ```powershell
   npx wrangler r2 bucket create imovelblindado-media
   ```

---

## 2. Configuração de Segredos (`wrangler secret put`)

Executar para cada segredo obrigatório do **Release 1** (nunca commitar em `wrangler.jsonc`):

```powershell
# Better Auth (gerar 32+ bytes aleatórios em hex/base64)
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put BETTER_AUTH_URL
# Ex.: https://imovelblindado.com.br

# Google OAuth (opcional no login, recomendado para vínculo em /app/conta)
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET

# MillionSend (E-mails E1..E7 + Estorno)
npx wrangler secret put MILLIONSEND_API_KEY
npx wrangler secret put MILLIONSEND_FROM
# Ex.: ImovelBlindado <noreply@imovelblindado.com.br>

# Cloudflare Turnstile (produção — o frontend usa VITE_TURNSTILE_SITE_KEY no build)
npx wrangler secret put TURNSTILE_SECRET_KEY

# AbacatePay API v2 (produção)
npx wrangler secret put ABACATEPAY_API_KEY
npx wrangler secret put ABACATE_WEBHOOK_SECRET
npx wrangler secret put ABACATE_WEBHOOK_PUBLIC_KEY

# Criptografia AES-256-GCM do cardToken (chave aleatória de 32 bytes em base64)
npx wrangler secret put ENCRYPTION_KEY

# Meta Pixel + Conversions API (CAPI)
npx wrangler secret put META_PIXEL_ID
npx wrangler secret put META_CAPI_TOKEN

# Operação administrativa (Estorno 7 dias — POST /api/admin/refunds; para IB-030 use ADMIN_API_TOKEN)
npx wrangler secret put ADMIN_API_SECRET
npx wrangler secret put ADMIN_API_TOKEN
```

> **Segredos reservados para Release 2** (não bloqueiam R1): `WOOVI_APP_ID`, `GOOGLE_ADS_CUSTOMER_ID`, `GOOGLE_ADS_CONVERSION_ACTION`, `GOOGLE_ADS_DEVELOPER_TOKEN`.

---

## 3. Deploy & Verificação de Saúde

1. Build e deploy:
   ```powershell
   npm run typecheck
   npm run test
   npm run deploy
   ```
2. Conferir saúde básica e rotas públicas:
   - `GET https://<dominio>/api/health` → `200 { "ok": true }`
   - `GET https://<dominio>/api/public/ipca-latest` → `200` com `pfThresholdBrl` e `Cache-Control: public, max-age=43200`
   - `GET https://<dominio>/` → HTML SSR completo com `<title>`, `og:title`, `og:image`
3. Configurar webhook na AbacatePay apontando para:
   `https://<dominio>/api/webhooks/abacatepay?webhookSecret=<ABACATE_WEBHOOK_SECRET>`
   conferindo que a chave pública de assinatura HMAC corresponde a `ABACATE_WEBHOOK_PUBLIC_KEY`.

---

## 4. Checklist de Smoke Test Real em Produção

### 4.1 Quiz Web2App (`/quiz`) → Evento `Lead`
- [ ] Acessar `https://<dominio>/quiz?utm_source=smoke&utm_medium=test&utm_campaign=r1_go_live` em janela anônima.
- [ ] Responder as 6 etapas até informar um e-mail real de teste.
- [ ] Confirmar cookie `ib_quiz` (`HttpOnly`, `SameSite=Lax`, `Secure`) no DevTools.
- [ ] Confirmar exibição do Pré-Diagnóstico Parcial (semáforo + carga 2027/2033).
- [ ] Confirmar no D1 (`quiz_sessions`) que UTMs + `fbp`/`fbc` + `computed_preview_json` foram gravados.

### 4.2 Compra Teste — Cartão (Front R$ 97 + Bump R$ 47) + OTO 1-Click (R$ 297/ano)
- [ ] Abrir checkout vindo do quiz (sem login) e marcar Order Bump R$ 47 (total R$ 144).
- [ ] Validar widget Turnstile e pagar com cartão real de teste (3DS se solicitado).
- [ ] Confirmar resposta `PAID`, cookie de sessão emitido (auto-login) e redirecionamento para tela OTO.
- [ ] Na tela OTO, acionar **1-Click** (`SAVED_CARD`, sem redigitar cartão / sem novo 3DS) para o plano Pro Anual (R$ 297/ano).
- [ ] Confirmar entrada automática no `/app` já logado com:
  - `tier = PRO`, `lite_lifetime = 1`, `has_bump_kit = 1`, `pro_expires_at` +12 meses;
  - Imóveis rascunhados no quiz migrados em `properties`;
  - Vídeo-Tour HLS reproduzindo via `/api/media/hls/...` (e `401` sem cookie em aba anônima).
- [ ] Confirmar recebimento do e-mail **E1** (Magic Link via MillionSend) na caixa de entrada.

### 4.3 Compra Teste — Pix Avulso (Front R$ 97)
- [ ] Em nova aba anônima (outro e-mail), gerar cobrança Pix no checkout Front R$ 97.
- [ ] Confirmar exibição de `brCode` (Copia-e-Cola) e QR Code (`brCodeBase64`).
- [ ] Pagar o Pix real e aguardar o polling (`GET /api/orders/:id/status`) detectar a confirmação do webhook `transparent.completed`.
- [ ] Confirmar auto-login no `/app`, provisionamento `tier = LITE` e recebimento do e-mail **E1**.
- [ ] Confirmar em `webhook_events` que o evento da AbacatePay foi registrado com idempotência.

### 4.4 Estorno Administrativo (Garantia 7 Dias)
- [ ] Executar estorno parcial (apenas OTO R$ 297) via `POST https://<dominio>/api/admin/refunds` com `Authorization: Bearer <ADMIN_API_SECRET>`:
  ```powershell
  curl.exe -X POST "https://<dominio>/api/admin/refunds" `
    -H "Authorization: Bearer <ADMIN_API_SECRET>" `
    -H "Content-Type: application/json" `
    -d '{"orderId":"<OTO_ORDER_ID>"}'
  ```
- [ ] Confirmar devolução no painel da AbacatePay, rebaixamento para `tier = LITE` (`auto_renew = 0`) e recebimento do e-mail de confirmação de estorno.
- [ ] Executar estorno do pedido Front (Cartão e Pix) e confirmar rebaixamento para `tier = FREE` e devolução efetiva na AbacatePay.

### 4.5 Meta Events Manager (Deduplicação Pixel ↔ CAPI)
- [ ] Abrir **Meta Events Manager → Eventos de Teste / Visão Geral** do Pixel configurado em `META_PIXEL_ID`.
- [ ] Confirmar recebimento e **deduplicação (`Processado` + `Deduplicado`)** pelos mesmos `event_id` para:
  - `Lead` (`event_id = leadEventId = lead_{quizSessionId}` retornado por `POST /api/quiz/session`, no máximo 1 por sessão);
  - `InitiateCheckout` (`ic_<quizSessionId>`);
  - `Purchase` do Front (`order.tracking_event_id`, valor `97.00` ou `144.00`);
  - `Purchase` do OTO (`otoOrder.tracking_event_id`, valor `297.00`).
- [ ] Conferir **Nota de Qualidade de Correspondência (EMQ)** com `em`, `ph`, `fn`, `country`, `client_ip_address`, `client_user_agent`, `fbp`, `fbc`.

### 4.6 Crons & Descadastro
- [ ] Conferir em **Cloudflare Dashboard → Workers → Triggers → Cron Triggers** os 4 agendamentos ativos:
  - `0 12 12 * *` (Sync IPCA BCB + Alerta E7 PRO)
  - `0 12 1 * *` (Lembrete mensal CSV)
  - `0 * * * *` (Recuperação horária abandono E2/E3)
  - `0 14 * * *` (Ciclo diário E2/E3/E5/E6 + renovação)
- [ ] Clicar no link de descadastro (`/api/email/unsubscribe?token=...`) de um e-mail de teste: o `GET` mostra a página de confirmação (sem gravar nada — scanners de link não descadastram); clicar em **Confirmar cancelamento** (`POST`) e verificar `200` "Descadastro confirmado" + registro `UNSUBSCRIBED` em `email_logs`.
