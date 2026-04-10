/**
 * Three-Tier Classification Pipeline
 *
 * Tier 1: TRIAGE (fast, cheap) — Is this message actionable or noise?
 *   Model: Claude Haiku (or could be local model)
 *   Cost: minimal
 *   Filters out ~60% of messages
 *
 * Tier 2: EXTRACT (capable) — Intent classification + entity extraction
 *   Model: Claude Haiku
 *   Handles 85-90% of messages that pass Tier 1
 *
 * Tier 3: REASON (large, expensive) — Complex disambiguation with full context
 *   Model: Claude Sonnet
 *   Only for ambiguous cases (~10-15%)
 */

import Anthropic from "@anthropic-ai/sdk";
import type { CanonicalMessage } from "../adapters/types";
import { sanitizePII, detectSensitiveCategories, type SanitizedContent } from "./privacy-filter";
import { formatContextForLLM, buildPersonContext } from "../graph/context-retriever";

const anthropic = new Anthropic();

// --- Types ---

export interface TriageResult {
  tier: 1;
  actionable: boolean;
  reason: string;
  model: string;
  tokensUsed: number;
  latencyMs: number;
}

export interface ClassificationResult {
  tier: 2 | 3;
  intent: "action_required" | "response_needed" | "waiting_on_others" | "fyi_important" | "fyi_low" | "noise" | "commitment_update";
  confidence: number;
  reasoning: string;
  taskTitle: string;
  taskSummary: string;
  taskType: "action" | "response" | "waiting" | "fyi" | "meeting_prep";
  priority: "P0_urgent" | "P1_high" | "P2_medium" | "P3_low" | "P4_someday";
  suggestedResponse?: string;
  people: ExtractedPerson[];
  commitments: ExtractedCommitment[];
  topicLabel?: string;
  dueDate?: string;
  sensitiveCategories: string[];
  model: string;
  tokensUsed: number;
  latencyMs: number;
  piiRedactions: SanitizedContent["redactions"];
}

export interface ExtractedPerson {
  name: string;
  email?: string;
  role: "requester" | "assignee" | "stakeholder" | "mentioned";
}

export interface ExtractedCommitment {
  who: string;
  what: string;
  byWhen?: string;
  direction: "made_by_user" | "made_to_user" | "third_party";
  verbatimQuote: string;
}

// --- Tier 1: Triage ---

export async function triageMessage(message: CanonicalMessage): Promise<TriageResult> {
  const startTime = Date.now();

  // Quick heuristic pre-filter (no LLM needed)
  const quickNoise = isObviousNoise(message);
  if (quickNoise) {
    return {
      tier: 1,
      actionable: false,
      reason: quickNoise,
      model: "heuristic",
      tokensUsed: 0,
      latencyMs: Date.now() - startTime,
    };
  }

  // LLM triage for non-obvious cases
  const prompt = `Classify this message as either ACTIONABLE or NOISE.

ACTIONABLE: requires a response, contains a request, asks a question, assigns work, sets a deadline, or contains important information that needs attention.
NOISE: automated notifications, newsletters, marketing, system alerts, read receipts, social media notifications, promotional content, subscription confirmations.

From: ${message.sender.name || message.sender.email || "Unknown"}
Subject: ${message.subject || "(no subject)"}
Snippet: ${(message.body || "").slice(0, 500)}

Reply with ONLY a JSON object: {"actionable": true/false, "reason": "brief explanation"}`;

  try {
    const response = await anthropic.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 150,
      messages: [{ role: "user", content: prompt }],
    });

    const latencyMs = Date.now() - startTime;
    const rawText = response.content[0].type === "text" ? response.content[0].text : "";
    const tokensUsed = (response.usage?.input_tokens || 0) + (response.usage?.output_tokens || 0);

    let parsed: { actionable: boolean; reason: string };
    try {
      const jsonStr = rawText.match(/\{[\s\S]*\}/)?.[0] || rawText;
      parsed = JSON.parse(jsonStr);
    } catch {
      parsed = { actionable: true, reason: "Failed to parse triage — defaulting to actionable" };
    }

    return {
      tier: 1,
      actionable: parsed.actionable,
      reason: parsed.reason,
      model: "claude-haiku-4-5-20251001",
      tokensUsed,
      latencyMs,
    };
  } catch {
    // On API failure, default to actionable (safe default)
    return {
      tier: 1,
      actionable: true,
      reason: "Triage API failed — defaulting to actionable",
      model: "fallback",
      tokensUsed: 0,
      latencyMs: Date.now() - startTime,
    };
  }
}

