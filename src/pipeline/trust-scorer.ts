/**
 * Bayesian Trust Scoring
 *
 * Tracks user approval/modification/rejection patterns and computes
 * automation eligibility using a Beta distribution prior.
 *
 * Trust = (alpha_prior + approvals) / (alpha_prior + beta_prior + total)
 *
 * With Beta(2,2) prior:
 * - 0 observations: trust = 0.50 (uncertain)
 * - 10 approvals: trust = 0.86
 * - 20 approvals: trust = 0.92 (auto-approve threshold)
 *
 * Patterns are hierarchical:
 *   Level 1: intent_type only
 *   Level 2: intent_type + channel
 *   Level 3: intent_type + channel + sender_category
 */

import { eq } from "drizzle-orm";
import { v4 as uuid } from "uuid";
import { getDb, schema } from "../db";
import crypto from "crypto";

// Bayesian prior parameters
const ALPHA_PRIOR = 2; // pseudo-approvals
const BETA_PRIOR = 2; // pseudo-rejections

// Auto-approve thresholds
const AUTO_APPROVE_SCORE = 0.90;
const AUTO_APPROVE_MIN_TOTAL = 10;
const AUTO_APPROVE_MIN_CONFIDENCE = 0.80;

export type AutomationTier = "A" | "B" | "C";

export interface TrustDecision {
  tier: AutomationTier;
  score: number;
  confidence: number;
  patternKey: string;
  reasoning: string;
}

/**
 * Generate a pattern key from task dimensions.
 */
function generatePatternKey(params: {
  intentType: string;
  channel?: string;
  senderCategory?: string;
  topicCategory?: string;
}): string {
  const parts = [params.intentType, params.channel || "*", params.senderCategory || "*", params.topicCategory || "*"];
  return crypto.createHash("md5").update(parts.join("|")).digest("hex").slice(0, 16);
}

/**
 * Compute trust score for a pattern.
 */
function computeScore(approvals: number, total: number): { score: number; confidence: number } {
  const score = (ALPHA_PRIOR + approvals) / (ALPHA_PRIOR + BETA_PRIOR + total);
  const confidence = 1 - 1 / (1 + total / 5);
  return { score, confidence };
}

/**
 * Determine the automation tier for a task based on trust patterns.
 */
export function evaluateTrust(params: {
  intentType: string;
  channel: string;
  senderCategory?: string;
  topicCategory?: string;
}): TrustDecision {
  const db = getDb();

  // Try patterns from most specific to least specific
  const patterns = [
    // Level 3: intent + channel + sender
    {
      key: generatePatternKey(params),
      level: "specific",
    },
    // Level 2: intent + channel
    {
      key: generatePatternKey({ intentType: params.intentType, channel: params.channel }),
      level: "channel",
    },
    // Level 1: intent only
    {
      key: generatePatternKey({ intentType: params.intentType }),
      level: "intent",
    },
  ];

  for (const pattern of patterns) {
    const existing = db
      .select()
      .from(schema.trustPatterns)
      .where(eq(schema.trustPatterns.patternKey, pattern.key))
      .get();

    if (existing && (existing.total || 0) >= 3) {
      const { score, confidence } = computeScore(existing.approvals || 0, existing.total || 0);

      if (score >= AUTO_APPROVE_SCORE && confidence >= AUTO_APPROVE_MIN_CONFIDENCE && (existing.total || 0) >= AUTO_APPROVE_MIN_TOTAL) {
        return {
          tier: "C",
          score,
          confidence,
          patternKey: pattern.key,
          reasoning: `Auto-approve: ${existing.approvals}/${existing.total} approvals at ${pattern.level} level (score: ${score.toFixed(2)})`,
        };
      }

      if (score >= 0.70) {
        return {
          tier: "B",
          score,
          confidence,
          patternKey: pattern.key,
          reasoning: `Semi-auto: ${existing.approvals}/${existing.total} approvals at ${pattern.level} level (score: ${score.toFixed(2)})`,
        };
      }

      return {
        tier: "A",
        score,
        confidence,
        patternKey: pattern.key,
        reasoning: `Manual review: score ${score.toFixed(2)} below threshold at ${pattern.level} level`,
      };
    }
  }

  // No pattern data — default to manual
  const defaultKey = generatePatternKey(params);
  return {
    tier: "A",
    score: 0.5,
    confidence: 0,
    patternKey: defaultKey,
    reasoning: "No approval history — defaulting to manual review",
  };
}

