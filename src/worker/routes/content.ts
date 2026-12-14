import { Hono, type MiddlewareHandler } from "hono";
import catalog from "../../shared/guides.json";
import { hasRequiredTier } from "../lib/entitlements";
import type { AppBindings } from "../middleware/require-auth";

export function createContentRoutes(requireAuth: MiddlewareHandler<AppBindings>) {
  const routes = new Hono<AppBindings>();
  routes.get("/api/content/:slug", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    await next();
  }, requireAuth, async (c) => {
    const slug = c.req.param("slug");
    const isKit = catalog.kit.some(item => item.slug === slug);
    if (!isKit && !catalog.modules.some(item => item.slug === slug)) {
      return c.json({ code: "NOT_FOUND" }, 404);
    }

    const access = c.get("entitlement");
    if (isKit ? !access.hasBumpKit : !hasRequiredTier(access, "LITE", c.get("now")())) {
      return c.json({ code: isKit ? "BUMP_KIT_REQUIRED" : "LITE_REQUIRED" }, 403);
    }

    const key = `guides/${isKit ? "kits" : "content"}/${slug}.js`;
    const object = await c.env.MEDIA_BUCKET.get(key);
    if (!object) return c.json({ code: "NOT_FOUND" }, 404);
    return c.body(object.body, 200, { "Content-Type": "text/javascript; charset=utf-8" });
  });
  return routes;
}
