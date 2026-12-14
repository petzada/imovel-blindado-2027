# Content Security Policy (CSP) — Observação e Promoção para Enforce

O Worker aplica a política de CSP em **todas as respostas `text/html`** (páginas SSR `/`, `/saas`, 4 artigos GEO, telas de descadastro/cancelamento e o fallback `index.html` da SPA servido via `ASSETS`, incluindo `/quiz`, `/checkout`, `/saas/checkout`, `/login` e `/app/*`) através do middleware [csp.ts](../src/worker/middleware/csp.ts).

Por padrão, o cabeçalho enviado é **`Content-Security-Policy-Report-Only`** (não bloqueia nada no navegador; apenas relata violações), acompanhado de:

```http
Reporting-Endpoints: csp-endpoint="/api/csp-report"
```

---

## 1. Política Aplicada

- **Base restrita:** `default-src 'self'`, `base-uri 'self'`, `object-src 'none'`, `frame-ancestors 'none'`.
- **Nonce por requisição:** o middleware gera um nonce aleatório de 128 bits (`'nonce-<base64>'`) por requisição e injeta nos `<script>` inline das páginas SSR (`/` e `/saas`). Blocos `<script type="application/ld+json">` não são executáveis e não precisam de nonce.
- **`'unsafe-eval'` restrito a `/app` e `/app/*`:** necessário exclusivamente para o motor `@mdx-js/mdx` (`run()`) no Guia Interativo (`/app/guia/*`). Páginas SSR (`/`, `/saas`, artigos GEO) e fluxos públicos (`/quiz`, `/checkout`) **não** recebem `'unsafe-eval'`.
- **Domínios externos autorizados (levantados do código real):**
  - `script-src`: `'self'`, `'nonce-<req>'`, (`'unsafe-eval'` só em `/app/*`), `https://connect.facebook.net`, `https://www.googletagmanager.com`, `https://challenges.cloudflare.com`, `https://abacatepay.com`, `https://*.abacatepay.com`, `https://googleads.g.doubleclick.net`, `https://www.google.com`, `https://www.googleadservices.com`.
  - `style-src`: `'self' 'unsafe-inline'`.
  - `img-src`: `'self' data: blob:`, `https://www.facebook.com`, `https://www.google-analytics.com`, `https://www.googletagmanager.com`, `https://www.google.com`, `https://www.google.com.br`, `https://googleads.g.doubleclick.net`, `https://www.googleadservices.com`, `https://api.woovi.com`, `https://*.woovi.com`, `https://api.openpix.com.br`, `https://*.openpix.com.br`.
  - `font-src`: `'self' data:`.
  - `connect-src`: `'self'`, `https://viacep.com.br`, `https://api.abacatepay.com`, `https://abacatepay.com`, `https://*.abacatepay.com`, `https://challenges.cloudflare.com`, `https://connect.facebook.net`, `https://www.facebook.com`, `https://www.google-analytics.com`, `https://region1.google-analytics.com`, `https://www.googletagmanager.com`, `https://googleads.g.doubleclick.net`, `https://www.google.com`, `https://www.googleadservices.com`.
  - `frame-src`: `'self'`, `https://challenges.cloudflare.com`, `https://abacatepay.com`, `https://*.abacatepay.com`, `https://www.googletagmanager.com`, `https://td.doubleclick.net`.
  - `media-src`: `'self' blob:` (HLS nativo via `/api/media/hls/...` e `hls.js` via `MediaSource` `blob:`).
  - `worker-src`: `'self' blob:` (`hls.js` e `@react-pdf/renderer`).
  - `form-action`: `'self'`, `https://accounts.google.com`, `https://abacatepay.com`, `https://*.abacatepay.com`, `https://www.facebook.com`.
  - Relatórios: `report-uri /api/csp-report; report-to csp-endpoint`.

---

## 2. Coleta de Violações (`POST /api/csp-report`)

Implementado em [csp-report.ts](../src/worker/routes/csp-report.ts):
- Aceita `application/csp-report`, `application/reports+json` e `application/json` (demais retornam `415`).
- Limite máximo de **16 KB** por requisição (`413` acima disso) e máximo de 10 eventos por payload.
- Protegido por rate limit por IP (`CSP_REPORT_RATE_LIMITER`, fallback `QUIZ_RATE_LIMITER`).
- **Sem PII:** URLs são reduzidas para `origin + pathname` (query strings e hashes são removidos), nenhum cookie, IP, e-mail ou `script-sample` é registrado.
- Emite um JSON estruturado em `console.log` com `"event":"csp_violation"` e responde `204 No Content`.

---

## 3. Como Observar em Produção

No Windows (PowerShell ou CMD), filtre os logs ao vivo do Worker:

```powershell
npx wrangler tail --format pretty | findstr csp
```

Em ambiente bash/macOS/Linux:

```bash
npx wrangler tail --format pretty | grep csp
```

Também é possível consultar no **Cloudflare Dashboard → Workers & Pages → imovelblindado → Observability / Logs** filtrando por `csp_violation`.

### Checklist de janela de observação (recomendado: 7 dias em Report-Only)
1. Percorrer os fluxos críticos em produção: `/`, `/quiz`, `/checkout` (Cartão + Pix + Turnstile), `/saas` (Calculadora Express + `/saas/checkout` + Pix Automático Woovi + ViaCEP), `/login` (Google OAuth + Magic Link), `/app/guia/modulo-01` (MDX + vídeo HLS) e geração de Dossiê PDF.
2. Verificar se algum domínio legítimo (ex.: CDN de QR Code da Woovi ou subdomínio de 3DS da AbacatePay) apareceu em `blockedUri`.
3. Se houver falso positivo legítimo, adicionar o domínio específico em `buildCspPolicy` ([csp.ts](../src/worker/middleware/csp.ts)) e reimplantar antes de ativar o modo bloqueante.

---

## 4. Como Promover para Modo Bloqueante (`Content-Security-Policy`)

**Não exige alteração de código.** Basta definir a variável `CSP_ENFORCE=true` no Worker:

### Opção A — via `wrangler.jsonc` (recomendado para versionar a mudança)
Adicione `"CSP_ENFORCE": "true"` em `vars` no `wrangler.jsonc` e rode `npx wrangler deploy`:

```jsonc
"vars": {
  "ENVIRONMENT": "production",
  "CSP_ENFORCE": "true"
}
```

### Opção B — via secret/var imediato no Wrangler ou Dashboard
No Cloudflare Dashboard (**Workers & Pages → imovelblindado → Settings → Variables and Secrets**), defina `CSP_ENFORCE = true` (ou via `npx wrangler secret put CSP_ENFORCE` informando `true`).

Para reverter instantaneamente para Report-Only em caso de incidente, altere `CSP_ENFORCE` para `false` (ou remova a variável).
