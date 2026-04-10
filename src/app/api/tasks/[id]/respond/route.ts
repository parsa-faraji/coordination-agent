import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { v4 as uuid } from "uuid";
import { getDb, schema } from "@/db";
import { gmailAdapter } from "@/adapters/gmail";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = getDb();
  const body = await request.json();

  const task = db.select().from(schema.tasks).where(eq(schema.tasks.id, id)).get();
  if (!task) {
    return NextResponse.json({ error: "Task not found" }, { status: 404 });
  }

  // Get source message for threading
  const sourceMessage = task.sourceMessageId
    ? db.select().from(schema.messages).where(eq(schema.messages.id, task.sourceMessageId)).get()
    : null;

  const recipients = task.responseRecipients ? JSON.parse(task.responseRecipients) : [];
  const rawPayload = sourceMessage?.rawPayload ? JSON.parse(sourceMessage.rawPayload) : {};

  // Send via Gmail
  const receipt = await gmailAdapter.sendResponse({
    to: recipients.map((r: { email: string; name?: string }) => ({
      email: r.email,
      name: r.name,
      channel: "gmail",
      channelIdentifier: r.email,
    })),
    subject: body.subject || (sourceMessage?.subject ? `Re: ${sourceMessage.subject}` : ""),
    body: body.body,
    inReplyTo: rawPayload.messageId || undefined,
    threadId: task.responseThreadId || undefined,
  });

  if (!receipt.success) {
    return NextResponse.json({ error: receipt.error || "Send failed" }, { status: 500 });
  }

  // Update task status
  const now = new Date().toISOString();
  db.update(schema.tasks)
    .set({ status: "completed", completedAt: now, updatedAt: now })
    .where(eq(schema.tasks.id, id))
    .run();

  // Audit log
  db.insert(schema.auditLog)
    .values({
      id: uuid(),
      timestamp: now,
      eventType: "response_sent",
      entityType: "task",
      entityId: id,
      details: JSON.stringify({
        channel: "gmail",
        recipients: recipients.map((r: { email: string }) => r.email),
        messageId: receipt.messageId,
      }),
      sourceMessageId: task.sourceMessageId,
    })
    .run();

  return NextResponse.json({ success: true, messageId: receipt.messageId });
}
