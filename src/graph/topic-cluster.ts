/**
 * Topic Clustering Service
 *
 * Implements incremental nearest-centroid clustering:
 * - New messages are compared against existing topic centroids
 * - High similarity -> assign to existing topic
 * - Low similarity -> create new topic
 * - Periodic merge of drifted clusters
 *
 * Uses cosine similarity on embedding vectors stored as JSON arrays.
 */

import { eq, desc, and, gt } from "drizzle-orm";
import { v4 as uuid } from "uuid";
import { getDb, schema } from "../db";

/**
 * Cosine similarity between two vectors.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    dotProduct += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  const magnitude = Math.sqrt(normA) * Math.sqrt(normB);
  if (magnitude === 0) return 0;

  return dotProduct / magnitude;
}

export interface TopicAssignment {
  topicId: string;
  topicLabel: string;
  confidence: number;
  isNew: boolean;
}

/**
 * Assign a message to a topic cluster based on its embedding.
 * Creates a new topic if no good match exists.
 */
export function assignToTopic(params: {
  messageId: string;
  embedding: number[];
  extractedTopic?: string;
  people: string[];
}): TopicAssignment {
  const db = getDb();
  const now = new Date().toISOString();

  // Get all active topics with embeddings
  const activeTopics = db
    .select()
    .from(schema.topics)
    .where(eq(schema.topics.status, "active"))
    .all();

  let bestMatch: { topicId: string; label: string; similarity: number } | null = null;

  for (const topic of activeTopics) {
    if (!topic.embedding) continue;

    const topicEmbedding = JSON.parse(topic.embedding) as number[];
    const similarity = cosineSimilarity(params.embedding, topicEmbedding);

    if (similarity > (bestMatch?.similarity || 0)) {
      bestMatch = { topicId: topic.id, label: topic.label, similarity };
    }
  }

  // Decision thresholds
  const HIGH_THRESHOLD = 0.78;
  const LOW_THRESHOLD = 0.60;

  if (bestMatch && bestMatch.similarity >= HIGH_THRESHOLD) {
    // High confidence: assign to existing topic
    const topic = db.select().from(schema.topics).where(eq(schema.topics.id, bestMatch.topicId)).get()!;

    // Update topic centroid (running weighted average)
    const existingEmbedding = JSON.parse(topic.embedding!) as number[];
    const count = topic.messageCount || 1;
    const newCentroid = existingEmbedding.map(
      (val, i) => (val * count + params.embedding[i]) / (count + 1)
    );

    db.update(schema.topics)
      .set({
        embedding: JSON.stringify(newCentroid),
        messageCount: count + 1,
        lastActive: now,
      })
      .where(eq(schema.topics.id, bestMatch.topicId))
      .run();

    // Link message to topic
    db.insert(schema.messageTopics)
      .values({
        id: uuid(),
        messageId: params.messageId,
        topicId: bestMatch.topicId,
        confidence: bestMatch.similarity,
        assignedAt: now,
      })
      .run();

    return {
      topicId: bestMatch.topicId,
      topicLabel: bestMatch.label,
      confidence: bestMatch.similarity,
      isNew: false,
    };
  }

  if (bestMatch && bestMatch.similarity >= LOW_THRESHOLD) {
    // Medium confidence: assign but flag for review
    db.insert(schema.messageTopics)
      .values({
        id: uuid(),
        messageId: params.messageId,
        topicId: bestMatch.topicId,
        confidence: bestMatch.similarity,
        assignedAt: now,
      })
      .run();

    db.update(schema.topics)
      .set({
        messageCount: (db.select().from(schema.topics).where(eq(schema.topics.id, bestMatch.topicId)).get()!.messageCount || 0) + 1,
        lastActive: now,
      })
      .where(eq(schema.topics.id, bestMatch.topicId))
      .run();

    return {
      topicId: bestMatch.topicId,
      topicLabel: bestMatch.label,
      confidence: bestMatch.similarity,
      isNew: false,
    };
  }

  // Low or no match: create new topic
  const topicId = uuid();
  const label = params.extractedTopic || "Unnamed topic";

  db.insert(schema.topics)
    .values({
      id: topicId,
      label,
      description: null,
      parentTopicId: null,
      status: "active",
      messageCount: 1,
      embedding: JSON.stringify(params.embedding),
      firstSeen: now,
      lastActive: now,
    })
    .run();

  db.insert(schema.messageTopics)
    .values({
      id: uuid(),
      messageId: params.messageId,
      topicId,
      confidence: 1.0,
      assignedAt: now,
    })
    .run();

  return {
    topicId,
    topicLabel: label,
    confidence: 1.0,
    isNew: true,
  };
}

/**
 * Find semantically similar messages using embedding cosine similarity.
 * Used for deduplication.
 */
export function findSimilarMessages(
  embedding: number[],
  options: { limit?: number; minSimilarity?: number; excludeMessageId?: string } = {}
): Array<{ messageId: string; similarity: number }> {
  const db = getDb();
  const limit = options.limit || 10;
  const minSimilarity = options.minSimilarity || 0.5;

  // Get all messages with embeddings
  const messagesWithEmbeddings = db
    .select({ id: schema.messages.id, embedding: schema.messages.embedding })
    .from(schema.messages)
    .all()
    .filter((m) => m.embedding && m.id !== options.excludeMessageId);

  const results: Array<{ messageId: string; similarity: number }> = [];

  for (const msg of messagesWithEmbeddings) {
    const msgEmbedding = JSON.parse(msg.embedding!) as number[];
    const similarity = cosineSimilarity(embedding, msgEmbedding);

    if (similarity >= minSimilarity) {
      results.push({ messageId: msg.id, similarity });
    }
  }

  return results
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit);
}

/**
 * Merge topics whose centroids have drifted together.
 * Run periodically as maintenance.
 */
export function mergeOverlappingTopics(threshold: number = 0.85): number {
  const db = getDb();
  const activeTopics = db
    .select()
    .from(schema.topics)
    .where(eq(schema.topics.status, "active"))
    .all()
    .filter((t) => t.embedding);

  let mergeCount = 0;

  for (let i = 0; i < activeTopics.length; i++) {
    for (let j = i + 1; j < activeTopics.length; j++) {
      const a = JSON.parse(activeTopics[i].embedding!) as number[];
      const b = JSON.parse(activeTopics[j].embedding!) as number[];
      const sim = cosineSimilarity(a, b);

      if (sim >= threshold) {
        // Merge j into i
        const topicI = activeTopics[i];
        const topicJ = activeTopics[j];

        // Update message-topic links
        db.update(schema.messageTopics)
          .set({ topicId: topicI.id })
          .where(eq(schema.messageTopics.topicId, topicJ.id))
          .run();

        // Update centroid (weighted average)
        const countI = topicI.messageCount || 1;
        const countJ = topicJ.messageCount || 1;
        const mergedCentroid = a.map(
          (val, idx) => (val * countI + b[idx] * countJ) / (countI + countJ)
        );

        db.update(schema.topics)
          .set({
            embedding: JSON.stringify(mergedCentroid),
            messageCount: countI + countJ,
          })
          .where(eq(schema.topics.id, topicI.id))
          .run();

        // Archive the merged topic
        db.update(schema.topics)
          .set({ status: "archived" })
          .where(eq(schema.topics.id, topicJ.id))
          .run();

        mergeCount++;
      }
    }
  }

  return mergeCount;
}
