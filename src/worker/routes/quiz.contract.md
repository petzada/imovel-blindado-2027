# Contrato da API do Quiz — Funil A Web2App DR (`IB-021`)

> **Consumidor:** Agente de UI (`src/web/routes/QuizFlow.tsx`) e checkout Front (`POST /api/checkout/front`).  
> **Implementação:** `src/worker/routes/quiz.ts` (montado em `src/worker/index.ts`).  
> **Autenticação:** Nenhuma (público, sem login). Protegido por rate limit por IP (`createIpRateLimitMiddleware`).

---

## 1. Cookie de Sessão (`ib_quiz`)

- **Nome:** `ib_quiz`
- **Valor:** UUID v4 (`quiz_sessions.id`)
- **Atributos:** `Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000` (30 dias) + `Secure` em HTTPS.
- O navegador envia o cookie automaticamente com `credentials: "include"` (mesma origem).
- No `POST /api/checkout/front`, caso o body não envie `quizSessionId`, o backend faz fallback automático para o cookie `ib_quiz`.

---

## 2. Endpoints

### `POST /api/quiz/session`

Cria (na 1ª chamada) ou atualiza (nas etapas seguintes, mesclando `answers`) a sessão do quiz no D1.

#### Request Body (`application/json`)

```ts
{
  step: 1 | 2 | 3 | 4 | 5 | 6, // obrigatório, inteiro 1..6
  answers: {                    // obrigatório (objeto, pode ser parcial; mesclado com etapas anteriores)
    propertyRange?: "1_2" | "3" | "4_6" | "7_PLUS" | "ALREADY_PJ",
    annualRevenueRange?: "UP_TO_150K" | "150K_TO_260K" | "260K_TO_400K" | "ABOVE_400K",
    rentalProfile?: "SHORT_STAY" | "MIXED" | "LONG_TERM",
    otherIncomeRange?: "NONE" | "UP_TO_7350" | "ABOVE_7350" | "ABOVE_600K_YEAR",
    declarationStatus?: "CARNE_LEAO_MONTHLY" | "ANNUAL_OR_ACCOUNTANT" | "NOT_STRUCTURED",
    name?: string,   // opcional, max 120 chars
    email?: string,  // obrigatório e válido quando step === 6
    phone?: string,  // opcional (WhatsApp), max 30 chars
  },
  utm?: {            // opcional; gravado em first-touch (não sobrescreve se já salvo)
    source?: string,
    medium?: string,
    campaign?: string,
    content?: string,
    term?: string,
  },
  fbp?: string,            // opcional; first-touch (fallback cookie _fbp)
  fbc?: string,            // opcional; first-touch (fallback cookie _fbc)
  gclid?: string,          // opcional; first-touch
  eventSourceUrl?: string, // opcional; URL da página para Meta CAPI (fallback header Referer)
}
```

#### Mapeamento das 6 Perguntas (Doc 04 §1) e Valores Representativos

| Etapa | Campo | Opção (Enum) | Texto da UI (Doc 04 §1) | Valor Numérico Representativo |
|---|---|---|---|---|
| **1** | `propertyRange` | `1_2` | 1 a 2 imóveis | `2` imóveis (PF) |
| **1** | `propertyRange` | `3` | 3 imóveis (na linha do gatilho) | `3` imóveis (PF) |
| **1** | `propertyRange` | `4_6` | 4 a 6 imóveis | `5` imóveis (PF) |
| **1** | `propertyRange` | `7_PLUS` | 7 ou mais imóveis | `8` imóveis (PF) |
| **1** | `propertyRange` | `ALREADY_PJ` | Já opero via PJ / Holding | `4` imóveis (`alreadyUsesPj = true`) |
| **2** | `annualRevenueRange` | `UP_TO_150K` | Até R$ 150 mil/ano | `R$ 120.000/ano` (`R$ 10.000/mês`) |
| **2** | `annualRevenueRange` | `150K_TO_260K` | De R$ 150 mil a R$ 260 mil/ano | `R$ 216.000/ano` (`R$ 18.000/mês`) |
| **2** | `annualRevenueRange` | `260K_TO_400K` | De R$ 260 mil a R$ 400 mil/ano | `R$ 336.000/ano` (`R$ 28.000/mês`) |
| **2** | `annualRevenueRange` | `ABOVE_400K` | Acima de R$ 400 mil/ano | `R$ 540.000/ano` (`R$ 45.000/mês`) |
| **3** | `rentalProfile` | `SHORT_STAY` | 100% Short-Stay / Temporada (até 90 dias) | 100% `SHORT_STAY` (12% estimado como taxa de limpeza) |
| **3** | `rentalProfile` | `MIXED` | Misto (Airbnb + aluguel mensal/comercial) | `ceil(N/2)` `SHORT_STAY` + restante `RESIDENTIAL_LONG` |
| **3** | `rentalProfile` | `LONG_TERM` | Longa duração (> 90 dias) | 100% `RESIDENTIAL_LONG` |
| **4** | `otherIncomeRange` | `NONE` | Não, vivo dos aluguéis | `R$ 0/mês` |
| **4** | `otherIncomeRange` | `UP_TO_7350` | Sim, até R$ 7.350/mês | `R$ 6.000/mês` |
| **4** | `otherIncomeRange` | `ABOVE_7350` | Sim, acima de R$ 7.350/mês (alíquota 27,5%) | `R$ 15.000/mês` |
| **4** | `otherIncomeRange` | `ABOVE_600K_YEAR` | Renda global acima de R$ 600 mil/ano | `R$ 55.000/mês` (`R$ 660.000/ano`) |
| **5** | `declarationStatus` | `CARNE_LEAO_MONTHLY` | Carnê-Leão mensal | Informativo (alerta/highlight) |
| **5** | `declarationStatus` | `ANNUAL_OR_ACCOUNTANT` | Só no IRPF anual / contador cuida | Informativo (alerta/highlight) |
| **5** | `declarationStatus` | `NOT_STRUCTURED` | Ainda não estruturei direito e tenho receio do cruzamento 2027 | Ativa highlight de Carnê-Leão |
| **6** | `name`, `email`, `phone` | Strings | Nome + E-mail (obrigatório) + WhatsApp (opcional) | Conclui o quiz e calcula `preDiagnosis` |

