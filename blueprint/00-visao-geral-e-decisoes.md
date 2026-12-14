# ImóvelBlindado 2027 — Blueprint Master (Visão Geral e Decisões Travadas)

> **Data-base de referência:** Dezembro de 2026 (véspera da entrada em vigor da CBS/IBS em 1º de janeiro de 2027)  
> **Enquadramento legal auditado:** LC nº 214/2025, LC nº 227/2026, Ato Conjunto RFB/CGIBS nº 7/2026, Lei nº 15.270/2025 (IRPF 2026 / Dividendos / IRPFM), IN RFB nº 1.500/2014 (Carnê-Leão Aluguéis), Art. 156 §2º I CF / Tema 796 STF (ITBI).

---

## 1. Tese Central do Produto

O **ImóvelBlindado 2027** é um ecossistema unificado (**Web App + Guia Interativo Embutido**) focado inicialmente em **anfitriões de Short-Stay (Airbnb, Booking, temporada ≤ 90 dias) e proprietários com portfólio misto** no Brasil.

Ele resolve **quatro dores agudas e imediatas** da virada 2026→2027 que hoje não possuem ferramenta acessível para a Pessoa Física / pequeno investidor:

1. **Pânico da dupla carga no Short-Stay (Art. 253 LC 214/2025):** locação de até 90 dias é equiparada à hotelaria — paga **6,30%** de CBS+IBS em 2027 (subindo até **~16%** em 2033) e **perde o Redutor Social** (~R$ 653/mês), o dobro da locação residencial de longo prazo (**3,15%** em 2027 → **~8%** em 2033).
2. **A armadilha invisível da Taxa de Limpeza + Gatilho Duplo:** a taxa de limpeza cobrada do hóspede entra na receita bruta (conta para o gatilho PF de **4+ imóveis e > R$ 240 mil + IPCA** e para o Carnê-Leão), mas o pagamento avulso à diarista **não é pacificamente dedutível** no Carnê-Leão PF e não gera crédito de CBS sem NF.
3. **O mito quebrado da "Holding Patrimonial":** com a **Lei nº 15.270/2025** (IRPF isento até R$ 5k/mês, IRRF de **10%** sobre dividendos > R$ 50k/mês por PJ e **IRPFM** acima de R$ 600k/ano) + incidência de **CBS/IBS desde o 1º imóvel na PJ** + **ITBI na integralização**, abrir Holding no escuro pode **aumentar** o imposto em vez de reduzir. Existe um ponto de equilíbrio matemático individual.
4. **O "Hack Legal dos 91 Dias" e a Gestão Mensal:** converter unidades específicas de temporada (≤ 90d) para média duração (> 90d), dividir portfólio entre cônjuges (≤ 3 imóveis/CPF) ou reprecificar a diária (Markup Tributário) muda dezenas de milhares de reais por ano no caixa líquido — e precisa ser monitorado mês a mês conforme o IPCA do Banco Central atualiza o teto.

---

## 2. Mapa Consolidado das Decisões Travadas (Rodadas 1, 2, 3 e 3B)