/**
 * Heuristic pre-filter: catch obvious noise without an LLM call.
 */
function isObviousNoise(message: CanonicalMessage): string | null {
  const subject = (message.subject || "").toLowerCase();
  const sender = (message.sender.email || "").toLowerCase();
  const body = message.body.toLowerCase();

  // Automated notifications
  if (sender.includes("noreply") || sender.includes("no-reply") || sender.includes("notifications@")) {
    return "Automated sender (noreply)";
  }

  // Common noise patterns
  const noisePatterns = [
    { test: () => subject.includes("unsubscribe") && body.includes("unsubscribe"), reason: "Newsletter/marketing" },
    { test: () => subject.startsWith("re:") === false && body.includes("view in browser"), reason: "Email newsletter" },
    { test: () => sender.includes("calendar-notification"), reason: "Calendar notification" },
    { test: () => subject.includes("out of office") || subject.includes("automatic reply"), reason: "Auto-reply" },
    { test: () => message.labels?.includes("CATEGORY_PROMOTIONS"), reason: "Gmail Promotions category" },
    { test: () => message.labels?.includes("CATEGORY_SOCIAL"), reason: "Gmail Social category" },
  ];

  for (const pattern of noisePatterns) {
    if (pattern.test()) return pattern.reason;
  }

  return null;
}

// --- Tier 2: Extraction ---

export async function classifyAndExtract(
  message: CanonicalMessage,
  senderPersonId?: string
): Promise<ClassificationResult> {
  const startTime = Date.now();

  // PII sanitization before LLM call
  const sanitizedBody = sanitizePII(message.body);
  const sanitizedSubject = message.subject ? sanitizePII(message.subject) : null;
  const sensitiveCategories = detectSensitiveCategories(message.body);

  // Build context from knowledge graph
  let contextStr = "";
  if (senderPersonId) {
    const personCtx = buildPersonContext(senderPersonId);
    contextStr = formatContextForLLM(personCtx, 1500);
  }

  const prompt = `You are a personal coordination agent. Analyze this message and extract structured data.

${contextStr ? `**Known context about sender:**\n${contextStr}\n` : ""}
**Message:**
- Channel: ${message.sourceChannel}
- From: ${message.sender.name || "[SENDER]"} (${message.sender.email ? "[SENDER_EMAIL]" : "no email"})
- Subject: ${sanitizedSubject?.text || "(no subject)"}
- Date: ${message.timestamp}
- Is Reply: ${message.isReply}

**Body:**
${sanitizedBody.text.slice(0, 3500)}

**Instructions:**
1. Classify the intent
2. Extract people, commitments, dates
3. Generate a concise task title and summary
4. Assess priority based on urgency, sender importance, deadline
5. If response needed, draft a brief suggested response

Respond with ONLY valid JSON:
{
  "intent": "action_required" | "response_needed" | "waiting_on_others" | "fyi_important" | "fyi_low" | "noise" | "commitment_update",
  "confidence": <0-1>,
  "reasoning": "<why this classification>",
  "taskTitle": "<action-oriented title, max 80 chars>",
  "taskSummary": "<1-3 sentence summary>",
  "taskType": "action" | "response" | "waiting" | "fyi" | "meeting_prep",
  "priority": "P0_urgent" | "P1_high" | "P2_medium" | "P3_low" | "P4_someday",
  "suggestedResponse": "<draft reply or null>",
  "people": [{"name": "<name>", "email": "<email or null>", "role": "requester" | "assignee" | "stakeholder" | "mentioned"}],
  "commitments": [{"who": "<person>", "what": "<commitment>", "byWhen": "<date or null>", "direction": "made_by_user" | "made_to_user" | "third_party", "verbatimQuote": "<exact quote>"}],
  "topicLabel": "<topic/project or null>",
  "dueDate": "<ISO date or null>"
}`;

  const response = await anthropic.messages.create({
    model: "claude-haiku-4-5-20251001",
    max_tokens: 1500,
    messages: [{ role: "user", content: prompt }],
  });

  const latencyMs = Date.now() - startTime;
  const rawText = response.content[0].type === "text" ? response.content[0].text : "";
  const tokensUsed = (response.usage?.input_tokens || 0) + (response.usage?.output_tokens || 0);

  let parsed: Omit<ClassificationResult, "tier" | "model" | "tokensUsed" | "latencyMs" | "sensitiveCategories" | "piiRedactions">;
  try {
    const jsonStr = rawText.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1] || rawText.match(/\{[\s\S]*\}/)?.[0] || rawText;
    parsed = JSON.parse(jsonStr.trim());
  } catch {
    // Fallback for parse failures
    parsed = {
      intent: "fyi_important",
      confidence: 0.3,
      reasoning: "Failed to parse LLM output — marked as FYI for manual review",
      taskTitle: message.subject || "Review message",
      taskSummary: (message.snippet || message.body.slice(0, 200)),
      taskType: "fyi",
      priority: "P2_medium",
      people: [],
      commitments: [],
    };
  }

  // If confidence is low, escalate to Tier 3
  if (parsed.confidence < 0.7 && sensitiveCategories.length === 0) {
    return escalateToTier3(message, parsed, sanitizedBody, contextStr, sensitiveCategories);
  }

  return {
    ...parsed,
    tier: 2,
    sensitiveCategories,
    model: "claude-haiku-4-5-20251001",
    tokensUsed,
    latencyMs,
    piiRedactions: sanitizedBody.redactions,
  };
}

