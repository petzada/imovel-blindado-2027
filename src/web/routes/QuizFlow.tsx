import { useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  BookOpen,
  Briefcase,
  Building,
  Building2,
  Calendar,
  Check,
  ChevronRight,
  Clock,
  Coins,
  Home,
  Info,
  Lock,
  Receipt,
  Repeat,
  ShieldCheck,
  TrendingUp,
  User,
  Wallet,
} from "lucide-react"
import { formatBRL, formatMonth, formatPercent } from "@/lib/format"
import { api, ApiError } from "@/lib/api/client"
import {
  attribution,
  questions,
  quizPayload,
  startPixel,
  type Answers,
  type Diagnosis,
  type QuizQuestionIcon,
} from "@/lib/quiz"

type ScreenId =
  | "q1"
  | "q2"
  | "pause1"
  | "q3"
  | "q4"
  | "pause2"
  | "q5"
  | "analyze"
  | "r1"
  | "r2"
  | "r3"

const FLOW_ORDER: ScreenId[] = [
  "q1",
  "q2",
  "pause1",
  "q3",
  "q4",
  "pause2",
  "q5",
  "analyze",
  "r1",
  "r2",
  "r3",
]

const QUESTION_SCREEN_INDEX: Record<string, number> = {
  q1: 0,
  q2: 1,
  q3: 2,
  q4: 3,
  q5: 4,
}

const MODULES = [
  "Temporada e reforma de 2027",
  "Os dois limites da pessoa física",
  "Limpeza e Carnê-Leão",
  "Holding, ITBI e dividendos",
  "Comparação de prazos residenciais",
  "Documentos para a contabilidade",
] as const

type QuizApiResponse = {
  quizSessionId: string
  step: number
  completed: boolean
  preDiagnosis: Diagnosis | null
  leadEventId: string | null
}

function readAttribution() {
  const url = new URL(location.href)
  let cookies = ""
  try {
    cookies = document.cookie
  } catch {
    /* Cookies bloqueados */
  }
  return attribution(url, cookies)
}

export function captureVisit() {
  const tracking = readAttribution()
  const entries = [
    ["ib_utm", JSON.stringify(tracking.utm)],
    ["_fbc", tracking.fbc],
    ["ib_gclid", tracking.gclid],
  ]
  if (!tracking.fbp) {
    entries.push([
      "_fbp",
      "fb.1." + Date.now() + "." + Math.floor(Math.random() * 2147483647),
    ])
  }
  for (const [key, value] of entries) {
    if (!value || value === "{}") continue
    try {
      document.cookie =
        key +
        "=" +
        encodeURIComponent(value) +
        "; Max-Age=7776000; Path=/; SameSite=Lax" +
        (location.protocol === "https:" ? "; Secure" : "")
    } catch {
      /* O POST ainda recebe os parâmetros da URL. */
    }
  }
  startPixel()
}

function OptionIcon({ name }: { name?: QuizQuestionIcon }) {
  const props = { className: "size-5 shrink-0", "aria-hidden": true as const }
  switch (name) {
    case "house":
      return <Home {...props} />
    case "block":
      return <Building {...props} />
    case "city":
      return <Building2 {...props} />
    case "bars":
      return <BarChart3 {...props} />
    case "case":
      return <Briefcase {...props} />
    case "coin":
      return <Coins {...props} />
    case "wallet":
      return <Wallet {...props} />
    case "trend":
      return <TrendingUp {...props} />
    case "time":
      return <Clock {...props} />
    case "calendar":
      return <Calendar {...props} />
    case "mix":
      return <Repeat {...props} />
    case "receipt":
      return <Receipt {...props} />
    case "user":
      return <User {...props} />
    default:
      return <Info {...props} />
  }
}

function BrandMark() {
  return (
    <Link
      to="/"
      className="inline-flex items-center gap-2 text-[19px] font-medium tracking-[-0.04em] text-[#0F5132]"
    >
      <svg className="h-8 w-7 shrink-0" viewBox="0 0 36 40" fill="none" aria-hidden="true">
        <path d="M18 2 33 8v11q0 11-15 19Q3 30 3 19V8Z" fill="currentColor" />
        <path
          d="m9 19 9-8 9 8M12 17v9h12v-9M18 25v-6"
          stroke="#fff"
          strokeWidth="2"
          strokeLinejoin="round"
        />
      </svg>
      <span>
        Imóvel<strong className="font-bold text-[#0F5132]">Blindado</strong>
      </span>
      <span className="border-l border-[#bcc9bf] pl-2 text-[13px] font-semibold tracking-[0.02em] text-[#53635e]">
        2027
      </span>
    </Link>
  )
}

function Tag({ children }: { children: string }) {
  return (
    <div className="flex items-center gap-2.5 text-[11px] font-bold tracking-[0.13em] text-[#0D6B53] uppercase">
      <span className="h-0.5 w-6 bg-current" aria-hidden="true" />
      <span>{children}</span>
    </div>
  )
}

function PhaseBar({ screen }: { screen: ScreenId }) {
  const fills: [number, number, number] =
    screen === "q1"
      ? [50, 0, 0]
      : screen === "q2"
        ? [100, 0, 0]
        : screen === "pause1"
          ? [100, 25, 0]
          : screen === "q3"
            ? [100, 50, 0]
            : screen === "q4"
              ? [100, 75, 0]
              : screen === "pause2"
                ? [100, 90, 0]
                : screen === "q5"
                  ? [100, 100, 15]
                  : [100, 100, 65]

  const labels = ["Seu portfólio", "Sua tributação", "Seu diagnóstico"]
  return (
    <div className="mb-2 grid grid-cols-3 gap-2.5" aria-label="Progresso do diagnóstico">
      {labels.map((label, i) => (
        <div
          key={label}
          className={`grid gap-1.5 text-xs font-semibold ${
            fills[i]! > 0 ? "text-[#0F5132]" : "text-[#62706b]"
          }`}
        >
          <span className="h-[5px] overflow-hidden rounded-full bg-[#dfe6e0]">
            <span
              className="block h-full rounded-full bg-[#0D6B53] transition-all duration-300"
              style={{ width: `${fills[i]}%` }}
            />
          </span>
          <span className="truncate">{label}</span>
        </div>
      ))}
    </div>
  )
}

