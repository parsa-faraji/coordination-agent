/**
 * Slack Channel Adapter
 *
 * Uses Slack Web API for fetching messages and sending responses.
 * Socket Mode can be enabled for real-time events (requires app-level token).
 *
 * Setup:
 * 1. Create a Slack App at api.slack.com/apps
 * 2. Add Bot Token Scopes: channels:history, groups:history, im:history,
 *    mpim:history, users:read, chat:write
 * 3. Install to workspace
 * 4. Set SLACK_BOT_TOKEN in .env.local
 */

import { WebClient } from "@slack/web-api";
import { v4 as uuid } from "uuid";
import type {
  ChannelAdapter,
  CanonicalMessage,
  OutboundMessage,
  DeliveryReceipt,
  HealthStatus,
  ParticipantRef,
} from "./types";

let slackClient: WebClient | null = null;
let userCache: Map<string, { name: string; email?: string }> = new Map();

function getSlackClient(): WebClient {
  if (!slackClient) {
    const token = process.env.SLACK_BOT_TOKEN;
    if (!token) throw new Error("SLACK_BOT_TOKEN not configured");
    slackClient = new WebClient(token);
  }
  return slackClient;
}

async function resolveUser(userId: string): Promise<{ name: string; email?: string }> {
  if (userCache.has(userId)) return userCache.get(userId)!;

  try {
    const client = getSlackClient();
    const result = await client.users.info({ user: userId });
    const user = result.user as { real_name?: string; profile?: { email?: string }; name?: string };
    const info = {
      name: user?.real_name || user?.name || userId,
      email: user?.profile?.email,
    };
    userCache.set(userId, info);
    return info;
  } catch {
    return { name: userId };
  }
}

export const slackAdapter: ChannelAdapter = {
  channelId: "slack",

  async connect() {
    getSlackClient();
  },

  async disconnect() {
    slackClient = null;
    userCache.clear();
  },

  async fetchMessages(options?: { maxResults?: number; since?: string }): Promise<CanonicalMessage[]> {
    const client = getSlackClient();
    const maxResults = options?.maxResults || 50;
    const messages: CanonicalMessage[] = [];

    // Get list of channels the bot is in
    const channelList = await client.conversations.list({
      types: "public_channel,private_channel,im,mpim",
      limit: 50,
    });

    if (!channelList.channels) return [];

    for (const channel of channelList.channels) {
      if (!channel.id) continue;

      try {
        const oldest = options?.since
          ? (new Date(options.since).getTime() / 1000).toString()
          : undefined;

        const history = await client.conversations.history({
          channel: channel.id!,
          limit: Math.min(maxResults, 20),
          oldest,
        });

        if (!history.messages) continue;

        for (const msg of history.messages) {
          if (!msg.text || msg.subtype === "bot_message") continue;

          const sender = msg.user ? await resolveUser(msg.user) : { name: "Unknown" };

          messages.push({
            id: uuid(),
            sourceChannel: "slack",
            sourceMessageId: `${channel.id}-${msg.ts}`,
            sourceThreadId: msg.thread_ts || undefined,
            timestamp: msg.ts
              ? new Date(parseFloat(msg.ts) * 1000).toISOString()
              : new Date().toISOString(),
            ingestedAt: new Date().toISOString(),
            sender: {
              name: sender.name,
              email: sender.email,
              channel: "slack",
              channelIdentifier: msg.user || "unknown",
            },
            recipients: [],
            subject: `#${(channel as { name?: string }).name || "dm"}`,
            body: msg.text || "",
            snippet: (msg.text || "").slice(0, 200),
            isReply: !!msg.thread_ts,
            inReplyTo: msg.thread_ts || undefined,
            rawPayload: {
              channelId: channel.id,
              channelName: (channel as { name?: string }).name,
              ts: msg.ts,
              threadTs: msg.thread_ts,
            },
          });
        }
      } catch {
        // Skip channels we can't read
        continue;
      }

      if (messages.length >= maxResults) break;
    }

    return messages.slice(0, maxResults);
  },

  async sendResponse(response: OutboundMessage): Promise<DeliveryReceipt> {
    const client = getSlackClient();

    // Determine channel from the thread/reply context
    const channelId = response.threadId?.split("-")[0];
    if (!channelId) {
      return { success: false, error: "No channel ID in thread context" };
    }

    try {
      const result = await client.chat.postMessage({
        channel: channelId,
        text: response.body,
        thread_ts: response.inReplyTo || undefined,
      });

      return { success: true, messageId: result.ts || undefined };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : "Send failed" };
    }
  },

  async healthCheck(): Promise<HealthStatus> {
    try {
      const client = getSlackClient();
      const result = await client.auth.test();
      return {
        connected: !!result.ok,
        lastSync: new Date().toISOString(),
      };
    } catch (err) {
      return {
        connected: false,
        error: err instanceof Error ? err.message : "Not connected",
      };
    }
  },
};
