# 03 — Arquitetura do Funil Duplo Conectado e Estratégia de Aquisição

> **Regra de ouro comercial:** 1 único produto unificado no backend, mas **2 portas de entrada com posicionamento, estética e psicologia de compra distintas** — conectadas de forma matematicamente harmônica (**R$ 97 + R$ 297 = R$ 394 ≈ R$ 397**) para escalar tanto no tráfego frio de Direct Response (Funil A) quanto na demanda ativa de software patrimonial (Funil B).

---

## 1. Diagrama do Ecossistema de Vendas (Funil A + Funil B Conectados)

```mermaid
flowchart TD
    subgraph Traffic["Fontes de Tráfego"]
        T1["Meta Ads (Reels/Carrossel DR)<br/>+ TikTok/Shorts Orgânico"]
        T2["Google Search Fundo de Funil<br/>+ GEO (ChatGPT/Perplexity/Gemini)<br/>+ YouTube SEO"]
    end

    %% FUNIL A - WEB2APP DR
    T1 --> QA["Funil A (/quiz)<br/>Quiz Diagnóstico 6 Perguntas<br/>(Sem login, session_id no D1)"]
    QA --> OA["Página de Oferta Dinâmica (/)<br/>Resultado Parcial + Choque 6,3% → 16%"]
    OA --> CKA["Checkout Transparente AbacatePay<br/>Front R$ 97 (Guia + Web App Lite)<br/>+ Order Bump R$ 47 (Kit Carnê-Leão & 91d)<br/>(Pix R$ 0,80 sem endereço OU Cartão)"]

    CKA -- "Abandonou" --> RECA["Recuperação MillionSend (3 e-mails)<br/>+ Remarketing Meta"]
    CKA -- "Comprou Front" --> OTO["Tela OTO 1-Click (R$ 297/ano)<br/>SaaS Pro Completo (Abate R$ 97 do R$ 397)<br/>Cartão 1-Click Parcelável via cardToken<br/>OU Pix Anual R1 / Pix Automático Woovi (R2)"]

    OTO -- "Aceitou OTO" --> APP_PRO["Auto-Login Imediato (/app)<br/>Plano PRO + Imóveis do Quiz Pré-Carregados<br/>+ Magic Link MillionSend"]
    OTO -- "Recusou OTO" --> DS["Downsell Único<br/>R$ 197/semestre OU R$ 39/mês<br/>(Cartão 1-Click / Pix R1 | Woovi Pix Auto R2)"]
    DS -- "Aceitou" --> APP_PRO
    DS -- "Recusou" --> APP_LITE["Auto-Login Imediato (/app)<br/>Plano LITE Vitalício + Guia MDX/HLS<br/>+ Gatilhos In-App de Upgrade (R$ 297/ano)"]
    APP_LITE -- "Cadeado 2027-2033 / PDF / CSV / Cônjuges" --> APP_PRO

    %% FUNIL B - MICRO-SAAS DIRETO (RELEASE 2)
    T2 --> LPB["Funil B (/saas) [Release 2]<br/>LP Direta Micro-SaaS Sóbria<br/>(Sem cara de infoproduto)"]
    LPB --> CALC["Calculadora Express 60s Embutida<br/>(Captura e-mail/WhatsApp para resultado)"]
    CALC --> CKB["Checkout SaaS Pro Direto<br/>Anual R$ 397/ano (destaque) OU Mensal R$ 49/mês<br/>+ Order Bump Opcional R$ 47<br/>(AbacatePay Cartão 12x / Pix Anual | Woovi Pix Auto)"]
    CKB -- "Comprou" --> APP_PRO
    CKB -- "Não comprou (Dia 2–7)" --> DOWN_B["Sequência MillionSend (Downsell Ponte)<br/>Oferta do Lite Vitalício R$ 97<br/>para monetizar quem travou no R$ 397!"]
    DOWN_B --> CKA
```

