import { expect, it, vi } from "vitest";
import { createApp } from "../index";
import type { Env } from "../env";
import type { UserEntitlement } from "../lib/entitlements";

async function request(slug: string, access?: Partial<UserEntitlement>, missing = false) {
  const get = vi.fn(async () => missing ? null : { body: new Response("return {}").body });
  const app = createApp({ authMiddlewareDeps: {
    now: () => 100,
    getSession: async () => access ? {
      user: { id: "u", name: "Ana", email: "ana@example.org", emailVerified: true },
      session: { userId: "u", id: "s", expiresAt: new Date(1000) },
    } : null,
    getEntitlement: async () => ({
      userId: "u", tier: "FREE", liteLifetime: false, hasBumpKit: false,
      proExpiresAt: null, updatedAt: 0, ...access,
    }),
  } });
  const response = await app.request("/api/content/" + slug, {}, { MEDIA_BUCKET: { get } } as unknown as Env);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return { response, get };
}

it("nega acesso antes de consultar o bucket", async () => {
  for (const [slug, access, status] of [
    ["modulo-01", undefined, 401],
    ["modulo-01", {}, 403],
    ["modulo-01", { tier: "PRO", proExpiresAt: 100 }, 403],
    ["kit-bump-carne-leao", { tier: "PRO", proExpiresAt: 101 }, 403],
    ["modulo-07", { tier: "LITE" }, 404],
    ["kit-bump-outro", { hasBumpKit: true }, 404],
    ["..%2Fkits%2Fkit-bump-carne-leao", { tier: "LITE", hasBumpKit: true }, 404],
    ["%2e%2e%2fmodulo-01", { tier: "LITE" }, 404],
    ["modulo-01.js", { tier: "LITE" }, 404],
    ["MODULO-01", { tier: "LITE" }, 404],
    ["manifest", { tier: "LITE" }, 404],
    ["__proto__", { tier: "LITE" }, 404],
  ] as const) {
    const { response, get } = await request(slug, access);
    expect(response.status).toBe(status);
    expect(get).not.toHaveBeenCalled();
  }
});

it("entrega apenas a chave correspondente ao direito efetivo", async () => {
  for (const [slug, access, folder] of [
    ["modulo-01", { tier: "LITE" }, "content"],
    ["modulo-06", { proExpiresAt: 101 }, "content"],
    ["kit-bump-clausulas-91d", { hasBumpKit: true }, "kits"],
  ] as const) {
    const { response, get } = await request(slug, access);
    expect(response.status).toBe(200);
    expect(get).toHaveBeenCalledWith(`guides/${folder}/${slug}.js`);
    expect(response.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(await response.text()).toBe("return {}");
  }
  expect((await request("modulo-01", { tier: "LITE" }, true)).response.status).toBe(404);
});
