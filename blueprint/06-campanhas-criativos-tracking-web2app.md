# 06 — Manual Operacional: Web2App DR, Campanhas, Criativos, Tracking e Reembolso

> **Objetivo:** Fechar 100% da engrenagem de aquisição, mensuração e operação comercial conectada diretamente à nossa stack Cloudflare (`Hono + D1 + AbacatePay + Woovi + MillionSend`), separada em **Release 1 (Meta Ads → Funil A `/quiz`)** e **Release 2 (+ Google Search → Funil B `/saas`)**.

---

## 1. Matriz de Eventos e Deduplicação Web2App DR (Pixel + CAPI + Google EC)

### 1.1 Regras Inegociáveis de Atribuição
1. **Captura no 1º Hit (Hono SSR `/` `/quiz` `/saas`):** ao aterrissar, um mini-script captura `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `fbclid` (converte em `_fbc = fb.1.{timestamp}.{fbclid}`), `_fbp` e `gclid`, armazenando em cookie first-party (90 dias) e enviando para `quiz_sessions` no D1.
2. **Deduplicação Obrigatória (`event_id`):** todo evento disparado no browser (Meta Pixel `fbq('track', ..., {}, { eventID })`) usa **exatamente o mesmo `event_id` UUID** enviado pelo Worker Hono à **Meta Conversions API (CAPI)** (`orders.tracking_event_id` para `Purchase`). Sem isso, o Meta conta vendas em dobro e destrói o algoritmo.
3. **Hashing SHA-256 Server-Side:** `em` (lowercase + trim), `ph` (apenas dígitos com `55` na frente), `fn` (primeiro nome lowercase sem acento) e `country = 'br'` são hasheados no Worker antes de chamar `graph.facebook.com`.
4. **CAPI Assíncrona:** sempre executada dentro de `c.executionCtx.waitUntil(...)` para **nunca** adicionar latência no checkout.

### 1.2 Mapa Completo de Eventos por Etapa

| Etapa do Funil | Release | Evento Meta (Pixel + CAPI) | Evento Google Ads (R2) | Valor (`BRL`) | Chave de Deduplicação (`event_id`) |
|---|:---:|---|---|---:|---|
| Abre LP `/` ou `/quiz` | R1 | `PageView` + `ViewContent` | `page_view` | — | `vc_{quizSessionId}` |
| Conclui Quiz (etapa 6: informa e-mail) | R1 | `Lead` | — | `R$ 0` (ou valor proxy) | `lead_{quizSessionId}` |
| Abre Checkout Front R$ 97 | R1 | `InitiateCheckout` | — | `97.00` (ou `144.00` c/ Bump) | `ic_{quizSessionId}` |
| **Pagamento Front Confirmado** (Cartão ou Webhook Pix) | R1 | **`Purchase`** *(Otimização Principal)* | `Purchase_Front` | `97.00` ou `144.00` | `order.tracking_event_id` |
| **Pagamento OTO / Downsell Confirmado** | R1 | **`Purchase`** *(evento separado, `content_ids: ['pro_annual']`)* | `Purchase_Pro` | `297.00` / `197.00` / `39.00` | `otoOrder.tracking_event_id` |
| Conclui Calc. Express 60s (`/saas`) | R2 | `Lead` (`content_name: 'express_calc'`) | `Lead_Express` (EC) | — | `lead_exp_{quizSessionId}` |
| **Pagamento Funil B (`/saas`) Confirmado** | R2 | **`Purchase`** | **`Purchase_Pro`** (EC + `gclid`) | `397.00` / `444.00` / `49.00` | `order.tracking_event_id` |

> **Por que disparar `Purchase` separado para Front e para OTO (com `event_id` distintos)?**  
> Porque o Meta Ads soma os dois valores na coluna **ROAS / Valor de Conversão** usando o mesmo comprador, treinando o algoritmo (quando migrar para otimização de **Valor / Value Optimization**) a buscar anfitriões com **mais imóveis** que compram o Front **E** o OTO de R$ 297/ano!

---

## 2. Estrutura de Campanhas e Taxonomia UTM

### 2.1 Padrão Único de UTMs (gravado em `quiz_sessions` e `orders`)
```text
?utm_source={{site_source_name}}&utm_medium=paid_social&utm_campaign={{campaign.name}}&utm_content={{ad.name}}&utm_term={{adset.name}}
```
*No Google Search (R2):*
```text
?utm_source=google&utm_medium=cpc&utm_campaign={campaignid}&utm_content={creative}&utm_term={keyword}
```

### 2.2 Arquitetura Meta Ads — Release 1 (Dia 10 em diante)

| Campanha | Objetivo / Otimização | Orçamento Inicial | Conjuntos de Anúncios (`Ad Sets`) | Destino |
|---|---|---|---|---|
| `IB27_R1_CONV_QUIZ_TOF` | Vendas → **`Purchase`** (CAPI + Pixel) | **R$ 100–120/dia** (CBO ou ABO R$ 50/conjunto) | **AS01_BROAD_BR_28-60_CAPITAIS_TURISMO** (28–60 anos, sem interesse, capitais + top 15 destinos Airbnb BR)<br>**AS02_INT_AIRBNB_IMOVEIS_28-60** (interesses: Airbnb, Booking, Investimento Imobiliário, Fundos Imobiliários, Renda Passiva) | `https://dominio.com.br/quiz` |
| `IB27_R1_CONV_RMK_BOF` | Vendas → **`Purchase`** | **R$ 25–30/dia** (liga no Dia 12 quando houver >100 visitantes/leads) | **AS01_RMK_QUIZ_CHECKOUT_14D** (Visitou `/quiz` ou `/` ou `Lead` nos últimos 14 dias, **excluindo `Purchase` 180d**) | `https://dominio.com.br/` (direto na Oferta com Prova de Tela!) |

