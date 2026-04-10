import { test, expect } from "@playwright/test";

/**
 * Tests for pipeline internals via the /api/test endpoint.
 * This exercises embeddings, PII sanitization, category detection,
 * identity resolution, and privacy filtering without external APIs.
 */

test.describe("Pipeline Internals", () => {
  let testResults: Record<string, unknown>;

  test.beforeAll(async ({ request }) => {
    const res = await request.get("/api/test");
    expect(res.status()).toBe(200);
    testResults = await res.json();
  });

  test("embeddings: same text produces identical vectors", async () => {
    const emb = testResults.embeddings as Record<string, number>;
    expect(emb.sameSentenceSimilarity).toBe(1.0);
  });

  test("embeddings: different text produces different vectors", async () => {
    const emb = testResults.embeddings as Record<string, number>;
    expect(emb.differentSentenceSimilarity).toBeLessThan(0.9);
  });

  test("embeddings: vectors are L2-normalized", async () => {
    const emb = testResults.embeddings as Record<string, boolean>;
    expect(emb.isNormalized).toBe(true);
  });

  test("embeddings: enriched embeddings capture topic similarity", async () => {
    const enr = testResults.enrichedEmbeddings as Record<string, number>;
    // Same topic (budget review) across channels should be more similar
    // than completely different topics
    expect(enr.sameTopicDiffChannel).toBeGreaterThan(enr.differentTopics);
  });

  test("PII: SSN is redacted", async () => {
    const pii = testResults.piiSanitization as Record<string, unknown>;
    expect(pii.containsOriginalSSN).toBe(false);
    expect(pii.wasModified).toBe(true);
  });

  test("PII: phone number is redacted", async () => {
    const pii = testResults.piiSanitization as Record<string, unknown>;
    expect(pii.containsOriginalPhone).toBe(false);
  });

  test("PII: email in body is redacted", async () => {
    const pii = testResults.piiSanitization as Record<string, unknown>;
    expect(pii.containsOriginalEmail).toBe(false);
  });

  test("PII: rehydration restores original text", async () => {
    const reh = testResults.rehydration as Record<string, unknown>;
    expect(reh.matchesOriginal).toBe(true);
  });

  test("categories: medical content is detected", async () => {
    const cat = testResults.categoryDetection as Record<string, string[]>;
    expect(cat.medical).toContain("medical");
  });

  test("categories: legal content is detected", async () => {
    const cat = testResults.categoryDetection as Record<string, string[]>;
    expect(cat.legal).toContain("legal");
  });

  test("categories: normal content has no sensitive categories", async () => {
    const cat = testResults.categoryDetection as Record<string, string[]>;
    expect(cat.normal).toHaveLength(0);
  });

  test("identity resolution: same email resolves to same person", async () => {
    const ir = testResults.identityResolution as Record<string, unknown>;
    expect(ir.samePersonDetected).toBe(true);
  });

  test("identity resolution: multiple identities tracked", async () => {
    const ir = testResults.identityResolution as Record<string, number>;
    expect(ir.identityCount).toBeGreaterThanOrEqual(2);
  });

  test("all pipeline tests pass", async () => {
    const summary = testResults.summary as Record<string, unknown>;
    expect(summary.allPassed).toBe(true);
    expect(summary.failed).toBe(0);
  });
});
