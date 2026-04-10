/**
 * Simple JWT-based auth using Google OAuth directly.
 * No NextAuth — just googleapis + jose + cookies.
 */

import { google } from "googleapis";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { v4 as uuid } from "uuid";
import { getDb } from "@/db";
import { authUsers, authAccounts } from "@/db/schema";

const SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/calendar.events",
];

const JWT_SECRET = new TextEncoder().encode(
  process.env.NEXTAUTH_SECRET || "dev-secret-change-in-production"
);

function getOAuth2Client() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    `${process.env.NEXTAUTH_URL || "http://localhost:3000"}/api/auth/callback`
  );
}

/** Generate the Google OAuth consent URL */
export function getAuthUrl(): string {
  const client = getOAuth2Client();
  return client.generateAuthUrl({
    access_type: "offline",
    scope: SCOPES,
    prompt: "consent",
  });
}

/** Handle the OAuth callback — exchange code for tokens, create/update user */
export async function handleAuthCallback(code: string): Promise<string> {
  const client = getOAuth2Client();
  const { tokens } = await client.getToken(code);
  client.setCredentials(tokens);

  // Get user info from Google
  const oauth2 = google.oauth2({ version: "v2", auth: client });
  const { data: profile } = await oauth2.userinfo.get();

  if (!profile.email) throw new Error("No email from Google");

  const db = getDb();
  const now = new Date().toISOString();

  // Upsert user
  let user = db.select().from(authUsers).where(eq(authUsers.email, profile.email)).get();

  if (!user) {
    const userId = uuid();
    db.insert(authUsers).values({
      id: userId,
      name: profile.name || null,
      email: profile.email,
      image: profile.picture || null,
      createdAt: now,
    }).run();
    user = { id: userId, name: profile.name || null, email: profile.email, image: profile.picture || null, onboardingCompleted: false, emailVerified: null, createdAt: now };
  }

  // Upsert Google account (store tokens)
  const existing = db.select().from(authAccounts).where(eq(authAccounts.userId, user.id)).get();

  if (existing) {
    db.update(authAccounts).set({
      access_token: tokens.access_token || null,
      refresh_token: tokens.refresh_token || existing.refresh_token,
      expires_at: tokens.expiry_date ? Math.floor(tokens.expiry_date / 1000) : null,
      scope: tokens.scope || null,
      id_token: tokens.id_token || null,
    }).where(eq(authAccounts.id, existing.id)).run();
  } else {
    db.insert(authAccounts).values({
      id: uuid(),
      userId: user.id,
      type: "oauth",
      provider: "google",
      providerAccountId: profile.id || profile.email,
      access_token: tokens.access_token || null,
      refresh_token: tokens.refresh_token || null,
      expires_at: tokens.expiry_date ? Math.floor(tokens.expiry_date / 1000) : null,
      token_type: tokens.token_type || null,
      scope: tokens.scope || null,
      id_token: tokens.id_token || null,
    }).run();
  }

  // Also set refresh token in env for backward compatibility with existing adapters
  if (tokens.refresh_token) {
    process.env.GOOGLE_REFRESH_TOKEN = tokens.refresh_token;
  }

  // Create JWT session token
  const jwt = await new SignJWT({
    userId: user.id,
    email: user.email,
    name: user.name,
    image: user.image,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime("7d")
    .setIssuedAt()
    .sign(JWT_SECRET);

  return jwt;
}

/** Get the current session from the cookie */
export async function getSession(): Promise<{
  userId: string;
  email: string;
  name: string | null;
  image: string | null;
} | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get("session")?.value;
    if (!token) return null;

    const { payload } = await jwtVerify(token, JWT_SECRET);
    return {
      userId: payload.userId as string,
      email: payload.email as string,
      name: (payload.name as string) || null,
      image: (payload.image as string) || null,
    };
  } catch {
    return null;
  }
}

/** Get the current user's ID */
export async function getCurrentUserId(): Promise<string | null> {
  const session = await getSession();
  return session?.userId || null;
}