function RatesComparison() {
  return (
    <div className="grid grid-cols-2 gap-3.5 sm:gap-6">
      <div className="grid gap-1">
        <span className="text-xs text-[#53635e] sm:text-sm">Até 90 dias</span>
        <b className="text-2xl font-semibold tracking-[-0.04em] text-[#935218] sm:text-4xl">
          6,30%
        </b>
        <span className="mt-1 block h-[5px] overflow-hidden rounded bg-[#edf0ec]">
          <span className="block h-full w-full rounded bg-[#bc7842]" />
        </span>
      </div>
      <div className="grid gap-1 border-l border-[#dce3dd] pl-3.5 sm:pl-6">
        <span className="text-xs text-[#53635e] sm:text-sm">91 dias ou mais</span>
        <b className="text-2xl font-semibold tracking-[-0.04em] text-[#0D6B53] sm:text-4xl">
          3,15%
        </b>
        <span className="mt-1 block h-[5px] overflow-hidden rounded bg-[#edf0ec]">
          <span className="block h-full w-1/2 rounded bg-[#0D6B53]" />
        </span>
      </div>
    </div>
  )
}

function summarizeAnswers(answers: Answers, data: Diagnosis) {
  const pj = data.assumedInputs.alreadyUsesPj
  const propertyLabel = pj
    ? "Pessoa jurídica"
    : answers.propertyRange === "1_2"
      ? "1 a 2 imóveis"
      : answers.propertyRange === "3"
        ? "3 imóveis"
        : answers.propertyRange === "4_6"
          ? "4 a 6 imóveis"
          : answers.propertyRange === "7_PLUS"
            ? "7+ imóveis"
            : `${data.assumedInputs.propertyCount} imóveis`
  const termLabel =
    answers.rentalProfile === "LONG_TERM"
      ? "91 dias ou mais"
      : answers.rentalProfile === "MIXED"
        ? "prazos mistos"
        : "até 90 dias"
  const revLabel = formatBRL(data.assumedInputs.annualRevenueBrl) + "/ano"
  const focus = pj
    ? "Revisar o regime da empresa e os créditos de IBS/CBS"
    : data.pfTrigger.status === "RED"
      ? "Estimar a incidência de IBS e CBS e comparar PF × Holding"
      : data.pfTrigger.status === "YELLOW"
        ? "Conferir a receita bruta de 2026 contra o teto atualizado pelo IPCA"
        : "Monitorar os dois limites da pessoa física ao longo de 2027"
  return {
    propertyLabel,
    termLabel,
    summary: `${propertyLabel} · ${termLabel} · ${revLabel}`,
    focus,
  }
}

