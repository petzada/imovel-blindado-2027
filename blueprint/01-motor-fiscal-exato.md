# 01 — Motor Fiscal Exato (`@imovelblindado/tax-engine`)

> **Objetivo:** Especificar com precisão matemática e jurídica cada fórmula que compõe o pacote `packages/tax-engine` (100% TypeScript puro, determinístico, zero dependências externas, compartilhado entre Hono Worker e Vite React), com **casos de teste numéricos fechados** prontos para virar suíte Vitest.

---

## 1. Tabela de Constantes Legais Versionadas (`config/tax-tables.ts`)

Todas as constantes ficam em tabelas versionadas por ano-calendário, permitindo atualização sem alterar a lógica do motor. O **fator IPCA acumulado** é atualizado mensalmente via Cloudflare Cron Trigger na **API SGS do Banco Central (Série 433)**.

### 1.1 Parâmetros da Reforma Tributária do Consumo (LC 214/2025 + LC 227/2026)

| Constante | Valor Base Legal | Referência Dez/2026 (IPCA jan/25–nov/26 ≈ +8,92%, fator `1.0892`) | Base Legal |
|---|---:|---:|---|
| `PF_THRESHOLD_PROPERTIES` | `3` (contribuinte se `> 3`, ou seja, `>= 4`) | `3` imóveis | Art. 251 §1º I |
| `PF_THRESHOLD_REVENUE_BASE` | `R$ 240.000,00` | `~R$ 261.408,00` *(dinâmico via BCB SGS 433)* | Art. 251 §1º I |
| `PF_CURRENT_YEAR_SURGE_MULTIPLIER` | `1.20` (+20% no próprio ano) | `~R$ 313.689,60` *(exige também `> 3` imóveis)* | Art. 251 §2º |
| `SOCIAL_REDUCER_MONTHLY_BASE` | `R$ 600,00` / imóvel residencial / mês | `~R$ 653,52` / imóvel / mês *(dinâmico via BCB)* | Art. 260 |
| `REDUCTION_LONG_TERM_RENTAL` | `0.70` (paga `30%` da alíquota padrão) | Fator `0.30` | Art. 261 |
| `REDUCTION_SHORT_STAY_90D` | `0.40` (paga `60%` da alíquota padrão) | Fator `0.60` (**sem** redutor social) | Art. 253 |
| `ART487_TRANSITION_RATE` | `0.0365` (3,65% sobre receita bruta) | Sem créditos e sem redutor social (irretratável) | Art. 487 |

### 1.2 Cronograma de Alíquotas Nominais e Efetivas (2027 → 2033)

> Em **2027 e 2028**, a alíquota é **legalmente fechada**: CBS `10,40%` + IBS `0,10%` = **`10,50%`** (alíquota de referência da CBS aprovada em `10,5%` com ajuste transitório de `0,1 p.p.` para acomodar o IBS de teste de `0,1%`).  
> Para **2029 a 2033**, o usuário do Plano Pro pode escolher entre 3 cenários de alíquota padrão plena do IVA dual em 2033: **Conservador (`26,5%`)**, **Base (`27,5%` — padrão)** ou **Estressado (`28,5%`)**.

Considerando o **Cenário Base (`27,5%` em 2033 = CBS `10,5%` + IBS `17,0%`)** e a rampa constitucional de substituição do IBS (10% em 2029, 20% em 2030, 30% em 2031, 40% em 2032, 100% em 2033):

| Ano | CBS Padrão | IBS Padrão | Soma Padrão | **Longa Duração (> 90d)** (`× 0,30`) | **Temporada / Airbnb (≤ 90d)** (`× 0,60`) | Redutor Social (Res. > 90d) |
|:---:|---:|---:|---:|---:|---:|---|
| **2027** | 10,40% | 0,10% | **10,50%** | **3,15%** | **6,30%** | ✅ Sim (~R$ 653,52/mês) |
| **2028** | 10,40% | 0,10% | **10,50%** | **3,15%** | **6,30%** | ✅ Sim (corrigido IPCA) |
| **2029** | 10,50% | 1,70% | **12,20%** | **3,66%** | **7,32%** | ✅ Sim (corrigido IPCA) |
| **2030** | 10,50% | 3,40% | **13,90%** | **4,17%** | **8,34%** | ✅ Sim (corrigido IPCA) |
| **2031** | 10,50% | 5,10% | **15,60%** | **4,68%** | **9,36%** | ✅ Sim (corrigido IPCA) |
| **2032** | 10,50% | 6,80% | **17,30%** | **5,19%** | **10,38%** | ✅ Sim (corrigido IPCA) |
| **2033+** | 10,50% | 17,00% | **27,50%** | **8,25%** | **16,50%** | ✅ Sim (corrigido IPCA) |

