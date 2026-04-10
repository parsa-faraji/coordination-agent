import { google, gmail_v1 } from "googleapis";
import { v4 as uuid } from "uuid";
import type {
  ChannelAdapter,
  CanonicalMessage,
  OutboundMessage,
  DeliveryReceipt,
  HealthStatus,
  ParticipantRef,
} from "./types";

const SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/calendar.events",
];

let oauth2Client: InstanceType<typeof google.auth.OAuth2> | null = null;
let gmailClient: gmail_v1.Gmail | null = null;

export function getOAuth2Client() {
  if (!oauth2Client) {
    oauth2Client = new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      process.env.GOOGLE_REDIRECT_URI || "http://localhost:3000/api/auth/google/callback"
    );
  }
  return oauth2Client;
}

export function getAuthUrl(): string {
  const client = getOAuth2Client();
  return client.generateAuthUrl({
    access_type: "offline",
    scope: SCOPES,
    prompt: "consent",
  });
}

export async function handleCallback(code: string): Promise<void> {
  const client = getOAuth2Client();
  const { tokens } = await client.getToken(code);
  client.setCredentials(tokens);

  // Store tokens in env-like storage (in production, this would be encrypted DB storage)
  if (tokens.refresh_token) {
    process.env.GOOGLE_REFRESH_TOKEN = tokens.refresh_token;
  }
}

function getGmailClient(): gmail_v1.Gmail {
  if (!gmailClient) {
    const client = getOAuth2Client();
    if (process.env.GOOGLE_REFRESH_TOKEN) {
      client.setCredentials({ refresh_token: process.env.GOOGLE_REFRESH_TOKEN });
    }
    gmailClient = google.gmail({ version: "v1", auth: client });
  }
  return gmailClient;
}

function parseEmailAddress(raw: string): ParticipantRef {
  const match = raw.match(/^(?:"?([^"]*)"?\s)?<?([^>]+@[^>]+)>?$/);
  if (match) {
    return {
      name: match[1]?.trim() || undefined,
      email: match[2].trim(),
      channel: "gmail",
      channelIdentifier: match[2].trim(),
    };
  }
  return {
    email: raw.trim(),
    channel: "gmail",
    channelIdentifier: raw.trim(),
  };
}

function getHeader(headers: gmail_v1.Schema$MessagePartHeader[] | undefined, name: string): string | undefined {
  return headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || undefined;
}

function extractBody(payload: gmail_v1.Schema$MessagePart | undefined): string {
  if (!payload) return "";

  // Direct body
  if (payload.body?.data) {
    return Buffer.from(payload.body.data, "base64url").toString("utf-8");
  }

  // Multipart — prefer text/plain, fall back to text/html
  if (payload.parts) {
    const textPart = payload.parts.find((p) => p.mimeType === "text/plain");
    if (textPart?.body?.data) {
      return Buffer.from(textPart.body.data, "base64url").toString("utf-8");
    }

    const htmlPart = payload.parts.find((p) => p.mimeType === "text/html");
    if (htmlPart?.body?.data) {
      const html = Buffer.from(htmlPart.body.data, "base64url").toString("utf-8");
      // Basic HTML stripping for prototype
      return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    }

    // Recurse into nested multipart
    for (const part of payload.parts) {
      const nested = extractBody(part);
      if (nested) return nested;
    }
  }

  return "";
}

function normalizeMessage(msg: gmail_v1.Schema$Message): CanonicalMessage {
  const headers = msg.payload?.headers;
  const from = getHeader(headers, "From") || "";
  const to = getHeader(headers, "To") || "";
  const subject = getHeader(headers, "Subject");
  const date = getHeader(headers, "Date");
  const inReplyTo = getHeader(headers, "In-Reply-To");
  const messageId = getHeader(headers, "Message-ID");

  const sender = parseEmailAddress(from);
  const recipients = to
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean)
    .map(parseEmailAddress);

  const body = extractBody(msg.payload);

  return {
    id: uuid(),
    sourceChannel: "gmail",
    sourceMessageId: msg.id || uuid(),
    sourceThreadId: msg.threadId || undefined,
    timestamp: date ? new Date(date).toISOString() : new Date().toISOString(),
    ingestedAt: new Date().toISOString(),
    sender,
    recipients,
    subject: subject || undefined,
    body: body.slice(0, 10000), // cap body length for LLM
    snippet: msg.snippet || undefined,
    isReply: !!inReplyTo,
    inReplyTo: inReplyTo || undefined,
    labels: msg.labelIds || undefined,
    rawPayload: { gmailId: msg.id, threadId: msg.threadId, messageId },
  };
}

export const gmailAdapter: ChannelAdapter = {
  channelId: "gmail",

  async connect() {
    getGmailClient();
  },

  async disconnect() {
    gmailClient = null;
  },

  async fetchMessages(options?: { maxResults?: number; since?: string }): Promise<CanonicalMessage[]> {
    const gmail = getGmailClient();
    const maxResults = options?.maxResults || 20;

    let query = "in:inbox";
    if (options?.since) {
      const sinceDate = new Date(options.since);
      const formatted = `${sinceDate.getFullYear()}/${sinceDate.getMonth() + 1}/${sinceDate.getDate()}`;
      query += ` after:${formatted}`;
    }

    const list = await gmail.users.messages.list({
      userId: "me",
      maxResults,
      q: query,
    });

    if (!list.data.messages?.length) return [];

    const results: CanonicalMessage[] = [];
    for (const item of list.data.messages) {
      const full = await gmail.users.messages.get({
        userId: "me",
        id: item.id!,
        format: "full",
      });
      results.push(normalizeMessage(full.data));
    }

    return results;
  },

  async sendResponse(response: OutboundMessage): Promise<DeliveryReceipt> {
    const gmail = getGmailClient();

    const to = response.to.map((r) => r.email).filter(Boolean).join(", ");
    const subject = response.subject || "";

    const messageParts = [
      `To: ${to}`,
      `Subject: ${subject}`,
      "Content-Type: text/plain; charset=utf-8",
      "",
      response.body,
    ];

    // If replying to a thread, add threading headers
    if (response.inReplyTo) {
      messageParts.splice(2, 0, `In-Reply-To: ${response.inReplyTo}`);
      messageParts.splice(3, 0, `References: ${response.inReplyTo}`);
    }

    const raw = Buffer.from(messageParts.join("\r\n")).toString("base64url");

    try {
      const sent = await gmail.users.messages.send({
        userId: "me",
        requestBody: {
          raw,
          threadId: response.threadId || undefined,
        },
      });

      return { success: true, messageId: sent.data.id || undefined };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : "Unknown error" };
    }
  },

  async healthCheck(): Promise<HealthStatus> {
    try {
      const gmail = getGmailClient();
      const profile = await gmail.users.getProfile({ userId: "me" });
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