#### Response `200 OK`

```ts
{
  quizSessionId: string,
  step: number,                  // maior etapa alcançada (1..6)
  completed: boolean,            // true após concluir etapa 6 com e-mail válido
  preDiagnosis: PreDiagnosis | null,
  leadEventId: string | null,    // `lead_{quizSessionId}` (Doc 06 §1) para deduplicar Pixel fbq('track', 'Lead', {}, { eventID: leadEventId })
}
```

Estrutura de `PreDiagnosis` (calculada 100% via `@imovelblindado/tax-engine`):

```ts
interface PreDiagnosis {
  ipcaReferenceMonth: string; // ex.: "2026-11"
  ipcaFactor: number;         // ex.: 1.0892
  assumedInputs: {
    propertyCount: number;
    alreadyUsesPj: boolean;
    annualRevenueBrl: number;
    monthlyRevenueBrl: number;
    rentalProfile: "SHORT_STAY" | "MIXED" | "LONG_TERM";
    otherMonthlyIncomeBrl: number;
  };
  pfTrigger: {
    status: "GREEN" | "YELLOW" | "RED";
    isPfTaxpayerIbsCbs: boolean;
    thresholdRevenueAnnual: number;      // ex.: 261408
    surgeThresholdRevenueAnnual: number; // ex.: 313689.6
    socialReducerMonthly: number;        // ex.: 653.52
    revenueRatio: number;
    message: string;
  };
  estimatedIbsCbs: {
    year2027Annual: number;
    year2027Monthly: number;
    year2033Annual: number;
    year2033Monthly: number;
    effectiveRate2027: number; // decimal, ex.: 0.063
    effectiveRate2033: number; // decimal, ex.: 0.165
  };
  recommendation: {
    verdict: "STAY_PF" | "OPEN_HOLDING" | "WAIT_FOR_FUTURE_YEAR";
    headline: string;
    summary: string;
    highlights: string[];
  };
}
```

#### Erros

- `400 { code: "VALIDATION_ERROR", issues: string[] }` — JSON inválido, `step` fora de `1..6`, campo desconhecido ou enum inválido em `answers`, ou `step === 6` sem `email` válido.
- `429 { code: "RATE_LIMITED" }` — limite por IP atingido.

#### Deduplicação Meta Pixel ↔ CAPI (`Lead`)

- A etapa 6 exige as respostas das etapas 1–5 já gravadas na sessão (ou enviadas no mesmo payload); caso contrário retorna `400 VALIDATION_ERROR`.
- Na **primeira** vez que a sessão conclui a etapa 6 com e-mail válido, o Worker grava `leadEventId = lead_{quizSessionId}` (Doc 06 §1) com claim atômico no D1 (`UPDATE ... WHERE json_extract(computed_preview_json,'$.leadEventId') IS NULL`) e só quem vence o claim dispara `Lead` para a Meta CAPI via `executionCtx.waitUntil` — POSTs simultâneos da etapa 6 geram no máximo 1 Lead.
- Reenvios posteriores da etapa 6 na mesma sessão retornam o **mesmo** `leadEventId` e **não** disparam CAPI novamente.
- A UI deve disparar `fbq("track", "Lead", { currency: "BRL", value: 0 }, { eventID: data.leadEventId })` apenas uma vez usando exatamente `data.leadEventId`.

---

### `GET /api/quiz/session`

Recupera o estado atual do quiz a partir do cookie `ib_quiz`.

#### Response `200 OK`

```ts
{
  quizSessionId: string,
  step: number,
  completed: boolean,
  answers: QuizAnswers,
  preDiagnosis: PreDiagnosis | null,
  leadEventId: string | null,
}
```

#### Erros

- `404 { code: "QUIZ_SESSION_NOT_FOUND" }` — cookie `ib_quiz` ausente ou sessão inexistente.
