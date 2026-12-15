const real = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })

export function formatBRL(value: number) {
  return real.format(value)
}

/** Recebe uma fração decimal, por exemplo 0.063 para 6,30%. */
export function formatPercent(value: number, digits = 2) {
  return new Intl.NumberFormat("pt-BR", {
    style: "percent",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value)
}

export const decimal = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function formatMonth(month: string) {
  return month.replace(/^(\d{4})-(\d{2})$/, "$2/$1")
}