| Dimensão | Decisão Fechada | Justificativa Estratégica |
|---|---|---|
| **ICP de Frente (Vitrine/Copy)** | **Anfitriões de Short-Stay** (Airbnb/Booking/temporada ≤ 90d) e investidores com portfólio misto | Dor 2x maior (6,30% → ~16%, sem redutor social), audiência hiper-segmentável em tráfego pago/orgânico |
| **Escopo Fiscal no Motor** | Temporada (≤ 90d) + Residencial (> 90d) + Comercial + Comparativo PF × Holding (com Lei 15.270/2025 + ITBI) + Aba avançada Art. 487 (3,65%). *Compra/Venda/Flip fica para Fase 2* | Anfitriões frequentemente misturam Airbnb + aluguel comum no mesmo CPF (somando para o gatilho de 4+ imóveis) |
| **Emissão de NFS-e** | **Nunca emitir NFS-e.** Foco 100% em Inteligência, Radar de Gatilhos, Importador CSV Airbnb/Booking, Carnê-Leão mensal, Simulador PF × Holding e Dossiê PDF | Elimina certificado A1, mTLS, rejeições SEFIN/CIB e suporte fiscal que matariam a escala de um builder solo |
| **Blindagem Jurídica (CRC/OAB)** | Posicionamento estrito de **Educação + Simulador Técnico de Pré-Decisão** com disclaimer + **Dossiê Executivo PDF** para validação por contador/advogado. *Parceria com contador (revisão + upsell high-ticket) apenas pós-validação* | Zero risco regulatório e zero diluição de equity/caixa antes de provar tração e CAC |
| **Arquitetura de Marca e Produto** | **Ecossistema unificado (sem Excel/Sheets):** 1 único Web App com **Guia Interativo embutido (MDX + vídeos HLS no R2)**, login único (**Magic Link via MillionSend + Google OAuth**) e **2 portas de entrada comerciais** (Funil A Web2App DR + Funil B Direto do SaaS) | Zero pirataria de planilha, zero suporte de Excel quebrado, fricção mínima e upgrade in-app com os imóveis já cadastrados |
| **Retenção / Anti-Churn SaaS** | **Importador de CSV do Airbnb/Booking em 1 clique** (atualiza gatilho + IPCA + fechamento mensal Carnê-Leão DARF 0190 + Markup de Diária) **E priorização de plano ANUAL** (mensal mais caro como âncora) | Resolve o churn do mês 2 de simuladores puros criando rotina mensal útil de 2 minutos + LTV garantido no anual |
| **Stack 100% Cloudflare** | **1 único deploy `Cloudflare Workers with Static Assets`:** LPs em **Hono JSX SSR** (SEO/GEO/OG rápido) + `/app/*` em **Vite + React SPA** + **Hono API** + **D1 (Drizzle ORM)** + **R2 (vídeos HLS + snapshots)** + **Better Auth** + **MillionSend** + **`@react-pdf/renderer` 100% client-side** + **PapaParse** | Custo operacional próximo de $0–$5/mês (egress R2 gratuito, PDF sem CPU no Worker, sem CORS, cookies `HttpOnly` lisos) |
| **Motor Fiscal & Open-Source** | **Motor 100% TypeScript próprio** (compartilhado entre Hono e Vite) + **Cloudflare Cron Trigger mensal** puxando **IPCA oficial do Banco Central (SGS Série 433)** no D1. Tabelas legais versionadas no código (sem servidor Java/RFB nem em CI) | Autonomia total, velocidade instantânea, zero custo de infraestrutura externa e memória de cálculo 100% auditável |
| **Pagamentos (Híbrido Oficial)** | **Release 1:** **AbacatePay API v2** (conta Cartão **já aprovada!**) controla 100% do Front + Bump (Cartão 12x com `passFeesToCustomer: true` + Pix avulso R$ 0,80 sem endereço) e OTO/Downsell 1-Click parcelável via `POST /v2/transparents/create` com `cardToken` salvo (sem novo 3DS) + renovação anual/semestral via Cron com aviso prévio de 7 dias.<br>**Release 2:** **Woovi** entra exclusivamente para **Pix Automático recorrente** (`PIX_RECURRING`, `PAYMENT_ON_APPROVAL`, pedindo endereço via ViaCEP só no upgrade/SaaS) | Máxima conversão no Front DR (sem endereço) + 1-Click Upsell parcelável real no Dia 1 + Pix Automático maduro no R2 sem atrasar a virada 01/01/2027 |
| **Segurança & Tracking DR** | **Release 1:** **Cloudflare Turnstile** (anti *card-testing* na AbacatePay) + **Meta Pixel + CAPI server-side** (deduplicado por `event_id` no Worker Hono) + tabela `orders` com estorno 7 dias.<br>**Release 2:** **Google Ads Enhanced Conversions** (sobe junto com Funil B `/saas` + Google Search) | Protege a conta de cartão aprovada contra bots, recupera 30–45% de atribuição iOS no Meta Ads e evita código ocioso no R1 |
| **Lançamento em 2 Releases (Corte Adversarial 1%)** | **Release 1 (Dias 1–10 — antes/na virada 01/01/2027):** Funil A Web2App completo + App Lite/Pro + `tax-engine` completo (incluindo Cônjuges 2 modos Art. 263 §3º) + CSV Airbnb + PDF Client-Side + Guia MDX completo + 1 Vídeo-Tour HLS no R2 + AbacatePay v2 + Turnstile + Meta CAPI.<br>**Release 2 (Dias 11–18):** Funil B (`/saas` + Calc. Express) + Google Search & Enhanced Conversions + Woovi Pix Automático + 5 aulas extras HLS + CSV Booking + Aba Art. 487 + 4 páginas GEO | Captura o pico histórico de urgência de 01/01/2027 em 10 dias com 100% de coerência de valor nos preços R$ 97 / R$ 47 / R$ 297 / R$ 397 |
| **Funil de Entrada & Preços** | **Funil A (Web2App DR):** Quiz 6 perguntas (`session_id` sem login) → Oferta Dinâmica → Front **R$ 97** (Guia + Lite Vitalício) + Order Bump **R$ 47** → OTO 1-Click **R$ 297/ano** (Pro) → Downsell **R$ 197/semestre** ou **R$ 39/mês** → Auto-login.<br>**Funil B (SaaS Direto):** Calculadora Express 60s → **R$ 397/ano** (ou **R$ 49/mês**) + Bump opcional **R$ 47** | Harmonia matemática perfeita: R$ 97 + R$ 297 = **R$ 394 ≈ R$ 397** (zero conflito entre canais!) |
| **Aquisição (60 dias)** | **Meta Ads direto** (Reels/Carrossel com ganchos cirúrgicos) + **Google Search fundo de funil** + conteúdo curto orgânico (Reels/Shorts) + **GEO** (Schema.org + `llms.txt`) | Combina demanda latente (Meta Quiz DR) com intenção imediata de compra (Google Search + buscas em IA) |

