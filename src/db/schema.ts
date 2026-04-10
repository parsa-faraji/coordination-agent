import { sqliteTable, text, integer, real, primaryKey } from "drizzle-orm/sqlite-core";

// ============================================================
// AUTH (NextAuth)
// ============================================================

export const authUsers = sqliteTable("auth_users", {
  id: text("id").primaryKey(),
  name: text("name"),
  email: text("email").unique(),
  emailVerified: integer("emailVerified", { mode: "timestamp_ms" }),
  image: text("image"),
  onboardingCompleted: integer("onboarding_completed", { mode: "boolean" }).default(false),
  createdAt: text("created_at"),
});

export const authAccounts = sqliteTable("auth_accounts", {
  id: text("id").primaryKey(),
  userId: text("userId").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  provider: text("provider").notNull(),
  providerAccountId: text("providerAccountId").notNull(),
  refresh_token: text("refresh_token"),
  access_token: text("access_token"),
  expires_at: integer("expires_at"),
  token_type: text("token_type"),
  scope: text("scope"),
  id_token: text("id_token"),
  session_state: text("session_state"),
});

export const authSessions = sqliteTable("auth_sessions", {
  id: text("id").primaryKey(),
  sessionToken: text("sessionToken").notNull().unique(),
  userId: text("userId").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
  expires: integer("expires", { mode: "timestamp_ms" }).notNull(),
});

export const authVerificationTokens = sqliteTable("auth_verification_tokens", {
  identifier: text("identifier").notNull(),
  token: text("token").notNull().unique(),
  expires: integer("expires", { mode: "timestamp_ms" }).notNull(),
}, (t) => [primaryKey({ columns: [t.identifier, t.token] })]);

// --- User Credentials (encrypted tokens for Slack/Discord/Telegram) ---

export const userCredentials = sqliteTable("user_credentials", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(), // "slack" | "discord" | "telegram"
  encryptedValue: text("encrypted_value").notNull(),
  iv: text("iv").notNull(),
  isActive: integer("is_active", { mode: "boolean" }).default(true),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

// --- Sync State ---

export const syncState = sqliteTable("sync_state", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
  lastSyncAt: text("last_sync_at"),
  lastSyncStatus: text("last_sync_status"), // "success" | "error"
  lastSyncSummary: text("last_sync_summary"), // JSON
  syncIntervalMs: integer("sync_interval_ms").default(60000),
});

// ============================================================
// KNOWLEDGE GRAPH ENTITIES
// ============================================================

// --- People (nodes) ---

export const people = sqliteTable("people", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email"),
  channel: text("channel").notNull(),
  channelIdentifier: text("channel_identifier").notNull(),
  organization: text("organization"),
  role: text("role"),
  seniority: integer("seniority").default(0), // 0=unknown, 1=peer, 2=senior, 3=exec
  interactionCount: integer("interaction_count").default(0),
  trustLevel: real("trust_level").default(0.5), // Bayesian trust score
  firstSeen: text("first_seen").notNull(),
  lastSeen: text("last_seen").notNull(),
});

// --- Person Identities (cross-channel identity resolution) ---

export const personIdentities = sqliteTable("person_identities", {
  id: text("id").primaryKey(),
  personId: text("person_id").notNull().references(() => people.id),
  channel: text("channel").notNull(), // "gmail", "slack", "whatsapp", etc.
  identifier: text("identifier").notNull(), // email, phone, username
  displayName: text("display_name"),
  verified: integer("verified", { mode: "boolean" }).default(false),
  mergeConfidence: real("merge_confidence").default(1.0),
  createdAt: text("created_at").notNull(),
});

// --- Topics (nodes) ---

export const topics = sqliteTable("topics", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  description: text("description"),
  parentTopicId: text("parent_topic_id"), // self-reference for subtopics
  status: text("status").default("active"), // "active" | "archived"
  messageCount: integer("message_count").default(0),
  embedding: text("embedding"), // JSON array of floats (vector)
  firstSeen: text("first_seen").notNull(),
  lastActive: text("last_active").notNull(),
});

// --- Commitments (nodes) ---

export const commitments = sqliteTable("commitments", {
  id: text("id").primaryKey(),
  description: text("description").notNull(),
  ownerId: text("owner_id").references(() => people.id), // who the commitment is about
  assigneeId: text("assignee_id").references(() => people.id), // who committed
  direction: text("direction").notNull(), // "made_by_user" | "made_to_user" | "third_party"
  status: text("status").default("detected"), // "detected" | "active" | "fulfilled" | "overdue" | "cancelled"
  dueDate: text("due_date"),
  verbatimQuote: text("verbatim_quote"),
  sourceMessageId: text("source_message_id").references(() => messages.id),
  taskId: text("task_id"),
  confidence: real("confidence").default(0.5),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

// ============================================================
// KNOWLEDGE GRAPH EDGES (relationships)
// ============================================================

// --- Person <-> Person interactions ---

export const personInteractions = sqliteTable("person_interactions", {
  id: text("id").primaryKey(),
  personAId: text("person_a_id").notNull().references(() => people.id),
  personBId: text("person_b_id").notNull().references(() => people.id),
  channel: text("channel").notNull(),
  messageId: text("message_id").references(() => messages.id),
  direction: text("direction").notNull(), // "a_to_b" | "b_to_a"
  timestamp: text("timestamp").notNull(),
});

// --- Person <-> Topic ---

export const personTopics = sqliteTable("person_topics", {
  id: text("id").primaryKey(),
  personId: text("person_id").notNull().references(() => people.id),
  topicId: text("topic_id").notNull().references(() => topics.id),
  role: text("role").default("participant"), // "owner" | "participant" | "mentioned"
  messageCount: integer("message_count").default(1),
  firstSeen: text("first_seen").notNull(),
  lastSeen: text("last_seen").notNull(),
});

// --- Message <-> Topic ---

export const messageTopics = sqliteTable("message_topics", {
  id: text("id").primaryKey(),
  messageId: text("message_id").notNull().references(() => messages.id),
  topicId: text("topic_id").notNull().references(() => topics.id),
  confidence: real("confidence").default(1.0),
  assignedAt: text("assigned_at").notNull(),
});

// --- Task <-> Topic ---

export const taskTopics = sqliteTable("task_topics", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull().references(() => tasks.id),
  topicId: text("topic_id").notNull().references(() => topics.id),
});

// --- Task <-> Person ---

export const taskPeople = sqliteTable("task_people", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull().references(() => tasks.id),
  personId: text("person_id").notNull().references(() => people.id),
  role: text("role").notNull(), // "requester" | "assignee" | "stakeholder" | "mentioned"
});

