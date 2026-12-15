export type QuizQuestionIcon =
  | "house"
  | "block"
  | "city"
  | "bars"
  | "case"
  | "coin"
  | "wallet"
  | "trend"
  | "time"
  | "calendar"
  | "mix"
  | "user"
  | "receipt"
  | "info"

export type QuizOption = readonly [value: string, label: string, hint?: string, icon?: QuizQuestionIcon]

export type QuizQuestion = {
  readonly key: "propertyRange" | "annualRevenueRange" | "rentalProfile" | "otherIncomeRange" | "declarationStatus"
  readonly stepNumber: 1 | 2 | 3 | 4 | 5
  readonly title: string
  readonly subtitle: string
  readonly pjTitle?: string
  readonly pjSubtitle?: string
  readonly options: readonly QuizOption[]
  readonly pjOptions?: readonly QuizOption[]
}

export const questions: readonly QuizQuestion[] = [
  {
    key: "propertyRange",
    stepNumber: 1,
    title: "Quantos imóveis você alugou em 2026?",
    subtitle: "No mesmo CPF, conte cada imóvel uma vez, mesmo em várias plataformas.",
    options: [
      ["1_2", "1 ou 2 imóveis", undefined, "house"],
      ["3", "3 imóveis", "Na linha limite do gatilho da pessoa física", "block"],
      ["4_6", "4 a 6 imóveis", undefined, "city"],
      ["7_PLUS", "7 ou mais imóveis", undefined, "bars"],
      ["ALREADY_PJ", "Alugo por uma empresa", "Pessoa jurídica ou holding patrimonial", "case"],
    ],
  },
  {
    key: "annualRevenueRange",
    stepNumber: 2,
    title: "Quanto entrou de aluguel em 2026?",
    subtitle: "Estime o total bruto do ano, incluindo a limpeza cobrada dos hóspedes.",
    options: [
      ["UP_TO_150K", "Até R$ 150 mil por ano", undefined, "coin"],
      ["150K_TO_260K", "Mais de R$ 150 mil até R$ 260 mil", undefined, "wallet"],
      ["260K_TO_400K", "Mais de R$ 260 mil até R$ 400 mil", undefined, "trend"],
      ["ABOVE_400K", "Acima de R$ 400 mil por ano", undefined, "bars"],
    ],
  },
  {
    key: "rentalProfile",
    stepNumber: 3,
    title: "Quanto tempo duram suas locações?",
    subtitle: "Considere o prazo contínuo de cada locação residencial.",
    options: [
      ["SHORT_STAY", "Até 90 dias", "Temporada, Airbnb ou Booking", "time"],
      ["LONG_TERM", "91 dias ou mais", "Aluguel residencial de maior duração", "calendar"],
      ["MIXED", "Tenho os dois tipos", "Temporada e contratos mais longos", "mix"],
    ],
  },
  {
    key: "otherIncomeRange",
    stepNumber: 4,
    title: "Você tem outra renda tributável na pessoa física?",
    subtitle: "Salário, pró-labore, clínica ou consultoria influenciam sua faixa no IRPF e na Lei 15.270.",
    pjTitle: "Qual é a sua renda pessoal fora dessa empresa?",
    pjSubtitle: "Usamos essa faixa para estimar o impacto da Lei 15.270 sobre dividendos e imposto mínimo.",
    options: [
      ["NONE", "Não, vivo dos aluguéis", "Sem outra fonte tributável na PF", "house"],
      ["UP_TO_7350", "Até R$ 7.350 por mês", "Faixa com redutor do IRPF 2026", "wallet"],
      ["ABOVE_7350", "Acima de R$ 7.350 por mês", "Alíquota marginal de 27,50% no IRPF", "trend"],
      ["ABOVE_600K_YEAR", "Acima de R$ 600 mil por ano", "Faixa do imposto mínimo (IRPFM)", "bars"],
    ],
  },
  {
    key: "declarationStatus",
    stepNumber: 5,
    title: "Como você acompanha os aluguéis hoje?",
    subtitle: "Isso define qual parte da sua rotina vale revisar primeiro.",
    pjTitle: "Como a empresa registra os aluguéis hoje?",
    pjSubtitle: "Isso define qual parte da escrituração vale conferir primeiro.",
    options: [
      ["CARNE_LEAO_MONTHLY", "Uso o Carnê-Leão todo mês", undefined, "calendar"],
      ["ANNUAL_OR_ACCOUNTANT", "Meu contador acompanha ou ajusto no IRPF anual", undefined, "user"],
      ["NOT_STRUCTURED", "Ainda estou me organizando para 2027", undefined, "info"],
    ],
    pjOptions: [
      ["CARNE_LEAO_MONTHLY", "Fechamento mensal organizado", undefined, "calendar"],
      ["ANNUAL_OR_ACCOUNTANT", "O contador acompanha a escrituração", undefined, "user"],
      ["NOT_STRUCTURED", "Ainda estamos estruturando a rotina para 2027", undefined, "info"],
    ],
  },
] as const

