import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertCardTokenXor, createAbacatePayClient } from "./abacatepay";
import {
  decryptCardToken,
  encryptCardToken,
  hmacSha256Base64,
  sha256Hex,
  timingSafeEqual,
} from "./crypto";
import {
  buildMetaUserData,
  normalizeMetaEmail,
  normalizeMetaFirstName,
  normalizeMetaPhone,
  sendMetaCapiEvent,
} from "./tracking-capi";
import { verifyTurnstileToken } from "./turnstile";

// Chave de 32 bytes (256 bits) exclusiva para testes
const TEST_AES_KEY_B64 = btoa("0123456789abcdef0123456789abcdef");

afterEach(() => {
  vi.restoreAllMocks();
});

describe("IB-009 — Crypto AES-GCM, AbacatePay XOR e Turnstile", () => {
  it("encryptCardToken / decryptCardToken faz roundtrip e gera IV distinto por chamada", async () => {
    const plain = "card_tok_live_9876543210";
    const c1 = await encryptCardToken(plain, TEST_AES_KEY_B64);
    const c2 = await encryptCardToken(plain, TEST_AES_KEY_B64);

    expect(c1).not.toBe(c2);
    expect(c1.split(".")[1]).not.toBe(c2.split(".")[1]); // IVs distintos
    expect(await decryptCardToken(c1, TEST_AES_KEY_B64)).toBe(plain);
    expect(await decryptCardToken(c2, TEST_AES_KEY_B64)).toBe(plain);
  });

  it("decryptCardToken rejeita ciphertext adulterado", async () => {
    const enc = await encryptCardToken("card_tok_secret", TEST_AES_KEY_B64);
    const parts = enc.split(".");
    const tampered = `${parts[0]}.${parts[1]}.${parts[2]!.slice(0, -2)}AA`;
    await expect(decryptCardToken(tampered, TEST_AES_KEY_B64)).rejects.toThrow();
  });

  it("AbacatePay lança erro imediato quando token e cardToken são passados juntos ou ambos ausentes", async () => {
    expect(() =>
      assertCardTokenXor({ token: "ctok_1", cardToken: "ctoken_1" })
    ).toThrow(/simultaneamente/);
    expect(() => assertCardTokenXor({})).toThrow(/exatamente um/);

    const client = createAbacatePayClient({ ENVIRONMENT: "dev" });
    await expect(
      client.createCardCharge({
        amountCents: 9700,
        token: "ctok_1",
        cardToken: "ctoken_1",
        installmentCount: 1,
      })
    ).rejects.toThrow(/simultaneamente/);
  });

  it("AbacatePay falha fechado fora do ambiente local sem ABACATEPAY_API_KEY", async () => {
    const client = createAbacatePayClient({
      ENVIRONMENT: "production",
      BETTER_AUTH_URL: "https://imovelblindado.com.br",
    });

    await expect(
      client.createCardCharge({
        amountCents: 9700,
        token: "ctok_1",
        installmentCount: 1,
      })
    ).rejects.toThrow(/ABACATEPAY_API_KEY/);
  });

  it("Turnstile faz bypass apenas em ambiente local com secret vazio; falha fechado em produção", async () => {
    const localBypass = await verifyTurnstileToken("", "127.0.0.1", "", {
      ENVIRONMENT: "dev",
    });
    expect(localBypass).toEqual({ ok: true, bypassed: true });

    const prodFail = await verifyTurnstileToken("tok", "1.2.3.4", "", {
      ENVIRONMENT: "production",
    });
    expect(prodFail.ok).toBe(false);
    expect(prodFail.errorCodes).toContain("missing-secret-key");

    const fetchSpy = vi.fn(
      async () =>
        new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
    );
    const verified = await verifyTurnstileToken(
      "valid-token",
      "203.0.113.10",
      "secret-key",
      { ENVIRONMENT: "production" },
      fetchSpy
    );
    expect(verified).toEqual({ ok: true });
    expect(fetchSpy).toHaveBeenCalledOnce();

    // Chave secreta de TESTE da Cloudflare em produção = bypass disfarçado -> falha fechado
    const testSecretProd = await verifyTurnstileToken(
      "XXXX.DUMMY.TOKEN.XXXX",
      "203.0.113.10",
      "1x0000000000000000000000000000000AA",
      { ENVIRONMENT: "production" },
      fetchSpy
    );
    expect(testSecretProd).toEqual({
      ok: false,
      errorCodes: ["test-secret-in-production"],
    });
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it("timingSafeEqual e hmacSha256Base64 validam corretamente", async () => {
    const sig = await hmacSha256Base64('{"id":"evt_1"}', "pub_key_123");
    const sig2 = await hmacSha256Base64('{"id":"evt_1"}', "pub_key_123");
    const sigDiff = await hmacSha256Base64('{"id":"evt_2"}', "pub_key_123");

    expect(timingSafeEqual(sig, sig2)).toBe(true);
    expect(timingSafeEqual(sig, sigDiff)).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
  });
});

describe("IB-012 — Meta CAPI normalização e hashing SHA-256 (vetores conhecidos)", () => {
  it("normaliza e hasheia em/ph/fn/country com vetores SHA-256 exatos", async () => {
    expect(normalizeMetaEmail("  Ana@Exemplo.COM.BR ")).toBe(
      "ana@exemplo.com.br"
    );
    expect(normalizeMetaPhone("(11) 98765-4321")).toBe("5511987654321");
    expect(normalizeMetaPhone("+55 (21) 99999-0000")).toBe("5521999990000");
    expect(normalizeMetaFirstName("  José Álvares  ")).toBe("jose");

    // Vetor conhecido SHA-256("test@example.com") e cross-check via node:crypto
    expect(await sha256Hex("test@example.com")).toBe(
      "973dfe463ec85785f5f95af5ba3906eedb2d931c24e69824a89ea65dba4e813b"
    );
    const expectedBr = createHash("sha256").update("br").digest("hex");
    expect(await sha256Hex("br")).toBe(expectedBr);

    const userData = await buildMetaUserData({
      email: "  TEST@Example.com ",
      phone: "(11) 91234-5678",
      name: "João Silva",
      clientIpAddress: "203.0.113.5",
      clientUserAgent: "Mozilla/5.0",
      fbp: "fb.1.1700000000.123",
      fbc: "fb.1.1700000000.abc",
    });

    expect(userData.em).toEqual([
      "973dfe463ec85785f5f95af5ba3906eedb2d931c24e69824a89ea65dba4e813b",
    ]);
    expect(userData.ph).toEqual([
      createHash("sha256").update("5511912345678").digest("hex"),
    ]);
    expect(userData.fn).toEqual([
      createHash("sha256").update("joao").digest("hex"),
    ]);
    expect(userData.country).toEqual([expectedBr]);
    expect(userData.fbp).toBe("fb.1.1700000000.123");
    expect(userData.fbc).toBe("fb.1.1700000000.abc");
  });

  it("sendMetaCapiEvent faz no-op logado quando credenciais ausentes e envia POST quando configuradas", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const fetchSpy = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ events_received: 1 }), { status: 200 })
    );

    const skipped = await sendMetaCapiEvent(
      { META_PIXEL_ID: "", META_CAPI_TOKEN: "" },
      {
        eventName: "Purchase",
        eventId: "evt_noop",
        userData: { email: "sigiloso@exemplo.com" },
        customData: { currency: "BRL", value: 97 },
      },
      fetchSpy
    );
    expect(skipped).toEqual({ sent: false, skipped: true });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain(
      "sigiloso@exemplo.com"
    );

    const sent = await sendMetaCapiEvent(
      { META_PIXEL_ID: "123456", META_CAPI_TOKEN: "tok_meta" },
      {
        eventName: "Purchase",
        eventId: "evt_real",
        eventSourceUrl: "https://imovelblindado.com.br/checkout",
        userData: { email: "test@example.com" },
        customData: { currency: "BRL", value: 144 },
      },
      fetchSpy
    );
    expect(sent).toEqual({ sent: true, status: 200 });
    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url] = fetchSpy.mock.calls[0]!;
    expect(url).toBe(
      "https://graph.facebook.com/v21.0/123456/events?access_token=tok_meta"
    );
  });
});