*(Atenção: o motor calcula 2029–2032 parametrizando `ibsFinalRate = targetStandardRate - cbsRate` e aplicando os degraus `0.10, 0.20, 0.30, 0.40, 1.00`, deixando claro na UI que 2029–2033 são projeções sujeitas à fixação anual pelo Senado Federal).*

### 1.3 Tabela Progressiva Mensal do IRPF 2026/2027 + Redutor da Lei nº 15.270/2025

| Base de Cálculo Mensal (R$) | Alíquota | Parcela a Deduzir (R$) |
|---|---:|---:|
| Até `2.428,80` | `0,0%` | `0,00` |
| `2.428,81` até `2.826,65` | `7,5%` | `182,16` |
| `2.826,66` até `3.751,05` | `15,0%` | `394,16` |
| `3.751,06` até `4.664,68` | `22,5%` | `675,49` |
| Acima de `4.664,68` | `27,5%` | `908,73` |

* **Desconto Simplificado Mensal opcional:** `R$ 607,20` (aplicado apenas se superior às deduções legais da PF quando aplicável).
* **Redutor Mensal da Lei nº 15.270/2025 (Art. 3º-A Lei 9.250/95):**
  * Se `RendimentoTributavelMensal <= 5.000,00`: `Redutor = min(ImpostoTabela, 312,89)` → **zera o imposto**.
  * Se `5.000,00 < RendimentoTributavelMensal <= 7.350,00`: `Redutor = max(0, 978,62 - (0.133145 * RendimentoTributavelMensal))`.
  * Se `RendimentoTributavelMensal > 7.350,00`: `Redutor = 0`.
* **No Ajuste Anual:** isenção efetiva até `R$ 60.000,00`; redutor decrescente de `R$ 60.000,01` a `R$ 88.200,00`; **zero** acima de `R$ 88.200,00`.

### 1.4 Dividendos e Imposto Mínimo (IRPFM — Lei nº 15.270/2025)

* **IRRF sobre Dividendos:** se uma mesma PJ pagar dividendos mensais `> R$ 50.000,00` para uma mesma PF → `IRRF_Dividendos = 0.10 * DividendosDoMes` (sobre o **valor total** do mês, funcionando como antecipação do IRPFM).
* **IRPFM (Imposto Mínimo Anual):**
  * Base: `RendaGlobalAnual` (soma de salários, pró-labore, aluguéis líquidos PF, dividendos recebidos e demais rendas sujeitas ao piso).
  * Se `RendaGlobalAnual <= 600.000,00`: `aliquotaMinima = 0`.
  * Se `600.000,00 < RendaGlobalAnual < 1.200.000,00`: `aliquotaMinima = ((RendaGlobalAnual / 60.000) - 10) / 100`.
  * Se `RendaGlobalAnual >= 1.200.000,00`: `aliquotaMinima = 0.10`.
  * `PisoMinimo = RendaGlobalAnual * aliquotaMinima`.
  * `ComplementoIRPFM = max(0, PisoMinimo - (IRPF_Pago_PF + IRRF_Dividendos_Retido + CreditoRedutorBitributacaoPJ))`.
  * *Nota de segurança:* a Lei 15.270/2025 prevê um redutor caso a soma da carga efetiva da PJ (IRPJ+CSLL) + IRPFM ultrapasse o teto legal combinado (34% para empresas em geral). O motor modela o cenário padrão e o cenário com trava de teto, destacando a memória de cálculo no Dossiê PDF para validação do contador.

---

## 2. Fórmulas Exatas de Cada Módulo de Cálculo