---

## 3. Matriz de Corte Cirúrgica: Gratuito × Lite Vitalício (R$ 97) × SaaS Pro (R$ 297/397 ano)

Esta fronteira foi desenhada para **zerar reembolso no Front de R$ 97** e **maximizar a taxa de conversão para o SaaS Pro** sem canibalização:

| Funcionalidade | Quiz / Calc. Express (Grátis) | **Lite Vitalício** (Front R$ 97) | **SaaS Pro** (OTO R$ 297/ano \| LP R$ 397/ano) |
|---|:---:|:---:|:---:|
| Diagnóstico rápido de enquadramento (≤ 3 vs. 4+ imóveis) | ✅ Parcial | ✅ Completo | ✅ Completo |
| Limite de imóveis cadastrados | Simulação rápida | Até **4 imóveis** | **Ilimitado** + múltiplos CPFs |
| Modo de entrada de dados | 4–6 perguntas | Manual estático (foto de 2027) | Manual + **Importador CSV Airbnb/Booking 1-clique** |
| Cálculo CBS/IBS **2027** (6,30% Temp. / 3,15% Longa / Redutor Social) | Estimativa | ✅ Exato (2027) | ✅ Exato (2027) |
| Comparativo **PF × Holding** | ❌ | ✅ **Básico 2027** (IRPF + CBS vs. LP básico) | ✅ **Completo** (Lei 15.270: IRRF 10% > 50k + IRPFM > 600k + ITBI/Payback + Contabilidade + Créditos CBS) |
| Projeção Plurianual **2027 → 2033** (salto 6,3% → ~16%) | ❌ | 🔒 Cadeado (preview borrado) | ✅ Curva completa ano a ano |
| Simulador **90d vs. 91d** (Hack Legal Média Duração) | ❌ | ✅ Básico (1 imóvel) | ✅ Portfólio inteiro + cenários combinados |
| **Otimizador de Divisão entre Cônjuges** (Copropriedade 50/50 Art. 263 §3º + Titularidade Individual ≤ 3 imóveis/CPF) | ❌ | 🔒 Cadeado | ✅ Simulação automática nos 2 modos legais + alerta jurídico |
| **Termômetro Acumulado no Ano** + **IPCA automático (BCB)** + Alerta **+20%** | ❌ | ❌ | ✅ Automático mês a mês + alertas por e-mail |
| Fechamento Mensal **Carnê-Leão (DARF 0190)** + filtro de deduções | ❌ | ❌ | ✅ Mensal com base no CSV + alerta malha fina (faxina) |
| **Calculadora de Markup de Diária** (preço mínimo para manter lucro) | ❌ | ❌ | ✅ Por anúncio/imóvel |
| **Dossiê Executivo PDF** pronto para Contador/Advogado | ❌ | 🔒 Marca d'água / bloqueado | ✅ PDF completo auditável (client-side) |
| **Aba Avançada Art. 487** (contratos antigos 3,65% irretratável) | ❌ | ❌ | ✅ Simulador comparativo 3,65% vs. Regular *(Release 2)* |
| **Guia Interativo ImóvelBlindado 2027** (MDX interativo + 1 vídeo-tour HLS no R1 + 5 aulas extras HLS no R2) | ❌ | ✅ Acesso vitalício | ✅ Acesso incluso (Central de Conhecimento) |