> **Sacada de Monetização Cruzada (O "Loop de Resgate"):**
> * Quem entra pelo **Funil A (R$ 97)** e recusa o OTO recebe gatilhos contextuais dentro do próprio App (quando vê a curva 2027–2033 borrada, tenta importar o CSV do Airbnb ou gerar o PDF pro contador) para fazer upgrade in-app.
> * Quem entra pelo **Funil B (R$ 397/ano)** via Calculadora Express, cadastra o e-mail, **mas trava no ticket anual**, recebe no **Dia 3** via MillionSend o convite do **Acesso Lite Vitalício por R$ 97** — transformando leads "perdidos" do SaaS em compradores pagantes que depois sobem pro Pro!

---

## 2. Anatomia de Cada Oferta e Conteúdo Embutido (MDX + Vídeos HLS no R2)

### 2.1 Front-End (R$ 97) — Guia Interativo ImóvelBlindado 2027 + Web App Lite Vitalício
* **Promessa:** Descubra em 10 minutos se o seu Airbnb/aluguel entra no novo imposto de 6,30% em 2027, quanto você perde na taxa de limpeza e se abrir Holding hoje é economia ou armadilha.
* **Estrutura do Guia (Release 1: 6 módulos completos em MDX interativo com tabelas/exemplos + 1 Vídeo-Tour guiado HLS no R2; Release 2: + 5 aulas gravadas extras em HLS no R2 entregues como atualização gratuita):**
  1. **Módulo 1 — O Choque de 1º/01/2027 no Short-Stay:** por que até 90 dias paga **6,30%** (2x mais que aluguel comum) e perde o Redutor Social, e como a rampa vai até **~16,5%** em 2033.
  2. **Módulo 2 — A Matemática dos 2 Gatilhos PF (Art. 251):** a regra dos > 3 imóveis + R$ 240k corrigido pelo IPCA (~R$ 261k), o gatilho escondido dos **+20% no próprio ano** (~R$ 313k) e por que portfólio misto (2 Airbnb + 2 aluguéis comuns) soma tudo no mesmo CPF.
  3. **Módulo 3 — O Duplo Golpe da Taxa de Limpeza e o Carnê-Leão:** o que entra na receita bruta, o que abate de verdade (IPTU, condomínio, taxa Airbnb/adm., contas) e por que lançar diarista avulsa dá malha fina.
  4. **Módulo 4 — Holding Patrimonial Pós-Lei 15.270/2025:** quando abrir PJ economiza R$ 40k/ano e quando ela vira armadilha (ITBI do Tema 796 STF, CBS desde o 1º imóvel, IRRF 10% sobre dividendos > R$ 50k/mês e IRPFM > R$ 600k/ano).
  5. **Módulo 5 — O "Hack Legal dos 91 Dias" e Estratégias de Portfólio:** como usar contratos de média duração (> 90d) para cortar o imposto pela metade + ganhar R$ 653/mês de Redutor Social.
  6. **Módulo 6 — Obrigação Prática em 2027 (Sem Pânico):** o que é o "CNPJ Técnico" da PF, o CIB (Cadastro Imobiliário Brasileiro), a NFS-e no Portal Nacional e o que levar para o seu contador.
* **Web App Lite Vitalício:** cadastro de até **4 imóveis**, cálculo exato 2027 (6,30% vs. 3,15%), gatilho PF, PF × Holding 2027 básico e simulador 90d × 91d (1 imóvel).

