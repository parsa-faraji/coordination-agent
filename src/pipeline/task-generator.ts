/**
 * Task Generation Pipeline
 *
 * Full pipeline: Privacy Filter → Triage → Classify → Extract Entities
 *               → Knowledge Graph → Dedup → Trust Score → Create Task
 *
 * Each step is logged to the audit trail for full traceability.
 */

import { v4 as uuid } from "uuid";
import { eq } from "drizzle-orm";
import { getDb, schema } from "../db";
import type { CanonicalMessage } from "../adapters/types";
import {
  triageMessage,
  classifyAndExtract,
  type ClassificationResult,
  type TriageResult,
} from "./classifier";
import { checkPrivacyRules, logPrivacyDecision } from "./privacy-filter";
import { generateEnrichedEmbedding } from "./embeddings";
import { resolvePerson, recordInteraction } from "../graph/identity-resolver";
import { assignToTopic, findSimilarMessages } from "../graph/topic-cluster";
import { evaluateTrust, type TrustDecision } from "./trust-scorer";

export interface ProcessingResult {
  messageId: string;
  taskId: string | null;
  classification: ClassificationResult | null;
  triage: TriageResult | null;
  trustDecision: TrustDecision | null;
  skipped: boolean;
  skipReason?: string;
  privacyAction?: string;
  tier?: number;
}

/**
 * Full processing pipeline for a single message.
 */