*Nota sobre o Order Bump (R$ 47):* **"Kit Blindagem Carnê-Leão Airbnb + Minutas de Contrato > 90 dias"** (planilha-checklist de documentos comprobatórios para deduções permitidas/vedadas, passo a passo ilustrado do Carnê-Leão Web DARF 0190, guia de leitura do extrato de ganhos do Airbnb e minuta de cláusulas para transição de temporada ≤ 90d para média duração > 90d com segregação expressa de IPTU/condomínio). Vendido no checkout do **Funil A** e como bump opcional no **Funil B**.

---

## 4. Cláusulas Obrigatórias de Blindagem Jurídica (CRC / OAB)

Para operar 100% dentro da legalidade sem depender de assinatura contábil/advocatícia na Fase 1:

1. **Disclaimer visível na LP, no rodapé do App e na página 1 de todo Dossiê PDF:**
   > *"O ImóvelBlindado 2027 é uma plataforma educacional e de simulação matemática paramétrica baseada na legislação pública vigente (LC nº 214/2025, LC nº 227/2026, Lei nº 15.270/2025 e IN RFB nº 1.500/2014). Os resultados não constituem parecer jurídico, consultoria tributária individualizada nem substituem a apuração oficial realizada por contador registrado no CRC ou advogado tributarista registrado na OAB. Utilize o Dossiê Executivo gerado como instrumento de apoio na reunião com seu profissional de confiança."*
2. **Termos proibidos em copy e anúncios:** nunca prometer *"economia garantida"*, *"isenção legal garantida"*, *"não precisa de contador"* ou *"elimine seu imposto"*.
3. **Termos recomendados (e que aumentam autoridade):** *"simule seu cenário antes de decidir"*, *"evite abrir Holding ou clicar no Art. 487 no escuro"*, *"leve o dossiê matemático pronto para o seu contador validar em 15 minutos"*.

---

## 5. Escopo dos 2 Releases (Resultado da Revisão Adversarial 1%)