### 2.2 Order Bump (R$ 47) — Kit Blindagem Carnê-Leão Airbnb + Cláusulas de Contrato > 90 Dias
* **Por que tem alta taxa de marcação (meta 28%–38%):** resolve a dor imediata de *como executar na prática amanhã* sem cair na malha fina.
* **Entregáveis (MDX + downloads protegidos no R2):**
  1. **Checklist Auditável de Comprovantes do Carnê-Leão (DARF 0190):** tabela verde/amarelo/vermelho (o que pode, zona cinzenta e o que é vedado) + passo a passo ilustrado de preenchimento no e-CAC.
  2. **Guia Visual do Extrato Airbnb/Booking:** onde baixar o CSV certo e como reconciliar diária, taxa de limpeza e taxa de serviço.
  3. **Minuta de Cláusulas Comentadas para Média Duração (> 90 dias):** cláusulas de prazo ininterrupto (> 90d), segregação expressa de IPTU, condomínio e emolumentos (Art. 255 §2º LC 214/2025) para blindar a base de cálculo (com orientação de revisão pelo advogado do locador).

### 2.3 Upsell OTO 1-Click (R$ 297/ano) & Downsell (R$ 197/semestre ou R$ 39/mês) — SaaS Pro Completo
* **Âncora honesta:** Preço público da licença anual = **R$ 397/ano** (ou R$ 49/mês = R$ 588/ano). Como o cliente acabou de pagar R$ 97 no Front, aplicamos o **crédito integral de R$ 100** exclusivamente nesta tela: **R$ 297/ano** (ou 12x no cartão com `passFeesToCustomer` / Pix anual / Pix Automático Woovi).
* **Desbloqueia imediatamente:** imóveis ilimitados, projeção 2027→2033, Holding completa (Lei 15.270 + IRPFM + ITBI/Payback + créditos CBS), Otimizador de Divisão entre Cônjuges, Importador CSV Airbnb/Booking 1-clique, Fechamento Mensal Carnê-Leão (DARF 0190), Calculadora de Markup de Diária, Alertas automáticos de IPCA (BCB) e Dossiê Executivo PDF + Aba Art. 487.

---

## 3. Unit Economics e Metas de Conversão (Realistas para Brasil 2026/2027)

| Métrica | Conservador | Meta Base | Otimista |
|---|---:|---:|---:|
| **CPC Médio (Meta Ads Quiz DR)** | R$ 2,20 | R$ 1,50 | R$ 1,00 |
| **Conclusão do Quiz (6 perguntas)** | 45% | 55% | 65% |
| **Conversão Oferta → Front R$ 97** | 3,5% | 5,5% | 8,0% |
| **CPA do Front (R$ 97)** | ~R$ 139 | ~R$ 50 | ~R$ 19 |
| **Take Rate Order Bump (R$ 47)** | 25% | 33% | 42% |
| **Take Rate OTO 1-Click (R$ 297/ano)** | 12% | 18% | 25% |
| **Take Rate Downsell (R$ 197/sem ou R$ 39/mês)** | 8% | 12% | 15% |
| **Upgrade In-App nos primeiros 30 dias (Lite → Pro)** | 8% | 14% | 20% |
| **Receita Média por Comprador no Dia 0 (AOV)** | **R$ 154,60** | **R$ 183,60** | **R$ 217,30** |
| **LTV 60 dias (incluindo upgrades in-app)** | **R$ 178,40** | **R$ 225,18** | **R$ 276,70** |
| **ROAS no Dia 0 (com CPA base R$ 50–90)** | 1,7x–3,0x | **2,5x–3,6x** | 4,5x+ |

* **Leitura estratégica:** Mesmo se o CPA no Meta Ads subir para **R$ 120–140** (público alta renda de investidores imobiliários!), o **Order Bump + OTO 1-Click + Downsell** paga o tráfego já no **Dia 0** (auto-liquidável / *Self-Liquidating Offer*), deixando os upgrades in-app e as renovações anuais de 2028–2033 como **lucro líquido puro**!

---

## 4. Estratégia de Aquisição (Primeiros 60 Dias)

