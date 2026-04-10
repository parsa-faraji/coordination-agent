/**
 * Credential Store
 *
 * Encrypts and stores channel tokens in the database.
 * Google tokens come from NextAuth's accounts table.
 * Slack/Discord/Telegram tokens are AES-256-GCM encrypted.
 */

import crypto from "crypto";
import { eq, and } from "drizzle-orm";
import { v4 as uuid } from "uuid";
import { getDb, schema } from "@/db";

function getEncryptionKey(): Buffer {
  const key = process.env.ENCRYPTION_KEY;
  if (!key) {
    // Fallback for development — generate a deterministic key from a fixed seed
    return crypto.scryptSync("dev-fallback-key", "salt", 32);
  }
  // If it's hex, decode it; if base64, decode that
  if (/^[0-9a-f]{64}$/i.test(key)) return Buffer.from(key, "hex");
  return Buffer.from(key, "base64");
}

function encrypt(text: string): { encrypted: string; iv: string } {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);

  let encrypted = cipher.update(text, "utf8", "hex");
  encrypted += cipher.final("hex");
  const authTag = cipher.getAuthTag().toString("hex");

  return {
    encrypted: encrypted + ":" + authTag,
    iv: iv.toString("hex"),
  };
}

function decrypt(encryptedWithTag: string, ivHex: string): string {
  const key = getEncryptionKey();
  const iv = Buffer.from(ivHex, "hex");
  const [encrypted, authTag] = encryptedWithTag.split(":");

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(Buffer.from(authTag, "hex"));

  let decrypted = decipher.update(encrypted, "hex", "utf8");
  decrypted += decipher.final("utf8");

  return decrypted;
}

/**
 * Get Google OAuth tokens from NextAuth accounts table.
 */
export function getGoogleTokens(userId: string): {
  accessToken: string | null;
  refreshToken: string | null;
  expiresAt: number | null;
} | null {
  const db = getDb();
  const account = db
    .select()
    .from(schema.authAccounts)
    .where(
      and(
        eq(schema.authAccounts.userId, userId),
        eq(schema.authAccounts.provider, "google")
      )
    )
    .get();

  if (!account) return null;

  return {
    accessToken: account.access_token,
    refreshToken: account.refresh_token,
    expiresAt: account.expires_at,
  };
}

/**
 * Get a channel token (Slack, Discord, Telegram) for a user.
 */
export function getChannelToken(userId: string, provider: string): string | null {
  const db = getDb();
  const cred = db
    .select()
    .from(schema.userCredentials)
    .where(
      and(
        eq(schema.userCredentials.userId, userId),
        eq(schema.userCredentials.provider, provider),
        eq(schema.userCredentials.isActive, true)
      )
    )
    .get();

  if (!cred) return null;

  try {
    return decrypt(cred.encryptedValue, cred.iv);
  } catch {
    return null;
  }
}

/**
 * Save a channel token (encrypted).
 */
export function saveChannelToken(userId: string, provider: string, token: string): string {
  const db = getDb();
  const now = new Date().toISOString();
  const { encrypted, iv } = encrypt(token);

  // Upsert: delete existing, insert new
  db.delete(schema.userCredentials)
    .where(
      and(
        eq(schema.userCredentials.userId, userId),
        eq(schema.userCredentials.provider, provider)
      )
    )
    .run();

  const id = uuid();
  db.insert(schema.userCredentials)
    .values({
      id,
      userId,
      provider,
      encryptedValue: encrypted,
      iv,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return id;
}

/**
 * Delete a channel token.
 */
export function deleteChannelToken(userId: string, provider: string): boolean {
  const db = getDb();
  const result = db
    .delete(schema.userCredentials)
    .where(
      and(
        eq(schema.userCredentials.userId, userId),
        eq(schema.userCredentials.provider, provider)
      )
    )
    .run();
  return result.changes > 0;
}

/**
 * List connected providers for a user (without exposing tokens).
 */
export function listConnectedProviders(userId: string): Array<{ provider: string; connectedAt: string }> {
  const db = getDb();

  // Google from accounts table
  const googleAccount = db
    .select()
    .from(schema.authAccounts)
    .where(
      and(
        eq(schema.authAccounts.userId, userId),
        eq(schema.authAccounts.provider, "google")
      )
    )
    .get();

  const providers: Array<{ provider: string; connectedAt: string }> = [];

  if (googleAccount) {
    providers.push({ provider: "gmail", connectedAt: new Date().toISOString() });
    providers.push({ provider: "calendar", connectedAt: new Date().toISOString() });
  }

  // Other channels from credentials table
  const creds = db
    .select({ provider: schema.userCredentials.provider, createdAt: schema.userCredentials.createdAt })
    .from(schema.userCredentials)
    .where(
      and(
        eq(schema.userCredentials.userId, userId),
        eq(schema.userCredentials.isActive, true)
      )
    )
    .all();

  for (const cred of creds) {
    providers.push({ provider: cred.provider, connectedAt: cred.createdAt });
  }

  return providers;
}
