import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * AES-256-GCM encryption for secrets stored on disk (Shopify / PayPal client secrets).
 * The key is derived from APP_SECRET only, so the data file is useless without the env var.
 * Changing APP_SECRET makes every saved secret undecryptable (those stores are skipped and must be
 * entered again) — to log everyone out, change APP_PASSWORD or bump SESSION_VERSION instead
 * (lib/auth/session.ts), which leaves this key alone.
 * Format: v1.<iv>.<tag>.<ciphertext>  (base64url parts)
 */

function key(): Buffer {
  const secret = process.env.APP_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      "APP_SECRET is missing or shorter than 32 characters. Set it in .env.local (see .env.example).",
    );
  }
  return createHash("sha256").update(`store-secrets:${secret}`).digest();
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), ct.toString("base64url")].join(".");
}

export function decryptSecret(payload: string): string {
  const [version, iv, tag, ct] = payload.split(".");
  if (version !== "v1" || !iv || !tag || !ct) throw new Error("Unsupported secret format");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]).toString("utf8");
}

/** Show only the last 4 characters of a secret in the UI. */
export function maskSecret(value: string): string {
  return value.length <= 4 ? "••••" : `••••${value.slice(-4)}`;
}
