import { createHmac, timingSafeEqual } from "node:crypto";

const SIGNATURE_PREFIX = "sha256=";
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;

/**
 * Verifies a GitHub webhook `X-Hub-Signature-256` header against the exact raw
 * request body using HMAC-SHA256 and constant-time comparison.
 *
 * Fails closed on empty secret, missing/malformed header, or length mismatch.
 */
export function verifyGitHubWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  if (!secret || !signatureHeader) {
    return false;
  }

  if (!signatureHeader.startsWith(SIGNATURE_PREFIX)) {
    return false;
  }

  const receivedHex = signatureHeader.slice(SIGNATURE_PREFIX.length);
  if (!SHA256_HEX_REGEX.test(receivedHex)) {
    return false;
  }

  const bodyBuffer = Buffer.isBuffer(rawBody)
    ? rawBody
    : Buffer.from(rawBody, "utf8");

  const expectedDigest = createHmac("sha256", secret)
    .update(bodyBuffer)
    .digest();
  const receivedDigest = Buffer.from(receivedHex, "hex");

  if (expectedDigest.length !== receivedDigest.length) {
    return false;
  }

  return timingSafeEqual(expectedDigest, receivedDigest);
}