### 2.1 Módulo A — Gatilho de Enquadramento PF (Art. 251 §§ 1º e 2º)

Entradas por CPF:
* `imoveisDistintosAnoAnterior` (`N_prev`) e `receitaBrutaLocacaoAnoAnterior` (`R_prev`) — **incluindo** diárias + taxa de limpeza de Short-Stay + aluguéis residenciais e comerciais, **excluindo** IPTU/condomínio repassados pelo locatário em contrato longo.
* `imoveisDistintosAnoCorrente` (`N_curr`) e `receitaBrutaAcumuladaAnoCorrente` (`R_curr`).
* `ipcaFactor`: produtória dos IPCAs mensais desde jan/2025 via BCB SGS 433.

```ts
const thresholdRevenue = 240_000 * ipcaFactor;
const surgeThresholdRevenue = thresholdRevenue * 1.20;

const triggeredByPreviousYear = N_prev > 3 && R_prev > thresholdRevenue;
const triggeredByCurrentYearSurge = N_curr > 3 && R_curr > surgeThresholdRevenue;

const isPfTaxpayerIbsCbs = triggeredByPreviousYear || triggeredByCurrentYearSurge;
```

**Classificação do Semáforo (Termômetro):**
* 🟢 **Seguro:** `N_curr <= 3` OU (`N_curr > 3` e `R_curr / thresholdRevenue < 0.75`).
* 🟡 **Atenção (Zona de Risco):** `N_curr > 3` e `0.75 <= R_curr / thresholdRevenue <= 1.00` (ou `N_curr === 3` e `R_curr > thresholdRevenue * 0.85` → *"Se você alugar mais 1 imóvel, entra no imposto!"*).
* 🔴 **Enquadrado / Gatilho Disparado:** `isPfTaxpayerIbsCbs === true` (sinaliza se foi pelo ano anterior — obrigatório desde 01/01 — ou pelo estouro de +20% no ano corrente — enquadramento imediato + necessidade de CNPJ Técnico e NFS-e Nacional).

---

### 2.2 Módulo B — Cálculo de CBS + IBS por Imóvel (PF Contribuinte ou PJ/Holding)

Para cada imóvel `i` no mês `m`, no ano `Y`:

1. **Base Bruta Elegível (`B_bruta`):**
   * **Short-Stay (≤ 90 dias):** `diariasBrutas + taxaLimpezaCobradaDoHospede`. **Atenção:** como no Airbnb/Booking o hóspede normalmente paga uma diária fechada ("tudo incluso"), **não há exclusão de IPTU nem condomínio** da base de CBS/IBS no Short-Stay (diferente do Carnê-Leão, onde o anfitrião *pode* deduzir o IPTU e condomínio que paga!). Se a comissão da plataforma for faturada como serviço de intermediação por fornecedor contribuinte no regime regular, gera crédito de CBS separadamente em `creditosCbsIbs`.
   * **Residencial / Comercial (> 90 dias):** `aluguelPactuado` (**exclui** IPTU, condomínio e emolumentos expressamente suportados pelo locatário e discriminados no contrato/cobrança — Art. 255 §2º).
2. **Aplicação do Redutor Social (`RS`):**
   * Se `tipo === 'RESIDENTIAL_LONG'` (`> 90 dias`): `RS = 600 * ipcaFactor * fracaoTributada` (aplicável tanto na **PF contribuinte** quanto na **PJ/Holding**, com rateio proporcional `fracaoTributada` em caso de copropriedade — Art. 263 §3º).
   * Se `tipo === 'SHORT_STAY'` (`<= 90 dias`) ou `tipo === 'COMMERCIAL'`: `RS = 0`.
3. **Base Líquida (`B_liq`):**
   * `B_liq = max(0, (B_bruta * fracaoTributada) - RS)`
4. **Alíquota Efetiva (`aliqEfetiva`):**
   * Se `tipo === 'SHORT_STAY'`: `aliqEfetiva = (cbsRate(Y) + ibsRate(Y)) * 0.60` (6,30% em 2027).
   * Se `tipo === 'RESIDENTIAL_LONG' || tipo === 'COMMERCIAL'`: `aliqEfetiva = (cbsRate(Y) + ibsRate(Y)) * 0.30` (3,15% em 2027).
