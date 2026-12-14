import { Hono, type MiddlewareHandler } from "hono";
import { toEffectiveEntitlement } from "../lib/entitlements";
import type { AppBindings } from "../middleware/require-auth";

export function createMeRoutes(requireAuth: MiddlewareHandler<AppBindings>) {
  const routes = new Hono<AppBindings>();

  routes.get("/api/me", requireAuth, (c) => {
    const user = c.var.user;
    const entitlement = c.var.entitlement;
    const nowMs = c.var.now ? c.var.now() : Date.now();

    return c.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name || null,
      },
      entitlement: toEffectiveEntitlement(entitlement, nowMs),
    });
  });

  return routes;
}
