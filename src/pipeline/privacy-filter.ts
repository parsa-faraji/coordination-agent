/**
 * Privacy Filter
 *
 * Two-stage privacy enforcement:
 * 1. At ingestion boundary: drop/flag messages matching exclusion rules
 * 2. Before LLM calls: sanitize PII from message content
 *
 * Exclusion rules support:
 * - person: exclude all messages from/to a specific person
 * - keyword: exclude messages containing specific keywords
 * - channel: exclude an entire channel
 * - category: exclude by detected category (medical, legal, etc.)
 * - regex: exclude by regex pattern match
 */

import { eq, and } from "drizzle-orm";
import { v4 as uuid } from "uuid";
import { getDb, schema } from "../db";
import type { CanonicalMessage } from "../adapters/types";

export interface PrivacyCheckResult {
  allowed: boolean;
  action: "pass" | "drop" | "store_no_process" | "anonymize";
  matchedRules: Array<{
    ruleId: string;
    ruleType: string;
    matchValue: string;
    description: string | null;
  }>;
}

export interface SanitizedContent {
  text: string;
  redactions: Array<{
    type: string;
    original: string;
    replacement: string;
    position: number;
  }>;
  wasModified: boolean;
}

// PII detection patterns
const PII_PATTERNS = [
  {
    type: "ssn",
    pattern: /\b\d{3}-\d{2}-\d{4}\b/g,
    replacement: "[REDACTED_SSN]",
  },
  {
    type: "credit_card",
    pattern: /\b(?:\d{4}[-\s]?){3}\d{4}\b/g,
    replacement: "[REDACTED_CC]",
  },
  {
    type: "phone",
    pattern: /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g,
    replacement: "[REDACTED_PHONE]",
  },
  {
    type: "email_in_body",
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g,
    replacement: "[REDACTED_EMAIL]",
  },
  {
    type: "ip_address",
    pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g,
    replacement: "[REDACTED_IP]",
  },
  {
    type: "date_of_birth",
    pattern: /\b(?:DOB|date of birth|born on)[:\s]*\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}\b/gi,
    replacement: "[REDACTED_DOB]",
  },
];

// Sensitive category keywords
const SENSITIVE_CATEGORIES: Record<string, string[]> = {
  medical: [
    "diagnosis", "prescription", "symptoms", "medical records", "health insurance",
    "doctor", "hospital", "therapy", "medication", "treatment plan",
    "lab results", "blood test", "surgery",
  ],
  legal: [
    "attorney", "lawsuit", "subpoena", "court order", "legal proceedings",
    "settlement", "deposition", "litigation", "plaintiff", "defendant",
    "privileged", "confidential communication",
  ],
  financial: [
    "bank account", "routing number", "wire transfer", "tax return",
    "social security", "credit score", "investment portfolio",
  ],
};

/**
 * Check a message against all active exclusion rules.
 * This runs at the INGESTION BOUNDARY, before any processing.
 */
export function checkPrivacyRules(message: CanonicalMessage): PrivacyCheckResult {
  const db = getDb();

  const activeRules = db
    .select()
    .from(schema.exclusionRules)
    .where(eq(schema.exclusionRules.isActive, true))
    .all();

  const matchedRules: PrivacyCheckResult["matchedRules"] = [];
  let mostRestrictiveAction: "pass" | "drop" | "store_no_process" | "anonymize" = "pass";

  for (const rule of activeRules) {
    let matches = false;

    // If rule is source-specific, check source
    if (rule.matchSource && rule.matchSource !== message.sourceChannel) {
      continue;
    }

    switch (rule.ruleType) {
      case "person": {
        // Match against sender email, name, or any recipient
        const matchLower = rule.matchValue.toLowerCase();
        const senderMatch =
          message.sender.email?.toLowerCase() === matchLower ||
          message.sender.name?.toLowerCase().includes(matchLower) ||
          message.sender.channelIdentifier.toLowerCase() === matchLower;
        const recipientMatch = message.recipients.some(
          (r) =>
            r.email?.toLowerCase() === matchLower ||
            r.name?.toLowerCase().includes(matchLower)
        );
        matches = senderMatch || recipientMatch;
        break;
      }

      case "keyword": {
        const bodyLower = (message.body + " " + (message.subject || "")).toLowerCase();
        matches = bodyLower.includes(rule.matchValue.toLowerCase());
        break;
      }

      case "channel": {
        matches = message.sourceChannel === rule.matchValue;
        break;
      }

      case "thread": {
        matches = message.sourceThreadId === rule.matchValue;
        break;
      }

      case "category": {
        const category = rule.matchValue.toLowerCase();
        const keywords = SENSITIVE_CATEGORIES[category];
        if (keywords) {
          const bodyLower = message.body.toLowerCase();
          matches = keywords.some((kw) => bodyLower.includes(kw));
        }
        break;
      }

      case "regex": {
        try {
          const regex = new RegExp(rule.matchValue, "gi");
          matches = regex.test(message.body) || regex.test(message.subject || "");
        } catch {
          // Invalid regex, skip
        }
        break;
      }
    }

    if (matches) {
      matchedRules.push({
        ruleId: rule.id,
        ruleType: rule.ruleType,
        matchValue: rule.matchValue,
        description: rule.description,
      });

      // Determine most restrictive action
      const action = rule.action as "drop" | "store_no_process" | "anonymize";
      if (action === "drop") {
        mostRestrictiveAction = "drop";
      } else if (action === "store_no_process" && mostRestrictiveAction !== "drop") {
        mostRestrictiveAction = "store_no_process";
      } else if (action === "anonymize" && mostRestrictiveAction === "pass") {
        mostRestrictiveAction = "anonymize";
      }
    }
  }

  return {
    allowed: mostRestrictiveAction === "pass" || mostRestrictiveAction === "anonymize",
    action: matchedRules.length > 0 ? mostRestrictiveAction : "pass",
    matchedRules,
  };
}