5. **Débito Bruto de IBS/CBS ("por fora"):**
   * `DebitoIbsCbs = B_liq * aliqEfetiva`
6. **Créditos de IBS/CBS (apenas contribuintes no Regime Regular — classificação realista por tipo de fornecedor):**
   * O motor classifica cada despesa em 3 faixas para **nunca inflar créditos irreais**:
     * **Fornecedor Regime Regular (Lucro Real/Presumido ou Simples Híbrido com NF):** energia elétrica, água, internet, administradora/plataforma PJ regular, empresa de limpeza/reforma regular → gera crédito padrão (~`10,4%` em 2027, subindo com IBS em 2029–2033).
     * **Fornecedor Simples Nacional Puro (DAS):** gera apenas crédito reduzido proporcional à parcela efetiva no DAS (padrão conservador editável: `2,0%`).
     * **Pessoa Física / Diarista avulsa / MEI sem crédito:** **`0%` de crédito**.
   * `CreditoIbsCbs = soma(despesaElegivel_k * aliquotaCreditoFornecedor_k) * fracaoTributada`
7. **IBS/CBS Líquido a Recolher:**
   * `IbsCbsLiquido = max(0, DebitoIbsCbs - CreditoIbsCbs)`

---

### 2.3 Módulo C — Carnê-Leão Mensal PF (IRPF — DARF 0190)

Para cada mês `m`:

1. **Receita Bruta de Aluguéis PF (`R_aluguel_bruta`):** soma de diárias + **taxas de limpeza cobradas do hóspede** + aluguéis de longa duração recebidos de PFs (aluguéis recebidos de locatários PJ sofrem retenção na fonte pela PJ e entram no ajuste anual).
2. **Deduções Permitidas (IN RFB 1.500/2014 art. 31 / RIR 2018):**
   * `D_permitidas = IPTU_pago_locador + Condominio_pago_locador + TaxaAdministracao_e_ComissaoAirbnb + AguaLuzGasInternet_imovel_locado`
   * **Alerta de Malha Fina automático no motor:** se o usuário preencher `faxinaDiarista`, `enxoval` ou `reformaMobilia`, o motor **NÃO deduz** do Carnê-Leão por padrão e exibe alerta vermelho: *"Gastos com diarista avulsa, enxoval e mobília não são aceitos pacificamente pela RFB no Carnê-Leão de aluguéis (risco de malha fina)."*
3. **Base de Cálculo Mensal de Aluguel:**
   * `BaseAluguel = max(0, R_aluguel_bruta - D_permitidas)`
4. **Cálculo Marginal do IRPF (considerando outra renda tributável da PF!):**
   * **Erro fatal que concorrentes cometem:** calcular o IRPF do aluguel isoladamente como se o investidor não tivesse salário/pró-labore! Na declaração anual, as rendas **se somam**!
   * **Nosso cálculo exato:**
     * `IRPF_SemAluguel = calcIrpfMensal(outraRendaTributavel)`
     * `IRPF_ComAluguel = calcIrpfMensal(outraRendaTributavel + BaseAluguel)`
     * `IRPF_Marginal_Do_Aluguel = IRPF_ComAluguel - IRPF_SemAluguel`
     * E também exibimos o **DARF 0190 mensal do Carnê-Leão** isolado (`calcIrpfMensal(BaseAluguel)`) + **Ajuste a Pagar na Declaração Anual** (`(IRPF_Marginal_Do_Aluguel * 12) - (DARF0190 * 12)`), evitando a surpresa brutal em abril!

---

### 2.4 Módulo D — Comparativo PF × Holding Patrimonial (Lucro Presumido)

Para uma Holding/Administradora de Bens Próprios no **Lucro Presumido** (aluguel próprio):