export async function processMessage(message: CanonicalMessage): Promise<ProcessingResult> {
  const db = getDb();
  const now = new Date().toISOString();
  const messageId = message.id || uuid();

  // ============================================================
  // STEP 1: Deduplication (exact match)
  // ============================================================

  const existing = db
    .select()
    .from(schema.messages)
    .where(eq(schema.messages.sourceMessageId, message.sourceMessageId))
    .get();

  if (existing) {
    return {
      messageId: existing.id,
      taskId: null,
      classification: null,
      triage: null,
      trustDecision: null,
      skipped: true,
      skipReason: "duplicate",
    };
  }

  // ============================================================
  // STEP 2: Privacy Filter (at ingestion boundary)
  // ============================================================

  const privacyCheck = checkPrivacyRules(message);

  if (privacyCheck.action === "drop") {
    // Log the drop (without content) and skip
    logPrivacyDecision({
      messageId,
      action: "drop",
      matchedRules: privacyCheck.matchedRules,
    });

    return {
      messageId,
      taskId: null,
      classification: null,
      triage: null,
      trustDecision: null,
      skipped: true,
      skipReason: "privacy_excluded",
      privacyAction: "drop",
    };
  }

  // ============================================================
  // STEP 3: Identity Resolution
  // ============================================================

  const senderPerson = resolvePerson({
    name: message.sender.name,
    email: message.sender.email,
    channel: message.sourceChannel,
    channelIdentifier: message.sender.channelIdentifier,
  });

  // Resolve recipients
  const recipientPersons = message.recipients.map((r) =>
    resolvePerson({
      name: r.name,
      email: r.email,
      channel: r.channel,
      channelIdentifier: r.channelIdentifier,
    })
  );

  // ============================================================
  // STEP 4: Store message
  // ============================================================

  // Generate embedding
  const embedding = generateEnrichedEmbedding({
    channel: message.sourceChannel,
    senderName: message.sender.name,
    topic: message.subject,
    messageText: message.body,
  });

  db.insert(schema.messages)
    .values({
      id: messageId,
      sourceChannel: message.sourceChannel,
      sourceMessageId: message.sourceMessageId,
      sourceThreadId: message.sourceThreadId || null,
      timestamp: message.timestamp,
      ingestedAt: now,
      senderEmail: message.sender.email || null,
      senderName: message.sender.name || null,
      senderPersonId: senderPerson.id,
      recipients: JSON.stringify(message.recipients),
      subject: message.subject || null,
      body: message.body,
      snippet: message.snippet || null,
      labels: message.labels ? JSON.stringify(message.labels) : null,
      privacyFiltered: privacyCheck.action !== "pass",
      privacyFilterReason: privacyCheck.action !== "pass"
        ? JSON.stringify(privacyCheck.matchedRules)
        : null,
      embedding: JSON.stringify(embedding),
      rawPayload: message.rawPayload ? JSON.stringify(message.rawPayload) : null,
    })
    .run();

  // Record interactions in the knowledge graph
  for (const recipient of recipientPersons) {
    recordInteraction({
      senderId: senderPerson.id,
      recipientId: recipient.id,
      channel: message.sourceChannel,
      messageId,
      timestamp: message.timestamp,
    });
  }

  // Log ingestion
  const ingestAuditId = uuid();
  db.insert(schema.auditLog)
    .values({
      id: ingestAuditId,
      timestamp: now,
      eventType: "message_ingested",
      entityType: "message",
      entityId: messageId,
      details: JSON.stringify({
        channel: message.sourceChannel,
        sender: message.sender.email || message.sender.name,
        senderPersonId: senderPerson.id,
        senderIsNew: senderPerson.isNew,
        subject: message.subject,
        privacyAction: privacyCheck.action,
        privacyRulesMatched: privacyCheck.matchedRules.length,
      }),
    })
    .run();

  // If privacy says store but don't process, stop here
  if (privacyCheck.action === "store_no_process") {
    logPrivacyDecision({
      messageId,
      action: "store_no_process",
      matchedRules: privacyCheck.matchedRules,
    });
    return {
      messageId,
      taskId: null,
      classification: null,
      triage: null,
      trustDecision: null,
      skipped: true,
      skipReason: "privacy_no_process",
      privacyAction: "store_no_process",
    };
  }

  // ============================================================
  // STEP 5: Tier 1 Triage
  // ============================================================

  const triage = await triageMessage(message);

  db.update(schema.messages)
    .set({ triageTier: 1, triageResult: triage.actionable ? "actionable" : "noise" })
    .where(eq(schema.messages.id, messageId))
    .run();

  // Log triage
  const triageAuditId = uuid();
  db.insert(schema.auditLog)
    .values({
      id: triageAuditId,
      timestamp: new Date().toISOString(),
      eventType: "message_triaged",
      entityType: "message",
      entityId: messageId,
      details: JSON.stringify({
        actionable: triage.actionable,
        reason: triage.reason,
        tier: 1,
      }),
      llmModel: triage.model,
      llmTokensUsed: triage.tokensUsed,
      llmLatencyMs: triage.latencyMs,
      causedBy: ingestAuditId,
    })
    .run();

  if (!triage.actionable) {
    return {
      messageId,
      taskId: null,
      classification: null,
      triage,
      trustDecision: null,
      skipped: true,
      skipReason: "classified_as_noise",
      tier: 1,
    };
  }

  // ============================================================
  // STEP 6: Tier 2/3 Classification + Extraction
  // ============================================================

  let classification: ClassificationResult;
  try {
    classification = await classifyAndExtract(message, senderPerson.id);
  } catch (err) {
    db.insert(schema.auditLog)
      .values({
        id: uuid(),
        timestamp: new Date().toISOString(),
        eventType: "classification_failed",
        entityType: "message",
        entityId: messageId,
        details: JSON.stringify({ error: err instanceof Error ? err.message : "Unknown" }),
        causedBy: triageAuditId,
      })
      .run();

    return {
      messageId,
      taskId: null,
      classification: null,
      triage,
      trustDecision: null,
      skipped: true,
      skipReason: "classification_failed",
      tier: 1,
    };
  }

  // Update triage tier based on actual classification tier used
  db.update(schema.messages)
    .set({ triageTier: classification.tier })
    .where(eq(schema.messages.id, messageId))
    .run();

  // Log classification
  const classifyAuditId = uuid();
  db.insert(schema.auditLog)
    .values({
      id: classifyAuditId,
      timestamp: new Date().toISOString(),
      eventType: "message_classified",
      entityType: "message",
      entityId: messageId,
      details: JSON.stringify({
        intent: classification.intent,
        confidence: classification.confidence,
        reasoning: classification.reasoning,
        tier: classification.tier,
        sensitiveCategories: classification.sensitiveCategories,
        piiRedactionsCount: classification.piiRedactions.length,
      }),
      llmModel: classification.model,
      llmTokensUsed: classification.tokensUsed,
      llmLatencyMs: classification.latencyMs,
      causedBy: triageAuditId,
      sourceMessageId: messageId,
    })
    .run();

  // Skip task creation for noise (even if it passed triage)
  if (classification.intent === "noise" || classification.intent === "fyi_low") {
    return {
      messageId,
      taskId: null,
      classification,
      triage,
      trustDecision: null,
      skipped: true,
      skipReason: "classified_as_noise",
      tier: classification.tier,
    };
  }

  // ============================================================
  // STEP 7: Topic Clustering
  // ============================================================

  const topicAssignment = assignToTopic({
    messageId,
    embedding,
    extractedTopic: classification.topicLabel,
    people: classification.people.map((p) => p.email || p.name),
  });

  // ============================================================
  // STEP 8: Semantic Deduplication
  // ============================================================

  const similarMessages = findSimilarMessages(embedding, {
    limit: 5,
    minSimilarity: 0.85,
    excludeMessageId: messageId,
  });

  // Check if any similar message already has a task
  let existingTaskForSimilar: string | null = null;
  for (const similar of similarMessages) {
    const existingTask = db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.sourceMessageId, similar.messageId))
      .get();

    if (existingTask && existingTask.status !== "dropped" && existingTask.status !== "completed") {
      existingTaskForSimilar = existingTask.id;
      break;
    }
  }

  if (existingTaskForSimilar) {
    // Semantic duplicate — link to existing task instead of creating new one
    db.insert(schema.auditLog)
      .values({
        id: uuid(),
        timestamp: new Date().toISOString(),
        eventType: "semantic_dedup_merge",
        entityType: "task",
        entityId: existingTaskForSimilar,
        details: JSON.stringify({
          mergedMessageId: messageId,
          similarity: similarMessages[0].similarity,
          existingTaskId: existingTaskForSimilar,
        }),
        causedBy: classifyAuditId,
        sourceMessageId: messageId,
      })
      .run();

    return {
      messageId,
      taskId: existingTaskForSimilar,
      classification,
      triage,
      trustDecision: null,
      skipped: true,
      skipReason: "semantic_duplicate",
      tier: classification.tier,
    };
  }

  // ============================================================
  // STEP 9: Upsert People + Commitments in Knowledge Graph
  // ============================================================

  const resolvedPeopleIds: string[] = [];
  for (const person of classification.people) {
    const resolved = resolvePerson({
      name: person.name,
      email: person.email,
      channel: message.sourceChannel,
      channelIdentifier: person.email || person.name,
    });
    resolvedPeopleIds.push(resolved.id);

    // Link person to topic
    const existingLink = db
      .select()
      .from(schema.personTopics)
      .where(eq(schema.personTopics.personId, resolved.id))
      .all()
      .find((l) => l.topicId === topicAssignment.topicId);

    if (!existingLink) {
      db.insert(schema.personTopics)
        .values({
          id: uuid(),
          personId: resolved.id,
          topicId: topicAssignment.topicId,
          role: person.role === "requester" ? "owner" : "participant",
          messageCount: 1,
          firstSeen: now,
          lastSeen: now,
        })
        .run();
    } else {
      db.update(schema.personTopics)
        .set({
          messageCount: (existingLink.messageCount || 0) + 1,
          lastSeen: now,
        })
        .where(eq(schema.personTopics.id, existingLink.id))
        .run();
    }
  }

  // Store commitments
  const commitmentIds: string[] = [];
  for (const commitment of classification.commitments) {
    const commitmentId = uuid();
    commitmentIds.push(commitmentId);

    const assignee = classification.people.find(
      (p) => p.name.toLowerCase() === commitment.who.toLowerCase()
    );
    const assigneePerson = assignee
      ? resolvePerson({
          name: assignee.name,
          email: assignee.email,
          channel: message.sourceChannel,
          channelIdentifier: assignee.email || assignee.name,
        })
      : null;

    db.insert(schema.commitments)
      .values({
        id: commitmentId,
        description: commitment.what,
        ownerId: senderPerson.id,
        assigneeId: assigneePerson?.id || null,
        direction: commitment.direction,
        status: "detected",
        dueDate: commitment.byWhen || null,
        verbatimQuote: commitment.verbatimQuote,
        sourceMessageId: messageId,
        confidence: classification.confidence,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }

  // ============================================================
  // STEP 10: Trust Scoring
  // ============================================================

  const trustDecision = evaluateTrust({
    intentType: classification.intent,
    channel: message.sourceChannel,
    senderCategory: senderPerson.role || undefined,
    topicCategory: topicAssignment.topicLabel,
  });

  // ============================================================
  // STEP 11: Create Task
  // ============================================================

  const taskId = uuid();
  const taskStatus =
    trustDecision.tier === "C"
      ? "active" // Auto-approved
      : trustDecision.tier === "B"
        ? "open" // Semi-auto
        : classification.confidence >= 0.9
          ? "open"
          : "draft"; // Needs review

  db.insert(schema.tasks)
    .values({
      id: taskId,
      status: taskStatus,
      type: classification.taskType,
      priority: classification.priority,
      title: classification.taskTitle,
      summary: classification.taskSummary,
      suggestedResponse: classification.suggestedResponse || null,
      sourceMessageId: messageId,
      classificationReasoning: classification.reasoning,
      classificationConfidence: classification.confidence,
      classificationRaw: JSON.stringify(classification),
      createdBy: "system",
      personIds: JSON.stringify(resolvedPeopleIds),
      topicLabel: topicAssignment.topicLabel,
      topicId: topicAssignment.topicId,
      commitmentIds: commitmentIds.length > 0 ? JSON.stringify(commitmentIds) : null,
      responseChannel: message.sourceChannel,
      responseThreadId: message.sourceThreadId || null,
      responseRecipients: JSON.stringify(
        message.sender.email ? [{ email: message.sender.email, name: message.sender.name }] : []
      ),
      dueDate: classification.dueDate || null,
      createdAt: now,
      updatedAt: now,
      automationTier: trustDecision.tier,
      trustPatternKey: trustDecision.patternKey,
    })
    .run();

  // Link task to people
  for (let i = 0; i < classification.people.length; i++) {
    db.insert(schema.taskPeople)
      .values({
        id: uuid(),
        taskId,
        personId: resolvedPeopleIds[i],
        role: classification.people[i].role,
      })
      .run();
  }

  // Link task to topic
  db.insert(schema.taskTopics)
    .values({
      id: uuid(),
      taskId,
      topicId: topicAssignment.topicId,
    })
    .run();

  // Update commitment task links
  for (const commitmentId of commitmentIds) {
    db.update(schema.commitments)
      .set({ taskId, status: "active" })
      .where(eq(schema.commitments.id, commitmentId))
      .run();
  }

  // Log task creation
  db.insert(schema.auditLog)
    .values({
      id: uuid(),
      timestamp: new Date().toISOString(),
      eventType: "task_created",
      entityType: "task",
      entityId: taskId,
      details: JSON.stringify({
        title: classification.taskTitle,
        type: classification.taskType,
        priority: classification.priority,
        confidence: classification.confidence,
        tier: classification.tier,
        automationTier: trustDecision.tier,
        trustScore: trustDecision.score,
        trustReasoning: trustDecision.reasoning,
        topicId: topicAssignment.topicId,
        topicLabel: topicAssignment.topicLabel,
        topicIsNew: topicAssignment.isNew,
        commitmentCount: commitmentIds.length,
        peopleCount: resolvedPeopleIds.length,
        sensitiveCategories: classification.sensitiveCategories,
      }),
      causedBy: classifyAuditId,
      sourceMessageId: messageId,
    })
    .run();

  return {
    messageId,
    taskId,
    classification,
    triage,
    trustDecision,
    skipped: false,
    tier: classification.tier,
  };
}

/**
 * Process multiple messages in sequence.
 */
export async function processMessages(messages: CanonicalMessage[]): Promise<ProcessingResult[]> {
  const results: ProcessingResult[] = [];
  for (const message of messages) {
    const result = await processMessage(message);
    results.push(result);
  }
  return results;
}
