import { NextResponse } from "next/server";
import { desc, eq, and, not } from "drizzle-orm";
import { getDb, schema } from "@/db";

export async function GET(request: Request) {
  const db = getDb();
  const url = new URL(request.url);
  const status = url.searchParams.get("status");
  const priority = url.searchParams.get("priority");

  let query = db.select().from(schema.tasks);

  // Build conditions
  const conditions = [];
  if (status) {
    conditions.push(eq(schema.tasks.status, status));
  } else {
    // By default exclude dropped/completed
    conditions.push(not(eq(schema.tasks.status, "dropped")));
  }
  if (priority) {
    conditions.push(eq(schema.tasks.priority, priority));
  }

  const tasks = conditions.length > 0
    ? query.where(and(...conditions)).orderBy(desc(schema.tasks.createdAt)).all()
    : query.orderBy(desc(schema.tasks.createdAt)).all();

  // Parse JSON fields for the response
  const parsed = tasks.map((t) => ({
    ...t,
    personIds: t.personIds ? JSON.parse(t.personIds) : [],
    commitmentIds: t.commitmentIds ? JSON.parse(t.commitmentIds) : [],
    responseRecipients: t.responseRecipients ? JSON.parse(t.responseRecipients) : [],
  }));

  return NextResponse.json(parsed);
}
