import type { MiddlewareHandler } from "hono";
import { createAuth } from "../auth";
import type { Env } from "../env";
import {
  type EntitlementTier,
  getEntitlementForUser,
  hasRequiredTier,
  isProActive,
  resolveEffectiveTier,
  type UserEntitlement,
} from "../lib/entitlements";

export {
  type EntitlementTier,
  hasRequiredTier,
  isProActive,
  resolveEffectiveTier,
  type UserEntitlement,
};

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  image?: string | null;
}

export interface AuthSession {
  id: string;
  userId: string;
  expiresAt: Date;
  token?: string;
}

export interface AuthVariables {
  user: AuthUser;
  session: AuthSession;
  entitlement: UserEntitlement;
  now: () => number;
  cspNonce?: string;
}

export interface AppBindings {
  Bindings: Env;
  Variables: AuthVariables;
}

export interface AuthMiddlewareDeps {
  getSession?: (
    env: Env,
    headers: Headers
  ) => Promise<{ user: AuthUser; session: AuthSession } | null>;
  getEntitlement?: (env: Env, userId: string) => Promise<UserEntitlement>;
  now?: () => number;
}

async function defaultGetSession(
  env: Env,
  headers: Headers
): Promise<{ user: AuthUser; session: AuthSession } | null> {
  const auth = createAuth(env);
  const result = await auth.api.getSession({ headers });
  if (!result?.user || !result?.session) {
    return null;
  }
  return {
    user: {
      id: result.user.id,
      email: result.user.email,
      name: result.user.name,
      emailVerified: Boolean(result.user.emailVerified),
      image: result.user.image ?? null,
    },
    session: {
      id: result.session.id,
      userId: result.session.userId,
      expiresAt:
        result.session.expiresAt instanceof Date
          ? result.session.expiresAt
          : new Date(result.session.expiresAt),
      token: result.session.token,
    },
  };
}

async function defaultGetEntitlement(
  env: Env,
  userId: string
): Promise<UserEntitlement> {
  return getEntitlementForUser(env.DB, userId);
}

export function createAuthMiddlewares(deps: AuthMiddlewareDeps = {}) {
  const resolveSession = deps.getSession ?? defaultGetSession;
  const resolveEntitlement = deps.getEntitlement ?? defaultGetEntitlement;
  const now = deps.now ?? Date.now;

  const requireAuth: MiddlewareHandler<AppBindings> = async (c, next) => {
    const authResult = await resolveSession(c.env, c.req.raw.headers);
    if (!authResult) {
      return c.json({ code: "UNAUTHENTICATED" }, 401);
    }

    const entitlement = await resolveEntitlement(c.env, authResult.user.id);
    c.set("user", authResult.user);
    c.set("session", authResult.session);
    c.set("entitlement", entitlement);
    c.set("now", now);

    await next();
  };

  const requireTier = (
    requiredTier: "LITE" | "PRO"
  ): MiddlewareHandler<AppBindings> => {
    return async (c, next) => {
      let user = c.get("user") as AuthUser | undefined;
      let entitlement = c.get("entitlement") as UserEntitlement | undefined;

      if (!user || !entitlement) {
        const authResult = await resolveSession(c.env, c.req.raw.headers);
        if (!authResult) {
          return c.json({ code: "UNAUTHENTICATED" }, 401);
        }
        user = authResult.user;
        entitlement = await resolveEntitlement(c.env, authResult.user.id);
        c.set("user", user);
        c.set("session", authResult.session);
        c.set("entitlement", entitlement);
        c.set("now", now);
      }

      if (!hasRequiredTier(entitlement, requiredTier, now())) {
        if (requiredTier === "PRO") {
          return c.json({ code: "PRO_REQUIRED" }, 403);
        }
        return c.json({ code: "LITE_REQUIRED" }, 403);
      }

      await next();
    };
  };

  return { requireAuth, requireTier };
}

const defaultMiddlewares = createAuthMiddlewares();
export const requireAuth = defaultMiddlewares.requireAuth;
export const requireTier = defaultMiddlewares.requireTier;
