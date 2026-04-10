/** Unified message format that all channel adapters produce */
export interface CanonicalMessage {
  id: string;
  sourceChannel: "gmail" | "slack" | "whatsapp" | "telegram" | "discord" | "calendar";
  sourceMessageId: string;
  sourceThreadId?: string;

  timestamp: string; // ISO 8601
  ingestedAt: string; // ISO 8601

  sender: ParticipantRef;
  recipients: ParticipantRef[];

  subject?: string;
  body: string;
  snippet?: string;

  isReply: boolean;
  inReplyTo?: string;

  labels?: string[];
  rawPayload?: Record<string, unknown>;
}

export interface ParticipantRef {
  name?: string;
  email?: string;
  channel: string;
  channelIdentifier: string;
}

/** Interface that all channel adapters must implement */
export interface ChannelAdapter {
  readonly channelId: string;

  connect(config?: Record<string, string>): Promise<void>;
  disconnect(): Promise<void>;

  fetchMessages(options?: { maxResults?: number; since?: string }): Promise<CanonicalMessage[]>;
  sendResponse(response: OutboundMessage): Promise<DeliveryReceipt>;

  healthCheck(): Promise<HealthStatus>;
}

export interface OutboundMessage {
  to: ParticipantRef[];
  subject?: string;
  body: string;
  inReplyTo?: string; // source message ID to thread the reply
  threadId?: string;
}

export interface DeliveryReceipt {
  success: boolean;
  messageId?: string;
  error?: string;
}

export interface HealthStatus {
  connected: boolean;
  lastSync?: string;
  error?: string;
}