export function DiagnosisStage({
  stage,
  data,
  answers,
  onNext,
}: {
  stage: "r1" | "r2" | "r3"
  data: Diagnosis
  answers: Answers
  onNext?: () => void
}) {
  const [simLong, setSimLong] = useState(answers.rentalProfile === "LONG_TERM")
  const info = summarizeAnswers(answers, data)
  const pj = data.assumedInputs.alreadyUsesPj
  const { pfTrigger, estimatedIbsCbs, pfVsHolding } = data
  const { pfTotalAnnual, holdingTotalAnnual, annualSavingsWithHolding: diff } =
    pfVsHolding.year2027

  const savingsLine =
    diff === 0
      ? "Os custos totais estimados empatam em 2027."
      : diff > 0
        ? `A Holding custa cerca de ${formatBRL(Math.abs(diff))} a menos em 2027 (antes de avaliar o payback do ITBI).`
        : `A pessoa física custa cerca de ${formatBRL(Math.abs(diff))} a menos em 2027.`

  const lamp = pj
    ? { tone: "#985617", dot: 1, label: "Regra própria para PJ", title: "A empresa segue outra regra." }
    : pfTrigger.status === "RED"
      ? { tone: "#a13e2d", dot: 2, label: "Enquadramento estimado em 2027", title: "Você supera os dois limites simulados." }
      : pfTrigger.status === "YELLOW"
        ? { tone: "#985617", dot: 1, label: "Atenção aos limites", title: "Sua carteira está perto do gatilho." }
        : { tone: "#0d6b53", dot: 0, label: "Abaixo do gatilho", title: "Você fica fora pela regra simulada." }

  const rentalProfile = answers.rentalProfile ?? data.assumedInputs.rentalProfile ?? "SHORT_STAY"
  const rate2027 =
    estimatedIbsCbs.effectiveRate2027 !== undefined
      ? formatPercent(estimatedIbsCbs.effectiveRate2027)
      : rentalProfile === "LONG_TERM"
        ? "3,15%"
        : rentalProfile === "MIXED"
          ? "6,30% / 3,15%"
          : "6,30%"
  const rate2033 =
    estimatedIbsCbs.effectiveRate2033 !== undefined
      ? formatPercent(estimatedIbsCbs.effectiveRate2033)
      : rentalProfile === "LONG_TERM"
        ? "8,25%"
        : rentalProfile === "MIXED"
          ? "16,50% / 8,25%"
          : "16,50%"

  const maxAnnual = Math.max(estimatedIbsCbs.year2033Annual, estimatedIbsCbs.year2027Annual, 1)
  const bar2027Pct =
    estimatedIbsCbs.year2027Annual > 0
      ? Math.max(12, Math.round((estimatedIbsCbs.year2027Annual / maxAnnual) * 100))
      : rentalProfile === "LONG_TERM"
        ? 38
        : 38
  const bar2033Pct = estimatedIbsCbs.year2033Annual > 0 ? 100 : 100

  if (stage === "r1") {
    return (
      <div className="grid gap-7">
        <Tag>Seu diagnóstico · 1 de 3</Tag>
        <div className="grid items-start gap-6 lg:grid-cols-2 lg:gap-12">
          <div className="grid gap-4">
            <div className="flex items-center gap-2.5 text-sm font-semibold" style={{ color: lamp.tone }}>
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-[#dce3dd] bg-white px-2.5 py-1.5"
                aria-hidden="true"
              >
                {[0, 1, 2].map((idx) => (
                  <span
                    key={idx}
                    className="size-2.5 rounded-full"
                    style={{
                      background: lamp.dot === idx ? lamp.tone : "#d9dfdc",
                    }}
                  />
                ))}
              </span>
              <span>{lamp.label}</span>
            </div>
            <h1
              tabIndex={-1}
              className="font-[family-name:var(--font-serif)] text-3xl leading-[1.08] font-normal tracking-[-0.035em] text-[#111827] outline-none sm:text-5xl"
            >
              {lamp.title}
            </h1>
            <p className="text-[#53635e]">{pfTrigger.message}</p>
            <p className="text-[#53635e]">
              {data.recommendation.headline} — {data.recommendation.summary}
            </p>
            <p className="text-xs text-[#53635e]">
              Cenário representativo: {info.summary} · Teto IPCA ({formatMonth(data.ipcaReferenceMonth)}):{" "}
              <strong className="text-[#111827]">{formatBRL(pfTrigger.thresholdRevenueAnnual)}</strong>.
            </p>
          </div>

          <div className="grid gap-3">
            <figure className="grid gap-4 rounded-[18px] border border-[#dce3dd] bg-white p-5 sm:p-6">
              <figcaption className="grid gap-1">
                <h2 className="text-[17px] font-semibold text-[#111827]">
                  IBS + CBS estimados na sua faixa
                </h2>
                <span className="text-xs text-[#53635e]">
                  {pj ? "Pessoa jurídica (regime regular)" : `Residencial · ${info.termLabel}`} · alíquotas {rate2027} → {rate2033}
                </span>
              </figcaption>

              <div className="grid gap-2">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="text-[#53635e]">2027 ({rate2027})</span>
                  <strong className="text-xl font-semibold text-[#111827]">
                    {formatBRL(estimatedIbsCbs.year2027Annual)}/ano
                  </strong>
                </div>
                <div className="h-3.5 overflow-hidden rounded bg-[#edf1ee]">
                  <div
                    className="h-full rounded"
                    style={{
                      width: `${estimatedIbsCbs.year2027Annual === 0 ? 8 : bar2027Pct}%`,
                      background: rentalProfile === "LONG_TERM" ? "#0D6B53" : "#b76b37",
                    }}
                  />
                </div>
              </div>

              <div className="grid gap-2">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="text-[#53635e]">Projeção 2033 ({rate2033})</span>
                  <strong className="text-xl font-semibold text-[#111827]">
                    {formatBRL(estimatedIbsCbs.year2033Annual)}/ano
                  </strong>
                </div>
                <div className="h-3.5 overflow-hidden rounded bg-[#edf1ee]">
                  <div
                    className="h-full rounded"
                    style={{
                      width: `${estimatedIbsCbs.year2033Annual === 0 ? 8 : bar2033Pct}%`,
                      background: rentalProfile === "LONG_TERM" ? "#0D6B53" : "#b76b37",
                    }}
                  />
                </div>
              </div>

              <p className="text-xs text-[#53635e]">
                {!pj && !pfTrigger.isPfTaxpayerIbsCbs
                  ? "Na faixa atual você está abaixo do gatilho PF de IBS/CBS, mas o Imposto de Renda (Carnê-Leão) continua valendo normalmente."
                  : "Valores anuais estimados para a faixa informada, sujeitos às despesas reais e créditos de cada imóvel."}
              </p>
            </figure>

            <details className="border-t border-[#dce3dd] text-sm">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between py-2.5 font-semibold text-[#111827]">
                <span>Ver premissas e projeção completa (2027–2033)</span>
                <span className="text-xl font-normal text-[#0D6B53]" aria-hidden="true">+</span>
              </summary>
              <div className="grid gap-3 pb-4 text-xs text-[#53635e]">
                <p>
                  Pela LC 214/2025 (art. 251), a PF entra no IBS/CBS com mais de 3 imóveis e receita
                  acima de {formatBRL(pfTrigger.thresholdRevenueAnnual)} no ano anterior (ou estouro de
                  +20% no próprio ano com 4+ imóveis).
                </p>
                <div className="overflow-x-auto rounded-xl border border-[#dce3dd] bg-white">
                  <table className="w-full whitespace-nowrap text-right text-xs tabular-nums">
                    <thead>
                      <tr className="border-b border-[#dce3dd] text-[#53635e]">
                        <th className="p-2 text-left">Ano</th>
                        <th className="p-2">CBS + IBS</th>
                        <th className="p-2">Total PF</th>
                        <th className="p-2">Total Holding</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pfVsHolding.yearlyProjection.map((row) => (
                        <tr key={row.year} className="border-t border-[#edf1ee]">
                          <th className="p-2 text-left font-semibold text-[#111827]" scope="row">
                            {row.year}
                          </th>
                          <td className="p-2">
                            {formatBRL(pj ? row.holdingIbsCbsAnnual : row.pfIbsCbsAnnual)}
                          </td>
                          <td className="p-2">{formatBRL(row.pfTotalAnnual)}</td>
                          <td className="p-2">{formatBRL(row.holdingTotalAnnual)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </details>
          </div>
        </div>

        <div className="mx-auto w-full max-w-[420px]">
          <button
            type="button"
            onClick={onNext}
            className="flex min-h-14 w-full items-center justify-center gap-3 rounded-[11px] bg-[#0F5132] px-5 py-4 text-base font-semibold text-white transition hover:bg-[#0D6B53]"
          >
            Ver meus pontos de atenção
            <ArrowRight className="size-5" aria-hidden="true" />
          </button>
        </div>
      </div>
    )
  }

  if (stage === "r2") {
    const cleanCard = pj
      ? {
          body: "Na empresa não existe Carnê-Leão da PF. Separe a taxa de limpeza recebida e verifique se a empresa de limpeza contratada emite nota fiscal para aproveitar créditos de CBS.",
          action: "Conferir escrituração e notas fiscais.",
        }
      : {
          body: "A taxa de limpeza paga pelo hóspede entra na receita bruta do gatilho PF e do Carnê-Leão. Já a faxina paga a diarista avulsa não consta como dedução pacífica no Carnê-Leão de aluguéis.",
          action:
            answers.declarationStatus === "CARNE_LEAO_MONTHLY"
              ? "Concilie os extratos mês a mês."
              : answers.declarationStatus === "ANNUAL_OR_ACCOUNTANT"
                ? "Leve o extrato detalhado ao contador."
                : "Comece organizando o último extrato.",
        }

    const termCard =
      rentalProfile === "LONG_TERM"
        ? {
            body: "Seus contratos de 91 dias ou mais usam 3,15% em 2027 e contam com o redutor social residencial. Evite misturar estadias curtas sem separar o cálculo.",
            action: "Verifique o redutor residencial em cada contrato.",
          }
        : rentalProfile === "MIXED"
          ? {
              body: "Na carteira mista, estadias de até 90 dias pagam o dobro (6,30% → 16,50%, sem redutor social), enquanto contratos de 91+ dias ficam em 3,15% com redutor social.",
              action: "Calcule cada prazo separadamente antes de renovar.",
            }
          : {
              body: "Estadias de até 90 dias seguem regra de hotelaria (6,30% em 2027 → ~16,50% em 2033) e perdem o redutor social. Acima de 90 dias, a alíquota cai pela metade.",
              action: "Compare ocupação e diária entre 90 e 91 dias.",
            }

    const holdingCard = {
      body: `Para sua faixa em 2027: PF estimada em ${formatBRL(pfTotalAnnual)}/ano vs. Holding em ${formatBRL(holdingTotalAnnual)}/ano. ${savingsLine} Avalie também ITBI na integralização e as travas da Lei 15.270/2025.`,
      action: "Valide o payback de abertura e ITBI antes de decidir.",
    }

    const cards = [
      { icon: "receipt" as const, bronze: true, title: "Limpeza e Carnê-Leão", ...cleanCard },
      { icon: "calendar" as const, bronze: false, title: "90 ou 91 dias", ...termCard },
      { icon: "case" as const, bronze: false, title: "Pessoa física × holding", ...holdingCard },
    ]

    return (
      <div className="grid gap-7">
        <div className="grid max-w-[760px] gap-3">
          <Tag>Seu diagnóstico · 2 de 3</Tag>
          <h1
            tabIndex={-1}
            className="font-[family-name:var(--font-serif)] text-3xl leading-[1.08] font-normal tracking-[-0.035em] text-[#111827] outline-none sm:text-5xl"
          >
            Onde sua margem <em className="text-[#0D6B53]">pode diminuir?</em>
          </h1>
          <p className="text-[#53635e]">
            Três pontos práticos para revisar antes de 2027 · {info.propertyLabel.toLowerCase()} · {info.termLabel}
          </p>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          {cards.map((card, i) => (
            <article
              key={card.title}
              className="grid content-start gap-3.5 rounded-[18px] border border-[#dce3dd] bg-white p-5 sm:p-6"
            >
              <div className="flex items-center justify-between">
                <span
                  className={`inline-flex size-11 items-center justify-center rounded-xl ${
                    card.bronze
                      ? "bg-[#fff3e3] text-[#935218]"
                      : "bg-[#e7f2eb] text-[#0D6B53]"
                  }`}
                >
                  <OptionIcon name={card.icon} />
                </span>
                <span className="font-[family-name:var(--font-serif)] text-2xl italic text-[#6f8378]">
                  0{i + 1}
                </span>
              </div>
              <h2 className="text-[17px] font-semibold text-[#111827]">{card.title}</h2>
              <p className="text-[15px] leading-relaxed text-[#53635e]">{card.body}</p>
              <span className="text-[13px] font-semibold text-[#0D6B53]">{card.action}</span>
            </article>
          ))}
        </div>

        <div className="mx-auto w-full max-w-[420px]">
          <button
            type="button"
            onClick={onNext}
            className="flex min-h-14 w-full items-center justify-center gap-3 rounded-[11px] bg-[#0F5132] px-5 py-4 text-base font-semibold text-white transition hover:bg-[#0D6B53]"
          >
            Montar meu plano de blindagem
            <ArrowRight className="size-5" aria-hidden="true" />
          </button>
        </div>
      </div>
    )
  }

  // R3 — Plano personalizado + Mini-simulador 90d vs 91d + Oferta Lite R$ 97
  const reducerMonthly = pfTrigger.socialReducerMonthly ?? 653.52
  const sampleRent = 5000
  const sampleTaxShort = sampleRent * 0.063
  const sampleTaxLong = Math.max(0, sampleRent - reducerMonthly) * 0.0315
  const sampleDiff = sampleTaxShort - sampleTaxLong
  const startModule = pj ? 4 : rentalProfile === "MIXED" ? 5 : answers.declarationStatus === "NOT_STRUCTURED" ? 3 : 2
  const overFour = answers.propertyRange === "4_6" || answers.propertyRange === "7_PLUS"

  return (
    <div className="grid gap-7">
      <div className="grid max-w-[760px] gap-3">
        <Tag>Seu diagnóstico · 3 de 3</Tag>
        <h1
          tabIndex={-1}
          className="font-[family-name:var(--font-serif)] text-3xl leading-[1.08] font-normal tracking-[-0.035em] text-[#111827] outline-none sm:text-5xl"
        >
          Seu plano para <em className="text-[#0D6B53]">2027.</em>
        </h1>
        <p className="text-[#53635e]">{info.summary}</p>
      </div>

      <div className="grid items-start gap-7 lg:grid-cols-2 lg:gap-12">
        <div className="grid gap-6">
          <div className="grid gap-4">
            <h2 className="font-[family-name:var(--font-serif)] text-2xl font-normal tracking-[-0.03em] text-[#111827] sm:text-3xl">
              Por onde começar
            </h2>
            <ul className="grid gap-3 text-[15px] text-[#111827]">
              {[
                `${info.focus}.`,
                rentalProfile === "MIXED"
                  ? "Separar no cálculo os contratos de até 90 dias e os de 91+ dias."
                  : rentalProfile === "LONG_TERM"
                    ? "Confirmar o redutor social residencial em cada contrato."
                    : "Simular se migrar 1 unidade para 91+ dias melhora sua margem líquida.",
                savingsLine,
              ].map((item) => (
                <li key={item} className="flex items-start gap-2.5">
                  <Check className="mt-0.5 size-5 shrink-0 text-[#0D6B53]" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <div className="rounded-xl bg-[#e7f2eb] px-4 py-3.5 text-sm font-medium text-[#0F5132]">
              Comece pelo módulo {startModule} · {MODULES[startModule - 1]}
            </div>
          </div>

          {/* Mini-simulador funcional 90 vs 91 dias */}
          <div className="overflow-hidden rounded-[18px] border border-[#dce3dd] bg-white shadow-[0_8px_30px_rgb(24_47_37/0.06)]">
            <div className="flex items-center justify-between bg-[#123e32] px-5 py-3.5 text-[13px] text-white">
              <span className="inline-flex items-center gap-2 font-semibold">
                <Building className="size-4" aria-hidden="true" />
                ImóvelBlindado Lite
              </span>
              <span className="text-[#d5e6de]">Prévia interativa · 2027</span>
            </div>
            <div className="grid gap-4 p-5">
              <h3 className="text-[17px] font-semibold text-[#111827]">
                Teste o prazo de um imóvel
              </h3>
              <div className="grid grid-cols-2 gap-1 rounded-[10px] bg-[#edf1ee] p-1">
                <button
                  type="button"
                  aria-pressed={!simLong}
                  onClick={() => setSimLong(false)}
                  className={`min-h-10 rounded-lg text-sm font-semibold transition ${
                    !simLong
                      ? "bg-white text-[#0F5132] shadow-sm"
                      : "text-[#53635e] hover:text-[#111827]"
                  }`}
                >
                  90 dias
                </button>
                <button
                  type="button"
                  aria-pressed={simLong}
                  onClick={() => setSimLong(true)}
                  className={`min-h-10 rounded-lg text-sm font-semibold transition ${
                    simLong
                      ? "bg-white text-[#0F5132] shadow-sm"
                      : "text-[#53635e] hover:text-[#111827]"
                  }`}
                >
                  91 dias
                </button>
              </div>
              <div className="flex items-center justify-between text-xs text-[#53635e] sm:text-sm">
                <span>Aluguel mensal de exemplo</span>
                <strong className="text-[#111827]">{formatBRL(sampleRent)}</strong>
              </div>
              <div className="flex items-center justify-between text-xs text-[#53635e] sm:text-sm">
                <span>Redutor social ({formatMonth(data.ipcaReferenceMonth)})</span>
                <strong className="text-[#111827]">{formatBRL(simLong ? reducerMonthly : 0)}</strong>
              </div>
              <hr className="border-[#dce3dd]" />
              <div className="grid gap-1.5">
                <span className="text-xs text-[#53635e]">IBS + CBS estimados no regime regular</span>
                <b className="text-3xl font-semibold tracking-[-0.035em] text-[#0F5132]">
                  {formatBRL(simLong ? sampleTaxLong : sampleTaxShort)}/mês
                </b>
                <div className="h-[5px] overflow-hidden rounded-full bg-[#dfe6e0]">
                  <div
                    className="h-full rounded-full bg-[#0D6B53] transition-all duration-300"
                    style={{ width: simLong ? `${Math.round((sampleTaxLong / sampleTaxShort) * 100)}%` : "100%" }}
                  />
                </div>
                <span className="text-xs text-[#53635e]">
                  {simLong
                    ? `${formatBRL(sampleRent - reducerMonthly)} × 3,15% · sem créditos`
                    : `${formatBRL(sampleRent)} × 6,30% · sem créditos`}
                </span>
              </div>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-[#53635e]">
            Nesse exemplo, a diferença de prazo altera a estimativa mensal em{" "}
            <strong className="text-[#111827]">{formatBRL(sampleDiff)}</strong> (comparação ilustrativa com o mesmo aluguel, sem considerar vacância, créditos ou custos).
          </p>
        </div>

        <div className="grid gap-5">
          <div className="grid gap-4 rounded-[18px] border border-[#dce3dd] bg-white p-5 shadow-[0_8px_30px_rgb(24_47_37/0.06)] sm:p-6">
            <div className="flex items-center gap-3">
              <span className="inline-flex size-11 items-center justify-center rounded-xl bg-[#e7f2eb] text-[#0D6B53]">
                <BookOpen className="size-5" aria-hidden="true" />
              </span>
              <h2 className="text-lg font-semibold text-[#111827]">
                Guia interativo + Web App Lite
              </h2>
            </div>
            <p className="text-[15px] text-[#53635e]">
              Coloque seus valores reais para até 4 imóveis, compare PF e holding em 2027 e teste o prazo de uma unidade.
            </p>
            {overFour && (
              <div className="rounded-xl bg-[#fff3e3] px-4 py-3 text-sm text-[#784119]">
                Como sua carteira tem mais de 4 imóveis, o Lite cobre até 4 unidades; no painel você poderá ampliar para carteira ilimitada no Pro quando quiser.
              </div>
            )}
            <details className="border-t border-[#dce3dd] text-sm">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between py-2 font-semibold text-[#111827]">
                <span>Ver os 6 módulos do guia</span>
                <span className="text-xl font-normal text-[#0D6B53]" aria-hidden="true">+</span>
              </summary>
              <ol className="list-decimal space-y-1.5 pb-3 pl-5 text-sm text-[#53635e]">
                {MODULES.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ol>
            </details>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <span className="font-[family-name:var(--font-serif)] text-5xl leading-none tracking-[-0.05em] text-[#0F5132]">
                R$ 97
              </span>
              <span className="text-xs leading-snug text-[#53635e]">
                Pagamento único
                <br />
                Acesso vitalício ao Lite
              </span>
            </div>

            <Link
              to="/checkout"
              state={{
                diagnosis: pfTrigger.message,
                savings: savingsLine,
                summary: info.summary,
                focus: info.focus,
              }}
              className="flex min-h-14 w-full items-center justify-center gap-3 rounded-[11px] bg-[#0F5132] px-5 py-4 text-base font-semibold text-white transition hover:bg-[#0D6B53]"
            >
              Ir para o checkout
              <ArrowRight className="size-5" aria-hidden="true" />
            </Link>
            <p className="flex items-center justify-center gap-1.5 text-center text-xs text-[#53635e]">
              <ShieldCheck className="size-4 text-[#0D6B53]" aria-hidden="true" />
              Garantia de 7 dias · acesso imediato no navegador
            </p>
          </div>

          <div className="grid">
            <h3 className="mb-2 text-base font-semibold text-[#111827]">Dúvidas frequentes</h3>
            {[
              [
                "O que está incluído no Lite?",
                "Os 6 módulos interativos e as simulações de 2027 para até 4 imóveis. Monitoramento mensal, importação CSV e dossiê PDF são recursos opcionais do Pro.",
              ],
              [
                "Substitui a consulta ao contador?",
                "Não. Use o simulador para testar hipóteses com números organizados antes de conversar com seu contador ou advogado.",
              ],
              [
                "Como funciona a garantia?",
                "Você pode solicitar reembolso integral nos primeiros 7 dias após a compra, sem burocracia.",
              ],
            ].map(([q, a]) => (
              <details key={q} className="border-t border-[#dce3dd] text-sm">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between py-2.5 font-semibold text-[#111827]">
                  <span>{q}</span>
                  <span className="text-xl font-normal text-[#0D6B53]" aria-hidden="true">+</span>
                </summary>
                <p className="pb-3.5 text-sm text-[#53635e]">{a}</p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

export default function QuizFlow() {
  const [screen, setScreen] = useState<ScreenId>("q1")
  const [answers, setAnswers] = useState<Answers>({})
  const [result, setResult] = useState<Diagnosis | null>(null)
  const [analyzeStep, setAnalyzeStep] = useState(0)
  const [error, setError] = useState("")
  const [retrying, setRetrying] = useState(false)
  const headingRef = useRef<HTMLDivElement>(null)
  const firstPostRef = useRef(true)
  const advanceTimerRef = useRef<number | null>(null)
  const analysisTimersRef = useRef<number[]>([])
  const analysisRunIdRef = useRef(0)
  const pendingResultRef = useRef<Diagnosis | null>(null)

  function clearAnalysisTimers() {
    for (const id of analysisTimersRef.current) window.clearTimeout(id)
    analysisTimersRef.current = []
  }

  useEffect(() => {
    captureVisit()
    return () => {
      if (advanceTimerRef.current !== null) window.clearTimeout(advanceTimerRef.current)
      clearAnalysisTimers()
      analysisRunIdRef.current += 1
    }
  }, [])

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior })
    const h1 = headingRef.current?.querySelector("h1")
    if (h1 instanceof HTMLElement) h1.focus({ preventScroll: true })
  }, [screen])

  async function persistStep(stepNumber: number, nextAnswers: Answers) {
    const tracking = firstPostRef.current ? readAttribution() : undefined
    firstPostRef.current = false
    const payload =
      stepNumber === 5
        ? { step: 5, answers: nextAnswers, ...tracking }
        : quizPayload(stepNumber, nextAnswers, tracking)
    return api<QuizApiResponse>("/api/quiz/session", {
      method: "POST",
      body: JSON.stringify(payload),
    })
  }

  function runFinalAnalysis(finalAnswers: Answers) {
    clearAnalysisTimers()
    const runId = ++analysisRunIdRef.current
    setScreen("analyze")
    setAnalyzeStep(0)
    setError("")
    setRetrying(true)
    pendingResultRef.current = null

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    const stepMs = reducedMotion ? 80 : 480
    let animDone = false
    let apiDone = false

    const maybeFinish = () => {
      if (runId !== analysisRunIdRef.current) return
      if (animDone && apiDone && pendingResultRef.current) {
        setResult(pendingResultRef.current)
        setScreen("r1")
      }
    }

    const t1 = window.setTimeout(() => { if (runId === analysisRunIdRef.current) setAnalyzeStep(1) }, stepMs)
    const t2 = window.setTimeout(() => { if (runId === analysisRunIdRef.current) setAnalyzeStep(2) }, stepMs * 2)
    const t3 = window.setTimeout(() => {
      if (runId !== analysisRunIdRef.current) return
      setAnalyzeStep(3)
      animDone = true
      maybeFinish()
    }, stepMs * 3)
    analysisTimersRef.current = [t1, t2, t3]

    persistStep(5, finalAnswers)
      .then((res) => {
        if (runId !== analysisRunIdRef.current) return
        if (!res.preDiagnosis?.pfVsHolding) throw new Error("DIAGNOSIS_MISSING")
        pendingResultRef.current = res.preDiagnosis
        apiDone = true
        setRetrying(false)
        maybeFinish()
      })
      .catch((e) => {
        if (runId !== analysisRunIdRef.current) return
        clearAnalysisTimers()
        setRetrying(false)
        setError(
          e instanceof ApiError && e.status === 429
            ? "Muitas tentativas em sequência. Aguarde um instante e tente novamente."
            : "Não foi possível calcular seu diagnóstico agora. Verifique a conexão e tente novamente.",
        )
      })
  }

  function handlePick(questionIndex: number, value: string) {
    if (advanceTimerRef.current !== null) return
    const q = questions[questionIndex]!
    const nextAnswers: Answers = { ...answers, [q.key]: value }
    setAnswers(nextAnswers)
    setError("")

    const currentIdx = FLOW_ORDER.indexOf(screen)
    const nextScreen = FLOW_ORDER[currentIdx + 1]!

    if (q.stepNumber < 5) {
      // Persistência assíncrona sem travar o toque do usuário
      void persistStep(q.stepNumber, nextAnswers).catch(() => {
        /* Step 5 reenvia todas as 5 respostas de forma atômica */
      })
      advanceTimerRef.current = window.setTimeout(() => {
        advanceTimerRef.current = null
        setScreen(nextScreen)
      }, 150)
    } else {
      advanceTimerRef.current = window.setTimeout(() => {
        advanceTimerRef.current = null
        runFinalAnalysis(nextAnswers)
      }, 140)
    }
  }

  function goBack() {
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current)
      advanceTimerRef.current = null
    }
    clearAnalysisTimers()
    analysisRunIdRef.current += 1
    if (screen === "r1" || screen === "analyze") {
      setScreen("q5")
      return
    }
    const idx = FLOW_ORDER.indexOf(screen)
    if (idx > 0) setScreen(FLOW_ORDER[idx - 1]!)
  }

  const isPj = answers.propertyRange === "ALREADY_PJ"
  const isWide = screen === "r1" || screen === "r2" || screen === "r3"
  const qIdx = QUESTION_SCREEN_INDEX[screen]
  const currentQuestion = qIdx !== undefined ? questions[qIdx] : undefined

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-[#111827]">
      <header className="border-b border-[#dce3dd]">
        <div className="mx-auto flex h-[68px] w-[min(100%-32px,1120px)] items-center justify-between sm:h-20">
          <BrandMark />
          {screen === "q1" ? (
            <div className="inline-flex items-center gap-1.5 text-[13px] text-[#53635e]">
              <Lock className="size-4" aria-hidden="true" />
              <span className="hidden sm:inline">Simulação privada · sem e-mail</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={goBack}
              className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[#0D6B53] hover:underline"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              Voltar
            </button>
          )}
        </div>
      </header>

      <main
        ref={headingRef}
        className={`mx-auto w-[min(100%-32px,1120px)] py-8 sm:py-12 ${
          isWide ? "" : "max-w-[580px]"
        }`}
      >
        {currentQuestion && (
          <div className="grid gap-5">
            <PhaseBar screen={screen} />
            <Tag>{`Pergunta ${currentQuestion.stepNumber} de 5`}</Tag>
            <div className="grid gap-2">
              <h1
                tabIndex={-1}
                className="font-[family-name:var(--font-serif)] text-3xl leading-[1.1] font-normal tracking-[-0.035em] text-[#111827] outline-none sm:text-[42px]"
              >
                {isPj && currentQuestion.pjTitle ? currentQuestion.pjTitle : currentQuestion.title}
              </h1>
              <p className="text-[15px] text-[#53635e] sm:text-base">
                {isPj && currentQuestion.pjSubtitle
                  ? currentQuestion.pjSubtitle
                  : currentQuestion.subtitle}
              </p>
            </div>

            <div className="grid gap-2.5" role="group" aria-label={currentQuestion.title}>
              {(isPj && currentQuestion.pjOptions
                ? currentQuestion.pjOptions
                : currentQuestion.options
              ).map(([value, label, hint, iconName]) => {
                const selected = answers[currentQuestion.key] === value
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handlePick(qIdx!, value)}
                    className={`flex min-h-[68px] w-full items-center gap-3.5 rounded-[14px] border px-4 py-3 text-left transition ${
                      selected
                        ? "border-[#0D6B53] bg-[#f2f9f4] ring-1 ring-[#0D6B53]"
                        : "border-[#d6dfd8] bg-white hover:border-[#0D6B53] hover:bg-[#f2f9f4]"
                    }`}
                  >
                    <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#e7f2eb] text-[#0D6B53]">
                      <OptionIcon name={iconName} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-base font-semibold leading-snug text-[#111827]">
                        {label}
                      </span>
                      {hint && (
                        <span className="mt-0.5 block text-[13px] font-normal text-[#53635e]">
                          {hint}
                        </span>
                      )}
                    </span>
                    {selected ? (
                      <Check className="size-5 shrink-0 text-[#0D6B53]" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="size-5 shrink-0 text-[#7a8f85]" aria-hidden="true" />
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {screen === "pause1" && (
          <div className="grid gap-5">
            <PhaseBar screen="pause1" />
            <Tag>Pausa 1 de 2 · O prazo</Tag>
            <h1
              tabIndex={-1}
              className="font-[family-name:var(--font-serif)] text-3xl leading-[1.08] font-normal tracking-[-0.035em] text-[#111827] outline-none sm:text-[44px]"
            >
              O que muda no <em className="text-[#0D6B53]">91º dia?</em>
            </h1>
            <p className="text-[#53635e]">
              Para contribuintes do regime regular, o prazo contínuo da locação residencial muda a regra do IBS e da CBS.
            </p>
            <div className="grid gap-4 rounded-[18px] border border-[#dce3dd] bg-white p-5 sm:p-6">
              <strong className="text-sm font-semibold text-[#111827]">Exemplo de 2027</strong>
              <RatesComparison />
              <hr className="border-[#dce3dd]" />
              <p className="text-[13px] leading-relaxed text-[#53635e]">
                Até 90 dias, vale a regra de hotelaria (redução de 40%), sem redutor social. A partir de 91 dias, a locação residencial comum usa redução de 70% e pode abater o redutor social estimado em torno de R$ 653/mês por imóvel.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setScreen("q3")}
              className="flex min-h-14 w-full items-center justify-center gap-3 rounded-[11px] bg-[#0F5132] px-5 py-4 text-base font-semibold text-white transition hover:bg-[#0D6B53]"
            >
              Identificar meus contratos
              <ArrowRight className="size-5" aria-hidden="true" />
            </button>
          </div>
        )}

        {screen === "pause2" && (
          <div className="grid gap-5">
            <PhaseBar screen="pause2" />
            <Tag>Pausa 2 de 2 · A limpeza</Tag>
            <h1
              tabIndex={-1}
              className="font-[family-name:var(--font-serif)] text-3xl leading-[1.08] font-normal tracking-[-0.035em] text-[#111827] outline-none sm:text-[44px]"
            >
              Limpeza é receita <em className="text-[#0D6B53]">ou despesa?</em>
            </h1>
            <p className="text-[#53635e]">
              Quando a taxa de limpeza é recebida pelo locador, ela soma na receita bruta. Pagar a diarista é uma saída separada.
            </p>
            <div className="grid gap-2.5 rounded-[18px] border border-[#dce3dd] border-t-4 border-t-[#0D6B53] bg-white p-5 shadow-[0_8px_30px_rgb(24_47_37/0.06)]">
              <span className="text-xs font-semibold tracking-wider text-[#53635e] uppercase">
                Exemplo · uma reserva
              </span>
              <div className="flex items-center justify-between text-sm text-[#53635e]">
                <span>Diárias</span>
                <strong className="text-[#111827]">R$ 900,00</strong>
              </div>
              <div className="flex items-center justify-between text-sm text-[#53635e]">
                <span>Taxa de limpeza</span>
                <strong className="text-[#111827]">+ R$ 100,00</strong>
              </div>
              <hr className="border-dashed border-[#dce3dd]" />
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-[#53635e]">Receita bruta</span>
                <b className="text-2xl font-semibold tracking-[-0.03em] text-[#0F5132]">
                  R$ 1.000,00
                </b>
              </div>
            </div>
            <div className="rounded-xl bg-[#fff3e3] px-4 py-3.5 text-sm text-[#784119]">
              {isPj
                ? "Na pessoa física, a diarista avulsa não reduz esse bruto no Carnê-Leão. Na empresa, verifique se o prestador emite nota para crédito de CBS."
                : "A diarista avulsa não reduz esse bruto no Carnê-Leão de aluguéis. Se a diária já inclui a limpeza, conte o valor uma única vez."}
            </div>
            <button
              type="button"
              onClick={() => setScreen("q5")}
              className="flex min-h-14 w-full items-center justify-center gap-3 rounded-[11px] bg-[#0F5132] px-5 py-4 text-base font-semibold text-white transition hover:bg-[#0D6B53]"
            >
              Última pergunta
              <ArrowRight className="size-5" aria-hidden="true" />
            </button>
          </div>
        )}

        {screen === "analyze" && (
          <div className="grid gap-6">
            <PhaseBar screen="analyze" />
            <div className="grid gap-2">
              <Tag>Leitura do perfil</Tag>
              <h1
                tabIndex={-1}
                className="font-[family-name:var(--font-serif)] text-3xl leading-[1.08] font-normal tracking-[-0.035em] text-[#111827] outline-none sm:text-[44px]"
              >
                Organizando seu <em className="text-[#0D6B53]">cenário.</em>
              </h1>
              <p className="text-[#53635e]">
                Calculando enquadramento, alíquotas de 2027 a 2033 e comparativo PF × Holding sem pedir e-mail.
              </p>
            </div>

            <div className="grid gap-4 rounded-[18px] border border-[#dce3dd] bg-white p-5 sm:p-6">
              <div className="h-[5px] overflow-hidden rounded-full bg-[#dfe6e0]">
                <div
                  className="h-full rounded-full bg-[#0D6B53] transition-all duration-300"
                  style={{ width: `${Math.min(100, ((analyzeStep + 1) / 3) * 100)}%` }}
                />
              </div>
              <div className="grid gap-3.5" aria-live="polite">
                {[
                  isPj
                    ? "Separar as regras da PJ e da PF · art. 251"
                    : "Comparar limites da PF e IPCA oficial · art. 251",
                  "Aplicar o prazo residencial · art. 253",
                  "Calcular PF × Holding e Lei 15.270/2025",
                ].map((label, idx) => {
                  const done = idx < analyzeStep
                  const current = idx === analyzeStep && !error
                  return (
                    <div key={label} className="flex items-center gap-3 text-[15px] text-[#53635e]">
                      <span
                        className={`inline-flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                          done
                            ? "bg-[#0D6B53] text-white"
                            : current
                              ? "animate-spin border-2 border-[#0D6B53] border-t-transparent text-transparent"
                              : "bg-[#edf0ee] text-[#53635e]"
                        }`}
                      >
                        {done ? <Check className="size-4" aria-hidden="true" /> : idx + 1}
                      </span>
                      <span className={done || current ? "font-medium text-[#111827]" : ""}>
                        {label}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>

            {error ? (
              <div className="grid gap-3">
                <p role="alert" className="text-sm font-medium text-[#a13e2d]">
                  {error}
                </p>
                <button
                  type="button"
                  onClick={() => runFinalAnalysis(answers)}
                  className="flex min-h-14 w-full items-center justify-center gap-2 rounded-[11px] bg-[#0F5132] px-5 py-4 text-base font-semibold text-white hover:bg-[#0D6B53]"
                >
                  Tentar novamente
                </button>
              </div>
            ) : (
              pendingResultRef.current && (
                <button
                  type="button"
                  onClick={() => {
                    if (pendingResultRef.current) {
                      setResult(pendingResultRef.current)
                      setScreen("r1")
                    }
                  }}
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 text-sm font-semibold text-[#0D6B53] hover:underline"
                >
                  Abrir diagnóstico agora
                  <ArrowRight className="size-4" aria-hidden="true" />
                </button>
              )
            )}
            {retrying && !error && (
              <span className="sr-only">Processando diagnóstico fiscal…</span>
            )}
          </div>
        )}

        {(screen === "r1" || screen === "r2" || screen === "r3") && result && (
          <DiagnosisStage
            stage={screen}
            data={result}
            answers={answers}
            onNext={
              screen === "r1"
                ? () => setScreen("r2")
                : screen === "r2"
                  ? () => setScreen("r3")
                  : undefined
            }
          />
        )}
      </main>

      <footer className="border-t border-[#dce3dd] py-6 text-xs leading-relaxed text-[#62706b]">
        <div className="mx-auto w-[min(100%-32px,1120px)]">
          <p className="max-w-[110ch]">
            O ImóvelBlindado 2027 é uma plataforma educacional e de simulação matemática paramétrica
            baseada na legislação pública vigente (LC nº 214/2025, LC nº 227/2026, Lei nº 15.270/2025
            e IN RFB nº 1.500/2014). Os resultados não constituem parecer jurídico, consultoria
            tributária individualizada nem substituem a apuração oficial realizada por contador
            registrado no CRC ou advogado tributarista registrado na OAB.
          </p>
        </div>
      </footer>
    </div>
  )
}
