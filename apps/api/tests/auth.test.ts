import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import {
  assertRepoAccess,
  createSessionToken,
  ForbiddenError,
  OAUTH_STATE_COOKIE_NAME,
  parseCookieHeader,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from "../src/middleware/auth.js";
import {
  registerAuthRoutes,
  type AuthRouteDeps,
} from "../src/routes/auth.js";
import type { AuthStore, AuthUserRecord } from "../src/services/dashboard-store.js";

const SESSION_SECRET = "super-secret-session-signing-key-32bytes";

const ALICE_USER: AuthUserRecord = {
  id: "11111111-1111-4111-8111-111111111111",
  githubUserId: 1001,
  login: "alice",
  name: "Alice Dev",
  email: "alice@example.com",
  avatarUrl: "https://avatars.githubusercontent.com/u/1001",
};

function createMockAuthStore(): AuthStore {
  return {
    upsertUser: vi.fn(async () => ALICE_USER),
    getUserById: vi.fn(async (id: string) =>
      id === ALICE_USER.id ? ALICE_USER : null,
    ),
  };
}

async function createAuthTestApp(overrides: Partial<AuthRouteDeps> = {}) {
  const app = Fastify({ logger: false });
  const store = createMockAuthStore();
  const exchangeOAuthCode = vi.fn(async () => ({
    githubUserId: ALICE_USER.githubUserId,
    login: ALICE_USER.login,
    name: ALICE_USER.name,
    email: ALICE_USER.email,
    avatarUrl: ALICE_USER.avatarUrl,
  }));

  await registerAuthRoutes(app, {
    githubClientId: "gh-client-id",
    githubClientSecret: "gh-client-secret",
    githubCallbackUrl: "http://localhost:3001/api/auth/github/callback",
    webAppUrl: "http://localhost:3000",
    sessionSecret: SESSION_SECRET,
    isProduction: false,
    store,
    exchangeOAuthCode,
    ...overrides,
  });

  return { app, store, exchangeOAuthCode };
}

function getSetCookies(header: string | string[] | undefined): string[] {
  if (!header) return [];
  return Array.isArray(header) ? header : [header];
}

describe("session token signing and verification", () => {
  it("signs and verifies a valid session token", () => {
    const now = 1_700_000_000;
    const token = createSessionToken(
      {
        userId: ALICE_USER.id,
        githubUserId: ALICE_USER.githubUserId,
        login: ALICE_USER.login,
        avatarUrl: ALICE_USER.avatarUrl,
      },
      SESSION_SECRET,
      3600,
      now,
    );

    const verified = verifySessionToken(token, SESSION_SECRET, now + 60);
    expect(verified).toEqual({
      userId: ALICE_USER.id,
      githubUserId: ALICE_USER.githubUserId,
      login: ALICE_USER.login,
      avatarUrl: ALICE_USER.avatarUrl,
    });
  });

  it("rejects expired tokens", () => {
    const now = 1_700_000_000;
    const token = createSessionToken(
      {
        userId: ALICE_USER.id,
        githubUserId: ALICE_USER.githubUserId,
        login: ALICE_USER.login,
      },
      SESSION_SECRET,
      60,
      now,
    );

    expect(verifySessionToken(token, SESSION_SECRET, now + 60)).toBeNull();
    expect(verifySessionToken(token, SESSION_SECRET, now + 120)).toBeNull();
  });

  it("rejects tampered payload or signature and wrong secret", () => {
    const now = 1_700_000_000;
    const token = createSessionToken(
      {
        userId: ALICE_USER.id,
        githubUserId: ALICE_USER.githubUserId,
        login: ALICE_USER.login,
      },
      SESSION_SECRET,
      3600,
      now,
    );

    const [version, payloadB64, sigB64] = token.split(".");
    const tamperedPayload = Buffer.from(
      JSON.stringify({
        userId: "99999999-9999-4999-8999-999999999999",
        githubUserId: 9999,
        login: "mallory",
        iat: now,
        exp: now + 3600,
      }),
      "utf8",
    ).toString("base64url");

    expect(
      verifySessionToken(`${version}.${tamperedPayload}.${sigB64}`, SESSION_SECRET, now),
    ).toBeNull();
    expect(
      verifySessionToken(`${version}.${payloadB64}.invalid-sig`, SESSION_SECRET, now),
    ).toBeNull();
    expect(
      verifySessionToken(token, "different-secret-at-least-16-chars", now),
    ).toBeNull();
  });

  it("fails closed on empty or short secrets", () => {
    expect(() =>
      createSessionToken(
        { userId: ALICE_USER.id, githubUserId: 1001, login: "alice" },
        "",
      ),
    ).toThrow();
    expect(() =>
      createSessionToken(
        { userId: ALICE_USER.id, githubUserId: 1001, login: "alice" },
        "too-short",
      ),
    ).toThrow();

    const token = createSessionToken(
      { userId: ALICE_USER.id, githubUserId: 1001, login: "alice" },
      SESSION_SECRET,
    );
    expect(verifySessionToken(token, "")).toBeNull();
    expect(verifySessionToken(token, "short")).toBeNull();
  });

  it("parses Cookie headers and enforces assertRepoAccess", () => {
    expect(parseCookieHeader("a=1; rp_session=tok%3Dval; empty=")).toEqual({
      a: "1",
      rp_session: "tok=val",
      empty: "",
    });

    expect(() => assertRepoAccess(ALICE_USER.id, ALICE_USER.id)).not.toThrow();
    expect(() => assertRepoAccess("other-user-id", ALICE_USER.id)).toThrow(
      ForbiddenError,
    );
    expect(() => assertRepoAccess(null, ALICE_USER.id)).toThrow(ForbiddenError);
  });
});

describe("Auth routes", () => {
  it("GET /api/auth/github sets OAuth state cookie and redirects to GitHub", async () => {
    const { app } = await createAuthTestApp();

    const res = await app.inject({
      method: "GET",
      url: "/api/auth/github",
    });

    expect(res.statusCode).toBe(302);
    const location = res.headers.location;
    expect(location).toBeTruthy();

    const redirectUrl = new URL(String(location));
    expect(redirectUrl.origin).toBe("https://github.com");
    expect(redirectUrl.pathname).toBe("/login/oauth/authorize");
    expect(redirectUrl.searchParams.get("client_id")).toBe("gh-client-id");

    const stateParam = redirectUrl.searchParams.get("state");
    expect(stateParam).toBeTruthy();

    const cookies = getSetCookies(res.headers["set-cookie"]);
    const stateCookie = cookies.find((c) =>
      c.startsWith(`${OAUTH_STATE_COOKIE_NAME}=`),
    );
    expect(stateCookie).toContain(`${OAUTH_STATE_COOKIE_NAME}=${stateParam}`);
    expect(stateCookie).toContain("HttpOnly");
    expect(stateCookie).toContain("SameSite=Lax");
    expect(stateCookie).toContain("Path=/");
  });

  it("GET /api/auth/github/callback rejects mismatched OAuth state (CSRF)", async () => {
    const { app, exchangeOAuthCode } = await createAuthTestApp();

    const res = await app.inject({
      method: "GET",
      url: "/api/auth/github/callback?code=oauth-code-123&state=attacker-state",
      headers: {
        cookie: `${OAUTH_STATE_COOKIE_NAME}=expected-state`,
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "Invalid OAuth state" });
    expect(exchangeOAuthCode).not.toHaveBeenCalled();
  });

  it("GET /api/auth/github/callback exchanges code, upserts user, sets session cookie, and redirects", async () => {
    const { app, store, exchangeOAuthCode } = await createAuthTestApp();

    const res = await app.inject({
      method: "GET",
      url: "/api/auth/github/callback?code=valid-code&state=matching-state",
      headers: {
        cookie: `${OAUTH_STATE_COOKIE_NAME}=matching-state`,
      },
    });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("http://localhost:3000/dashboard");
    expect(exchangeOAuthCode).toHaveBeenCalledWith("valid-code");
    expect(store.upsertUser).toHaveBeenCalledWith({
      githubUserId: ALICE_USER.githubUserId,
      login: ALICE_USER.login,
      name: ALICE_USER.name,
      email: ALICE_USER.email,
      avatarUrl: ALICE_USER.avatarUrl,
    });

    const cookies = getSetCookies(res.headers["set-cookie"]);
    const sessionCookie = cookies.find((c) =>
      c.startsWith(`${SESSION_COOKIE_NAME}=`),
    );
    expect(sessionCookie).toBeTruthy();
    expect(sessionCookie).toContain("HttpOnly");
    expect(sessionCookie).toContain("SameSite=Lax");
    expect(sessionCookie).toContain("Path=/");
  });

  it("GET /api/auth/me returns 401 without valid session and 200 with valid session", async () => {
    const { app } = await createAuthTestApp();

    const unauthRes = await app.inject({
      method: "GET",
      url: "/api/auth/me",
    });
    expect(unauthRes.statusCode).toBe(401);
    expect(unauthRes.json()).toEqual({ error: "Unauthorized" });

    const token = createSessionToken(
      {
        userId: ALICE_USER.id,
        githubUserId: ALICE_USER.githubUserId,
        login: ALICE_USER.login,
        avatarUrl: ALICE_USER.avatarUrl,
      },
      SESSION_SECRET,
    );

    const cookieRes = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${token}`,
      },
    });
    expect(cookieRes.statusCode).toBe(200);
    expect(cookieRes.json()).toEqual({ user: ALICE_USER });

    const bearerRes = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: {
        authorization: `Bearer ${token}`,
      },
    });
    expect(bearerRes.statusCode).toBe(200);
    expect(bearerRes.json()).toEqual({ user: ALICE_USER });
  });

  it("POST /api/auth/logout clears the session cookie with Max-Age=0", async () => {
    const { app } = await createAuthTestApp();

    const res = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
    });

    expect(res.statusCode).toBe(200);
    const cookies = getSetCookies(res.headers["set-cookie"]);
    const cleared = cookies.find((c) =>
      c.startsWith(`${SESSION_COOKIE_NAME}=`),
    );
    expect(cleared).toContain(`${SESSION_COOKIE_NAME}=;`);
    expect(cleared).toContain("Max-Age=0");
    expect(cleared).toContain("HttpOnly");
  });
});
