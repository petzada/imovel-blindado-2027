export const questions = [
  {
    key: "propertyRange",
    title: "Quantos imóveis distintos você aluga hoje no mesmo CPF (somando Airbnb, Booking, temporada e aluguéis comuns)?",
    options: [
      ["1_2", "1 a 2 imóveis"],
      ["3", "3 imóveis (na linha do gatilho)"],
      ["4_6", "4 a 6 imóveis"],
      ["7_PLUS", "7 ou mais imóveis"],
      ["ALREADY_PJ", "Já opero via PJ / Holding"],
    ],
  },
  {
    key: "annualRevenueRange",
    title: "Qual é o seu faturamento bruto anual aproximado com locações (somando diárias + taxas de limpeza)?",
    options: [
      ["UP_TO_150K", "Até R$ 150.000,00/ano"],
      ["150K_TO_260K", "De R$ 150.000,00 a R$ 260.000,00/ano"],
      ["260K_TO_400K", "De R$ 260.000,00 a R$ 400.000,00/ano"],
      ["ABOVE_400K", "Acima de R$ 400.000,00/ano"],
    ],
  },
  {
    key: "rentalProfile",
    title: "Qual é o perfil predominante das suas locações?",
    options: [
      ["SHORT_STAY", "100% Short-Stay / Temporada (até 90 dias)"],
      ["MIXED", "Misto (Airbnb + aluguel mensal/comercial)"],
      ["LONG_TERM", "Longa duração (> 90 dias)"],
    ],
  },
  {
    key: "otherIncomeRange",
    title: "Você possui outra fonte de renda tributável na Pessoa Física (salário, pró-labore, clínica, consultoria)?",
    options: [
      ["NONE", "Não, vivo dos aluguéis"],
      ["UP_TO_7350", "Sim, até R$ 7.350,00/mês"],
      ["ABOVE_7350", "Sim, acima de R$ 7.350,00/mês (alíquota 27,50%)"],
      ["ABOVE_600K_YEAR", "Renda global acima de R$ 600.000,00/ano"],
    ],
  },
  {
    key: "declarationStatus",
    title: "Como você declara hoje suas receitas de Airbnb/temporada?",
    options: [
      ["CARNE_LEAO_MONTHLY", "Carnê-Leão mensal"],
      ["ANNUAL_OR_ACCOUNTANT", "Só no IRPF anual / contador cuida"],
      ["NOT_STRUCTURED", "Ainda não estruturei direito e tenho receio do cruzamento 2027"],
    ],
  },
] as const

export type Answers = Record<string, string>
export type Diagnosis = {
  ipcaFactor: number
  ipcaReferenceMonth: string
  assumedInputs: { propertyCount: number; alreadyUsesPj: boolean; annualRevenueBrl: number }
  pfTrigger: { status: "GREEN" | "YELLOW" | "RED"; message: string; thresholdRevenueAnnual: number }
  estimatedIbsCbs: { year2027Annual: number; year2033Annual: number }
  pfVsHolding: {
    year2027: { pfTotalAnnual: number; holdingTotalAnnual: number; annualSavingsWithHolding: number }
    yearlyProjection: { year: number; pfIbsCbsAnnual: number; holdingIbsCbsAnnual: number; pfTotalAnnual: number; holdingTotalAnnual: number }[]
  }
  recommendation: { headline: string; summary: string }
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