1. **IRPJ + CSLL (sobre Receita Bruta de Locação `R_pj_mensal`):**
   * Base presumida IRPJ = `0.32 * R_pj_mensal` → `IRPJ_Base = 0.15 * BasePresumida = 0.0480 * R_pj_mensal` (`4,80%`).
   * Adicional de IRPJ (10% sobre base presumida acima de R$ 20.000/mês, i.e., faturamento `> R$ 62.500/mês`):
     `IRPJ_Adicional = 0.10 * max(0, (0.32 * R_pj_mensal) - 20_000)` (equivalente a `3,20%` sobre o faturamento que exceder `R$ 62.500/mês`).
   * Base presumida CSLL = `0.32 * R_pj_mensal` → `CSLL = 0.09 * BasePresumida = 0.0288 * R_pj_mensal` (`2,88%`).
   * Total IRPJ+CSLL = `7,68%` (até R$ 62,5k/mês) até `10,88%` na parcela excedente.
2. **CBS + IBS da Holding:**
   * A PJ é **sempre contribuinte desde o 1º imóvel** (não existe isenção de 3 imóveis / R$ 240k!).
   * Usa exatamente o **Módulo B** (incluindo Redutor Social para residencial > 90d, alíquota 6,30% sem redutor para temporada ≤ 90d, e abatendo créditos de CBS sobre despesas com NF — inclusive limpeza contratada via empresa com NF e comissão Airbnb!).
3. **Custos Operacionais e de Transição da Holding:**
   * `CustoContabilidadeAnual` (padrão editável: `R$ 600/mês = R$ 7.200/ano`, ou faixa R$ 400–1.500/mês).
   * `CustoAberturaECertificado` (padrão editável: `R$ 3.500` único).
   * **ITBI + Cartório na Integralização dos Imóveis** (Tema 796 STF / Art. 156 §2º I CF): em empresas cuja atividade preponderante é locação imobiliária, **não há imunidade de ITBI**! Padrão editável: `ITBI_Rate` (padrão `3%` sobre valor venal/mercado integralizado) + `RegistroCartorio` (~`1%`).
   * **Payback da Holding (em anos):**
     $$\text{Payback (anos)} = \frac{\text{CustoAbertura} + \text{ITBI} + \text{Cartório}}{\max(0.01,\ \text{CustoTotalAnual\_PF} - \text{CustoTotalAnual\_PJ})}$$
4. **Camada Lei 15.270/2025 na Distribuição de Lucros da Holding:**
   * `LucroDistribuivelMensal = R_pj_mensal - IRPJ - CSLL - IbsCbsLiquido - DespesasOperacionaisPJ - ContabilidadeMensal`
   * Se o sócio sacar `> R$ 50.000/mês` da mesma PJ: `IRRF_Dividendos = 0.10 * ValorSacadoNoMes`.
   * Soma `outraRendaAnual + DividendosAnuais` para testar o **IRPFM (> R$ 600k/ano)**.
5. **Veredito Automático:**
   * Mostra claramente: **(a) Economia/Perda Anual em 2027**, **(b) Economia/Perda Acumulada 2027–2033**, **(c) Payback do ITBI + Abertura em meses/anos** e **(d) Alerta se Holding só compensa a partir de determinado ano (ex.: 2029 ou 2033)**.

---

### 2.5 Módulo E — Simulador "Hack dos 91 Dias", Divisão entre Cônjuges, Markup de Diária e Art. 487

1. **Simulador 90d × 91d (Média Duração):**
   * Permite mover qualquer imóvel da carteira de `SHORT_STAY (<=90d)` para `RESIDENTIAL_LONG (>90d)`, ajustando opcionalmente um fator de desconto de receita bruta (ex.: aluguel mensal de 91+ dias costuma render 15%–25% menos bruto que diárias curtas, mas com menor vacância, zero faxina constante e **metade do imposto + R$ 653 de redutor social**!).
   * Retorna o **Ponto de Indiferença**: *"Você pode cobrar até X% menos no aluguel de 91+ dias e ainda colocar o MESMO dinheiro líquido no bolso!"*
