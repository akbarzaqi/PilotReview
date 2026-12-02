import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  constantTimeEqual,
  createRequireAuth,
  createSessionToken,
  DEFAULT_SESSION_TTL_SEC,
  OAUTH_STATE_COOKIE_NAME,
  parseCookieHeader,
  SESSION_COOKIE_NAME,
} from "../middleware/auth.js";
import type { AuthStore } from "../services/dashboard-store.js";

const OAUTH_STATE_TTL_SEC = 600; // 10 minutes
const GITHUB_FETCH_TIMEOUT_MS = 10_000;

export interface OAuthUserProfile {
  githubUserId: number;
  login: string;
  name?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
}

export interface AuthRouteDeps {
  githubClientId: string;
  githubClientSecret: string;
  githubCallbackUrl: string;
  webAppUrl: string;
  sessionSecret: string;
  sessionTtlSec?: number;
  isProduction?: boolean;
  store: AuthStore;
  exchangeOAuthCode?: (code: string) => Promise<OAuthUserProfile>;
}

const callbackQuerySchema = z.object({
  code: z.string().min(1).optional(),
  state: z.string().min(1).optional(),
  error: z.string().optional(),
});

const githubTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().optional(),
  scope: z.string().optional(),
});

const githubUserResponseSchema = z.object({
  id: z.number().int().positive(),
  login: z.string().min(1),
  name: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  avatar_url: z.string().url().nullable().optional(),
});

function buildCookie(
  name: string,
  value: string,
  options: { maxAge: number; secure: boolean },
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${options.maxAge}`,
  ];
  if (options.secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

async function defaultExchangeOAuthCode(
  code: string,
  deps: Pick<
    AuthRouteDeps,
    "githubClientId" | "githubClientSecret" | "githubCallbackUrl"
  >,
): Promise<OAuthUserProfile> {
  const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      client_id: deps.githubClientId,
      client_secret: deps.githubClientSecret,
      code,
      redirect_uri: deps.githubCallbackUrl,
    }),
    signal: AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS),
  });

  if (!tokenRes.ok) {
    throw new Error(`GitHub OAuth token exchange failed (${tokenRes.status})`);
  }

  const tokenJson = githubTokenResponseSchema.parse(await tokenRes.json());

  const userRes = await fetch("https://api.github.com/user", {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${tokenJson.access_token}`,
      "User-Agent": "PilotReview",
    },
    signal: AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS),
  });

  if (!userRes.ok) {
    throw new Error(`GitHub user profile fetch failed (${userRes.status})`);
  }

  const userJson = githubUserResponseSchema.parse(await userRes.json());
  return {
    githubUserId: userJson.id,
    login: userJson.login,
    name: userJson.name ?? null,
    email: userJson.email ?? null,
    avatarUrl: userJson.avatar_url ?? null,
  };
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  deps: AuthRouteDeps,
): Promise<void> {
  const isProduction = deps.isProduction ?? process.env.NODE_ENV === "production";
  const sessionTtlSec = deps.sessionTtlSec ?? DEFAULT_SESSION_TTL_SEC;
  const requireAuth = createRequireAuth(deps.sessionSecret);
  const exchangeCode =
    deps.exchangeOAuthCode ??
    ((code: string) => defaultExchangeOAuthCode(code, deps));

  app.get("/api/auth/github", async (_request, reply) => {
    const state = randomBytes(32).toString("hex");
    const authorizeUrl = new URL("https://github.com/login/oauth/authorize");
    authorizeUrl.searchParams.set("client_id", deps.githubClientId);
    authorizeUrl.searchParams.set("redirect_uri", deps.githubCallbackUrl);
    authorizeUrl.searchParams.set("scope", "read:user user:email");
    authorizeUrl.searchParams.set("state", state);

    reply.header(
      "Set-Cookie",
      buildCookie(OAUTH_STATE_COOKIE_NAME, state, {
        maxAge: OAUTH_STATE_TTL_SEC,
        secure: isProduction,
      }),
    );
    return reply.redirect(authorizeUrl.toString());
  });

  app.get("/api/auth/github/callback", async (request, reply) => {
    const parsedQuery = callbackQuerySchema.safeParse(request.query);
    const clearStateCookie = buildCookie(OAUTH_STATE_COOKIE_NAME, "", {
      maxAge: 0,
      secure: isProduction,
    });

    if (!parsedQuery.success || parsedQuery.data.error) {
      reply.header("Set-Cookie", clearStateCookie);
      return reply.code(400).send({ error: "OAuth authorization failed" });
    }

    const { code, state } = parsedQuery.data;
    const cookies = parseCookieHeader(request.headers.cookie);
    const cookieState = cookies[OAUTH_STATE_COOKIE_NAME];

    if (!code || !state || !cookieState || !constantTimeEqual(state, cookieState)) {
      request.log.warn("Rejected GitHub OAuth callback due to state mismatch");
      reply.header("Set-Cookie", clearStateCookie);
      return reply.code(400).send({ error: "Invalid OAuth state" });
    }

    let profile: OAuthUserProfile;
    try {
      profile = await exchangeCode(code);
    } catch (error) {
      request.log.warn(
        { err: error instanceof Error ? error.message : "unknown" },
        "GitHub OAuth code exchange failed",
      );
      reply.header("Set-Cookie", clearStateCookie);
      return reply.code(502).send({ error: "OAuth exchange failed" });
    }

    const user = await deps.store.upsertUser(profile);
    const token = createSessionToken(
      {
        userId: user.id,
        githubUserId: user.githubUserId,
        login: user.login,
        avatarUrl: user.avatarUrl,
      },
      deps.sessionSecret,
      sessionTtlSec,
    );

    const sessionCookie = buildCookie(SESSION_COOKIE_NAME, token, {
      maxAge: sessionTtlSec,
      secure: isProduction,
    });

    reply.header("Set-Cookie", [clearStateCookie, sessionCookie]);
    const dashboardUrl = `${deps.webAppUrl.replace(/\/+$/, "")}/dashboard`;
    return reply.redirect(dashboardUrl);
  });

  app.get(
    "/api/auth/me",
    { preHandler: requireAuth },
    async (request, reply) => {
      const sessionUser = request.user;
      if (!sessionUser) {
        return reply.code(401).send({ error: "Unauthorized" });
      }

      const dbUser = await deps.store.getUserById(sessionUser.userId);
      if (!dbUser) {
        return reply.code(401).send({ error: "Unauthorized" });
      }

      return reply.code(200).send({ user: dbUser });
    },
  );

  app.post("/api/auth/logout", async (_request, reply) => {
    reply.header(
      "Set-Cookie",
      buildCookie(SESSION_COOKIE_NAME, "", {
        maxAge: 0,
        secure: isProduction,
      }),
    );
    return reply.code(200).send({ status: "ok" });
  });
}
