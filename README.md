# ImóvelBlindado 2027

Plataforma de inteligência tributária e simulador paramétrico para anfitriões de Short-Stay (Airbnb/Booking, temporada ≤ 90 dias) e proprietários de imóveis no Brasil diante da **Reforma Tributária do Consumo (LC nº 214/2025 e LC nº 227/2026)** e da **Lei nº 15.270/2025 (IRPF 2026 / Dividendos / IRPFM)**.

## Stack 100% Cloudflare
- **Frontend & Guia MDX:** Vite + React + TypeScript + Tailwind + shadcn/ui + `@react-pdf/renderer` (client-side lazy) + `PapaParse` + `hls.js`
- **Backend & SSR (LPs SEO/GEO):** Hono em **Cloudflare Workers with Static Assets** (deploy único)
- **Dados & Mídia:** Cloudflare D1 (Drizzle ORM) + Cloudflare R2 (vídeos HLS, `$0` egress) + Cron Triggers (IPCA BCB SGS 433)
- **Auth & E-mail:** Better Auth (Magic Link via MillionSend + Google OAuth)
- **Pagamentos & Segurança:** AbacatePay API v2 (R1: Cartão até 10x + `cardToken` 1-Click + Pix avulso) + Woovi API v1 (R2: Pix Automático) + Cloudflare Turnstile + Meta CAPI

## Documentação Master (`blueprint/`)

1. [00 — Visão Geral, Decisões e Corte Lite × Pro](./blueprint/00-visao-geral-e-decisoes.md)
2. [01 — Motor Fiscal Exato (`@imovelblindado/tax-engine`)](./blueprint/01-motor-fiscal-exato.md)
3. [02 — Arquitetura Técnica 100% Cloudflare](./blueprint/02-arquitetura-tecnica-cloudflare.md)
4. [03 — Funil Duplo Conectado e Estratégia de Aquisição](./blueprint/03-funil-duplo-e-aquisicao.md)
5. [04 — Copy Completa e Roadmap em 2 Releases](./blueprint/04-copy-completa-e-roadmap-21-dias.md)
6. [05 — Backlog Executável: Épicos, Milestones e 30 Issues](./blueprint/05-epicos-milestones-issues.md)
7. [06 — Campanhas, Criativos, Tracking Web2App e Reembolso](./blueprint/06-campanhas-criativos-tracking-web2app.md)

## Aviso Legal
Ferramenta educacional e de simulação matemática paramétrica baseada na legislação pública vigente. Não substitui consultoria ou apuração oficial por contador (CRC) ou advogado tributarista (OAB).