### 2.3 Arquitetura Google Search — Release 2 (Dia 15 em diante)

* **Campanha:** `IB27_R2_SEARCH_FUNDO_SAAS` | Estratégia inicial: **Maximizar Cliques** (com limite CPC máx. R$ 3,50 nos primeiros 7 dias → migrar para **Maximizar Conversões** após 15–20 conversões) | Verba inicial: **R$ 50–80/dia** | Destino: `https://dominio.com.br/saas`.
* **3 Grupos de Anúncios (Correspondência de Frase `"..."` e Exata `[...]`):**
  1. **`GA01_AIRBNB_2027`:** `"imposto airbnb 2027"`, `"reforma tributaria airbnb"`, `"aluguel temporada cbs ibs"`, `"imposto aluguel por temporada 2027"`, `"regra 90 dias airbnb reforma"`.
  2. **`GA02_HOLDING_VS_PF`:** `"holding patrimonial vale a pena 2027"`, `"simulador pf ou holding aluguel"`, `"imposto sobre aluguel pessoa fisica 2027"`, `"limite 240 mil aluguel reforma tributaria"`, `"imposto aluguel 4 imoveis 2027"`.
  3. **`GA03_CARNE_LEAO_AIRBNB`:** `"carne leao airbnb 2027"`, `"taxa de limpeza airbnb imposto de renda"`, `"como declarar airbnb pessoa fisica 2027"`, `"deducao carne leao aluguel temporada"`.
* **Lista Negativa Padrão (aplicada em nível de campanha no Dia 1):**
  `vagas`, `emprego`, `trabalho`, `alugar casa`, `alugar apartamento`, `pousada`, `hotel barato`, `cupom`, `telefone`, `suporte airbnb`, `cancelar reserva`, `inss`, `mei`, `gratis`, `pdf download`, `planilha gratis`, `concurso`, `faculdade`, `curso gratis`.

---

## 3. Roteiros Cena a Cena — 5 Criativos Meta Ads (Release 1)

> **Formato vencedor para Direct Response Patrimonial em 2026/2027:** Reels 9:16 (35–48s), câmera limpa ou gravação de tela do próprio Web App em destaque + legenda dinâmica amarela/branca de alto contraste (90% assistem sem som nos primeiros 3s!).

### Criativo `AD01_LIMPEZA_63` — O Duplo Golpe da Taxa de Limpeza *(Ângulo #1 — Melhor Hook)*
* **0–3s (Hook / Overlay gigante: `TAXA DE LIMPEZA NO AIRBNB = ARMADILHA 2027`):**  
  *Fala:* "Se você aluga imóvel no Airbnb na Pessoa Física, a **taxa de limpeza** que o hóspede paga pode te jogar no novo imposto de 2027 — e o pior: você não pode abater a faxina."
* **3–18s (Tensão + Prova Legal na tela):**  
  *Tela:* Mostra gráfico simples: Diária + Taxa de Limpeza somam para estourar o limite da PF (4+ imóveis e ~R$ 261 mil/ano) e entram no Carnê-Leão, enquanto pagamento à diarista avulsa gera alerta vermelho de malha fina.  
  *Fala:* "Pela LC 214, locação até 90 dias virou regra de hotelaria: começa pagando **6,30%** já em janeiro de 2027 — o dobro do aluguel comum — e vai até **16,5%** sem direito ao Redutor Social."
