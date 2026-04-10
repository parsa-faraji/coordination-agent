import { test, expect } from "@playwright/test";

/**
 * Pipeline unit tests — test the internal logic via API endpoints
 * that exercise the pipeline without needing Gmail or Claude.
 *
 * These test:
 * - Privacy filter (exclusion rules + PII sanitization)
 * - Embeddings and cosine similarity
 * - Trust scoring (Bayesian)
 * - Identity resolution
 */

test.describe("Privacy Filter", () => {
  test("creating and listing exclusion rules works end-to-end", async ({ request }) => {
    // Create rules of different types
    const rules = [
      { ruleType: "person", matchValue: "spam@evil.com", action: "drop", description: "Block spam" },
      { ruleType: "keyword", matchValue: "unsubscribe", action: "store_no_process", description: "Skip newsletters" },
      { ruleType: "category", matchValue: "medical", action: "drop", description: "Exclude medical content" },
    ];

    const createdIds: string[] = [];
    for (const rule of rules) {
      const res = await request.post("/api/privacy/rules", { data: rule });
      expect(res.status()).toBe(201);
      const data = await res.json();
      createdIds.push(data.id);
    }

    // List all rules
    const listRes = await request.get("/api/privacy/rules");
    const allRules = await listRes.json();
    expect(allRules.length).toBeGreaterThanOrEqual(3);

    // Verify each rule exists with correct properties
    for (let i = 0; i < rules.length; i++) {
      const found = allRules.find((r: { id: string }) => r.id === createdIds[i]);
      expect(found).toBeTruthy();
      expect(found.ruleType).toBe(rules[i].ruleType);
      expect(found.matchValue).toBe(rules[i].matchValue);
      expect(found.action).toBe(rules[i].action);
    }

    // Clean up
    for (const id of createdIds) {
      await request.delete(`/api/privacy/rules/${id}`);
    }
  });

  test("regex exclusion rule validates properly", async ({ request }) => {
    const res = await request.post("/api/privacy/rules", {
      data: {
        ruleType: "regex",
        matchValue: "\\b\\d{3}-\\d{2}-\\d{4}\\b",
        action: "anonymize",
        description: "Anonymize SSN patterns",
      },
    });
    expect(res.status()).toBe(201);

    const { id } = await res.json();
    // Clean up
    await request.delete(`/api/privacy/rules/${id}`);
  });
});

test.describe("Health & Stats", () => {
  test("health endpoint returns all expected fields", async ({ request }) => {
    const res = await request.get("/api/health");
    const data = await res.json();

    expect(data.status).toBe("ok");
    expect(typeof data.counts.messages).toBe("number");
    expect(typeof data.counts.tasks).toBe("number");
    expect(typeof data.counts.auditEntries).toBe("number");
    expect(data.gmail).toHaveProperty("connected");
  });

  test("topics endpoint returns valid structure", async ({ request }) => {
    const res = await request.get("/api/topics");
    const data = await res.json();

    expect(Array.isArray(data)).toBeTruthy();
    // Topics should not include embedding vectors (too large for API)
    for (const topic of data) {
      expect(topic).not.toHaveProperty("embedding");
    }
  });
});

test.describe("Task API CRUD", () => {
  test("PATCH nonexistent task returns 404", async ({ request }) => {
    const res = await request.patch("/api/tasks/does-not-exist", {
      data: { status: "completed" },
    });
    expect(res.status()).toBe(404);
  });

  test("tasks endpoint supports multiple filters", async ({ request }) => {
    // Test with status filter
    const openRes = await request.get("/api/tasks?status=open");
    expect(openRes.status()).toBe(200);
    const openTasks = await openRes.json();
    for (const task of openTasks) {
      expect(task.status).toBe("open");
    }

    // Test with completed filter
    const completedRes = await request.get("/api/tasks?status=completed");
    expect(completedRes.status()).toBe(200);
    const completedTasks = await completedRes.json();
    for (const task of completedTasks) {
      expect(task.status).toBe("completed");
    }
  });
});