// --- Tier 3: Deep Reasoning ---

async function escalateToTier3(
  message: CanonicalMessage,
  tier2Result: Omit<ClassificationResult, "tier" | "model" | "tokensUsed" | "latencyMs" | "sensitiveCategories" | "piiRedactions">,
  sanitizedBody: SanitizedContent,
  contextStr: string,
  sensitiveCategories: string[]
): Promise<ClassificationResult> {
  const startTime = Date.now();

  const prompt = `You are a personal coordination agent handling an ambiguous message that needs deeper analysis.

The initial classification (Tier 2) was uncertain. Here's what it found:
- Intent: ${tier2Result.intent} (confidence: ${tier2Result.confidence})
- Reasoning: ${tier2Result.reasoning}

${contextStr ? `**Full context about sender:**\n${contextStr}\n` : ""}

**Full message:**
- Channel: ${message.sourceChannel}
- From: ${message.sender.name || "[SENDER]"}
- Subject: ${message.subject || "(no subject)"}
- Date: ${message.timestamp}
- Is Reply: ${message.isReply}

**Body:**
${sanitizedBody.text.slice(0, 6000)}

**Task:** Re-analyze with more care. Consider:
1. Is there an implicit request even if not directly stated?
2. Are there commitments or deadlines embedded in casual language?
3. What is the sender's likely expectation?
4. Is this part of an ongoing thread that needs follow-up?

Respond with valid JSON matching the same schema as before.`;

  try {
    const response = await anthropic.messages.create({
      model: "claude-sonnet-4-20250514",
      max_tokens: 2000,
      messages: [{ role: "user", content: prompt }],
    });

    const latencyMs = Date.now() - startTime;
    const rawText = response.content[0].type === "text" ? response.content[0].text : "";
    const tokensUsed = (response.usage?.input_tokens || 0) + (response.usage?.output_tokens || 0);

    const jsonStr = rawText.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1] || rawText.match(/\{[\s\S]*\}/)?.[0] || rawText;
    const parsed = JSON.parse(jsonStr.trim());

    return {
      ...parsed,
      tier: 3,
      sensitiveCategories,
      model: "claude-sonnet-4-20250514",
      tokensUsed,
      latencyMs,
      piiRedactions: sanitizedBody.redactions,
    };
  } catch {
    // Fallback to Tier 2 result
    return {
      ...tier2Result,
      tier: 3,
      sensitiveCategories,
      model: "claude-sonnet-4-20250514-fallback",
      tokensUsed: 0,
      latencyMs: Date.now() - startTime,
      piiRedactions: sanitizedBody.redactions,
    };
  }
}
