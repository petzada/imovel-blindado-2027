/**
 * Utilitários puros de arredondamento e saneamento numérico.
 *
 * Convenção monetária do `@imovelblindado/tax-engine`:
 * Todos os valores monetários são representados em **reais (BRL)** como `number`,
 * mantendo precisão total nos cálculos intermediários e aplicando arredondamento
 * para 2 casas decimais (`roundCurrency`) apenas na saída de cada cálculo.
 */

/**
 * Arredonda um valor monetário em reais (BRL) para 2 casas decimais.
 * Normaliza `-0` para `0` e valores não finitos para `0`.
 */
export function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Arredonda uma alíquota ou percentual decimal para a quantidade de casas informada.
 */
export function roundRate(value: number, decimals = 6): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const factor = 10 ** decimals;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Garante valor não negativo (>= 0).
 */
export function clampNonNegative(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value;
}

/**
 * Garante fração limitada ao intervalo [0, 1].
 */
export function clampFraction(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

const BRL_TEXT_FORMATTER = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Formata reais para texto explicativo no padrão pt-BR (`R$ 12.345,67`, espaço normal). */
export function formatBrlText(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return BRL_TEXT_FORMATTER.format(safe).replace(/\u00a0/g, " ");
}