2. **Otimizador de Divisão entre Cônjuges (Pro — Auditado na LC 214/2025 Art. 263 §3º + Decreto 12.955/2026):**
   * Como a Receita avalia os limites **por CPF isolado**, o motor modela explicitamente **dois modos jurídicos reais** (evitando o erro grave de tratar bem comum como bem individual!):
     * **Modo A — Copropriedade / Comunhão de Bens (Fração Ideal `50% / 50%`):**
       * Regra legal: cada imóvel em condomínio (*pro indiviso*) **conta como 1 imóvel distinto para CADA cônjuge** (4 imóveis em comunhão = 4 imóveis no CPF A **e** 4 imóveis no CPF B).
       * Ganho real calculado: a receita bruta divide **50% / 50%** entre os dois CPFs — elevando o teto efetivo combinado do casal para até **`~R$ 522.816/ano`** (`2 × R$ 261.408`) antes que qualquer CPF estoure o limite financeiro! Além disso, reduz o IRPF marginal aproveitando a faixa de isenção até R$ 5k/mês ou faixas menores do cônjuge com menor renda.
       * **Regra da Tributação Parcial (Art. 263 §3º):** se apenas um dos cônjuges já atingiu os gatilhos (ex.: por possuir outros imóveis particulares que o fazem passar de 3 imóveis e R$ 261,4k), a CBS/IBS incide **somente sobre a fração ideal do cônjuge contribuinte** (ex.: 50%), com o **Redutor Social proporcionalmente rateado** (`50% × R$ 653,52 = R$ 326,76` se residencial > 90d), mantendo a outra metade 100% isenta!
     * **Modo B — Titularidade Individual / Bens Particulares / Usufruto Exclusivo (`100% CPF A` ou `100% CPF B`):**
       * Apenas para imóveis cujo domínio/usufruto pertence exclusivamente a um CPF (separação total, bens anteriores ao casamento, doação/herança exclusiva ou instituição formal de usufruto).
       * O motor testa combinações de alocação buscando manter **≤ 3 imóveis em cada CPF** (ex.: 6 imóveis → 3 no CPF A + 3 no CPF B = **0% CBS/IBS** mesmo com receita alta!).
   * *Alerta jurídico obrigatório exibido em tela e no Dossiê PDF:* *"A simples redistribuição no IRPF não altera a titularidade real nem a contagem de imóveis em comunhão parcial/universal. Valide escritura, regime de bens e eventual usufruto/doação (ITCMD) com seu advogado."*
3. **Calculadora de Markup de Diária (Pro):**
   * Se o anfitrião tinha lucro líquido `L` em 2026 sem CBS/IBS e agora paga alíquota efetiva `t` (ex.: `6,30%` em 2027 ou `16,50%` em 2033) + taxa da plataforma `p` (ex.: `15%`), qual o **reajuste percentual exato na diária** para manter o mesmo lucro líquido?
   $$\text{NovaDiaria} = \frac{\text{DiariaAtual} \times (1 - p)}{1 - p - t_{\text{efetivo}}}$$
   *(Considerando o imposto "por fora" ou repassado no preço total pago pelo hóspede, ajustado pelo IR marginal!).*
4. **Aba Avançada — Art. 487 (3,65% Irretratável vs. Regime Regular):**
   * Para contratos de prazo determinado firmados antes de 16/01/2025 (com registro até 31/12/2025 no comercial): calcula o **VPL (Valor Presente / Soma Acumulada)** do imposto até a data de vencimento do contrato nos dois regimes:
     * **Art. 487:** `3,65%` fixo sobre o bruto todo ano (sem créditos e sem redutor social).
     * **Regime Regular:** `3,15%` (2027–2028) → `3,66%` (2029) → `4,17%` (2030) → `4,68%` (2031) → `5,19%` (2032) → `8,25%` (2033+) **com** redutor social (se residencial) e créditos.
   * Gera alerta vermelho instantâneo se o contrato vence até **2028/2029**: *"NÃO clique em 3,65% na sua 1ª NFS-e — você pagará mais caro de forma irretratável!"*

---

## 3. Casos de Teste Numéricos Fechados (Oráculo de Testes Vitest)

> Todos os valores abaixo usam IPCA acumulado de referência `1.0892` (teto PF = `R$ 261.408,00`, gatilho +20% = `R$ 313.689,60`, redutor social = `R$ 653,52/mês`), alíquota 2027 = `10,50%` (CBS 10,4% + IBS 0,1%) e alíquota 2033 Base = `27,50%`.

