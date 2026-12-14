import { resolveAuthSecret } from "../auth";
import type { Env } from "../env";
import { hmacSha256Base64, timingSafeEqual } from "./crypto";

export const UNSUBSCRIBED_TEMPLATE_KEY = "UNSUBSCRIBED";

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const CRC_OAB_DISCLAIMER =
  "Aviso legal: o ImóvelBlindado 2027 é uma ferramenta educacional e de simulação matemática baseada na LC 214/2025, Lei 15.270/2025 e IN RFB 1.500/2014. Não substitui a consultoria individualizada de contador (CRC) ou advogado tributarista (OAB).";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatBrl(value: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function normalizeRecipientEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function emailRecipientKey(email: string): string {
  return `email:${normalizeRecipientEmail(email)}`;
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(encoded: string): string | null {
  try {
    const padded = encoded
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(encoded.length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export async function createUnsubscribeToken(
  env: Pick<Env, "BETTER_AUTH_SECRET" | "ENVIRONMENT" | "BETTER_AUTH_URL">,
  email: string,
): Promise<string> {
  const normalized = normalizeRecipientEmail(email);
  const secret = resolveAuthSecret(env);
  const payload = toBase64Url(normalized);
  const rawSig = await hmacSha256Base64(`ib_unsub:${normalized}`, secret);
  const urlSig = rawSig
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `${payload}.${urlSig}`;
}

export async function verifyUnsubscribeToken(
  env: Pick<Env, "BETTER_AUTH_SECRET" | "ENVIRONMENT" | "BETTER_AUTH_URL">,
  token: string,
): Promise<string | null> {
  const trimmed = token.trim();
  const dotIdx = trimmed.indexOf(".");
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) return null;

  const payload = trimmed.slice(0, dotIdx);
  const providedSig = trimmed.slice(dotIdx + 1);
  const email = fromBase64Url(payload);
  if (!email || !email.includes("@")) return null;

  const normalized = normalizeRecipientEmail(email);
  const secret = resolveAuthSecret(env);
  const rawExpected = await hmacSha256Base64(`ib_unsub:${normalized}`, secret);
  const expectedSig = rawExpected
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");

  if (!timingSafeEqual(providedSig, expectedSig)) {
    return null;
  }
  return normalized;
}

export async function buildUnsubscribeUrl(
  env: Pick<Env, "BETTER_AUTH_SECRET" | "ENVIRONMENT" | "BETTER_AUTH_URL">,
  email: string,
): Promise<string> {
  const baseUrl = (env.BETTER_AUTH_URL?.trim() || "http://localhost:8787").replace(
    /\/$/,
    "",
  );
  const token = await createUnsubscribeToken(env, email);
  return `${baseUrl}/api/email/unsubscribe?token=${encodeURIComponent(token)}`;
}

export async function createRenewalCancelToken(
  env: Pick<Env, "BETTER_AUTH_SECRET" | "ENVIRONMENT" | "BETTER_AUTH_URL">,
  subscriptionId: string,
): Promise<string> {
  const trimmed = subscriptionId.trim();
  const secret = resolveAuthSecret(env);
  const payload = toBase64Url(trimmed);
  const rawSig = await hmacSha256Base64(`ib_cancel_sub:${trimmed}`, secret);
  const urlSig = rawSig
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `${payload}.${urlSig}`;
}

export async function verifyRenewalCancelToken(
  env: Pick<Env, "BETTER_AUTH_SECRET" | "ENVIRONMENT" | "BETTER_AUTH_URL">,
  token: string,
): Promise<string | null> {
  const trimmed = token.trim();
  const dotIdx = trimmed.indexOf(".");
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) return null;

  const payload = trimmed.slice(0, dotIdx);
  const providedSig = trimmed.slice(dotIdx + 1);
  const subscriptionId = fromBase64Url(payload);
  if (!subscriptionId) return null;

  const secret = resolveAuthSecret(env);
  const rawExpected = await hmacSha256Base64(
    `ib_cancel_sub:${subscriptionId}`,
    secret,
  );
  const expectedSig = rawExpected
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");

  if (!timingSafeEqual(providedSig, expectedSig)) {
    return null;
  }
  return subscriptionId;
}

export async function buildRenewalCancelUrl(
  env: Pick<Env, "BETTER_AUTH_SECRET" | "ENVIRONMENT" | "BETTER_AUTH_URL">,
  subscriptionId: string,
): Promise<string> {
  const baseUrl = (env.BETTER_AUTH_URL?.trim() || "http://localhost:8787").replace(
    /\/$/,
    "",
  );
  const token = await createRenewalCancelToken(env, subscriptionId);
  return `${baseUrl}/api/billing/cancel-renewal?token=${encodeURIComponent(token)}`;
}

function renderEmailLayout(params: {
  preheader: string;
  heading: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  secondaryHtml?: string;
  unsubscribeUrl?: string;
}): string {
  const safePreheader = escapeHtml(params.preheader);
  const safeHeading = escapeHtml(params.heading);
  const ctaBlock =
    params.ctaLabel && params.ctaUrl
      ? `<tr>
          <td style="padding:20px 0 12px 0;">
            <a href="${escapeHtml(params.ctaUrl)}" style="display:inline-block;padding:14px 24px;background-color:#0f172a;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;font-size:15px;line-height:20px;">${escapeHtml(params.ctaLabel)}</a>
          </td>
        </tr>`
      : "";

  const secondaryBlock = params.secondaryHtml
    ? `<tr>
        <td style="padding:8px 0 0 0;font-size:13px;line-height:20px;color:#475569;">
          ${params.secondaryHtml}
        </td>
      </tr>`
    : "";

  const unsubBlock = params.unsubscribeUrl
    ? `<p style="margin:12px 0 0 0;font-size:12px;line-height:18px;color:#64748b;">
        Não deseja mais receber estes avisos?
        <a href="${escapeHtml(params.unsubscribeUrl)}" style="color:#475569;text-decoration:underline;">Cancelar inscrição em 1 clique</a>.
      </p>`
    : "";

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${safeHeading}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${safePreheader}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f1f5f9;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background-color:#ffffff;border-radius:8px;border:1px solid #e2e8f0;overflow:hidden;">
          <tr>
            <td style="background-color:#0f172a;padding:20px 28px;">
              <span style="font-size:16px;font-weight:700;color:#ffffff;letter-spacing:0.2px;">ImóvelBlindado 2027</span>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="padding:0 0 16px 0;">
                    <h1 style="margin:0;font-size:21px;line-height:28px;font-weight:700;color:#0f172a;">${safeHeading}</h1>
                  </td>
                </tr>
                <tr>
                  <td style="font-size:15px;line-height:24px;color:#334155;">
                    ${params.bodyHtml}
                  </td>
                </tr>
                ${ctaBlock}
                ${secondaryBlock}
              </table>
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8fafc;padding:20px 28px;border-top:1px solid #e2e8f0;">
              <p style="margin:0;font-size:12px;line-height:18px;color:#64748b;">${escapeHtml(CRC_OAB_DISCLAIMER)}</p>
              ${unsubBlock}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// E1 — Acesso / Magic Link (Transacional)
// ---------------------------------------------------------------------------

export function renderE1AccessEmail(input: {
  magicLinkUrl: string;
  recipientName?: string | null;
}): RenderedEmail {
  const greeting = input.recipientName?.trim()
    ? `Olá, ${escapeHtml(input.recipientName.trim())}.`
    : "Olá.";
  const safeUrl = escapeHtml(input.magicLinkUrl);
  const subject =
    "Seu acesso ao ImóvelBlindado 2027 está pronto (clique para entrar)";

  const bodyHtml = [
    `<p style="margin:0 0 12px 0;">${greeting}</p>`,
    `<p style="margin:0 0 12px 0;">Seu acesso ao <strong>ImóvelBlindado 2027</strong> já está liberado. Clique no botão abaixo para entrar diretamente no painel sem precisar de senha:</p>`,
  ].join("");

  const secondaryHtml = `Se o botão não abrir, copie e cole este link no navegador:<br/><a href="${safeUrl}" style="color:#0f172a;word-break:break-all;">${safeUrl}</a>`;

  const html = renderEmailLayout({
    preheader: "Clique para entrar no seu painel ImóvelBlindado 2027 sem senha.",
    heading: "Seu acesso ao ImóvelBlindado 2027 está pronto",
    bodyHtml,
    ctaLabel: "Entrar no ImóvelBlindado 2027",
    ctaUrl: input.magicLinkUrl,
    secondaryHtml,
  });

  const text = [
    input.recipientName?.trim() ? `Olá, ${input.recipientName.trim()}.` : "Olá.",
    "",
    "Seu acesso ao ImóvelBlindado 2027 está pronto.",
    `Acesse sua conta sem senha pelo link: ${input.magicLinkUrl}`,
    "",
    CRC_OAB_DISCLAIMER,
  ].join("\n");

  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// E2 — Abandono Quiz / Checkout (+1h)
// ---------------------------------------------------------------------------

export function renderE2Abandonment1hEmail(input: {
  recipientName?: string | null;
  checkoutUrl: string;
  pfThresholdBrl?: number;
  riskStatus?: string | null;
  unsubscribeUrl: string;
}): RenderedEmail {
  const thresholdLabel = input.pfThresholdBrl
    ? formatBrl(input.pfThresholdBrl)
    : "R$ 261 mil";
  const subject =
    "Seu diagnóstico 2027 ficou salvo (atenção ao limite de R$ 261k)";
  const greeting = input.recipientName?.trim()
    ? `Olá, ${escapeHtml(input.recipientName.trim())}.`
    : "Olá.";

  const statusNote =
    input.riskStatus === "RED"
      ? "Pelo seu perfil informado, você já cruza o gatilho do Art. 251 da LC 214/2025."
      : input.riskStatus === "YELLOW"
        ? "Pelo seu perfil informado, você está na zona de atenção do gatilho Art. 251 da LC 214/2025."
        : "Guardamos o seu pré-diagnóstico com a estimativa do gatilho Art. 251 da LC 214/2025.";

  const bodyHtml = [
    `<p style="margin:0 0 12px 0;">${greeting}</p>`,
    `<p style="margin:0 0 12px 0;">${escapeHtml(statusNote)}</p>`,
    `<p style="margin:0 0 12px 0;">Com a correção pelo IPCA (BCB SGS 433), o teto anual da Pessoa Física está em <strong>${escapeHtml(thresholdLabel)}</strong> para quem aluga mais de 3 imóveis. No Short-Stay (&le; 90 dias), a alíquota efetiva de CBS+IBS começa em <strong>6,30% em 2027</strong> e avança até <strong>~16,5% em 2033</strong> — sem direito ao Redutor Social.</p>`,
    `<p style="margin:0 0 4px 0;">Libere agora o <strong>Web App Lite Vitalício + Guia Interativo (R$ 97, pagamento único)</strong> com seus imóveis do quiz já pré-carregados.</p>`,
  ].join("");

  const html = renderEmailLayout({
    preheader: "Seu pré-diagnóstico 2027 está salvo — libere o cálculo exato em reais.",
    heading: "Seu diagnóstico 2027 ficou salvo",
    bodyHtml,
    ctaLabel: "Liberar Acesso Vitalício por R$ 97",
    ctaUrl: input.checkoutUrl,
    unsubscribeUrl: input.unsubscribeUrl,
  });

  const text = [
    input.recipientName?.trim() ? `Olá, ${input.recipientName.trim()}.` : "Olá.",
    "",
    statusNote,
    `Teto anual PF corrigido pelo IPCA: ${thresholdLabel}.`,
    `Libere seu acesso vitalício (R$ 97): ${input.checkoutUrl}`,
    "",
    CRC_OAB_DISCLAIMER,
    `Cancelar inscrição: ${input.unsubscribeUrl}`,
  ].join("\n");

  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// E3 — Abandono Quiz / Checkout (+24h)
// ---------------------------------------------------------------------------

export function renderE3Abandonment24hEmail(input: {
  recipientName?: string | null;
  checkoutUrl: string;
  unsubscribeUrl: string;
}): RenderedEmail {
  const subject =
    "O erro da taxa de limpeza no Airbnb que quase todo anfitrião comete";
  const greeting = input.recipientName?.trim()
    ? `Olá, ${escapeHtml(input.recipientName.trim())}.`
    : "Olá.";

  const bodyHtml = [
    `<p style="margin:0 0 12px 0;">${greeting}</p>`,
    `<p style="margin:0 0 12px 0;">Um detalhe silencioso derruba a conta da maioria dos anfitriões de Airbnb e temporada: <strong>a taxa de limpeza cobrada do hóspede entra na receita bruta</strong> para estourar o gatilho de 2027 e compõe a base do Carnê-Leão (DARF 0190).</p>`,
    `<p style="margin:0 0 12px 0;">Por outro lado, o pagamento à diarista avulsa e a reposição de enxoval <strong>não são dedutíveis</strong> no Carnê-Leão Pessoa Física (IN RFB 1.500/2014). Lançar isso errado é convite para malha fina.</p>`,
    `<p style="margin:0 0 4px 0;">No <strong>ImóvelBlindado 2027 Lite (R$ 97 vitalício)</strong> você simula PF &times; Holding 2027, testa o ganho de migrar para estadias &gt; 90 dias e acessa os 6 módulos práticos do Guia.</p>`,
  ].join("");

  const html = renderEmailLayout({
    preheader: "Diária + taxa de limpeza somam no teto PF, mas diarista não deduz no Carnê-Leão.",
    heading: "O duplo golpe da taxa de limpeza no Airbnb",
    bodyHtml,
    ctaLabel: "Voltar para Meu Diagnóstico (R$ 97)",
    ctaUrl: input.checkoutUrl,
    unsubscribeUrl: input.unsubscribeUrl,
  });

  const text = [
    input.recipientName?.trim() ? `Olá, ${input.recipientName.trim()}.` : "Olá.",
    "",
    "A taxa de limpeza cobrada do hóspede entra na receita bruta para o limite PF 2027 e no Carnê-Leão, mas diarista avulsa não deduz.",
    `Volte para o seu diagnóstico e libere o acesso vitalício (R$ 97): ${input.checkoutUrl}`,
    "",
    CRC_OAB_DISCLAIMER,
    `Cancelar inscrição: ${input.unsubscribeUrl}`,
  ].join("\n");

  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// E5 — Upgrade Lite -> Pro (Dia 2 pós-compra)
// ---------------------------------------------------------------------------

export function renderE5UpgradeDay2Email(input: {
  recipientName?: string | null;
  upgradeUrl: string;
  unsubscribeUrl: string;
}): RenderedEmail {
  const subject =
    "Você viu o que acontece com sua alíquota em 2029–2033?";
  const greeting = input.recipientName?.trim()
    ? `Olá, ${escapeHtml(input.recipientName.trim())}.`
    : "Olá.";

  const bodyHtml = [
    `<p style="margin:0 0 12px 0;">${greeting}</p>`,
    `<p style="margin:0 0 12px 0;">Em 2027, a CBS+IBS sobre Short-Stay começa em <strong>6,30%</strong> — um valor que pode fazer parecer que o impacto é pequeno. Mas entre <strong>2029 e 2033</strong>, com a entrada gradual do IBS, a carga efetiva salta para <strong>~16,5%</strong> e o veredito entre <strong>PF e Holding pode inverter</strong>.</p>`,
    `<p style="margin:0 0 12px 0;">Como você já é cliente Lite, garantimos <strong>R$ 100 de desconto</strong> para desbloquear o <strong>ImóvelBlindado PRO (R$ 297/ano)</strong> com curva completa 2027–2033, cálculo da Lei 15.270/IRPFM, payback do ITBI e imóveis ilimitados.</p>`,
  ].join("");

  const html = renderEmailLayout({
    preheader: "Em 2029–2033 a carga salta de 6,30% para ~16,5%. Veja sua curva completa no PRO.",
    heading: "O salto da alíquota entre 2029 e 2033",
    bodyHtml,
    ctaLabel: "Desbloquear Plano PRO com R$ 100 de Desconto",
    ctaUrl: input.upgradeUrl,
    unsubscribeUrl: input.unsubscribeUrl,
  });

  const text = [
    input.recipientName?.trim() ? `Olá, ${input.recipientName.trim()}.` : "Olá.",
    "",
    "De 2027 para 2033, a carga efetiva de CBS+IBS no Short-Stay salta de 6,30% para ~16,5% e o veredito PF x Holding pode inverter.",
    `Desbloqueie o Plano PRO (R$ 297/ano com R$ 100 abatidos do Lite): ${input.upgradeUrl}`,
    "",
    CRC_OAB_DISCLAIMER,
    `Cancelar inscrição: ${input.unsubscribeUrl}`,
  ].join("\n");

  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// E6 — Upgrade Lite -> Pro (Dia 6 pós-compra)
// ---------------------------------------------------------------------------

export function renderE6UpgradeDay6Email(input: {
  recipientName?: string | null;
  upgradeUrl: string;
  unsubscribeUrl: string;
}): RenderedEmail {
  const subject =
    "Como fechar o Carnê-Leão do Airbnb em 30 segundos (sem planilha)";
  const greeting = input.recipientName?.trim()
    ? `Olá, ${escapeHtml(input.recipientName.trim())}.`
    : "Olá.";

  const bodyHtml = [
    `<p style="margin:0 0 12px 0;">${greeting}</p>`,
    `<p style="margin:0 0 12px 0;">No <strong>ImóvelBlindado PRO</strong>, você importa o CSV oficial do Airbnb em 1 clique e o sistema separa automaticamente diárias, taxa de limpeza, comissão da plataforma e estadias &le; 90d vs. &gt; 90d — atualizando seu Termômetro IPCA e o resumo do <strong>Carnê-Leão (DARF 0190)</strong>.</p>`,
    `<p style="margin:0 0 12px 0;">Além disso, você gera o <strong>Dossiê Executivo em PDF (4 páginas)</strong> pronto para levar ao seu contador ou advogado tributarista.</p>`,
  ].join("");

  const html = renderEmailLayout({
    preheader: "Importador CSV Airbnb + Dossiê PDF de 4 páginas liberados no Plano PRO.",
    heading: "Feche o Carnê-Leão do Airbnb em 30 segundos",
    bodyHtml,
    ctaLabel: "Fazer Upgrade para o Plano PRO",
    ctaUrl: input.upgradeUrl,
    unsubscribeUrl: input.unsubscribeUrl,
  });

  const text = [
    input.recipientName?.trim() ? `Olá, ${input.recipientName.trim()}.` : "Olá.",
    "",
    "No Plano PRO você importa o CSV do Airbnb em 1 clique, fecha o resumo do Carnê-Leão e gera o Dossiê Executivo em PDF (4 páginas).",
    `Faça upgrade com condição especial de cliente Lite: ${input.upgradeUrl}`,
    "",
    CRC_OAB_DISCLAIMER,
    `Cancelar inscrição: ${input.unsubscribeUrl}`,
  ].join("\n");

  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// E7 — Alerta Mensal IPCA (Cron dia 12 — exclusivo PRO)
// ---------------------------------------------------------------------------

export function renderE7IpcaAlertEmail(input: {
  recipientName?: string | null;
  referenceMonth: string;
  referenceYear: string;
  cumulativeFactor: number;
  pfThresholdBrl: number;
  pfSurgeThresholdBrl: number;
  annualRevenueBrl: number;
  pctUsedFormatted: number;
  crossedPct: number;
  appUrl: string;
  unsubscribeUrl?: string;
}): RenderedEmail {
  const safeName = escapeHtml(input.recipientName?.trim() || "anfitrião");
  const safeMonth = escapeHtml(input.referenceMonth);
  const safeYear = escapeHtml(input.referenceYear);
  const pfThresholdText = formatBrl(input.pfThresholdBrl);
  const pfSurgeText = formatBrl(input.pfSurgeThresholdBrl);
  const annualRevenueText = formatBrl(input.annualRevenueBrl);

  const subject = `IPCA atualizado: seu novo limite PF em ${input.referenceMonth} é ${pfThresholdText}`;

  const bodyHtml = [
    `<p style="margin:0 0 12px 0;">Olá, ${safeName}.</p>`,
    `<p style="margin:0 0 12px 0;">O IPCA oficial (BCB SGS 433) foi atualizado até <strong>${safeMonth}</strong> (fator acumulado <strong>${escapeHtml(String(input.cumulativeFactor))}</strong>).</p>`,
    `<p style="margin:0 0 12px 0;">Seu novo limite anual da Pessoa Física (Art. 251 LC 214) é <strong>${escapeHtml(pfThresholdText)}</strong> (estouro +20%: <strong>${escapeHtml(pfSurgeText)}</strong>).</p>`,
    `<p style="margin:0 0 4px 0;">Sua receita acumulada registrada em ${safeYear} atingiu <strong>${escapeHtml(annualRevenueText)}</strong> (<strong>${escapeHtml(String(input.pctUsedFormatted))}%</strong> do teto — marco de <strong>${escapeHtml(String(input.crossedPct))}%</strong> atingido).</p>`,
  ].join("");

  const html = renderEmailLayout({
    preheader: `Novo teto PF (${input.referenceMonth}): ${pfThresholdText}. Você atingiu ${input.pctUsedFormatted}% do limite.`,
    heading: `Alerta de Gatilho PF (${input.crossedPct}% atingido)`,
    bodyHtml,
    ctaLabel: "Abrir Termômetro e Subir CSV do Mês",
    ctaUrl: input.appUrl,
    unsubscribeUrl: input.unsubscribeUrl,
  });

  const text = [
    `IPCA atualizado (${input.referenceMonth}): novo limite PF = ${pfThresholdText} (estouro +20%: ${pfSurgeText}).`,
    `Receita acumulada em ${input.referenceYear}: ${annualRevenueText} (${input.pctUsedFormatted}% do teto).`,
    `Acesse o Termômetro: ${input.appUrl}`,
    "",
    CRC_OAB_DISCLAIMER,
    ...(input.unsubscribeUrl
      ? [`Cancelar inscrição: ${input.unsubscribeUrl}`]
      : []),
  ].join("\n");

  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// Confirmação de Estorno (Garantia 7 dias — Transacional)
// ---------------------------------------------------------------------------

export function renderRefundConfirmationEmail(input: {
  orderId: string;
  amountCents: number;
}): RenderedEmail {
  const valueFormatted = formatBrl(input.amountCents / 100);
  const safeOrderId = escapeHtml(input.orderId);
  const subject = "Confirmação de reembolso — ImóvelBlindado 2027";

  const bodyHtml = [
    `<p style="margin:0 0 12px 0;">Confirmamos o estorno do pedido <strong>${safeOrderId}</strong> no valor de <strong>${escapeHtml(valueFormatted)}</strong> dentro da garantia incondicional de 7 dias.</p>`,
    `<p style="margin:0 0 4px 0;">Seus acessos e eventuais renovações automáticas vinculadas a este pedido foram atualizados automaticamente.</p>`,
  ].join("");

  const html = renderEmailLayout({
    preheader: `Reembolso confirmado para o pedido ${input.orderId} (${valueFormatted}).`,
    heading: "Reembolso processado",
    bodyHtml,
  });

  const text = [
    `Confirmamos o reembolso do pedido ${input.orderId} no valor de ${valueFormatted} dentro da garantia de 7 dias.`,
    "Seus acessos e eventuais renovações automáticas vinculadas a este pedido foram atualizados.",
    "",
    CRC_OAB_DISCLAIMER,
  ].join("\n");

  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// IB-025 — Aviso Prévio de Renovação (7 dias antes — Transacional)
// ---------------------------------------------------------------------------

export function renderRenewalNotice7dEmail(input: {
  recipientName?: string | null;
  planLabel: string;
  amountCents: number;
  renewalDateLabel: string;
  cancelUrl: string;
  billingUrl: string;
}): RenderedEmail {
  const greeting = input.recipientName?.trim()
    ? `Olá, ${escapeHtml(input.recipientName.trim())}.`
    : "Olá.";
  const valueFormatted = formatBrl(input.amountCents / 100);
  const subject = `Aviso prévio: sua assinatura ImóvelBlindado 2027 renova em ${input.renewalDateLabel}`;

  const bodyHtml = [
    `<p style="margin:0 0 12px 0;">${greeting}</p>`,
    `<p style="margin:0 0 12px 0;">Em <strong>${escapeHtml(input.renewalDateLabel)}</strong> (daqui a 7 dias), sua assinatura <strong>${escapeHtml(input.planLabel)}</strong> será renovada automaticamente no cartão cadastrado no valor de <strong>${escapeHtml(valueFormatted)}</strong>.</p>`,
    `<p style="margin:0 0 12px 0;">Se quiser manter o acesso PRO sem interrupção (Termômetro IPCA, CSV Airbnb/Booking, curva 2027–2033 e Dossiê PDF), você não precisa fazer nada.</p>`,
    `<p style="margin:0 0 4px 0;">Prefere não renovar? Você pode cancelar a renovação automática em 1 clique clicando no botão abaixo — seu acesso já pago permanece ativo até o fim do período atual.</p>`,
  ].join("");

  const secondaryHtml = `Você também pode gerenciar sua assinatura no painel: <a href="${escapeHtml(input.billingUrl)}" style="color:#0f172a;">Minha conta e assinatura</a>.`;

  const html = renderEmailLayout({
    preheader: `Renovação programada para ${input.renewalDateLabel} (${valueFormatted}). Cancele em 1 clique se preferir.`,
    heading: "Aviso prévio de renovação automática",
    bodyHtml,
    ctaLabel: "Cancelar renovação automática (1 clique)",
    ctaUrl: input.cancelUrl,
    secondaryHtml,
  });

  const text = [
    input.recipientName?.trim() ? `Olá, ${input.recipientName.trim()}.` : "Olá.",
    "",
    `Aviso prévio: sua assinatura ${input.planLabel} será renovada automaticamente em ${input.renewalDateLabel} no valor de ${valueFormatted}.`,
    `Para cancelar a renovação automática em 1 clique (mantendo seu acesso até o fim do período pago): ${input.cancelUrl}`,
    `Painel de assinatura: ${input.billingUrl}`,
    "",
    CRC_OAB_DISCLAIMER,
  ].join("\n");

  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// IB-025 — Falha definitiva na renovação automática (após D+1 / D+3 / D+5)
// ---------------------------------------------------------------------------

export function renderRenewalFailedEmail(input: {
  recipientName?: string | null;
  planLabel: string;
  amountCents: number;
  gracePeriodDays: number;
  billingUrl: string;
}): RenderedEmail {
  const greeting = input.recipientName?.trim()
    ? `Olá, ${escapeHtml(input.recipientName.trim())}.`
    : "Olá.";
  const valueFormatted = formatBrl(input.amountCents / 100);
  const subject =
    "Não conseguimos renovar sua assinatura PRO — renovação automática pausada";

  const bodyHtml = [
    `<p style="margin:0 0 12px 0;">${greeting}</p>`,
    `<p style="margin:0 0 12px 0;">Tentamos renovar sua assinatura <strong>${escapeHtml(input.planLabel)}</strong> (${escapeHtml(valueFormatted)}) durante o período de carência de ${input.gracePeriodDays} dias, mas o pagamento no cartão cadastrado não foi aprovado.</p>`,
    `<p style="margin:0 0 12px 0;">A renovação automática foi desativada para evitar novas tentativas. Caso você tenha adquirido o acesso Lite vitalício, ele continua liberado normalmente; para reativar os recursos PRO, basta atualizar sua forma de pagamento no painel.</p>`,
  ].join("");

  const html = renderEmailLayout({
    preheader: `Pagamento de ${valueFormatted} não aprovado após as retentativas. Atualize seu pagamento no painel.`,
    heading: "Renovação automática não aprovada",
    bodyHtml,
    ctaLabel: "Reativar Plano PRO no Painel",
    ctaUrl: input.billingUrl,
  });

  const text = [
    input.recipientName?.trim() ? `Olá, ${input.recipientName.trim()}.` : "Olá.",
    "",
    `Não conseguimos renovar sua assinatura ${input.planLabel} (${valueFormatted}) após as retentativas do período de carência de ${input.gracePeriodDays} dias.`,
    "A renovação automática foi desativada. Reative o Plano PRO quando quiser em:",
    input.billingUrl,
    "",
    CRC_OAB_DISCLAIMER,
  ].join("\n");

  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// IB-024 — Falha na cobrança recorrente do Pix Automático (regularização)
// ---------------------------------------------------------------------------

export function renderPixAutoChargeFailedEmail(input: {
  recipientName?: string | null;
  planLabel: string;
  amountCents: number;
  gracePeriodDays: number;
  billingUrl: string;
}): RenderedEmail {
  const name = input.recipientName?.trim();
  const greeting = name ? `Olá, ${escapeHtml(name)}.` : "Olá.";
  const valueFormatted = formatBrl(input.amountCents / 100);
  const subject = "Não conseguimos cobrar seu Pix Automático — regularize em até 5 dias";

  const bodyHtml = [
    `<p style="margin:0 0 12px 0;">${greeting}</p>`,
    `<p style="margin:0 0 12px 0;">A cobrança recorrente de <strong>${escapeHtml(valueFormatted)}</strong> da sua assinatura <strong>${escapeHtml(input.planLabel)}</strong> via Pix Automático não foi concluída pelo seu banco.</p>`,
    `<p style="margin:0 0 12px 0;">Você tem ${input.gracePeriodDays} dias para regularizar: confira saldo/limite do Pix Automático no app do banco ou escolha outra forma de pagamento no painel.</p>`,
  ].join("");

  const html = renderEmailLayout({
    preheader: `Cobrança de ${valueFormatted} via Pix Automático não concluída. Regularize em até ${input.gracePeriodDays} dias.`,
    heading: "Cobrança do Pix Automático não concluída",
    bodyHtml,
    ctaLabel: "Regularizar no Painel",
    ctaUrl: input.billingUrl,
  });

  const text = [
    name ? `Olá, ${name}.` : "Olá.",
    "",
    `A cobrança recorrente de ${valueFormatted} da assinatura ${input.planLabel} via Pix Automático não foi concluída pelo seu banco.`,
    `Você tem ${input.gracePeriodDays} dias para regularizar em:`,
    input.billingUrl,
    "",
    CRC_OAB_DISCLAIMER,
  ].join("\n");

  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// E4 — Downsell Ponte Dia 3 (IB-026 — Leads SAAS_EXPRESS que não compraram PRO)
// ---------------------------------------------------------------------------

export function renderE4DownsellBridgeDay3Email(input: {
  recipientName?: string | null;
  liteOfferUrl: string;
  unsubscribeUrl: string;
}): RenderedEmail {
  const name = input.recipientName?.trim();
  const greeting = name ? `Olá, ${escapeHtml(name)}.` : "Olá.";
  const subject =
    "Comece pelo Diagnóstico Completo + Guia 2027 por R$ 97 (pagamento único)";

  const bodyHtml = [
    `<p style="margin:0 0 12px 0;">${greeting}</p>`,
    `<p style="margin:0 0 12px 0;">Você rodou a Calculadora Express do <strong>ImóvelBlindado 2027</strong> há alguns dias, mas ainda não ativou o Plano Pro (R$ 397/ano).</p>`,
    `<p style="margin:0 0 12px 0;">Se você prefere validar primeiro o impacto real da <strong>LC 214/2025</strong> e da <strong>Lei 15.270/2025</strong> no seu portfólio sem assinatura recorrente, liberamos o <strong>Acesso Lite Vitalício + Guia Interativo 6 Módulos por R$ 97 (pagamento único)</strong>:</p>`,
    `<ul style="margin:0 0 12px 0;padding-left:20px;">
      <li>Cadastro de até 4 imóveis no Web App (sem planilha de Excel)</li>
      <li>Termômetro do Gatilho PF (&gt; 3 imóveis + teto IPCA) + comparativo PF &times; Holding 2027</li>
      <li>Simulador 90d &times; 91d e Guia Completo em 6 módulos</li>
      <li>Se decidir subir para o Pro depois, os R$ 97 viram <strong>R$ 100 de crédito</strong> no plano anual</li>
    </ul>`,
  ].join("");

  const html = renderEmailLayout({
    preheader:
      "Sem assinatura anual: comece pelo Acesso Lite Vitalício + Guia 2027 por R$ 97 únicos.",
    heading: "Comece pelo ImóvelBlindado Lite Vitalício (R$ 97)",
    bodyHtml,
    ctaLabel: "Liberar Acesso Lite Vitalício por R$ 97",
    ctaUrl: input.liteOfferUrl,
    unsubscribeUrl: input.unsubscribeUrl,
  });

  const text = [
    name ? `Olá, ${name}.` : "Olá.",
    "",
    "Você testou a Calculadora Express do ImóvelBlindado 2027 há alguns dias.",
    "Se preferir começar sem assinatura anual, libere o Acesso Lite Vitalício + Guia 6 Módulos por R$ 97 (pagamento único) — com crédito de R$ 100 caso faça upgrade para o Pro depois:",
    input.liteOfferUrl,
    "",
    CRC_OAB_DISCLAIMER,
    `Cancelar inscrição: ${input.unsubscribeUrl}`,
  ].join("\n");

  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// IB-030 — Novidade: Aulas em Vídeo HLS Liberadas (Usuários LITE e PRO)
// ---------------------------------------------------------------------------

export function renderVideosReleasedEmail(input: {
  recipientName?: string | null;
  guideUrl: string;
  unsubscribeUrl: string;
}): RenderedEmail {
  const name = input.recipientName?.trim();
  const greeting = name ? `Olá, ${escapeHtml(name)}.` : "Olá.";
  const subject =
    "Novidade na sua conta: as aulas em vídeo do Guia ImóvelBlindado 2027 foram liberadas";

  const bodyHtml = [
    `<p style="margin:0 0 12px 0;">${greeting}</p>`,
    `<p style="margin:0 0 12px 0;">As <strong>aulas em vídeo gravadas dos 6 módulos do Guia ImóvelBlindado 2027</strong> já estão liberadas gratuitamente dentro da sua conta — sem nenhum custo adicional.</p>`,
    `<p style="margin:0 0 12px 0;">Você pode assistir direto no navegador (desktop e celular) junto com as tabelas, exemplos numéricos e simuladores do painel.</p>`,
  ].join("");

  const html = renderEmailLayout({
    preheader:
      "Todos os 6 módulos em vídeo do Guia ImóvelBlindado 2027 já estão disponíveis no seu painel.",
    heading: "Aulas em vídeo liberadas na sua conta",
    bodyHtml,
    ctaLabel: "Assistir às Aulas no Painel",
    ctaUrl: input.guideUrl,
    unsubscribeUrl: input.unsubscribeUrl,
  });

  const text = [
    name ? `Olá, ${name}.` : "Olá.",
    "",
    "As aulas em vídeo dos 6 módulos do Guia ImóvelBlindado 2027 já estão liberadas gratuitamente na sua conta.",
    `Acesse o Guia para assistir: ${input.guideUrl}`,
    "",
    CRC_OAB_DISCLAIMER,
    `Cancelar inscrição: ${input.unsubscribeUrl}`,
  ].join("\n");

  return { subject, html, text };
}
