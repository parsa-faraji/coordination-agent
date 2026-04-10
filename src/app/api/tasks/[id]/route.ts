import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { v4 as uuid } from "uuid";
import { getDb, schema } from "@/db";
import { recordDecision } from "@/pipeline/trust-scorer";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = getDb();

  const task = db.select().from(schema.tasks).where(eq(schema.tasks.id, id)).get();
  if (!task) {
    return NextResponse.json({ error: "Task not found" }, { status: 404 });
  }

  // Get the source message
  const sourceMessage = task.sourceMessageId
    ? db.select().from(schema.messages).where(eq(schema.messages.id, task.sourceMessageId)).get()
    : null;

  // Get audit trail for this task
  const auditTrail = db
    .select()
    .from(schema.auditLog)
    .where(eq(schema.auditLog.entityId, id))
    .all();

  // Also get audit entries for the source message
  const messageAudit = task.sourceMessageId
    ? db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.sourceMessageId, task.sourceMessageId))
        .all()
    : [];

  // Get people linked to this task
  const taskPeopleLinks = db
    .select()
    .from(schema.taskPeople)
    .where(eq(schema.taskPeople.taskId, id))
    .all();

  const linkedPeople = taskPeopleLinks.map((link) => {
    const person = db.select().from(schema.people).where(eq(schema.people.id, link.personId)).get();
    return person ? { ...person, role: link.role } : null;
  }).filter(Boolean);

  // Get topic
  const topic = task.topicId
    ? db.select().from(schema.topics).where(eq(schema.topics.id, task.topicId)).get()
    : null;

  // Get commitments
  const taskCommitments = task.commitmentIds
    ? (JSON.parse(task.commitmentIds) as string[]).map((cid) =>
        db.select().from(schema.commitments).where(eq(schema.commitments.id, cid)).get()
      ).filter(Boolean)
    : [];

  // Get trust pattern
  const trustPattern = task.trustPatternKey
    ? db.select().from(schema.trustPatterns).where(eq(schema.trustPatterns.patternKey, task.trustPatternKey)).get()
    : null;

  return NextResponse.json({
    task: {
      ...task,
      personIds: task.personIds ? JSON.parse(task.personIds) : [],
      responseRecipients: task.responseRecipients ? JSON.parse(task.responseRecipients) : [],
    },
    sourceMessage: sourceMessage ? {
      ...sourceMessage,
      // Omit embedding from response
      embedding: undefined,
    } : null,
    linkedPeople,
    topic: topic ? { id: topic.id, label: topic.label, messageCount: topic.messageCount, lastActive: topic.lastActive } : null,
    commitments: taskCommitments,
    trustPattern: trustPattern ? {
      score: trustPattern.score,
      confidence: trustPattern.confidence,
      approvals: trustPattern.approvals,
      rejections: trustPattern.rejections,
      total: trustPattern.total,
      autoApprove: trustPattern.autoApprove,
    } : null,
    auditTrail: [...auditTrail, ...messageAudit]
      .filter((a, i, arr) => arr.findIndex((b) => b.id === a.id) === i) // deduplicate
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
      .map((a) => ({
        ...a,
        details: a.details ? JSON.parse(a.details) : {},
      })),
  });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = getDb();
  const body = await request.json();

  const task = db.select().from(schema.tasks).where(eq(schema.tasks.id, id)).get();
  if (!task) {
    return NextResponse.json({ error: "Task not found" }, { status: 404 });
  }

  const now = new Date().toISOString();
  const updates: Record<string, unknown> = { updatedAt: now };

  if (body.status) {
    updates.status = body.status;
    if (body.status === "completed") updates.completedAt = now;
  }
  if (body.priority) updates.priority = body.priority;
  if (body.title) updates.title = body.title;
  if (body.summary) updates.summary = body.summary;
  if (body.snoozedUntil) updates.snoozedUntil = body.snoozedUntil;

  db.update(schema.tasks).set(updates).where(eq(schema.tasks.id, id)).run();

  // Record trust decision if status changed
  if (body.status && task.trustPatternKey) {
    let decision: "approved" | "modified" | "rejected" = "approved";
    if (body.status === "dropped") decision = "rejected";
    else if (body.status === "completed") decision = "approved";
    else if (body.priority && body.priority !== task.priority) decision = "modified";

    // Parse classification to get intent
    let intentType = "unknown";
    try {
      const classRaw = task.classificationRaw ? JSON.parse(task.classificationRaw) : null;
      intentType = classRaw?.intent || "unknown";
    } catch { /* ignore */ }

    recordDecision({
      patternKey: task.trustPatternKey,
      intentType,
      channel: task.responseChannel || "gmail",
      decision,
    });
  }

  // Audit log
  db.insert(schema.auditLog)
    .values({
      id: uuid(),
      timestamp: now,
      eventType: "task_updated",
      entityType: "task",
      entityId: id,
      details: JSON.stringify({ changes: body, previousStatus: task.status }),
    })
    .run();

  const updated = db.select().from(schema.tasks).where(eq(schema.tasks.id, id)).get();
  return NextResponse.json(updated);
}
