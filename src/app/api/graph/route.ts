import { NextResponse } from "next/server";
import { desc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";

export async function GET() {
  const db = getDb();

  // People with interaction counts
  const people = db
    .select()
    .from(schema.people)
    .orderBy(desc(schema.people.lastSeen))
    .limit(100)
    .all();

  // Topics
  const topics = db
    .select({
      id: schema.topics.id,
      label: schema.topics.label,
      messageCount: schema.topics.messageCount,
      status: schema.topics.status,
      firstSeen: schema.topics.firstSeen,
      lastActive: schema.topics.lastActive,
    })
    .from(schema.topics)
    .where(eq(schema.topics.status, "active"))
    .orderBy(desc(schema.topics.lastActive))
    .limit(50)
    .all();

  // Person-Topic edges
  const personTopicEdges = db
    .select()
    .from(schema.personTopics)
    .limit(200)
    .all();

  // Person-Person interactions (aggregated)
  const interactions = db
    .select({
      personAId: schema.personInteractions.personAId,
      personBId: schema.personInteractions.personBId,
      channel: schema.personInteractions.channel,
      count: sql<number>`count(*)`,
    })
    .from(schema.personInteractions)
    .groupBy(
      schema.personInteractions.personAId,
      schema.personInteractions.personBId,
      schema.personInteractions.channel
    )
    .limit(200)
    .all();

  // Commitments
  const commitments = db
    .select()
    .from(schema.commitments)
    .orderBy(desc(schema.commitments.createdAt))
    .limit(50)
    .all();

  // Identities per person
  const identities = db
    .select()
    .from(schema.personIdentities)
    .all();

  // Task counts per person
  const taskPeopleLinks = db
    .select()
    .from(schema.taskPeople)
    .all();

  // Aggregate stats
  const messageCount = db.select({ count: sql<number>`count(*)` }).from(schema.messages).get();
  const taskCount = db.select({ count: sql<number>`count(*)` }).from(schema.tasks).get();
  const noiseCount = db
    .select({ count: sql<number>`count(*)` })
    .from(schema.messages)
    .where(eq(schema.messages.triageResult, "noise"))
    .get();

  return NextResponse.json({
    nodes: {
      people: people.map((p) => ({
        ...p,
        identities: identities.filter((i) => i.personId === p.id),
        taskCount: taskPeopleLinks.filter((l) => l.personId === p.id).length,
      })),
      topics,
      commitments: commitments.map((c) => ({
        ...c,
        ownerName: people.find((p) => p.id === c.ownerId)?.name,
        assigneeName: people.find((p) => p.id === c.assigneeId)?.name,
      })),
    },
    edges: {
      personTopics: personTopicEdges,
      personInteractions: interactions,
    },
    stats: {
      totalMessages: messageCount?.count || 0,
      totalTasks: taskCount?.count || 0,
      noiseFiltered: noiseCount?.count || 0,
      totalPeople: people.length,
      totalTopics: topics.length,
      totalCommitments: commitments.length,
      signalToNoiseRatio:
        messageCount?.count
          ? (((messageCount.count - (noiseCount?.count || 0)) / messageCount.count) * 100).toFixed(1)
          : "0",
    },
  });
}
