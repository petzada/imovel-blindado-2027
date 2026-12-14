import { describe, expect, it, vi } from "vitest";
import type { Env } from "../env";
import { createApp } from "../index";
import { FakeIpcaRepository } from "../test-utils/fake-ipca-repo";
import {
  type BcbRawIpcaEntry,
  computeIpcaThresholds,
  parseBcbIpcaPayload,
  resolveHighestThresholdCrossed,
  runIpcaCronJob,
  syncIpcaHistory,
} from "./cron-ipca";

const MOCK_BCB_PAYLOAD: BcbRawIpcaEntry[] = [
  { data: "01/01/2025", valor: "0,16" },
  { data: "01/02/2025", valor: "1,31" },
  { data: "01/03/2025", valor: "0,56" },
];

function createMockEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: {} as D1Database,
    MEDIA_BUCKET: {} as R2Bucket,
    ASSETS: { fetch: async () => new Response("Not Found", { status: 404 }) } as unknown as Fetcher,
    ENVIRONMENT: "dev",
    BETTER_AUTH_URL: "https://imovelblindado.com.br",
    ...overrides,
  };
}

describe("IB-008 — IPCA BCB SGS 433 + Cron E7", () => {
  it("calcula produtória acumulada corretamente a partir do payload BCB (base 1.0 em 2024-12)", () => {
    const points = parseBcbIpcaPayload(MOCK_BCB_PAYLOAD);

    expect(points).toHaveLength(3);
    expect(points[0]).toEqual({
      yearMonth: "2025-01",
      monthlyRate: 0.16,
      cumulativeFactor: 1.0016,
    });

    // 1.0016 * 1.0131 = 1.01472096 -> 1.014721
    expect(points[1]).toEqual({
      yearMonth: "2025-02",
      monthlyRate: 1.31,
      cumulativeFactor: 1.014721,
    });

    // 1.0016 * 1.0131 * 1.0056 = 1.020403397376 -> 1.020403
    expect(points[2]).toEqual({
      yearMonth: "2025-03",
      monthlyRate: 0.56,
      cumulativeFactor: 1.020403,
    });
  });

  it("executa upsert idempotente em ipca_history e detecta mês novo", async () => {
    const repo = new FakeIpcaRepository();
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify(MOCK_BCB_PAYLOAD), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const first = await syncIpcaHistory(repo, fetchMock, 1_700_000_000_000);
    expect(first.syncedCount).toBe(3);
    expect(first.isNewMonth).toBe(true);
    expect(first.latest?.yearMonth).toBe("2025-03");
    expect(repo.history.size).toBe(3);

    // Segunda execução com mesmo payload deve ser idempotente e sem mês novo
    const second = await syncIpcaHistory(repo, fetchMock, 1_700_000_100_000);
    expect(second.syncedCount).toBe(3);
    expect(second.isNewMonth).toBe(false);
    expect(second.latest?.cumulativeFactor).toBe(1.020403);
    expect(repo.history.size).toBe(3);
  });

  it("GET /api/public/ipca-latest retorna fator, limites calculados e Cache-Control 12h", async () => {
    const repo = new FakeIpcaRepository([
      { yearMonth: "2026-11", monthlyRate: 0.39, cumulativeFactor: 1.0892 },
    ]);

    const app = createApp({
      getIpcaRepo: () => repo,
    });

    const res = await app.request("/api/public/ipca-latest", {}, createMockEnv());
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=43200");

    const json = await res.json();
    expect(json).toEqual(computeIpcaThresholds("2026-11", 1.0892));
    expect(json).toEqual({
      referenceMonth: "2026-11",
      cumulativeFactor: 1.0892,
      pfThresholdBrl: 261408,
      pfSurgeThresholdBrl: 313689.6,
      socialReducerBrl: 653.52,
    });
  });

  it("identifica corretamente os degraus 75%, 90% e 100% do teto PF", () => {
    expect(resolveHighestThresholdCrossed(150_000, 261_408)).toBeNull();
    expect(resolveHighestThresholdCrossed(200_000, 261_408)).toBe(75);
    expect(resolveHighestThresholdCrossed(240_000, 261_408)).toBe(90);
    expect(resolveHighestThresholdCrossed(261_408, 261_408)).toBe(100);
  });

  it("dispara alerta E7 via MillionSend para usuários PRO ao cruzar 75%/90%/100% e deduplica em email_logs", async () => {
    const repo = new FakeIpcaRepository([
      { yearMonth: "2027-01", monthlyRate: 0.4, cumulativeFactor: 1.09 },
    ]);

    // Teto com 1.09545: 240.000 * 1.09545 = R$ 262.908,00
    // user-pro-90 tem R$ 245.000 (93.2% -> degrau 90%)
    // user-pro-low tem R$ 100.000 (38% -> sem alerta)
    repo.activeProUsers = [
      {
        userId: "user-pro-90",
        email: "pro@exemplo.com.br",
        name: "Ana Host",
        annualRevenueCents: 24_500_000,
      },
      {
        userId: "user-pro-low",
        email: "baixo@exemplo.com.br",
        name: "Carlos Host",
        annualRevenueCents: 10_000_000,
      },
    ];

    const sentRequests: Array<{ url: string; headers: HeadersInit | undefined; body: string }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("api.bcb.gov.br")) {
        return new Response(
          JSON.stringify([
            { data: "01/01/2027", valor: "9,00" },
            { data: "01/02/2027", valor: "0,50" },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      sentRequests.push({
        url,
        headers: init?.headers,
        body: String(init?.body ?? ""),
      });
      return new Response(JSON.stringify({ id: "ms_e7_001" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const env = createMockEnv({ MILLIONSEND_API_KEY: "ms_test_key" });

    // Primeiro disparo (novo mês 2027-02): envia E7_2027_90 para user-pro-90
    const run1 = await runIpcaCronJob(env, {
      repo,
      fetchImpl: fetchMock,
      nowMs: 1_800_000_000_000,
    });

    expect(run1.sync.isNewMonth).toBe(true);
    expect(run1.alertsSent).toBe(1);
    expect(run1.alertsSkipped).toBe(0);
    expect(sentRequests).toHaveLength(1);
    expect(sentRequests[0]!.url).toBe("https://api.millionsend.com/emails");
    expect(repo.emailLogs.has("user-pro-90::E7_2027_90")).toBe(true);

    // Simula novo mês 2027-03 mas ainda no mesmo degrau 90% -> deve pular (dedupe)
    const fetchMonth3 = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("api.bcb.gov.br")) {
        return new Response(
          JSON.stringify([
            { data: "01/01/2027", valor: "9,00" },
            { data: "01/02/2027", valor: "0,50" },
            { data: "01/03/2027", valor: "0,10" },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error("Não deveria chamar MillionSend novamente para E7_2027_90");
    });

    const run2 = await runIpcaCronJob(env, {
      repo,
      fetchImpl: fetchMonth3,
      nowMs: 1_802_000_000_000,
    });

    expect(run2.sync.isNewMonth).toBe(true);
    expect(run2.alertsSent).toBe(0);
    expect(run2.alertsSkipped).toBe(1);
  });
});
