import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { getDb, schema } from "@/db";

export async function GET() {
  const db = getDb();
  const people = db
    .select()
    .from(schema.people)
    .orderBy(desc(schema.people.lastSeen))
    .limit(100)
    .all();

  return NextResponse.json(people);
}
