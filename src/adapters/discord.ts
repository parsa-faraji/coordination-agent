/**
 * Discord Channel Adapter
 *
 * Uses Discord REST API directly (no discord.js gateway — incompatible with Next.js).
 *
 * Setup:
 * 1. Create Discord App at discord.com/developers/applications
 * 2. Create Bot, copy token
 * 3. Enable MESSAGE CONTENT intent
 * 4. Invite bot with Read Messages, Send Messages, Read Message History permissions
 * 5. Set DISCORD_BOT_TOKEN in .env.local
 */

import { v4 as uuid } from "uuid";
import type {
  ChannelAdapter,
  CanonicalMessage,
  OutboundMessage,
  DeliveryReceipt,
  HealthStatus,
} from "./types";

const DISCORD_API = "https://discord.com/api/v10";

function getToken(): string {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) throw new Error("DISCORD_BOT_TOKEN not configured");
  return token;
}

async function discordFetch(endpoint: string, options?: RequestInit) {
  const token = getToken();
  const res = await fetch(`${DISCORD_API}${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Bot ${token}`,
      "Content-Type": "application/json",
      ...options?.headers,
    },
  });

  if (!res.ok) {
    throw new Error(`Discord API error: ${res.status} ${res.statusText}`);
  }

  return res.json();
}

interface DiscordMessage {
  id: string;
  content: string;
  author: { id: string; username: string; global_name?: string; bot?: boolean };
  timestamp: string;
  channel_id: string;
  message_reference?: { message_id: string };
  guild_id?: string;
}

interface DiscordChannel {
  id: string;
  name?: string;
  type: number; // 0=text, 1=dm, etc
  guild_id?: string;
}

interface DiscordGuild {
  id: string;
  name: string;
}

export const discordAdapter: ChannelAdapter = {
  channelId: "discord",

  async connect() {
    getToken(); // validates token exists
  },

  async disconnect() {
    // REST-based, nothing to disconnect
  },

  async fetchMessages(options?: { maxResults?: number; since?: string }): Promise<CanonicalMessage[]> {
    const maxResults = options?.maxResults || 50;
    const messages: CanonicalMessage[] = [];

    // Get guilds the bot is in
    const guilds: DiscordGuild[] = await discordFetch("/users/@me/guilds");

    for (const guild of guilds.slice(0, 5)) {
      // Get text channels
      const channels: DiscordChannel[] = await discordFetch(`/guilds/${guild.id}/channels`);
      const textChannels = channels.filter((c) => c.type === 0); // text channels

      for (const channel of textChannels.slice(0, 10)) {
        try {
          const params = new URLSearchParams({ limit: String(Math.min(maxResults, 25)) });
          const channelMessages: DiscordMessage[] = await discordFetch(
            `/channels/${channel.id}/messages?${params}`
          );

          for (const msg of channelMessages) {
            if (msg.author.bot) continue;

            messages.push({
              id: uuid(),
              sourceChannel: "discord",
              sourceMessageId: msg.id,
              sourceThreadId: msg.channel_id,
              timestamp: new Date(msg.timestamp).toISOString(),
              ingestedAt: new Date().toISOString(),
              sender: {
                name: msg.author.global_name || msg.author.username,
                channel: "discord",
                channelIdentifier: msg.author.id,
              },
              recipients: [],
              subject: `#${channel.name || "dm"} (${guild.name})`,
              body: msg.content,
              snippet: msg.content.slice(0, 200),
              isReply: !!msg.message_reference,
              inReplyTo: msg.message_reference?.message_id,
              rawPayload: {
                channelId: channel.id,
                guildId: guild.id,
                guildName: guild.name,
              },
            });
          }
        } catch {
          continue;
        }

        if (messages.length >= maxResults) break;
      }

      if (messages.length >= maxResults) break;
    }

    return messages.slice(0, maxResults);
  },

  async sendResponse(response: OutboundMessage): Promise<DeliveryReceipt> {
    const channelId = response.threadId;
    if (!channelId) return { success: false, error: "No channel ID" };

    try {
      const result = await discordFetch(`/channels/${channelId}/messages`, {
        method: "POST",
        body: JSON.stringify({
          content: response.body,
          message_reference: response.inReplyTo
            ? { message_id: response.inReplyTo }
            : undefined,
        }),
      });

      return { success: true, messageId: result.id };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : "Send failed" };
    }
  },

  async healthCheck(): Promise<HealthStatus> {
    try {
      if (!process.env.DISCORD_BOT_TOKEN) {
        return { connected: false, error: "DISCORD_BOT_TOKEN not configured" };
      }
      await discordFetch("/users/@me");
      return { connected: true, lastSync: new Date().toISOString() };
    } catch (err) {
      return {
        connected: false,
        error: err instanceof Error ? err.message : "Not connected",
      };
    }
  },
};