| Dimensão | **Release 1 — Funil Vendendo (Dias 1–10)** | **Release 2 — Escala & Recorrência (Dias 11–18)** |
|---|---|---|
| **Funis Ativos** | **Funil A Web2App DR** (`/quiz` → `/` → Checkout → OTO 1-Click → Downsell → `/app`) | **+ Funil B SaaS Direto** (`/saas` + Calculadora Express 60s + Downsell Ponte Dia 3) |
| **Tráfego & Tracking** | **Meta Ads** + Pixel + **CAPI server-side** + **Turnstile** + MillionSend (E1–E3, E5–E7) | **+ Google Search** + **Google Enhanced Conversions** + E4 (Downsell Ponte) + 4 páginas **GEO** |
| **Pagamentos** | **AbacatePay v2** (Cartão 12x + `cardToken` 1-Click OTO/Downsell + Pix avulso Front/Anual/Semestral) + fluxo estorno 7d | **+ Woovi** (`PIX_RECURRING` / `PAYMENT_ON_APPROVAL` + ViaCEP) para Pix Automático mensal/semestral/anual |
| **Web App & Motor** | `tax-engine` 100% (Gatilho Art. 251 §1º/§2º, CBS/IBS, Carnê-Leão, Holding+Lei 15.270+ITBI, 90d×91d, **Cônjuges 2 modos Art. 263 §3º**, Markup) + **CSV Airbnb** + **Dossiê PDF** + Cron IPCA BCB | **+ CSV Booking.com** + **Aba Art. 487** (3,65% irretratável) + Cron renovação anual/semestral |
| **Conteúdo / R2** | **6 módulos do Guia completos em MDX interativo** + **Kit Bump R$ 47** + **1 Vídeo-Tour HLS no R2** | **+ 5 aulas gravadas extras em HLS no R2** (entregues como atualização automática no app) |

---

## 6. Índice Completo dos 7 Documentos do Blueprint Master

1. **[00-visao-geral-e-decisoes.md](./00-visao-geral-e-decisoes.md)** *(este documento)* — Tese, decisões fechadas, corte Lite × Pro, Releases 1 & 2 e blindagem jurídica.
2. **[01-motor-fiscal-exato.md](./01-motor-fiscal-exato.md)** — Fórmulas matemáticas exatas linha a linha, constantes legais versionadas, regra de copropriedade Art. 263 §3º e 4 casos de teste numéricos fechados (Vitest).
3. **[02-arquitetura-tecnica-cloudflare.md](./02-arquitetura-tecnica-cloudflare.md)** — Arquitetura 100% Cloudflare (`Vite + React + Hono + D1 + R2`), `wrangler.jsonc` auditado, schema SQL/Drizzle com `orders`, Better Auth + MillionSend, contratos exatos AbacatePay v2 + Woovi + Turnstile + Meta CAPI + PDF lazy/Buffer polyfill.
4. **[03-funil-duplo-e-aquisicao.md](./03-funil-duplo-e-aquisicao.md)** — Funil A (Web2App DR) e Funil B (SaaS Direto), fluxos conectados por Release, estrutura do Guia e Order Bump e projeção de unit economics.
5. **[04-copy-completa-e-roadmap-21-dias.md](./04-copy-completa-e-roadmap-21-dias.md)** — Copy integral pronta para uso (Quiz, 2 LPs, Order Bump, OTO, Downsell, 7 e-mails MillionSend) e cronograma em 2 Releases (Dias 1–10 e Dias 11–18).
6. **[05-epicos-milestones-issues.md](./05-epicos-milestones-issues.md)** — Backlog executável pronto para agentes de código: **8 Épicos, 7 Milestones e 30 Issues atômicas** com arquivos, contratos, dependências, critérios de aceite e paralelização.
7. **[06-campanhas-criativos-tracking-web2app.md](./06-campanhas-criativos-tracking-web2app.md)** — Manual operacional completo de Web2App DR: matriz de eventos Pixel + Meta CAPI + Google Enhanced Conversions, estrutura de campanhas/UTMs, roteiros cena a cena dos 5 criativos, regras de kill/scale e fluxo de reembolso 7 dias.
