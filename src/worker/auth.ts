import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink } from "better-auth/plugins/magic-link";
import { type CookieOptions, serializeSignedCookie } from "better-call";
import { createDb } from "./db";
import * as schema from "./db/schema";
import type { Env } from "./env";
import { sendEmail } from "./lib/millionsend";
import { isLocalEnvironment } from "./lib/runtime-env";

let ephemeralDevSecret: string | null = null;

/**
 * `BETTER_AUTH_SECRET` é obrigatório fora de ambiente local explícito.
 * Sem ele, só aceitamos um segredo ALEATÓRIO por isolate (nunca um valor fixo/
 * derivável do código) e apenas em ambiente local (`isLocalEnvironment`). Em
 * qualquer outro cenário a criação do auth falha fechada.
 */
export function resolveAuthSecret(
  env: Pick<Env, "BETTER_AUTH_SECRET" | "ENVIRONMENT" | "BETTER_AUTH_URL">
): string {
  const secret = env.BETTER_AUTH_SECRET?.trim();
  if (secret) {
    return secret;
  }

  const isLocal = isLocalEnvironment(env);

  if (!isLocal) {
    throw new Error(
      "BETTER_AUTH_SECRET é obrigatório fora do ambiente local (defina via `wrangler secret put BETTER_AUTH_SECRET`)."
    );
  }

  if (!ephemeralDevSecret) {
    console.warn(
      "[auth] BETTER_AUTH_SECRET não definido; usando segredo aleatório efêmero (apenas dev local; sessões expiram ao reiniciar). Configure .dev.vars."
    );
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    ephemeralDevSecret = Array.from(bytes, (b) =>
      b.toString(16).padStart(2, "0")
    ).join("");
  }
  return ephemeralDevSecret;
}

export function createAuth(env: Env) {
  const db = createDb(env.DB);
  const baseURL = env.BETTER_AUTH_URL?.trim() || "http://localhost:8787";
  const secret = resolveAuthSecret(env);

  const googleClientId = env.GOOGLE_CLIENT_ID?.trim();
  const googleClientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  const hasGoogleOAuth = Boolean(googleClientId && googleClientSecret);

  return betterAuth({
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema,
    }),
    baseURL,
    secret,
    advanced: {
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip"],
      },
    },
    ...(hasGoogleOAuth
      ? {
          socialProviders: {
            google: {
              clientId: googleClientId!,
              clientSecret: googleClientSecret!,
            },
          },
        }
      : {}),
    plugins: [
      magicLink({
        sendMagicLink: async ({ email, url, token }) => {
          await sendEmail(env, {
            to: email,
            subject:
              "Seu link de acesso ao ImóvelBlindado 2027 (clique para entrar)",
            html: [
              "<div style=\"font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:0 auto;color:#0f172a\">",
              "<h2>Seu acesso ao ImóvelBlindado 2027</h2>",
              "<p>Clique no botão abaixo para entrar na sua conta sem precisar de senha:</p>",
              `<p><a href="${url}" style="display:inline-block;padding:12px 20px;background:#0f172a;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600">Entrar no ImóvelBlindado</a></p>`,
              `<p style="font-size:13px;color:#475569">Se o botão não funcionar, copie e cole este link no navegador:<br/>${url}</p>`,
              "</div>",
            ].join(""),
            text: `Acesse sua conta do ImóvelBlindado 2027 pelo link: ${url}`,
            idempotencyKey: `magic-link:${token}`,
            debugLink: url,
          });
        },
      }),
    ],
  });
}

export type AuthInstance = ReturnType<typeof createAuth>;

export interface CreateSessionForUserOptions {
  ipAddress?: string;
  userAgent?: string;
}

export interface CreatedUserSession {
  session: {
    id: string;
    token: string;
    userId: string;
    expiresAt: Date;
  };
  /** Header `Set-Cookie` pronto para anexar à resposta (auto-login Web2App). */
  setCookie: string;
}

/** Subconjunto do contexto Better Auth usado para emitir a sessão. */
type SessionIssuerAuth = {
  $context: Promise<{
    secret: string;
    authCookies: {
      sessionToken: {
        name: string;
        attributes: CookieOptions;
      };
    };
    sessionConfig: { expiresIn: number };
    internalAdapter: {
      createSession: (
        userId: string,
        dontRememberMe?: boolean,
        override?: Record<string, unknown>
      ) => Promise<{
        id: string;
        token: string;
        userId: string;
        expiresAt: Date;
      }>;
    };
  }>;
};

/**
 * Cria a sessão via `internalAdapter.createSession` e serializa o cookie com o
 * MESMO algoritmo de `setSessionCookie` do Better Auth (`serializeSignedCookie`
 * do better-call: `encodeURIComponent(token + "." + base64(HMAC-SHA256))`),
 * usando nome/atributos de `ctx.authCookies.sessionToken` (prefixo
 * `__Secure-` automático quando a baseURL é https). Coberto por teste de
 * integração que valida o cookie com `auth.api.getSession`.
 */
export async function issueSessionCookie(
  auth: SessionIssuerAuth,
  userId: string,
  options: CreateSessionForUserOptions = {}
): Promise<CreatedUserSession> {
  const ctx = await auth.$context;

  const created = await ctx.internalAdapter.createSession(userId, false, {
    ipAddress: options.ipAddress ?? "",
    userAgent: options.userAgent ?? "",
  });

  const cookieSpec = ctx.authCookies.sessionToken;
  const setCookie = await serializeSignedCookie(
    cookieSpec.name,
    created.token,
    ctx.secret,
    {
      ...cookieSpec.attributes,
      maxAge: ctx.sessionConfig.expiresIn,
    }
  );

  return {
    session: {
      id: created.id,
      token: created.token,
      userId: created.userId,
      expiresAt: created.expiresAt,
    },
    setCookie,
  };
}

/**
 * Auto-login imediato pós-checkout Web2App DR (IB-013): cria uma sessão Better
 * Auth no D1 e devolve o `Set-Cookie` assinado aceito por `auth.api.getSession`.
 */
export async function createSessionForUser(
  env: Env,
  userId: string,
  options: CreateSessionForUserOptions = {}
): Promise<CreatedUserSession> {
  return issueSessionCookie(
    createAuth(env) as unknown as SessionIssuerAuth,
    userId,
    options
  );
}
