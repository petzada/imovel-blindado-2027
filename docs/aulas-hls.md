# Procedimento Operacional — Publicação das Aulas em Vídeo HLS (R2) e Anúncio (`IB-030`)

Este documento descreve o fluxo operacional para transcodificar as 6 aulas do Guia ImóvelBlindado 2027 em HLS, publicar os manifestos e segmentos no Cloudflare R2 (`imovelblindado-media`) e disparar o comunicado único por e-mail para os clientes `LITE` e `PRO`.

---

## 1. Convenção de Caminhos no R2 e na API

A rota autenticada `GET /api/media/hls/:path+` (`src/worker/routes/media.ts`) exige sessão Better Auth + entitlement `LITE` ou `PRO`, bloqueia directory traversal e faz streaming com suporte a `Range` (`206 Partial Content`) e `Cache-Control: private, max-age=3600`.

Os 6 módulos seguem a convenção:

| Módulo | Chave R2 do Manifesto | Segmentos | URL Protegida |
|---|---|---|---|
| Módulo 1 | `guides/modulo-01/index.m3u8` | `guides/modulo-01/segment-00000.ts` ... | `/api/media/hls/guides/modulo-01/index.m3u8` |
| Módulo 2 | `guides/modulo-02/index.m3u8` | `guides/modulo-02/segment-00000.ts` ... | `/api/media/hls/guides/modulo-02/index.m3u8` |
| Módulo 3 | `guides/modulo-03/index.m3u8` | `guides/modulo-03/segment-00000.ts` ... | `/api/media/hls/guides/modulo-03/index.m3u8` |
| Módulo 4 | `guides/modulo-04/index.m3u8` | `guides/modulo-04/segment-00000.ts` ... | `/api/media/hls/guides/modulo-04/index.m3u8` |
| Módulo 5 | `guides/modulo-05/index.m3u8` | `guides/modulo-05/segment-00000.ts` ... | `/api/media/hls/guides/modulo-05/index.m3u8` |
| Módulo 6 | `guides/modulo-06/index.m3u8` | `guides/modulo-06/segment-00000.ts` ... | `/api/media/hls/guides/modulo-06/index.m3u8` |

---

## 2. Passo 1 — Transcodificação HLS + Upload no R2

Pré-requisitos na máquina local:
- `ffmpeg` instalado e no `PATH`
- `wrangler` autenticado (`npx wrangler login`) com acesso ao bucket `imovelblindado-media`

### Teste local (DryRun — sem subir para o R2)
```powershell
.\scripts\encode-hls.ps1 -Input .\gravacoes\modulo-01.mp4 -Slug modulo-01 -DryRun
```

### Publicação real no R2 (módulos 01 a 06)
O script gera HLS 720p (H.264 `yuv420p`, CRF 22, AAC 128k, segmentos de 6s) e sobe primeiro todos os `.ts` (`video/mp2t`) e por último o `index.m3u8` (`application/vnd.apple.mpegurl`) via `wrangler r2 object put ... --remote`:

```powershell
foreach ($n in 1..6) {
  $slug = "modulo-0$n"
  .\scripts\encode-hls.ps1 -Input ".\gravacoes\$slug.mp4" -Slug $slug
}
```

### Upload manual (caso já tenha gerado `.m3u8` e `.ts`)
```powershell
npx wrangler r2 object put imovelblindado-media/guides/modulo-01/segment-00000.ts --file .\dist\hls\modulo-01\segment-00000.ts --content-type video/mp2t --remote
npx wrangler r2 object put imovelblindado-media/guides/modulo-01/index.m3u8 --file .\dist\hls\modulo-01\index.m3u8 --content-type application/vnd.apple.mpegurl --remote
```

---

## 3. Passo 2 — Validação de Streaming e Segurança

1. Sem cookie de sessão, o endpoint deve retornar `401`:
   ```powershell
   curl.exe -i https://<seu-dominio>/api/media/hls/guides/modulo-01/index.m3u8
   ```
2. Logado em conta `LITE` ou `PRO`, validar reprodução dos 6 módulos no desktop (Chrome/Firefox via `hls.js`) e iOS Safari (HLS nativo), confirmando seeking (`206 Partial Content` com header `Range: bytes=...`).

---

## 4. Passo 3 — Comunicado Único por E-mail (`POST /api/admin/announce/videos`)

Certifique-se de que o secret `ADMIN_API_TOKEN` esteja configurado no Worker (`npx wrangler secret put ADMIN_API_TOKEN`).

### 4.1 Simulação obrigatória (`dryRun: true`)
Confere quantos usuários `LITE`/`PRO` são elegíveis sem gravar em `email_logs` e sem disparar e-mails:

```powershell
curl.exe -X POST https://<seu-dominio>/api/admin/announce/videos `
  -H "Authorization: Bearer $env:ADMIN_API_TOKEN" `
  -H "Content-Type: application/json" `
  -d '{"dryRun":true,"batchSize":50}'
```

### 4.2 Disparo real (1x por usuário, respeitando unsubscribe)
```powershell
curl.exe -X POST https://<seu-dominio>/api/admin/announce/videos `
  -H "Authorization: Bearer $env:ADMIN_API_TOKEN" `
  -H "Content-Type: application/json" `
  -d '{"dryRun":false,"batchSize":50}'
```

- Cada envio faz **claim atômico** em `email_logs (user_id, 'ANNOUNCE_HLS_VIDEOS_V1')` antes de chamar o MillionSend (com `Idempotency-Key`), evitando duplicatas mesmo se o comando for reexecutado.
- Usuários que clicaram em descadastro (`UNSUBSCRIBED`) são automaticamente pulados e contabilizados em `skippedUnsubscribed`.
