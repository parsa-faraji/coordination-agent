import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";

export async function GET() {
  const db = getDb();
  const topics = db
    .select()
    .from(schema.topics)
    .where(eq(schema.topics.status, "active"))
    .orderBy(desc(schema.topics.lastActive))
    .limit(50)
    .all();

  // Omit embedding vectors from response (large)
  const cleaned = topics.map(({ embedding, ...rest }) => rest);

  return NextResponse.json(cleaned);
}