// ============================================================
// CORE ENTITIES
// ============================================================

// --- Messages ---

export const messages = sqliteTable("messages", {
  id: text("id").primaryKey(),
  sourceChannel: text("source_channel").notNull(),
  sourceMessageId: text("source_message_id").notNull().unique(),
  sourceThreadId: text("source_thread_id"),

  timestamp: text("timestamp").notNull(),
  ingestedAt: text("ingested_at").notNull(),

  senderEmail: text("sender_email"),
  senderName: text("sender_name"),
  senderPersonId: text("sender_person_id").references(() => people.id),
  recipients: text("recipients"), // JSON array of {email, name}

  subject: text("subject"),
  body: text("body").notNull(),
  snippet: text("snippet"),

  isRead: integer("is_read", { mode: "boolean" }).default(false),
  labels: text("labels"), // JSON array of Gmail labels

  // Privacy
  privacyFiltered: integer("privacy_filtered", { mode: "boolean" }).default(false),
  privacyFilterReason: text("privacy_filter_reason"),

  // Embeddings for semantic search
  embedding: text("embedding"), // JSON array of floats

  // Tier classification
  triageTier: integer("triage_tier"), // 1, 2, or 3
  triageResult: text("triage_result"), // "actionable" | "noise" | "needs_review"

  rawPayload: text("raw_payload"),
});

// --- Tasks ---

export const tasks = sqliteTable("tasks", {
  id: text("id").primaryKey(),
  status: text("status").notNull().default("open"),
  type: text("type").notNull(),
  priority: text("priority").notNull().default("P2_medium"),
  title: text("title").notNull(),
  summary: text("summary"),
  suggestedResponse: text("suggested_response"),

  // Provenance
  sourceMessageId: text("source_message_id").references(() => messages.id),
  classificationReasoning: text("classification_reasoning"),
  classificationConfidence: real("classification_confidence"),
  classificationRaw: text("classification_raw"),
  createdBy: text("created_by").notNull().default("system"),

  // Relationships (denormalized for quick reads, normalized in join tables)
  personIds: text("person_ids"), // JSON array
  topicLabel: text("topic_label"),
  topicId: text("topic_id").references(() => topics.id),
  commitmentIds: text("commitment_ids"), // JSON array

  // Response routing
  responseChannel: text("response_channel"),
  responseThreadId: text("response_thread_id"),
  responseRecipients: text("response_recipients"),

  // Lifecycle
  dueDate: text("due_date"),
  snoozedUntil: text("snoozed_until"),
  completedAt: text("completed_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),

  // Trust / automation
  automationTier: text("automation_tier").default("A"), // "A" | "B" | "C"
  trustPatternKey: text("trust_pattern_key"),
});

// ============================================================
// PRIVACY & TRUST
// ============================================================

// --- Exclusion Rules ---

export const exclusionRules = sqliteTable("exclusion_rules", {
  id: text("id").primaryKey(),
  ruleType: text("rule_type").notNull(),
  // "person" | "thread" | "channel" | "category" | "keyword" | "source" | "regex"
  matchValue: text("match_value").notNull(),
  matchSource: text("match_source"), // optional: limit to specific source
  action: text("action").notNull().default("drop"),
  // "drop" | "store_no_process" | "anonymize"
  isActive: integer("is_active", { mode: "boolean" }).default(true),
  createdAt: text("created_at").notNull(),
  description: text("description"), // human-readable description
});

// --- Trust Patterns (Bayesian automation scoring) ---

export const trustPatterns = sqliteTable("trust_patterns", {
  id: text("id").primaryKey(),
  patternKey: text("pattern_key").notNull().unique(), // hash of pattern dimensions
  intentType: text("intent_type"),
  channel: text("channel"),
  senderCategory: text("sender_category"),
  topicCategory: text("topic_category"),

  approvals: integer("approvals").default(0),
  modifications: integer("modifications").default(0),
  rejections: integer("rejections").default(0),
  total: integer("total").default(0),

  score: real("score").default(0.5),
  confidence: real("confidence").default(0.0),
  autoApprove: integer("auto_approve", { mode: "boolean" }).default(false),

  updatedAt: text("updated_at").notNull(),
});

// ============================================================
// AUDIT LOG
// ============================================================

export const auditLog = sqliteTable("audit_log", {
  id: text("id").primaryKey(),
  timestamp: text("timestamp").notNull(),
  eventType: text("event_type").notNull(),

  entityType: text("entity_type"),
  entityId: text("entity_id"),

  details: text("details").notNull(),

  llmModel: text("llm_model"),
  llmTokensUsed: integer("llm_tokens_used"),
  llmLatencyMs: integer("llm_latency_ms"),

  causedBy: text("caused_by"),
  sourceMessageId: text("source_message_id"),
});
