/**
 * Test endpoint for pipeline internals.
 * Exercises embeddings, privacy filter, trust scoring, and identity resolution
 * without needing Gmail or Claude API.
 */

import { NextResponse } from "next/server";
import { generateEmbedding, generateEnrichedEmbedding } from "@/pipeline/embeddings";
import { cosineSimilarity } from "@/graph/topic-cluster";
import {
  sanitizePII,
  detectSensitiveCategories,
  checkPrivacyRules,
  rehydrateRedactions,
} from "@/pipeline/privacy-filter";
import { resolvePerson } from "@/graph/identity-resolver";
import type { CanonicalMessage } from "@/adapters/types";

export async function GET() {
  const results: Record<string, unknown> = {};

  // --- Test 1: Embeddings produce consistent vectors ---
  const emb1 = generateEmbedding("Review the Q2 budget proposal");
  const emb2 = generateEmbedding("Review the Q2 budget proposal");
  const emb3 = generateEmbedding("Pick up groceries after work");

  results.embeddings = {
    sameSentenceSimilarity: cosineSimilarity(emb1, emb2),
    differentSentenceSimilarity: cosineSimilarity(emb1, emb3),
    dimensionCount: emb1.length,
    isNormalized: Math.abs(emb1.reduce((s, v) => s + v * v, 0) - 1.0) < 0.01,
  };

  // --- Test 2: Enriched embeddings capture context ---
  const enriched1 = generateEnrichedEmbedding({
    channel: "gmail",
    senderName: "John",
    topic: "Budget Review",
    messageText: "Please review the budget",
  });
  const enriched2 = generateEnrichedEmbedding({
    channel: "slack",
    senderName: "John",
    topic: "Budget Review",
    messageText: "Can you look at the budget?",
  });
  const enriched3 = generateEnrichedEmbedding({
    channel: "gmail",
    senderName: "Alice",
    topic: "Vacation Plans",
    messageText: "Where should we go on vacation?",
  });

  results.enrichedEmbeddings = {
    sameTopicDiffChannel: cosineSimilarity(enriched1, enriched2),
    differentTopics: cosineSimilarity(enriched1, enriched3),
  };

  // --- Test 3: PII Sanitization ---
  const piiText = "Call me at 555-123-4567 or email john@example.com. My SSN is 123-45-6789.";
  const sanitized = sanitizePII(piiText);

  results.piiSanitization = {
    originalLength: piiText.length,
    sanitizedText: sanitized.text,
    redactionCount: sanitized.redactions.length,
    redactionTypes: sanitized.redactions.map((r) => r.type),
    wasModified: sanitized.wasModified,
    containsOriginalSSN: sanitized.text.includes("123-45-6789"),
    containsOriginalPhone: sanitized.text.includes("555-123-4567"),
    containsOriginalEmail: sanitized.text.includes("john@example.com"),
  };

  // --- Test 4: Rehydration ---
  const rehydrated = rehydrateRedactions(sanitized.text, sanitized.redactions);
  results.rehydration = {
    restoredText: rehydrated,
    matchesOriginal: rehydrated === piiText,
  };

  // --- Test 5: Sensitive Category Detection ---
  const medicalText = "The doctor said my diagnosis requires a new prescription and therapy sessions";
  const legalText = "Our attorney filed the lawsuit and we're waiting for the court order";
  const normalText = "Hey, want to grab coffee tomorrow?";

  results.categoryDetection = {
    medical: detectSensitiveCategories(medicalText),
    legal: detectSensitiveCategories(legalText),
    normal: detectSensitiveCategories(normalText),
  };

  // --- Test 6: Privacy filter with a test message ---
  const testMessage: CanonicalMessage = {
    id: "test-msg",
    sourceChannel: "gmail",
    sourceMessageId: "test-123",
    timestamp: new Date().toISOString(),
    ingestedAt: new Date().toISOString(),
    sender: {
      name: "Test Sender",
      email: "test@example.com",
      channel: "gmail",
      channelIdentifier: "test@example.com",
    },
    recipients: [],
    body: "This is a normal test message",
    isReply: false,
  };

  const privacyCheck = checkPrivacyRules(testMessage);
  results.privacyFilter = {
    allowed: privacyCheck.allowed,
    action: privacyCheck.action,
    matchedRules: privacyCheck.matchedRules.length,
  };

  // --- Test 7: Identity Resolution ---
  const person1 = resolvePerson({
    name: "Test User Alpha",
    email: "testalpha@pipeline-test.com",
    channel: "gmail",
    channelIdentifier: "testalpha@pipeline-test.com",
  });

  // Same email, different channel
  const person2 = resolvePerson({
    name: "Test User Alpha",
    email: "testalpha@pipeline-test.com",
    channel: "slack",
    channelIdentifier: "@testalpha",
  });

  results.identityResolution = {
    firstResolution: { id: person1.id, isNew: person1.isNew },
    secondResolution: { id: person2.id, isNew: person2.isNew },
    samePersonDetected: person1.id === person2.id,
    identityCount: person2.identities.length,
  };

  // --- Summary ---
  const passed = [
    results.embeddings && (results.embeddings as Record<string, number>).sameSentenceSimilarity === 1.0,
    results.embeddings && (results.embeddings as Record<string, number>).differentSentenceSimilarity < 0.9,
    results.piiSanitization && !(results.piiSanitization as Record<string, boolean>).containsOriginalSSN,
    results.piiSanitization && !(results.piiSanitization as Record<string, boolean>).containsOriginalPhone,
    results.rehydration && (results.rehydration as Record<string, boolean>).matchesOriginal,
    (results.categoryDetection as Record<string, string[]>).medical.includes("medical"),
    (results.categoryDetection as Record<string, string[]>).legal.includes("legal"),
    (results.categoryDetection as Record<string, string[]>).normal.length === 0,
    (results.identityResolution as Record<string, unknown>).samePersonDetected,
  ];

  results.summary = {
    totalTests: passed.length,
    passed: passed.filter(Boolean).length,
    failed: passed.filter((p) => !p).length,
    allPassed: passed.every(Boolean),
  };

  return NextResponse.json(results);
}
