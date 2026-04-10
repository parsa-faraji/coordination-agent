import { NextResponse } from "next/server";
import { getAllChannelHealth } from "@/adapters";
import { sql } from "drizzle-orm";
import { getDb, schema } from "@/db";

export async function GET() {
  const db = getDb();

  // Check all channel connections
  const channels = await getAllChannelHealth();

  // Get counts
  const messageCount = db.select({ count: sql<number>`count(*)` }).from(schema.messages).get();
  const taskCount = db.select({ count: sql<number>`count(*)` }).from(schema.tasks).get();
  const auditCount = db.select({ count: sql<number>`count(*)` }).from(schema.auditLog).get();
  const peopleCount = db.select({ count: sql<number>`count(*)` }).from(schema.people).get();
  const topicCount = db.select({ count: sql<number>`count(*)` }).from(schema.topics).get();

  return NextResponse.json({
    status: "ok",
    channels,
    // Keep backward-compat with old "gmail" field
    gmail: channels.gmail,
    counts: {
      messages: messageCount?.count || 0,
      tasks: taskCount?.count || 0,
      auditEntries: auditCount?.count || 0,
      people: peopleCount?.count || 0,
      topics: topicCount?.count || 0,
    },
  });
}