/**
 * Sanitize PII from text before sending to LLM.
 * This is the second privacy gate, at the LLM CALL BOUNDARY.
 */
export function sanitizePII(text: string): SanitizedContent {
  let sanitized = text;
  const redactions: SanitizedContent["redactions"] = [];

  for (const pattern of PII_PATTERNS) {
    let match: RegExpExecArray | null;
    const regex = new RegExp(pattern.pattern.source, pattern.pattern.flags);

    while ((match = regex.exec(text)) !== null) {
      redactions.push({
        type: pattern.type,
        original: match[0],
        replacement: pattern.replacement,
        position: match.index,
      });
    }

    sanitized = sanitized.replace(pattern.pattern, pattern.replacement);
  }

  return {
    text: sanitized,
    redactions,
    wasModified: redactions.length > 0,
  };
}

/**
 * Detect sensitive categories in text.
 */
export function detectSensitiveCategories(text: string): string[] {
  const bodyLower = text.toLowerCase();
  const detected: string[] = [];

  for (const [category, keywords] of Object.entries(SENSITIVE_CATEGORIES)) {
    const matchCount = keywords.filter((kw) => bodyLower.includes(kw)).length;
    if (matchCount >= 2) {
      detected.push(category);
    }
  }

  return detected;
}

/**
 * Re-hydrate redacted tokens with original values.
 * Used after LLM call to restore original content in the response.
 */
export function rehydrateRedactions(
  text: string,
  redactions: SanitizedContent["redactions"]
): string {
  let result = text;
  for (const redaction of redactions) {
    result = result.replace(redaction.replacement, redaction.original);
  }
  return result;
}

/**
 * Log a privacy decision to the audit log.
 */
export function logPrivacyDecision(params: {
  messageId: string;
  action: string;
  matchedRules: PrivacyCheckResult["matchedRules"];
  redactions?: SanitizedContent["redactions"];
}): void {
  const db = getDb();

  db.insert(schema.auditLog)
    .values({
      id: uuid(),
      timestamp: new Date().toISOString(),
      eventType: params.action === "drop" ? "message_excluded" : "privacy_filter_applied",
      entityType: "message",
      entityId: params.messageId,
      details: JSON.stringify({
        action: params.action,
        rulesMatched: params.matchedRules.length,
        rules: params.matchedRules.map((r) => ({
          type: r.ruleType,
          value: r.matchValue,
          description: r.description,
        })),
        redactionCount: params.redactions?.length || 0,
        redactionTypes: params.redactions?.map((r) => r.type) || [],
      }),
    })
    .run();
}

// --- CRUD for exclusion rules ---

export function createExclusionRule(params: {
  ruleType: string;
  matchValue: string;
  matchSource?: string;
  action?: string;
  description?: string;
}): string {
  const db = getDb();
  const id = uuid();

  db.insert(schema.exclusionRules)
    .values({
      id,
      ruleType: params.ruleType,
      matchValue: params.matchValue,
      matchSource: params.matchSource || null,
      action: params.action || "drop",
      isActive: true,
      createdAt: new Date().toISOString(),
      description: params.description || null,
    })
    .run();

  return id;
}

export function listExclusionRules() {
  const db = getDb();
  return db.select().from(schema.exclusionRules).all();
}

export function deleteExclusionRule(id: string): boolean {
  const db = getDb();
  const result = db.delete(schema.exclusionRules).where(eq(schema.exclusionRules.id, id)).run();
  return result.changes > 0;
}

export function toggleExclusionRule(id: string, isActive: boolean): void {
  const db = getDb();
  db.update(schema.exclusionRules)
    .set({ isActive })
    .where(eq(schema.exclusionRules.id, id))
    .run();
}