* **18–33s (Demo real do Quiz/App no celular):**  
  *Tela:* Mostra o celular respondendo 3 telas do `/quiz` e exibindo o Semáforo + comparativo.  
  *Fala:* "A gente montou um diagnóstico interativo de 45 segundos que cruza seus imóveis com as regras exatas da Reforma de 2027 e da nova tabela do IRPF."
* **33–40s (CTA):**  
  *Fala:* "Toque em **Saiba Mais** aqui embaixo e descubra em menos de 1 minuto se o seu CPF vai cair no novo imposto."

### Criativo `AD02_HACK_91DIAS` — 1 Dia de Diferença Corta o Imposto pela Metade
* **0–3s (Hook / Overlay: `90 DIAS = 16,5% | 91 DIAS = 8,25%`):**  
  *Fala:* "Um único dia de diferença no contrato do seu imóvel de temporada corta o novo imposto da Reforma Tributária pela **metade**."
* **3–18s (Explicação visual Art. 253 vs. Art. 261):**  
  *Tela:* Duas colunas lado a lado: `≤ 90 dias (Airbnb curto)` = 6,30% em 2027 → 16,5% em 2033, Redutor Social R$ 0; `91+ dias (Média Duração)` = 3,15% em 2027 → 8,25% em 2033 + **~R$ 653/mês de Redutor Social** por imóvel!
* **18–32s (Demo do Simulador 90d × 91d):**  
  *Tela:* Arrastando o slider no ImóvelBlindado de "Airbnb curto" para "91+ dias" e mostrando o *Ponto de Indiferença* ("Você pode cobrar até X% menos e ficar com o MESMO lucro líquido").
* **32–38s (CTA):**  
  *Fala:* "Toque em **Saiba Mais**, faça o diagnóstico rápido e teste essa conta nos seus imóveis."

### Criativo `AD03_HOLDING_ARMADILHA` — Não Abra Holding no Susto *(Quebra de Objeção Alta Renda)*
* **0–3s (Hook / Overlay: `3 IMÓVEIS NO AIRBNB: HOLDING FAZ PERDER R$ 100 MIL`):**  
  *Fala:* "Tem 2 ou 3 imóveis no Airbnb e algum vídeo te assustou dizendo pra abrir Holding antes de 2027? **Para tudo e olha essa conta.**"
* **3–20s (Caso de Teste 1 real na tela do App):**  
  *Tela:* Mostra o simulador rodando **3 studios faturando R$ 27 mil/mês**: na PF até 3 imóveis paga **R$ 0 de CBS/IBS**; na Holding paga CBS/IBS **desde o 1º imóvel** (6,3% → 16,5%) + ITBI de integralização (Tema 796 STF) + risco da nova **Lei 15.270** (10% sobre dividendos > R$ 50k/mês).
* **20–34s (Contraste honesto):**  
  *Fala:* "Já pra quem tem 5 imóveis, a Holding pode economizar R$ 46 mil/ano! Não existe fórmula mágica — existe conta exata."
* **34–40s (CTA):**  
  *Fala:* "Toque em **Saiba Mais** e rode o diagnóstico de 45 segundos antes de gastar um real com ITBI e abertura de CNPJ."

### Criativo `AD04_PORTFOLIO_MISTO` — O Gatilho Silencioso dos 4 Imóveis + Copropriedade
* **0–3s (Hook / Overlay: `2 AIRBNBS + 2 ALUGUÉIS = GATILHO DISPARADO`):**  
  *Fala:* "Você tem 2 imóveis no Airbnb e 2 alugados no mensal? Pra Receita Federal em 2027, isso soma **4 imóveis** no seu CPF."
* **3–18s (Explicação Art. 251 + Art. 263 §3º):**  
  *Tela:* Destaca os dois gatilhos (> 3 imóveis + ~R$ 261k/ano pelo IPCA; e o estouro de +20% no próprio ano = ~R$ 313k) e a diferença para casais em comunhão 50/50 (onde o teto efetivo combinado pode chegar a ~R$ 522k antes de pagar CBS/IBS!).
* **18–32s (Demo do Semáforo):**  
  *Tela:* Tela do Web App mostrando semáforo trocando de 🔴 para 🟢 ao dividir 50/50 no regime de copropriedade.
* **32–38s (CTA):**  
  *Fala:* "Clique em **Saiba Mais** e verifique se o seu portfólio entra no radar da Receita em 2027."

