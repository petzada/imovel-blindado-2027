# Runbook de Deploy em Produção — ImóvelBlindado 2027

Guia completo e ordenado para provisionamento, configuração de secrets/webhooks, deploy, smoke test pós-deploy e publicação das aulas HLS (`IB-030`).

---

## 1. Recursos Cloudflare a Criar

Autentique o Wrangler na conta Cloudflare de produção:

```powershell
npx wrangler login
npx wrangler whoami
```

### 1.1 Banco D1 (`imovelblindado-db`)
```powershell
npx wrangler d1 create imovelblindado-db
```
Copie o `database_id` (UUID) retornado e substitua o placeholder `00000000-0000-0000-0000-000000000000` em `wrangler.jsonc` → `d1_databases[0].database_id`.

### 1.2 Bucket R2 privado (`imovelblindado-media`)
```powershell
npx wrangler r2 bucket create imovelblindado-media
```
Mantenha o bucket **privado** (sem acesso público/custom domain público). Todo o conteúdo pago (`guides/content/*`, `guides/kits/*`) e mídia HLS (`guides/modulo-01..06/*`) é entregue apenas via Worker autenticado (`/api/content/:slug` e `/api/media/hls/*`).

### 1.3 Widget Cloudflare Turnstile
1. Acesse **Cloudflare Dashboard → Turnstile → Add widget**.
2. Domínios permitidos: `imovelblindado.com.br` (e `www.imovelblindado.com.br` se utilizado).
3. Modo: **Managed**.
4. Anote:
   - **Site Key** → usada no build do frontend (`VITE_TURNSTILE_SITE_KEY`).
   - **Secret Key** → secret do Worker (`TURNSTILE_SECRET_KEY`).

> **Ambiente local e chaves de teste (Cloudflare Turnstile):**
> - Em ambiente local (`isLocalEnvironment(env) === true`), com `TURNSTILE_SECRET_KEY` vazio no `.dev.vars`, o servidor faz **bypass automático** (`{ ok: true, bypassed: true }`). Fora do ambiente local, sem `TURNSTILE_SECRET_KEY` o Worker falha fechado (`missing-secret-key`).
> - Para testar localmente com o **widget de teste oficial da Cloudflare** (sempre aprova), use o par:
>   - Site Key (`VITE_TURNSTILE_SITE_KEY`): `1x00000000000000000000AA`
>   - Secret Key (`TURNSTILE_SECRET_KEY`): `1x0000000000000000000000000000000AA`

### 1.4 Domínio Customizado do Worker (`imovelblindado.com.br`)
1. Garanta a zona DNS `imovelblindado.com.br` ativa no Cloudflare.
2. Após o primeiro `wrangler deploy` (ou via `routes` no `wrangler.jsonc`), associe `imovelblindado.com.br` em **Cloudflare Dashboard → Workers & Pages → imovelblindado → Settings → Domains & Routes → Add Custom Domain → `imovelblindado.com.br`**.
3. Configure redirecionamento `www.imovelblindado.com.br/*` → `https://imovelblindado.com.br/$1` (Redirect Rule 301) se desejar canônico sem `www`.

### 1.5 Rate Limit Namespaces
Já declarados no `wrangler.jsonc` (`ratelimits`) e provisionados automaticamente pelo Workers na conta com o plano Workers Paid:
- `CHECKOUT_RATE_LIMITER` (`namespace_id: "1001"`, 10 req / 60s por IP)
- `QUIZ_RATE_LIMITER` (`namespace_id: "1002"`, 30 req / 60s por IP)
- `CSP_REPORT_RATE_LIMITER` (`namespace_id: "1003"`, 60 req / 60s por IP)

---

## 2. Secrets do Worker (`wrangler secret put`) e Variáveis de Build (`VITE_*`)

> A lista canônica de secrets obrigatórios usada pelo validador automatizado fica em [`scripts/required-secrets.json`](../scripts/required-secrets.json).

### 2.1 Secrets do Worker (`npx wrangler secret put <NOME>`)