### Caso de Teste 1 — "Anfitrião Abaixo do Gatilho Que Quase Cai na Armadilha da Holding"
* **Perfil:** 3 studios no Airbnb, receita bruta total = `R$ 27.000/mês` (`R$ 324.000/ano`, incluindo R$ 3.000/mês de taxa de limpeza). Despesas dedutíveis no Carnê-Leão = `R$ 7.500/mês` (condomínio + IPTU + taxa Airbnb + contas). Outra renda tributável da PF = `R$ 0`. Valor de mercado dos 3 studios = `R$ 1.200.000`.
* **Gatilho PF:** `3 imóveis` (não é `> 3`) → **ISENTO de CBS/IBS** mesmo faturando R$ 324k/ano!
* **PF em 2027:**
  * CBS/IBS = **`R$ 0,00`**.
  * Base Carnê-Leão = `27.000 - 7.500 = R$ 19.500/mês` → IRPF = `19.500 * 0.275 - 908,73 = R$ 4.453,77/mês` (`R$ 53.445,24/ano`).
* **Holding Lucro Presumido em 2027 (se abrisse no susto):**
  * IRPJ+CSLL (`7,68%` sobre R$ 27k) = `R$ 2.073,60/mês`.
  * CBS/IBS Temporada (`6,30%` sobre R$ 27k, sem redutor social, supondo R$ 250/mês de crédito CBS) = `1.701 - 250 = R$ 1.451,00/mês`.
  * Contabilidade = `R$ 600/mês`.
  * Total recorrente PJ 2027 = `R$ 4.124,60/mês` (`R$ 49.495,20/ano`) — economia aparente de apenas **R$ 3.950/ano** em 2027!
  * **Custo de integralização (ITBI 3% + cartório 1% sobre R$ 1,2M + abertura):** `~R$ 51.500`!
  * **E em 2033 (Airbnb a 16,50% na PJ vs. 0% na PF com 3 imóveis!):** CBS/IBS na PJ sobe para `R$ 4.455/mês` → PJ passa a pagar **`R$ 7.128/mês`**, ficando **R$ 2.675/mês MAIS CARA** que a PF!
* **Veredito esperado do motor:** 🔴 **NÃO ABRA HOLDING!** Payback negativo em 2033; manter 3 imóveis na PF economiza mais de R$ 100k no horizonte 2027–2033 (e manter alerta rígido caso compre um 4º imóvel!).

### Caso de Teste 2 — "Anfitrião Profissional que Estoura o Gatilho (5 imóveis Airbnb)"
* **Perfil:** 5 imóveis no Airbnb, receita bruta total = `R$ 35.000/mês` (`R$ 420.000/ano`). Deduções Carnê-Leão = `R$ 9.000/mês`. Outra renda tributável PF (salário/consultoria) = `R$ 15.000/mês` (já na alíquota marginal de `27,5%`!). Créditos CBS elegíveis (comissão Airbnb + empresa limpeza PJ + manutenção c/ NF) = `R$ 400/mês`.
* **Gatilho PF:** `5 > 3` E `R$ 420.000 > R$ 261.408` → **CONTRIBUINTE PF** (obrigado a CNPJ Técnico + NFS-e Nacional em 01/01/2027!).
* **PF em 2027:**
  * IRPF marginal sobre aluguel (`27,5%` sobre base de R$ 26.000) = `R$ 7.150,00/mês`.
  * CBS/IBS Temporada (`6,30%` × R$ 35.000 − R$ 400 créditos) = `R$ 1.805,00/mês`.
  * **Total PF 2027:** `R$ 8.955,00/mês` (`R$ 107.460/ano` → carga efetiva de `25,6%` sobre bruto).
  * **Total PF 2033 (16,50%):** CBS/IBS salta para `~R$ 5.100/mês` → **Total PF 2033 ≈ `R$ 12.250/mês`** (`35%` sobre bruto!).