### Criativo `AD05_PROVA_TELA_CSV` — Carrossel / Vídeo de Tela (Ideal para Remarketing + Broad)
* **0–3s (Hook / Overlay: `EXTRAÍ O CSV DO AIRBNB E EM 30 SEGUNDOS...`):**  
  *Fala:* "Olha o que acontece quando você sobe o extrato CSV do Airbnb aqui dentro — sem precisar de planilha de Excel."
* **3–28s (Screencast real acelerado 1.2x):**  
  1. Arrasta o CSV do Airbnb → 2. App separa automaticamente estadias ≤ 90d vs. > 90d e soma taxa de limpeza → 3. Atualiza Termômetro contra o IPCA do Banco Central → 4. Gera o **Resumo do Carnê-Leão (DARF 0190)** + **Dossiê PDF de 4 páginas** pronto pro contador.
* **28–36s (CTA):**  
  *Fala:* "Quer rodar essa análise nos seus imóveis hoje? Toque em **Saiba Mais** agora."

---

## 4. Regras Objetivas de Decisão (Kill / Optimize / Scale — Tráfego Pago)

Avaliar somente após cada criativo gastar **~1,5× o valor do Front (≈ R$ 145)** ou atingir **1.500 impressões**:

| Métrica | Zona Vermelha (Ação Corretiva) | Meta Saudável | Ação de Escala |
|---|---|---|---|
| **Hook Rate** *(ThruPlay 3s / Impressões)* | `< 22%` → trocar primeiros 3 segundos e overlay | `28% – 40%` | Criar 2 variações de hook do vencedor |
| **CTR de Link (Meta)** | `< 1,0%` → gancho ou promessa fracos | `1,5% – 2,8%` | Manter e duplicar pro conjunto vencedor |
| **Conclusão do Quiz (6 etapas)** | `< 40%` → reduzir fricção ou mover e-mail pra tela final | `50% – 65%` | Testar copy da tela de resultado |
| **Conversão Oferta → Front R$ 97** | `< 2,5%` → revisar headline, prova de tela e checkout Pix/Cartão | `4,5% – 8,0%` | — |
| **Order Bump Take Rate (R$ 47)** | `< 20%` → reforçar dor da malha fina da faxina na caixa do bump | `28% – 40%` | — |
| **OTO Take Rate (R$ 297/ano)** | `< 10%` → reforçar visual borrado da curva 2027→2033 na tela OTO | `15% – 25%` | — |
| **ROAS no Dia 0 (Front + Bump + OTO + DS)** | `< 1,3×` após R$ 300 gastos no anúncio → **PAUSAR anúncio** | `≥ 2,0×` | Subir orçamento em **+20% a cada 48h** (ou duplicar campanha vencedora em CBO) |

---

## 5. SOP Operacional & Técnico — Reembolso (Garantia 7 Dias) e Anti-Chargeback

1. **Canal claro no rodapé do App e nos e-mails MillionSend:** `suporte@dominio.com.br` com SLA de resposta em até **24h úteis** (responder rápido elimina 90% dos chargebacks na AbacatePay!).
2. **Regra de Reembolso Parcial × Total (implementada em `IB-012`):**
   * Cliente pede reembolso **apenas do OTO (R$ 297)** e quer manter o Lite (R$ 97): chama `POST /api/admin/refunds` com `orderId = otoOrderId` → estorna R$ 297 na AbacatePay, seta `subscriptions.auto_renew = 0`, rebaixa `entitlements.tier` de `'PRO'` para `'LITE'` (mantendo `has_bump_kit` se comprou Bump).
   * Cliente pede reembolso **total (Front + Bump + OTO)** dentro de 7 dias: estorna todos os `orders` elegíveis do usuário, seta `entitlements.tier = 'FREE'`, `has_bump_kit = 0`, `pro_expires_at = null`, `auto_renew = 0`, invalida sessões ativas e envia comprovante por e-mail via MillionSend.
3. **Prevenção de Chargeback no Cartão:**
   * Nome na fatura (*soft descriptor* na AbacatePay): claro e reconhecível (`IMOVELBLINDADO`), evitando que o cônjuge/titular conteste por não reconhecer a cobrança.
   * E-mail de confirmação imediato (E1 via MillionSend) sempre informando valor pago, método, parcela e link direto de suporte/cancelamento.
   * No modelo de renovação anual/semestral via `cardToken` (`CARD_TOKEN_CRON`), o **aviso prévio obrigatório 7 dias antes** com botão de cancelamento em 1 clique evita praticamente 100% das contestações de renovação indesejada.