| Secret | Obrigatório? | Onde obter (painel / URL) | Formato / Exemplo |
|---|---|---|---|
| `BETTER_AUTH_SECRET` | **Sim** | Gerar localmente (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) | 64 chars hex (32+ bytes aleatórios) |
| `BETTER_AUTH_URL` | **Sim** | Domínio canônico de produção | `https://imovelblindado.com.br` (sem barra final) |
| `MILLIONSEND_API_KEY` | **Sim** | Painel MillionSend → API Keys (`https://app.millionsend.com`) | Token Bearer da API MillionSend |
| `MILLIONSEND_FROM` | **Sim** | Domínio remetente verificado no MillionSend | `ImovelBlindado <noreply@imovelblindado.com.br>` |
| `TURNSTILE_SECRET_KEY` | **Sim** | Cloudflare Dashboard → Turnstile → Widget → Secret Key | `0x4AAAAAAA...` |
| `ABACATEPAY_API_KEY` | **Sim** | Painel AbacatePay → Integrações / Chaves de API v2 (`https://app.abacatepay.com`) | `abc_live_...` |
| `ABACATE_WEBHOOK_SECRET` | **Sim** | Gerar aleatoriamente (32 bytes hex) e informar na querystring da URL do webhook na AbacatePay | 64 chars hex |
| `ABACATE_WEBHOOK_PUBLIC_KEY` | **Sim** | Painel AbacatePay → Webhooks → Chave pública HMAC-SHA256 | String da chave pública fornecida pela AbacatePay |
| `ENCRYPTION_KEY` | **Sim** | Gerar localmente (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`) | Base64 de exatamente 32 bytes (AES-256-GCM p/ `cardToken`) |
| `ADMIN_API_SECRET` | **Sim** | Gerar localmente (32 bytes hex) — usado em `POST /api/admin/refunds` | 64 chars hex |
| `ADMIN_API_TOKEN` | **Sim** | Gerar localmente (32 bytes hex) — usado em `POST /api/admin/announce/videos` (`IB-030`) | 64 chars hex |
| `GOOGLE_CLIENT_ID` | Opcional (rec.) | Google Cloud Console → APIs & Services → Credentials → OAuth 2.0 Client (`https://console.cloud.google.com/apis/credentials`) | `1234567890-xxxx.apps.googleusercontent.com` |
| `GOOGLE_CLIENT_SECRET` | Opcional (rec.) | Mesmo OAuth 2.0 Client no Google Cloud Console | `GOCSPX-...` |
| `META_PIXEL_ID` | Opcional (Funil A) | Meta Events Manager → Fontes de Dados → ID do Conjunto de Dados (`https://business.facebook.com/events_manager2`) | Apenas dígitos (ex.: `123456789012345`) |
| `META_CAPI_TOKEN` | Opcional (Funil A) | Meta Events Manager → Configurações → API de Conversões → Gerar token de acesso | `EAA...` |
| `WOOVI_APP_ID` | Opcional (Pix Auto R2) | Painel Woovi / OpenPix → API/Plugins → AppID (`https://app.woovi.com`) | Token AppID da Woovi (obrigatório para Pix Automático) |
| `GOOGLE_ADS_TAG_ID` | Opcional (Funil B) | Google Ads → Ferramentas → Tag do Google (`https://ads.google.com`) | `AW-123456789` |
| `GOOGLE_ADS_CONVERSION_LABEL_LEAD` | Opcional (Funil B) | Google Ads → Metas → Conversões → Lead Express → Snippet de evento | Label alfanumérico (`aBcD1234...`) |
| `GOOGLE_ADS_CONVERSION_LABEL_PRO` | Opcional (Funil B) | Google Ads → Metas → Conversões → Compra Pro → Snippet de evento | Label alfanumérico |
| `GOOGLE_ADS_CONVERSION_LABEL_FRONT` | Opcional (Funil A) | Google Ads → Metas → Conversões → Compra Front → Snippet de evento | Label alfanumérico |
| `GOOGLE_ADS_CUSTOMER_ID` | Opcional (EC API) | Google Ads → canto superior direito (ID da conta cliente) | 10 dígitos sem hífen (ex.: `1234567890`) |
| `GOOGLE_ADS_LOGIN_CUSTOMER_ID` | Opcional (MCC) | Google Ads MCC → ID da conta administradora (se usar MCC) | 10 dígitos sem hífen |
| `GOOGLE_ADS_CONVERSION_ACTION` | Opcional (fallback) | Google Ads → Metas → Conversões → ID numérico da ação (fallback genérico) | ID numérico ou `customers/<id>/conversionActions/<actionId>` |
| `GOOGLE_ADS_CONVERSION_ACTION_LEAD_EXPRESS` | Opcional (EC API) | Google Ads → Ação de conversão `Lead_Express` | ID numérico ou resource name |
| `GOOGLE_ADS_CONVERSION_ACTION_PURCHASE_PRO` | Opcional (EC API) | Google Ads → Ação de conversão `Purchase_Pro` | ID numérico ou resource name |
| `GOOGLE_ADS_CONVERSION_ACTION_PURCHASE_FRONT` | Opcional (EC API) | Google Ads → Ação de conversão `Purchase_Front` | ID numérico ou resource name |
| `GOOGLE_ADS_DEVELOPER_TOKEN` | Opcional (EC API) | Google Ads MCC → Ferramentas → Central da API | String Developer Token |
| `GOOGLE_ADS_OAUTH_CLIENT_ID` | Opcional (EC API) | Google Cloud Console → OAuth 2.0 Client autorizado para Google Ads API | `*.apps.googleusercontent.com` |
| `GOOGLE_ADS_OAUTH_CLIENT_SECRET` | Opcional (EC API) | Mesmo OAuth 2.0 Client | `GOCSPX-...` |
| `GOOGLE_ADS_OAUTH_REFRESH_TOKEN` | Opcional (EC API) | OAuth 2.0 Playground / script de consentimento com escopo `https://www.googleapis.com/auth/adwords` | `1//0...` |
| `CSP_ENFORCE` | Opcional | Definido manualmente após janela de observação Report-Only (ver [`docs/csp.md`](./csp.md)) | `"true"` para modo bloqueante; ausente/`"false"` para Report-Only |
| `CARD_INSTALLMENT_MONTHLY_RATE_PCT` | Opcional | Taxa mensal (% a.m.) para parcelamento 2x..12x no cartão com juros embutidos (tabela Price) | `2.99` (default quando ausente) |

> **Atenção:** `WOOVI_WEBHOOK_PUBLIC_KEY` é apenas para testes locais/dev e é **ignorada em produção** (em produção o Worker busca e faz cache das chaves públicas RSA diretamente na API da Woovi usando `WOOVI_APP_ID`).

### 2.2 Variáveis de Build do Frontend (`VITE_*`)

Estas variáveis são embutidas pelo Vite durante `npm run build` (não são lidas via `wrangler secret`). Exporte no shell antes do build ou crie `.env.production.local` (ignorado pelo git):

| Variável | Obrigatória? | Onde obter | Formato |
|---|---|---|---|
| `VITE_TURNSTILE_SITE_KEY` | **Sim** | Cloudflare Dashboard → Turnstile → Widget → Site Key | `0x4AAAAAAA...` |
| `VITE_ABACATEPAY_PUBLIC_KEY` | **Sim** | Painel AbacatePay → Chaves de API → Chave Pública (para `abacatepay.js`) | `abc_pub_...` |

---

## 3. Comandos de Deploy na Ordem Exata

Execute na raiz do repositório:

```powershell
# 1. Criar o D1 (seção 1.1) e atualizar d1_databases[0].database_id no wrangler.jsonc com o UUID real
npx wrangler d1 create imovelblindado-db
#    -> editar wrangler.jsonc; criar também o bucket R2 (seção 1.2) se ainda não existir

# 2. Instalar dependências exatamente conforme package-lock.json
npm ci

# 3. Aplicar todas as migrations D1 remotas (src/worker/db/migrations)
npx wrangler d1 migrations apply imovelblindado-db --remote

# 4. Exportar variáveis de build do frontend (ou usar .env.production.local) — embutidas pelo Vite
$env:VITE_TURNSTILE_SITE_KEY="0x4AAAAAAA..."
$env:VITE_ABACATEPAY_PUBLIC_KEY="abc_pub_..."

# 5. Compilar conteúdo pago (dist/content), SPA (dist/web) e bundle Express (dist/web/express-manifest.json)
npm run build

# 6. Pré-check local (database_id real + dist/content) sem consultar secrets (o Worker pode ainda não existir)
node scripts/deploy-check.mjs --skip-secrets

# 7. Subir os módulos/kits compilados para o R2 privado (imovelblindado-media)
npm run content:upload:remote

# 8. Publicar o Worker e os assets estáticos (dist/web)
npx wrangler deploy

# 9. Cadastrar os secrets da seção 2.1 (obrigatórios + opcionais usados). Cada `secret put` publica nova versão.
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put BETTER_AUTH_URL
npx wrangler secret put MILLIONSEND_API_KEY
npx wrangler secret put MILLIONSEND_FROM
npx wrangler secret put TURNSTILE_SECRET_KEY
npx wrangler secret put ABACATEPAY_API_KEY
npx wrangler secret put ABACATE_WEBHOOK_SECRET
npx wrangler secret put ABACATE_WEBHOOK_PUBLIC_KEY
npx wrangler secret put ENCRYPTION_KEY
npx wrangler secret put ADMIN_API_SECRET
npx wrangler secret put ADMIN_API_TOKEN
#    + opcionais conforme o lançamento (GOOGLE_CLIENT_ID/SECRET, META_*, WOOVI_APP_ID, GOOGLE_ADS_*)

# 10. Pré-check completo (inclui `wrangler secret list`) — deve terminar com "Tudo pronto"
node scripts/deploy-check.mjs

# 11. Associar o Custom Domain (seção 1.4), configurar webhooks/OAuth (seção 4) e rodar o smoke (seção 5)
```

> **Janela sem secrets:** entre os passos 8 e 9 o Worker já está publicado sem secrets (checkout/webhooks respondem erro fail-closed). No primeiro deploy, só associe o Custom Domain depois do passo 10. Em deploys subsequentes os secrets já existem e os passos 1 e 9 são pulados.

> **Nota:** `npm run deploy` roda `npm run build && wrangler deploy`, mas **não** executa `migrations apply` nem `content:upload:remote`. Sempre siga a sequência acima em publicações com alteração de banco ou de textos MDX.

---

## 4. Configuração de Webhooks, OAuth e E-mail nos Provedores

### 4.1 AbacatePay (Painel → Webhooks)
- **URL exata:**
  ```
  https://imovelblindado.com.br/api/webhooks/abacatepay?webhookSecret=<ABACATE_WEBHOOK_SECRET>
  ```
- **Assinatura:** copiar a chave pública HMAC-SHA256 exibida no painel para o secret `ABACATE_WEBHOOK_PUBLIC_KEY`.
- **Eventos a assinar:**
  - `transparent.completed`
  - `checkout.completed`
  - `transparent.refunded`
  - `checkout.refunded`

### 4.2 Woovi / OpenPix (Painel → API/Plugins → Webhooks)
- **URL exata:**
  ```
  https://imovelblindado.com.br/api/webhooks/woovi
  ```
- **Assinatura:** RSA-SHA256 validada automaticamente pelo Worker com a chave pública obtida via `WOOVI_APP_ID`.
- **Eventos a assinar:**
  - `PIX_AUTOMATIC_APPROVED` (e/ou `OPENPIX:SUBSCRIPTION_AUTHORIZED`)
  - `PIX_AUTOMATIC_COBR_COMPLETED` (e/ou `OPENPIX:CHARGE_COMPLETED`)
  - `PIX_AUTOMATIC_COBR_REJECTED`
  - `PIX_AUTOMATIC_REJECTED`
  - `PIX_AUTOMATIC_CANCELLED` (e/ou `OPENPIX:SUBSCRIPTION_CANCELLED`)

### 4.3 Google OAuth (Better Auth)
No Google Cloud Console → **Credentials → OAuth 2.0 Client IDs → Authorized redirect URIs**, cadastre exatamente:
```
https://imovelblindado.com.br/api/auth/callback/google
```
E em **Authorized JavaScript origins**:
```
https://imovelblindado.com.br
```

### 4.4 Domínio Remetente MillionSend
1. No painel MillionSend, adicione e verifique o domínio `imovelblindado.com.br`.
2. Publique na zona DNS do Cloudflare os registros **SPF**, **DKIM** e **DMARC** fornecidos pelo MillionSend.
3. Configure `MILLIONSEND_FROM` com um remetente desse domínio verificado, ex.:
   `ImovelBlindado <noreply@imovelblindado.com.br>`.

---

## 5. Smoke Test Pós-Deploy (`curl`)

Execute no PowerShell após o `wrangler deploy`:

```powershell
$BASE = "https://imovelblindado.com.br"

# 1. Healthcheck -> 200 {"ok":true}
curl.exe -sS -i "$BASE/api/health"

# 2. Motor GEO: llms.txt e sitemap.xml -> 200
curl.exe -sS -I "$BASE/llms.txt"
curl.exe -sS -I "$BASE/sitemap.xml"

# 3. LP Funil B (/saas) -> 200 + Content-Security-Policy-Report-Only + Reporting-Endpoints
curl.exe -sS -I "$BASE/saas"

# 4. LP Funil A (/) e SPA (/app) -> 200 + CSP (unsafe-eval apenas em /app)
curl.exe -sS -I "$BASE/"
curl.exe -sS -I "$BASE/app"

# 5. Conteúdo pago sem sessão -> 401 Unauthorized
curl.exe -sS -i "$BASE/api/content/modulo-01"
```

---

## 6. Publicação das Aulas em Vídeo HLS e Anúncio (`IB-030`)

Procedimento detalhado em [`docs/aulas-hls.md`](./aulas-hls.md). Resumo operacional:

1. **Transcodificar e subir os 6 módulos para o R2 (`imovelblindado-media`):**
   ```powershell
   foreach ($n in 1..6) {
     $slug = "modulo-0$n"
     .\scripts\encode-hls.ps1 -Input ".\gravacoes\$slug.mp4" -Slug $slug
   }
   ```
2. **Validar proteção de mídia sem sessão (`401`):**
   ```powershell
   curl.exe -sS -I "https://imovelblindado.com.br/api/media/hls/guides/modulo-01/index.m3u8"
   ```
3. **Simular disparo do anúncio (`dryRun: true`) usando `ADMIN_API_TOKEN`:**
   ```powershell
   curl.exe -sS -X POST "https://imovelblindado.com.br/api/admin/announce/videos" `
     -H "Authorization: Bearer $env:ADMIN_API_TOKEN" `
     -H "Content-Type: application/json" `
     -d '{"dryRun":true,"batchSize":50}'
   ```
4. **Disparo real paginado com `cursor`:**
   - Execute com `"dryRun": false` e `"batchSize": 50`.
   - Enquanto a resposta retornar `"hasMore": true` e `"nextCursor": "<id>"`, repita passando `"cursor": "<nextCursor>"`:
   ```powershell
   curl.exe -sS -X POST "https://imovelblindado.com.br/api/admin/announce/videos" `
     -H "Authorization: Bearer $env:ADMIN_API_TOKEN" `
     -H "Content-Type: application/json" `
     -d '{"dryRun":false,"batchSize":50,"cursor":"<NEXT_CURSOR>"}'
   ```
   - O endpoint faz claim atômico em `email_logs` por `(user_id, 'ANNOUNCE_HLS_VIDEOS_V1')`, garantindo envio único por cliente e respeitando `UNSUBSCRIBED`.
