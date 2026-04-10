/**
 * Channel Registry
 *
 * Central registry of all channel adapters.
 * The sync endpoint uses this to fetch from all connected channels.
 */

import type { ChannelAdapter, CanonicalMessage } from "./types";
import { gmailAdapter } from "./gmail";
import { slackAdapter } from "./slack";
import { discordAdapter } from "./discord";
import { telegramAdapter } from "./telegram";
import { calendarAdapter } from "./calendar";

export const adapters: Record<string, ChannelAdapter> = {
  gmail: gmailAdapter,
  slack: slackAdapter,
  discord: discordAdapter,
  telegram: telegramAdapter,
  calendar: calendarAdapter,
};

export interface ChannelSyncResult {
  channel: string;
  connected: boolean;
  messageCount: number;
  error?: string;
}

/**
 * Fetch messages from all connected channels.
 */
export async function fetchAllChannels(options?: {
  maxResultsPerChannel?: number;
  since?: string;
  channels?: string[]; // specific channels to sync, or all if omitted
}): Promise<{ messages: CanonicalMessage[]; results: ChannelSyncResult[] }> {
  const maxPerChannel = options?.maxResultsPerChannel || 50;
  const channelIds = options?.channels || Object.keys(adapters);

  const allMessages: CanonicalMessage[] = [];
  const results: ChannelSyncResult[] = [];

  for (const channelId of channelIds) {
    const adapter = adapters[channelId];
    if (!adapter) continue;

    try {
      const health = await adapter.healthCheck();

      if (!health.connected) {
        results.push({
          channel: channelId,
          connected: false,
          messageCount: 0,
          error: health.error || "Not connected",
        });
        continue;
      }

      const messages = await adapter.fetchMessages({
        maxResults: maxPerChannel,
        since: options?.since,
      });

      allMessages.push(...messages);
      results.push({
        channel: channelId,
        connected: true,
        messageCount: messages.length,
      });
    } catch (err) {
      results.push({
        channel: channelId,
        connected: false,
        messageCount: 0,
        error: err instanceof Error ? err.message : "Fetch failed",
      });
    }
  }

  return { messages: allMessages, results };
}

/**
 * Get health status for all channels.
 */
export async function getAllChannelHealth(): Promise<Record<string, { connected: boolean; error?: string }>> {
  const health: Record<string, { connected: boolean; error?: string }> = {};

  for (const [id, adapter] of Object.entries(adapters)) {
    try {
      const status = await adapter.healthCheck();
      health[id] = { connected: status.connected, error: status.error };
    } catch (err) {
      health[id] = { connected: false, error: err instanceof Error ? err.message : "Check failed" };
    }
  }

  return health;
}
