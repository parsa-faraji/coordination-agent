/**
 * Adapter Factory
 *
 * Builds channel adapter instances scoped to a specific user.
 * Reads credentials from the DB instead of process.env.
 */

import { google } from "googleapis";
import { WebClient } from "@slack/web-api";
import type { ChannelAdapter, CanonicalMessage, OutboundMessage, DeliveryReceipt, HealthStatus } from "./types";
import { getGoogleTokens, getChannelToken } from "@/lib/credential-store";
import { gmailAdapter } from "./gmail";
import { calendarAdapter } from "./calendar";

/**
 * Create a Gmail adapter scoped to a user's credentials.
 */
function createGmailAdapter(userId: string): ChannelAdapter {
  return {
    channelId: "gmail",
    async connect() {},
    async disconnect() {},
    async fetchMessages(options) {
      // Set up OAuth client with user's tokens from DB
      const tokens = getGoogleTokens(userId);
      if (!tokens?.refreshToken) throw new Error("Gmail not connected");

      const oauth2 = new google.auth.OAuth2(
        process.env.GOOGLE_CLIENT_ID,
        process.env.GOOGLE_CLIENT_SECRET
      );
      oauth2.setCredentials({ refresh_token: tokens.refreshToken });

      // Delegate to the existing adapter's fetch logic but with user-scoped auth
      process.env.GOOGLE_REFRESH_TOKEN = tokens.refreshToken;
      return gmailAdapter.fetchMessages(options);
    },
    async sendResponse(response) {
      const tokens = getGoogleTokens(userId);
      if (!tokens?.refreshToken) return { success: false, error: "Gmail not connected" };
      process.env.GOOGLE_REFRESH_TOKEN = tokens.refreshToken;
      return gmailAdapter.sendResponse(response);
    },
    async healthCheck() {
      const tokens = getGoogleTokens(userId);
      if (!tokens?.refreshToken) return { connected: false, error: "Not connected" };
      process.env.GOOGLE_REFRESH_TOKEN = tokens.refreshToken;
      return gmailAdapter.healthCheck();
    },
  };
}

/**
 * Create a Calendar adapter scoped to a user's credentials.
 */
function createCalendarAdapter(userId: string): ChannelAdapter {
  return {
    channelId: "calendar",
    async connect() {},
    async disconnect() {},
    async fetchMessages(options) {
      const tokens = getGoogleTokens(userId);
      if (!tokens?.refreshToken) throw new Error("Calendar not connected");
      process.env.GOOGLE_REFRESH_TOKEN = tokens.refreshToken;
      return calendarAdapter.fetchMessages(options);
    },
    async sendResponse(response) {
      const tokens = getGoogleTokens(userId);
      if (!tokens?.refreshToken) return { success: false, error: "Calendar not connected" };
      process.env.GOOGLE_REFRESH_TOKEN = tokens.refreshToken;
      return calendarAdapter.sendResponse(response);
    },
    async healthCheck() {
      const tokens = getGoogleTokens(userId);
      if (!tokens?.refreshToken) return { connected: false, error: "Not connected" };
      process.env.GOOGLE_REFRESH_TOKEN = tokens.refreshToken;
      return calendarAdapter.healthCheck();
    },
  };
}

/**
 * Create a token-based adapter (Slack/Discord/Telegram) scoped to a user.
 */
function createTokenAdapter(
  userId: string,
  provider: string,
  envKey: string,
  baseAdapter: ChannelAdapter
): ChannelAdapter {
  return {
    channelId: provider,
    async connect() {},
    async disconnect() {},
    async fetchMessages(options) {
      const token = getChannelToken(userId, provider) || process.env[envKey];
      if (!token) throw new Error(`${provider} not connected`);
      process.env[envKey] = token;
      return baseAdapter.fetchMessages(options);
    },
    async sendResponse(response) {
      const token = getChannelToken(userId, provider) || process.env[envKey];
      if (!token) return { success: false, error: `${provider} not connected` };
      process.env[envKey] = token;
      return baseAdapter.sendResponse(response);
    },
    async healthCheck() {
      const token = getChannelToken(userId, provider) || process.env[envKey];
      if (!token) return { connected: false, error: `${provider} not connected` };
      process.env[envKey] = token;
      return baseAdapter.healthCheck();
    },
  };
}

/**
 * Build all adapters for a user.
 * Falls back to env vars if no DB credentials found (backward compatible).
 */
export function buildAdaptersForUser(userId: string): Record<string, ChannelAdapter> {
  // Import base adapters (they still work with env vars as fallback)
  const { slackAdapter } = require("./slack");
  const { discordAdapter } = require("./discord");
  const { telegramAdapter } = require("./telegram");

  return {
    gmail: createGmailAdapter(userId),
    calendar: createCalendarAdapter(userId),
    slack: createTokenAdapter(userId, "slack", "SLACK_BOT_TOKEN", slackAdapter),
    discord: createTokenAdapter(userId, "discord", "DISCORD_BOT_TOKEN", discordAdapter),
    telegram: createTokenAdapter(userId, "telegram", "TELEGRAM_BOT_TOKEN", telegramAdapter),
  };
}

/**
 * Fetch from all connected channels for a user.
 */
export async function fetchAllChannelsForUser(
  userId: string,
  options?: { maxResultsPerChannel?: number; since?: string; channels?: string[] }
): Promise<{ messages: CanonicalMessage[]; results: Array<{ channel: string; connected: boolean; messageCount: number; error?: string }> }> {
  const adapters = buildAdaptersForUser(userId);
  const channelIds = options?.channels || Object.keys(adapters);
  const maxPerChannel = options?.maxResultsPerChannel || 50;

  const allMessages: CanonicalMessage[] = [];
  const results: Array<{ channel: string; connected: boolean; messageCount: number; error?: string }> = [];

  for (const channelId of channelIds) {
    const adapter = adapters[channelId];
    if (!adapter) continue;

    try {
      const health = await adapter.healthCheck();
      if (!health.connected) {
        results.push({ channel: channelId, connected: false, messageCount: 0, error: health.error });
        continue;
      }

      const messages = await adapter.fetchMessages({ maxResults: maxPerChannel, since: options?.since });
      allMessages.push(...messages);
      results.push({ channel: channelId, connected: true, messageCount: messages.length });
    } catch (err) {
      results.push({ channel: channelId, connected: false, messageCount: 0, error: err instanceof Error ? err.message : "Failed" });
    }
  }

  return { messages: allMessages, results };
}

/**
 * Get health of all channels for a user.
 */
export async function getChannelHealthForUser(userId: string): Promise<Record<string, { connected: boolean; error?: string }>> {
  const adapters = buildAdaptersForUser(userId);
  const health: Record<string, { connected: boolean; error?: string }> = {};

  for (const [id, adapter] of Object.entries(adapters)) {
    try {
      const status = await adapter.healthCheck();
      health[id] = { connected: status.connected, error: status.error };
    } catch (err) {
      health[id] = { connected: false, error: err instanceof Error ? err.message : "Failed" };
    }
  }

  return health;
}
