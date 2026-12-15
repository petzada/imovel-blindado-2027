/**
 * Utilitários compartilhados de validação de dados do cliente (CPF e nome completo).
 */

export function normalizeCpf(value: string): string {
  return value.replace(/\D/g, "");
}

/**
 * Valida CPF brasileiro (11 dígitos, rejeita sequências repetidas e confere os
 * dois dígitos verificadores módulo 11).
 */
export function isValidCpf(value: string): boolean {
  const cpf = normalizeCpf(value);
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1+$/.test(cpf)) {
    return false;
  }
  for (const length of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < length; i += 1) {
      sum += Number(cpf[i]) * (length + 1 - i);
    }
    const digit = ((sum * 10) % 11) % 10;
    if (digit !== Number(cpf[length])) {
      return false;
    }
  }
  return true;
}

/**
 * Valida nome completo: exige pelo menos 2 palavras não vazias.
 */
export function isValidFullName(value: string): boolean {
  const words = value.trim().split(/\s+/).filter(Boolean);
  return words.length >= 2;
}