### Canal 1 — Meta Ads Direto → Funil A (`/quiz`) [Release 1 — 100% da verba nos Dias 10–14; 60% após R2]
* **Segmentação (Advantage+ + interesses/comportamentos de alta renda):**
  * Conjunto 1 (Aberto/Broad qualificado pela Copy): Homens e Mulheres, 28–60 anos, Brasil (foco capitais + cidades turísticas: SP, RJ, Floripa, Balneário Camboriú, Gramado, Curitiba, BH, Salvador, Recife, Fortaleza, Campos do Jordão, Búzios, Porto de Galinhas).
  * Conjunto 2 (Interesses empilhados): Airbnb + Investimento imobiliário + Fundos imobiliários / Renda passiva + Booking.com / Hotelaria / Arquitetura & Interiores.
  * Conjunto 3 (Remarketing quente 7d/30d): quem iniciou o Quiz ou a Calculadora Express e não comprou → criativos de prova de tela do App (mostrando o Caso 1 "3 studios NÃO abrem Holding" e o Simulador 90d × 91d).
* **Regra de Criativos & Tracking:** testar **5 ângulos distintos** na Semana 1 com **Pixel + Meta CAPI server-side deduplicado** (detalhes completos de nomenclatura, roteiros cena a cena, eventos e regras de kill/scale em **[06-campanhas-criativos-tracking-web2app.md](./06-campanhas-criativos-tracking-web2app.md)**).

### Canal 2 — Google Search Fundo de Funil → Funil B (`/saas`) [Release 2 — 30% da verba a partir do Dia 15]
* **Intenção altíssima:** sobe junto com a LP `/saas` e **Google Enhanced Conversions** (com `gclid` persistido no D1). Quem pesquisa hoje no Google quer resolver agora e já tem mentalidade de ferramenta/software.
* **Grupos de Anúncio (correspondência de frase e exata):**
  * *Grupo 1 (Airbnb 2027):* `"imposto airbnb 2027"`, `"reforma tributaria airbnb"`, `"aluguel temporada cbs ibs"`, `"imposto aluguel por temporada 2027"`.
  * *Grupo 2 (Holding × PF):* `"holding patrimonial vale a pena 2027"`, `"simulador pf ou holding aluguel"`, `"imposto sobre aluguel pessoa fisica 2027"`, `"limite 240 mil aluguel reforma tributaria"`.
  * *Grupo 3 (Carnê-Leão Airbnb):* `"carne leao airbnb 2027"`, `"taxa de limpeza airbnb imposto de renda"`, `"deducao carne leao airbnb"`.
* **Palavra-chave negativa obrigatória (economiza 40% de clique lixo):** `vagas`, `emprego`, `alugar casa`, `pousada barata`, `cupom airbnb`, `telefone airbnb`, `cancelar reserva`, `inss`, `mei`, `gratis pdf`.

### Canal 3 — Orgânico Curto + GEO (AI Search Optimization) [10% tempo / 0% verba]
* **Reels / TikTok / YouTube Shorts (3x/semana):** vídeos de 45–60s gravando a **própria tela do Web App** rodando casos reais (*"Olha o que acontece com quem tem 4 studios no Airbnb faturando R$ 28 mil/mês em 2027 vs. 2033"*). CTA para o link do `/quiz` ou `/saas`.
* **GEO (Generative Engine Optimization — já nativo no Hono SSR):**
  * Publicar `/llms.txt` estruturado + 4 páginas-guia estáticas em Hono SSR de altíssima densidade factual (`/reforma-tributaria-airbnb-2027`, `/pf-ou-holding-aluguel-2027`, `/regra-90-dias-locacao-temporada`, `/carne-leao-airbnb-taxa-limpeza`) com tabelas HTML limpas, citações exatas de artigos da LC 214/2025 e Lei 15.270/2025 e `JSON-LD FAQPage`.
  * Quando anfitriões perguntarem no ChatGPT, Perplexity ou Google AI Overview *"quanto vou pagar de imposto no Airbnb em 2027?"*, o ImóvelBlindado entra como fonte citada com link direto para a Calculadora Express!
