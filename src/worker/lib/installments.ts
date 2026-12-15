import type { Env } from "../env";

/** Taxa mensal padrão (% ao mês) para parcelamento no cartão (tabela Price). */
export const DEFAULT_CARD_INSTALLMENT_MONTHLY_RATE_PCT = 2.99;

export const MIN_CARD_INSTALLMENTS = 1;
export const MAX_CARD_INSTALLMENTS = 10;

/**
 * Mínimo por parcela exigido pela AbacatePay (R$ 10,00): a cobrança em `n` parcelas
 * só é aceita se `amount >= n * 1000` centavos (docs.abacatepay.com/pages/pagamentos/parcelamento).
 * Opções abaixo disso nunca são exibidas nem cobradas (seriam recusadas pelo provedor).
 */
export const MIN_INSTALLMENT_CENTS = 1000;

export interface InstallmentOption {
  installments: number;
  installmentCents: number;
  totalCents: number;
}

/**
 * Resolve a taxa mensal configurável via env `CARD_INSTALLMENT_MONTHLY_RATE_PCT`
 * (default `2.99`, em pontos percentuais ao mês).
 */
export function resolveCardInstallmentMonthlyRatePct(
  env?: Pick<Env, "CARD_INSTALLMENT_MONTHLY_RATE_PCT">,
): number {
  const raw = env?.CARD_INSTALLMENT_MONTHLY_RATE_PCT?.trim();
  if (!raw) return DEFAULT_CARD_INSTALLMENT_MONTHLY_RATE_PCT;
  const parsed = Number(raw.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 25) {
    return DEFAULT_CARD_INSTALLMENT_MONTHLY_RATE_PCT;
  }
  return parsed;
}

/**
 * Calcula a taxa anual efetiva composta (% a.a.) a partir da taxa mensal (% a.m.):
 * `((1 + i)^12 - 1) * 100`, arredondada para 2 casas decimais.
 */
export function computeAnnualEffectiveRatePct(monthlyRatePct: number): number {
  if (!Number.isFinite(monthlyRatePct) || monthlyRatePct < 0) {
    throw new Error("monthlyRatePct deve ser número finito >= 0");
  }
  const annual = ((1 + monthlyRatePct / 100) ** 12 - 1) * 100;
  return Number(annual.toFixed(2));
}

/**
 * Calcula uma opção de parcelamento no cartão com juros embutidos:
 * - `1x`: à vista sem juros (`installmentCents = totalCents = baseAmountCents`).
 * - `2x..10x`: tabela Price (`P * (i * (1+i)^n) / ((1+i)^n - 1)`), arredondando
 *   cada parcela para cima ao centavo (`Math.ceil`) e `totalCents = parcela * n`.
 */
export function computeInstallmentOption(
  baseAmountCents: number,
  installments: number,
  monthlyRatePct = DEFAULT_CARD_INSTALLMENT_MONTHLY_RATE_PCT,
): InstallmentOption {
  if (!Number.isInteger(baseAmountCents) || baseAmountCents <= 0) {
    throw new Error("baseAmountCents deve ser um inteiro positivo");
  }
  if (
    !Number.isInteger(installments) ||
    installments < MIN_CARD_INSTALLMENTS ||
    installments > MAX_CARD_INSTALLMENTS
  ) {
    throw new Error(
      `installments deve ser inteiro entre ${MIN_CARD_INSTALLMENTS} e ${MAX_CARD_INSTALLMENTS}`,
    );
  }
  if (!Number.isFinite(monthlyRatePct) || monthlyRatePct < 0) {
    throw new Error("monthlyRatePct deve ser número finito >= 0");
  }

  if (installments === 1) {
    return {
      installments: 1,
      installmentCents: baseAmountCents,
      totalCents: baseAmountCents,
    };
  }

  const i = monthlyRatePct / 100;
  let installmentCents: number;
  if (i === 0) {
    installmentCents = Math.ceil(baseAmountCents / installments);
  } else {
    const factor = (1 + i) ** installments;
    const rawPmt = baseAmountCents * ((i * factor) / (factor - 1));
    installmentCents = Math.ceil(Number(rawPmt.toFixed(6)));
  }

  return {
    installments,
    installmentCents,
    totalCents: installmentCents * installments,
  };
}

/** `true` quando a opção respeita o mínimo por parcela do provedor (1x sempre é aceito). */
export function isInstallmentOptionAllowed(option: InstallmentOption): boolean {
  return (
    option.installments === 1 ||
    option.totalCents >= option.installments * MIN_INSTALLMENT_CENTS
  );
}

/**
 * Valor a cobrar no cartão para `installments` parcelas (juros embutidos), ou `null`
 * quando a parcela ficaria abaixo do mínimo do provedor.
 */
export function resolveCardChargeTotalCents(
  baseAmountCents: number,
  installments: number,
  monthlyRatePct = DEFAULT_CARD_INSTALLMENT_MONTHLY_RATE_PCT,
): number | null {
  const option = computeInstallmentOption(
    baseAmountCents,
    installments,
    monthlyRatePct,
  );
  return isInstallmentOptionAllowed(option) ? option.totalCents : null;
}

/**
 * Gera a tabela completa de parcelas de `1x` até `maxInstallments` (padrão `10x`).
 */
export function buildInstallmentTable(
  baseAmountCents: number,
  maxInstallments = MAX_CARD_INSTALLMENTS,
  monthlyRatePct = DEFAULT_CARD_INSTALLMENT_MONTHLY_RATE_PCT,
): InstallmentOption[] {
  if (
    !Number.isInteger(maxInstallments) ||
    maxInstallments < MIN_CARD_INSTALLMENTS ||
    maxInstallments > MAX_CARD_INSTALLMENTS
  ) {
    throw new Error(
      `maxInstallments deve ser inteiro entre ${MIN_CARD_INSTALLMENTS} e ${MAX_CARD_INSTALLMENTS}`,
    );
  }

  const options: InstallmentOption[] = [];
  for (let n = 1; n <= maxInstallments; n += 1) {
    const option = computeInstallmentOption(baseAmountCents, n, monthlyRatePct);
    if (isInstallmentOptionAllowed(option)) options.push(option);
  }
  return options;
}
