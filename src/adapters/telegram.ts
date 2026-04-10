/**
 * Telegram Channel Adapter
 *
 * Uses node-telegram-bot-api with polling mode (no webhook needed).
 *
 * Setup:
 * 1. Message @BotFather on Telegram
 * 2. Create a new bot with /newbot
 * 3. Copy the token
 * 4. Set TELEGRAM_BOT_TOKEN in .env.local
 */

import TelegramBot from "node-telegram-bot-api";
import { v4 as uuid } from "uuid";
import type {
  ChannelAdapter,
  CanonicalMessage,
  OutboundMessage,
  DeliveryReceipt,
  HealthStatus,
} from "./types";

let bot: TelegramBot | null = null;
let messageBuffer: CanonicalMessage[] = [];
let isPolling = false;

function getBot(): TelegramBot {
  if (!bot) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) throw new Error("TELEGRAM_BOT_TOKEN not configured");
    bot = new TelegramBot(token, { polling: false });
  }
  return bot;
}

function startPolling(): void {
  if (isPolling) return;

  const telegramBot = getBot();

  telegramBot.on("message", (msg) => {
    if (!msg.text) return;

    const canonical: CanonicalMessage = {
      id: uuid(),
      sourceChannel: "telegram",
      sourceMessageId: `${msg.chat.id}-${msg.message_id}`,
      sourceThreadId: msg.reply_to_message
        ? `${msg.chat.id}-${msg.reply_to_message.message_id}`
        : undefined,
      timestamp: new Date(msg.date * 1000).toISOString(),
      ingestedAt: new Date().toISOString(),
      sender: {
        name: [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(" ") || "Unknown",
        email: undefined,
        channel: "telegram",
        channelIdentifier: msg.from?.username || msg.from?.id?.toString() || "unknown",
      },
      recipients: [],
      subject: msg.chat.title || "DM",
      body: msg.text,
      snippet: msg.text.slice(0, 200),
      isReply: !!msg.reply_to_message,
      inReplyTo: msg.reply_to_message
        ? `${msg.chat.id}-${msg.reply_to_message.message_id}`
        : undefined,
      rawPayload: {
        chatId: msg.chat.id,
        chatType: msg.chat.type,
        chatTitle: msg.chat.title,
        messageId: msg.message_id,
      },
    };

    messageBuffer.push(canonical);

    // Cap buffer at 500 messages
    if (messageBuffer.length > 500) {
      messageBuffer = messageBuffer.slice(-500);
    }
  });

  telegramBot.startPolling();
  isPolling = true;
}

export const telegramAdapter: ChannelAdapter = {
  channelId: "telegram",

  async connect() {
    getBot();
    startPolling();
  },

  async disconnect() {
    if (bot && isPolling) {
      bot.stopPolling();
      isPolling = false;
    }
    bot = null;
    messageBuffer = [];
  },

  async fetchMessages(options?: { maxResults?: number; since?: string }): Promise<CanonicalMessage[]> {
    // Start polling if not already
    if (!isPolling) {
      try { startPolling(); } catch { /* token might not be set */ }
    }

    const maxResults = options?.maxResults || 50;
    let results = [...messageBuffer];

    if (options?.since) {
      const sinceDate = new Date(options.since);
      results = results.filter((m) => new Date(m.timestamp) >= sinceDate);
    }

    // Return and clear fetched messages from buffer
    const toReturn = results.slice(-maxResults);
    messageBuffer = messageBuffer.filter((m) => !toReturn.includes(m));

    return toReturn;
  },

  async sendResponse(response: OutboundMessage): Promise<DeliveryReceipt> {
    const telegramBot = getBot();

    // Extract chat ID from threadId (format: "chatId-messageId")
    const chatId = response.threadId?.split("-")[0];
    if (!chatId) return { success: false, error: "No chat ID" };

    try {
      const replyToId = response.inReplyTo?.split("-")[1];
      const sent = await telegramBot.sendMessage(chatId, response.body, {
        reply_to_message_id: replyToId ? parseInt(replyToId) : undefined,
      });

      return { success: true, messageId: sent.message_id.toString() };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : "Send failed" };
    }
  },

  async healthCheck(): Promise<HealthStatus> {
    try {
      if (!process.env.TELEGRAM_BOT_TOKEN) {
        return { connected: false, error: "TELEGRAM_BOT_TOKEN not configured" };
      }
      const telegramBot = getBot();
      const me = await telegramBot.getMe();
      return {
        connected: true,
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