/**
 * Record a user's decision on a task, updating trust patterns.
 */
export function recordDecision(params: {
  patternKey: string;
  intentType: string;
  channel: string;
  senderCategory?: string;
  topicCategory?: string;
  decision: "approved" | "modified" | "rejected";
}): void {
  const db = getDb();
  const now = new Date().toISOString();

  const existing = db
    .select()
    .from(schema.trustPatterns)
    .where(eq(schema.trustPatterns.patternKey, params.patternKey))
    .get();

  if (existing) {
    const updates: Record<string, unknown> = {
      total: (existing.total || 0) + 1,
      updatedAt: now,
    };

    if (params.decision === "approved") {
      updates.approvals = (existing.approvals || 0) + 1;
    } else if (params.decision === "modified") {
      updates.modifications = (existing.modifications || 0) + 1;
    } else {
      updates.rejections = (existing.rejections || 0) + 1;
    }

    const newTotal = updates.total as number;
    const newApprovals = (updates.approvals as number) || existing.approvals || 0;
    const { score, confidence } = computeScore(newApprovals, newTotal);
    updates.score = score;
    updates.confidence = confidence;
    updates.autoApprove =
      score >= AUTO_APPROVE_SCORE &&
      confidence >= AUTO_APPROVE_MIN_CONFIDENCE &&
      newTotal >= AUTO_APPROVE_MIN_TOTAL;

    db.update(schema.trustPatterns)
      .set(updates)
      .where(eq(schema.trustPatterns.patternKey, params.patternKey))
      .run();
  } else {
    const approvals = params.decision === "approved" ? 1 : 0;
    const modifications = params.decision === "modified" ? 1 : 0;
    const rejections = params.decision === "rejected" ? 1 : 0;
    const { score, confidence } = computeScore(approvals, 1);

    db.insert(schema.trustPatterns)
      .values({
        id: uuid(),
        patternKey: params.patternKey,
        intentType: params.intentType,
        channel: params.channel,
        senderCategory: params.senderCategory || null,
        topicCategory: params.topicCategory || null,
        approvals,
        modifications,
        rejections,
        total: 1,
        score,
        confidence,
        autoApprove: false,
        updatedAt: now,
      })
      .run();
  }

  // Also update hierarchical parent patterns
  const parentKeys = [
    { key: generatePatternKey({ intentType: params.intentType, channel: params.channel }), level: "channel" },
    { key: generatePatternKey({ intentType: params.intentType }), level: "intent" },
  ];

  for (const parent of parentKeys) {
    if (parent.key === params.patternKey) continue;

    const parentExisting = db
      .select()
      .from(schema.trustPatterns)
      .where(eq(schema.trustPatterns.patternKey, parent.key))
      .get();

    if (parentExisting) {
      const updates: Record<string, unknown> = {
        total: (parentExisting.total || 0) + 1,
        updatedAt: now,
      };

      if (params.decision === "approved") updates.approvals = (parentExisting.approvals || 0) + 1;
      else if (params.decision === "modified") updates.modifications = (parentExisting.modifications || 0) + 1;
      else updates.rejections = (parentExisting.rejections || 0) + 1;

      const newApprovals2 = (updates.approvals as number) || parentExisting.approvals || 0;
      const { score, confidence } = computeScore(newApprovals2, updates.total as number);
      updates.score = score;
      updates.confidence = confidence;

      db.update(schema.trustPatterns)
        .set(updates)
        .where(eq(schema.trustPatterns.patternKey, parent.key))
        .run();
    } else {
      const approvals = params.decision === "approved" ? 1 : 0;
      const modifications = params.decision === "modified" ? 1 : 0;
      const rejections = params.decision === "rejected" ? 1 : 0;
      const { score, confidence } = computeScore(approvals, 1);

      db.insert(schema.trustPatterns)
        .values({
          id: uuid(),
          patternKey: parent.key,
          intentType: params.intentType,
          channel: params.channel,
          senderCategory: null,
          topicCategory: null,
          approvals,
          modifications,
          rejections,
          total: 1,
          score,
          confidence,
          autoApprove: false,
          updatedAt: now,
        })
        .run();
    }
  }
}