export type Answers = Record<string, string>
export type Diagnosis = {
  ipcaFactor: number
  ipcaReferenceMonth: string
  assumedInputs: {
    propertyCount: number
    alreadyUsesPj: boolean
    annualRevenueBrl: number
    monthlyRevenueBrl?: number
    rentalProfile?: "SHORT_STAY" | "MIXED" | "LONG_TERM"
    otherMonthlyIncomeBrl?: number
  }
  pfTrigger: {
    status: "GREEN" | "YELLOW" | "RED"
    isPfTaxpayerIbsCbs?: boolean
    message: string
    thresholdRevenueAnnual: number
    surgeThresholdRevenueAnnual?: number
    socialReducerMonthly?: number
    revenueRatio?: number
  }
  estimatedIbsCbs: {
    year2027Annual: number
    year2027Monthly?: number
    year2033Annual: number
    year2033Monthly?: number
    effectiveRate2027?: number
    effectiveRate2033?: number
  }
  pfVsHolding: {
    year2027: {
      pfTotalAnnual: number
      pfTotalMonthly?: number
      pfEffectiveRate?: number
      holdingTotalAnnual: number
      holdingTotalMonthly?: number
      holdingEffectiveRate?: number
      annualSavingsWithHolding: number
    }
    year2033?: {
      pfTotalAnnual: number
      holdingTotalAnnual: number
      annualSavingsWithHolding: number
    }
    yearlyProjection: {
      year: number
      pfIbsCbsAnnual: number
      holdingIbsCbsAnnual: number
      pfTotalAnnual: number
      holdingTotalAnnual: number
      annualSavingsWithHolding?: number
    }[]
    totalOperationalSavings2027To2033?: number
    totalNetSavings2027To2033?: number
    transitionCostEstimated?: number
    bestOptionSavings2027Annual?: number
    bestOptionSavings2027To2033?: number
    firstAdvantageousYear?: number | null
  }
  recommendation: {
    verdict?: string
    headline: string
    summary: string
    highlights?: string[]
  }
}

export function attribution(url: URL, cookies: string, now = Date.now()) {
  const values = new Map<string, string>()
  for (const item of cookies.split(";")) {
    const [key, ...parts] = item.trim().split("=")
    try { if (key) values.set(key, decodeURIComponent(parts.join("="))) } catch { /* Cookie inválido */ }
  }
  let saved: Record<string, unknown> = {}
  try { saved = JSON.parse(values.get("ib_utm") || "{}") } catch { /* Usar a URL */ }
  const query = url.searchParams
  const utm: Answers = {}
  const keys = ["source", "medium", "campaign", "content", "term"]
  // UTMs da URL substituem o conjunto salvo inteiro: misturar campanhas corrompe a atribuição.
  const fromUrl = keys.some(key => query.get("utm_" + key))
  for (const key of keys) {
    const value = fromUrl ? query.get("utm_" + key) : saved?.[key]
    if (typeof value === "string" && value) utm[key] = value.slice(0, 200)
  }
  const click = query.get("fbclid")
  const previous = values.get("_fbc")
  const fbc = click && !previous?.endsWith("." + click) ? "fb.1." + now + "." + click : previous
  return {
    utm, fbc: fbc?.slice(0, 200), fbp: values.get("_fbp")?.slice(0, 200),
    gclid: (query.get("gclid") || values.get("ib_gclid") || values.get("_gclid"))?.slice(0, 200),
    eventSourceUrl: url.href.slice(0, 500),
  }
}

export function quizPayload(step: number, answers: Answers, tracking?: ReturnType<typeof attribution>) {
  const key = questions[step - 1]?.key
  return { step, answers: key ? { [key]: answers[key] } : answers, ...tracking }
}

type Pixel = ((...args: unknown[]) => void) & {
  queue: unknown[][]; callMethod?: (...args: unknown[]) => void
}
declare global {
  interface Window { fbq?: Pixel; _fbq?: Pixel }
}

export function startPixel() {
  const id = document.querySelector<HTMLMetaElement>('meta[name="meta-pixel-id"]')?.content
  if (!id || !/^\d+$/.test(id) || window.fbq) return
  const pixel: Pixel = Object.assign(function (...args: unknown[]) {
    if (pixel.callMethod) pixel.callMethod(...args)
    else pixel.queue.push(args)
  }, { queue: [] as unknown[][], loaded: true, version: "2.0" })
  window.fbq = window._fbq = pixel
  pixel("init", id)
  pixel("track", "PageView")
  const script = document.createElement("script")
  script.async = true
  script.src = "https://connect.facebook.net/en_US/fbevents.js"
  document.head.append(script)
}

const sent = new Set<string>()
export function trackLead(id: string | null) {
  if (!id || !window.fbq || sent.has(id)) return
  const key = "ib_lead_" + id
  try { if (localStorage.getItem(key)) return } catch { /* Armazenamento bloqueado */ }
  sent.add(id)
  try {
    window.fbq("track", "Lead", {}, { eventID: id })
    localStorage.setItem(key, "1")
  } catch { /* O pixel não deve bloquear o diagnóstico. */ }
}
