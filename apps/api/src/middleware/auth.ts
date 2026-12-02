import { createHmac, timingSafeEqual } from "node:crypto";
import type {
  FastifyReply,
  FastifyRequest,
  preHandlerHookHandler,
} from "fastify";
import { z } from "zod";

export const SESSION_COOKIE_NAME = "rp_session";
export const OAUTH_STATE_COOKIE_NAME = "rp_oauth_state";
export const MIN_SESSION_SECRET_LENGTH = 16;
export const DEFAULT_SESSION_TTL_SEC = 60 * 60 * 24 * 7; // 7 days

const TOKEN_VERSION = "v1";
const CLOCK_SKEW_TOLERANCE_SEC = 60;

export interface SessionUser {
  userId: string;
  githubUserId: number;
  login: string;
  avatarUrl?: string | null;
}

const sessionPayloadSchema = z.object({
  userId: z.string().min(1),
  githubUserId: z.number().int().positive(),
  login: z.string().min(1),
  avatarUrl: z.string().nullable().optional(),
  iat: z.number().int().nonnegative(),
  exp: z.number().int().positive(),
});

declare module "fastify" {
  interface FastifyRequest {
    user?: SessionUser;
  }
}

export class ForbiddenError extends Error {
  readonly statusCode = 403;

  constructor(message = "Forbidden") {
    super(message);
    this.name = "ForbiddenError";
  }
}

function isValidSecret(secret: string): boolean {
  return typeof secret === "string" && secret.trim().length >= MIN_SESSION_SECRET_LENGTH;
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

function signSegment(signingInput: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(signingInput, "utf8").digest();
}

/**
 * Creates a stateless HMAC-SHA256 signed session token (`v1.<payload>.<sig>`).
 * Fails closed when the signing secret is empty or shorter than 16 characters.
 */
export function createSessionToken(
  payload: SessionUser,
  secret: string,
  ttlSec: number = DEFAULT_SESSION_TTL_SEC,
  nowSec: number = Math.floor(Date.now() / 1000),
): string {
  if (!isValidSecret(secret)) {
    throw new Error(
      `Session secret must be at least ${MIN_SESSION_SECRET_LENGTH} characters`,
    );
  }
  if (!Number.isFinite(ttlSec) || ttlSec <= 0) {
    throw new Error("Session TTL must be a positive number of seconds");
  }

  const iat = Math.floor(nowSec);
  const exp = iat + Math.floor(ttlSec);
  const claims = sessionPayloadSchema.parse({
    userId: payload.userId,
    githubUserId: payload.githubUserId,
    login: payload.login,
    avatarUrl: payload.avatarUrl ?? null,
    iat,
    exp,
  });

  const payloadB64 = Buffer.from(JSON.stringify(claims), "utf8").toString(
    "base64url",
  );
  const signingInput = `${TOKEN_VERSION}.${payloadB64}`;
  const sigB64 = signSegment(signingInput, secret).toString("base64url");
  return `${signingInput}.${sigB64}`;
}

/**
 * Verifies an HMAC-SHA256 signed session token using constant-time comparison
 * and explicit expiration validation. Returns `null` on any invalid or expired token.
 */
export function verifySessionToken(
  token: string | undefined | null,
  secret: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): SessionUser | null {
  if (!token || typeof token !== "string" || !isValidSecret(secret)) {
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    return null;
  }

  const [version, payloadB64, sigB64] = parts;
  if (version !== TOKEN_VERSION || !payloadB64 || !sigB64) {
    return null;
  }

  const expectedSig = signSegment(`${version}.${payloadB64}`, secret);
  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, "base64url");
  } catch {
    return null;
  }

  if (
    providedSig.length !== expectedSig.length ||
    !timingSafeEqual(expectedSig, providedSig)
  ) {
    return null;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8"),
    );
  } catch {
    return null;
  }

  const parsed = sessionPayloadSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return null;
  }

  const { exp, iat, userId, githubUserId, login, avatarUrl } = parsed.data;
  const now = Math.floor(nowSec);
  if (now >= exp || iat > now + CLOCK_SKEW_TOLERANCE_SEC) {
    return null;
  }

  return {
    userId,
    githubUserId,
    login,
    avatarUrl: avatarUrl ?? null,
  };
}

/**
 * Parses an HTTP `Cookie` header into a key-value map.
 */
export function parseCookieHeader(
  cookieHeader: string | string[] | undefined,
): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) {
    return cookies;
  }

  const raw = Array.isArray(cookieHeader)
    ? cookieHeader.join("; ")
    : cookieHeader;

  for (const part of raw.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const name = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    if (!name) {
      continue;
    }
    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      cookies[name] = rawValue;
    }
  }

  return cookies;
}

/**
 * Extracts a session token from the `rp_session` cookie or `Authorization: Bearer` header.
 */
export function extractSessionToken(request: FastifyRequest): string | undefined {
  const cookies = parseCookieHeader(request.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    return cookieToken;
  }

  const authHeader = request.headers.authorization;
  const rawAuth = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (!rawAuth) {
    return undefined;
  }

  const match = /^Bearer\s+(\S+)$/i.exec(rawAuth.trim());
  return match?.[1];
}

/**
 * Fastify preHandler enforcing authenticated session access.
 * Attaches `request.user` on success or replies with `401 { error: "Unauthorized" }`.
 */
export function createRequireAuth(secret: string): preHandlerHookHandler {
  return async function requireAuth(
    request: FastifyRequest,
    reply: FastifyReply,
  ) {
    const token = extractSessionToken(request);
    const user = verifySessionToken(token, secret);
    if (!user) {
      return reply.code(401).send({ error: "Unauthorized" });
    }
    request.user = user;
  };
}

/**
 * Enforces tenant isolation on repository-scoped resources.
 * Throws `ForbiddenError` (HTTP 403) whenever the repository owner does not match the caller.
 */
export function assertRepoAccess(
  repoOwnerUserId: string | null | undefined,
  sessionUserId: string,
): void {
  if (!repoOwnerUserId || repoOwnerUserId !== sessionUserId) {
    throw new ForbiddenError("Forbidden");
  }
}
