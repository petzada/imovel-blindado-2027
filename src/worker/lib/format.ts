const BRL_FORMATTER = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function normalizeNbsp(formatted: string): string {
  return formatted.replace(/\u00a0/g, " ");
}

/**
 * Formata um valor em reais (BRL) no padrão pt-BR (`R$ 12.345,67`),
 * normalizando espaço não-quebrável (`\u00A0`) para espaço normal.
 */
export function formatBRL(reais: number): string {
  const safe = Number.isFinite(reais) ? reais : 0;
  return normalizeNbsp(BRL_FORMATTER.format(safe));
}

/**
 * Alias de compatibilidade para `formatBRL`.
 */
export const formatBrl = formatBRL;

/**
 * Formata um valor em centavos (inteiro) para BRL no padrão pt-BR (`R$ 12.345,67`).
 */
export function formatBRLFromCents(cents: number): string {
  const safe = Number.isFinite(cents) ? cents : 0;
  return formatBRL(safe / 100);
}

/**
 * Formata uma taxa decimal (ex.: `0.063` -> `"6,30%"`) no padrão pt-BR.
 */
export function formatPercentFromRate(rate: number, decimals = 2): string {
  const safe = Number.isFinite(rate) ? rate : 0;
  return formatPercentPoints(safe * 100, decimals);
}

/**
 * Formata pontos percentuais (ex.: `3.65` -> `"3,65%"`) no padrão pt-BR.
 */
export function formatPercentPoints(percentPoints: number, decimals = 2): string {
  const safe = Number.isFinite(percentPoints) ? percentPoints : 0;
  const formatted = new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(safe);
  return `${formatted}%`;
}

/**
 * Formata número decimal no padrão pt-BR (ex.: fator IPCA `1.0892` -> `"1,0892"`).
 */
export function formatDecimalPtBr(value: number, decimals = 4): string {
  const safe = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(safe);
}
