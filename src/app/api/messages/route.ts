import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { getDb, schema } from "@/db";

export async function GET() {
  const db = getDb();
  const messages = db
    .select()
    .from(schema.messages)
    .orderBy(desc(schema.messages.timestamp))
    .limit(100)
    .all();

  return NextResponse.json(messages);
}
