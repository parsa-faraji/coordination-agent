import { test, expect } from "@playwright/test";

test.describe("API Endpoints", () => {
  test("GET /api/health returns system status", async ({ request }) => {
    const response = await request.get("/api/health");
    expect(response.status()).toBe(200);

    const data = await response.json();
    expect(data.status).toBe("ok");
    expect(data).toHaveProperty("gmail");
    expect(data).toHaveProperty("counts");
    expect(data.counts).toHaveProperty("messages");
    expect(data.counts).toHaveProperty("tasks");
    expect(data.counts).toHaveProperty("auditEntries");
  });

  test("GET /api/tasks returns task list", async ({ request }) => {
    const response = await request.get("/api/tasks");
    expect(response.status()).toBe(200);

    const data = await response.json();
    expect(Array.isArray(data)).toBeTruthy();
  });

  test("GET /api/tasks with status filter works", async ({ request }) => {
    const response = await request.get("/api/tasks?status=open");
    expect(response.status()).toBe(200);

    const data = await response.json();
    expect(Array.isArray(data)).toBeTruthy();
    // All returned tasks should have status "open"
    for (const task of data) {
      expect(task.status).toBe("open");
    }
  });

  test("GET /api/tasks/nonexistent returns 404", async ({ request }) => {
    const response = await request.get("/api/tasks/nonexistent-id");
    expect(response.status()).toBe(404);
  });

  test("GET /api/messages returns message list", async ({ request }) => {
    const response = await request.get("/api/messages");
    expect(response.status()).toBe(200);

    const data = await response.json();
    expect(Array.isArray(data)).toBeTruthy();
  });

  test("GET /api/people returns people list", async ({ request }) => {
    const response = await request.get("/api/people");
    expect(response.status()).toBe(200);

    const data = await response.json();
    expect(Array.isArray(data)).toBeTruthy();
  });

  test("GET /api/topics returns topics list", async ({ request }) => {
    const response = await request.get("/api/topics");
    expect(response.status()).toBe(200);

    const data = await response.json();
    expect(Array.isArray(data)).toBeTruthy();
  });

  // Privacy rules API
  test("GET /api/privacy/rules returns rules list", async ({ request }) => {
    const response = await request.get("/api/privacy/rules");
    expect(response.status()).toBe(200);

    const data = await response.json();
    expect(Array.isArray(data)).toBeTruthy();
  });

  test("POST /api/privacy/rules creates a rule", async ({ request }) => {
    const response = await request.post("/api/privacy/rules", {
      data: {
        ruleType: "keyword",
        matchValue: "confidential",
        action: "drop",
        description: "Test exclusion rule",
      },
    });
    expect(response.status()).toBe(201);

    const data = await response.json();
    expect(data).toHaveProperty("id");
    expect(data.message).toBe("Rule created");

    // Verify it appears in the list
    const listResponse = await request.get("/api/privacy/rules");
    const rules = await listResponse.json();
    const created = rules.find((r: { id: string }) => r.id === data.id);
    expect(created).toBeTruthy();
    expect(created.ruleType).toBe("keyword");
    expect(created.matchValue).toBe("confidential");
    expect(created.action).toBe("drop");
  });

  test("POST /api/privacy/rules validates input", async ({ request }) => {
    // Missing required fields
    const response = await request.post("/api/privacy/rules", {
      data: { ruleType: "keyword" },
    });
    expect(response.status()).toBe(400);

    // Invalid rule type
    const response2 = await request.post("/api/privacy/rules", {
      data: { ruleType: "invalid", matchValue: "test" },
    });
    expect(response2.status()).toBe(400);
  });

  test("DELETE /api/privacy/rules/:id removes a rule", async ({ request }) => {
    // Create a rule first
    const createResponse = await request.post("/api/privacy/rules", {
      data: {
        ruleType: "person",
        matchValue: "test@deleteme.com",
        action: "drop",
      },
    });
    const { id } = await createResponse.json();

    // Delete it
    const deleteResponse = await request.delete(`/api/privacy/rules/${id}`);
    expect(deleteResponse.status()).toBe(200);

    // Verify it's gone
    const listResponse = await request.get("/api/privacy/rules");
    const rules = await listResponse.json();
    const found = rules.find((r: { id: string }) => r.id === id);
    expect(found).toBeUndefined();
  });

  test("PATCH /api/privacy/rules/:id toggles a rule", async ({ request }) => {
    // Create a rule
    const createResponse = await request.post("/api/privacy/rules", {
      data: {
        ruleType: "keyword",
        matchValue: "toggle-test",
        action: "drop",
      },
    });
    const { id } = await createResponse.json();

    // Disable it
    const patchResponse = await request.patch(`/api/privacy/rules/${id}`, {
      data: { isActive: false },
    });
    expect(patchResponse.status()).toBe(200);

    // Verify it's disabled
    const listResponse = await request.get("/api/privacy/rules");
    const rules = await listResponse.json();
    const rule = rules.find((r: { id: string }) => r.id === id);
    expect(rule.isActive).toBe(false);
  });
});