* **Holding Lucro Presumido em 2027:**
  * IRPJ+CSLL (`7,68%` × R$ 35.000) = `R$ 2.688,00/mês`.
  * CBS/IBS Temporada = `R$ 1.805,00/mês` (igual à PF!).
  * Contabilidade = `R$ 600,00/mês`.
  * Distribuição mensal (`~R$ 21k/mês < R$ 50k/mês`) → `IRRF Dividendos = R$ 0`. Renda global anual (`180k + ~252k = 432k < 600k`) → `IRPFM = R$ 0`.
  * **Total PJ 2027:** `R$ 5.093,00/mês` (`R$ 61.116/ano`).
  * **Economia Anual PJ vs. PF:** **`R$ 46.344/ano`** (paga um ITBI de R$ 60k em apenas **~15 meses**!).
* **Comparativo adicional (Hack dos 91 dias na PJ ou PF):** se converter 2 imóveis (`R$ 14.000/mês`) para média duração (> 90d), o imposto de consumo cai de `6,30%` para `3,15%` **+** ganha `2 × R$ 653,52 = R$ 1.307,04` de Redutor Social (economia adicional imediata na CBS/IBS e brutal em 2033!).

### Caso de Teste 3 — "Armadilha do Art. 487 (3,65% Irretratável)"
* **Contrato Residencial** de `R$ 5.000/mês` firmado em 10/10/2024 com término em 10/10/2028 (22 meses em 2027–2028):
  * **Opção Art. 487 (3,65% bruto, sem redutor social):** `5.000 × 0.0365 = R$ 182,50/mês` (`R$ 4.015,00` total).
  * **Regime Regular (3,15% após redutor social de R$ 653,52):** `(5.000 - 653,52) × 0.0315 = R$ 136,91/mês` (`R$ 3.012,11` total).
  * **Veredito esperado:** 🔴 **NÃO OPTAR pelo Art. 487!** Perda garantida de `R$ 1.002,89` (33% mais caro!) sem poder voltar atrás.
* **Contrato Comercial** de `R$ 20.000/mês` firmado em 01/06/2024, registrado em cartório em 2025, com término em 31/12/2035 (9 anos):
  * Em 2027–2028 paga `R$ 100/mês` a mais (`3,65%` vs `3,15%`), mas de **2030 a 2035** economiza de `0,52%` até `4,60%` ao mês (em 2033–2035 economiza **`R$ 920/mês`** → economia acumulada líquida > **`R$ 35.000`**!).
  * **Veredito esperado:** 🟢 **AVALIAR ADESÃO ao Art. 487** (se os créditos de reforma/manutenção forem baixos).

### Caso de Teste 4 — "Casal em Copropriedade 50%/50% (Art. 263 §3º) vs. Titularidade Individual"
* **Cenário 4A — 4 imóveis no Airbnb em Comunhão Parcial (50%/50%) faturando `R$ 360.000/ano` no total:**
  * Contagem por CPF: CPF A tem `4 imóveis` (fração ideal conta!) e CPF B tem `4 imóveis`.
  * Receita por CPF: CPF A = `R$ 180.000/ano` (`<= R$ 261.408`); CPF B = `R$ 180.000/ano` (`<= R$ 261.408`).
  * **Veredito esperado:** 🟢 **AMBOS ISENTOS de CBS/IBS** (porque embora tenham 4 imóveis cada, nenhum CPF ultrapassou R$ 261.408!). Se declarassem 100% no CPF A (`R$ 360k > R$ 261,4k`), o CPF A pagaria **`R$ 22.680/ano`** de CBS/IBS em 2027 (e **`R$ 59.400/ano`** em 2033) à toa!
* **Cenário 4B — Tributação Parcial (Art. 263 §3º):** Imóvel residencial (> 90d) de `R$ 4.000/mês` em copropriedade 50%/50%, onde **apenas o CPF A** já é contribuinte regular (por possuir outros 4 imóveis particulares acima do teto) e o **CPF B** não é contribuinte:
  * Fração tributável do CPF A: `50% × 4.000 = R$ 2.000,00/mês`.
  * Redutor Social proporcional do CPF A: `50% × 653,52 = R$ 326,76/mês`.
  * Base Líquida CPF A: `2.000,00 - 326,76 = R$ 1.673,24/mês` → CBS/IBS 2027 (`3,15%`) = **`R$ 52,71/mês`**.
  * Fração do CPF B (`R$ 2.000,00/mês`): **`R$ 0,00`** de CBS/IBS.
