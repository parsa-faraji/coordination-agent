/**
 * Context Retriever
 *
 * Builds context windows for LLM calls by traversing the knowledge graph.
 * Assembles: person info, recent interactions, active commitments, open tasks, shared topics.
 * Truncates to fit token budget.
 */

import { eq, desc, and, not, or } from "drizzle-orm";
import { getDb, schema } from "../db";

export interface PersonContext {
  person: {
    id: string;
    name: string;
    email: string | null;
    organization: string | null;
    role: string | null;
    seniority: number;
    interactionCount: number;
    firstSeen: string;
    lastSeen: string;
  };
  identities: Array<{ channel: string; identifier: string }>;
  recentMessages: Array<{
    subject: string | null;
    snippet: string | null;
    channel: string;
    timestamp: string;
  }>;
  activeCommitments: Array<{
    description: string;
    direction: string;
    status: string | null;
    dueDate: string | null;
  }>;
  openTasks: Array<{
    title: string;
    priority: string;
    status: string;
  }>;
  sharedTopics: Array<{
    label: string;
    messageCount: number;
  }>;
}

/**
 * Build full context for a person, for use in LLM prompts.
 */
export function buildPersonContext(personId: string, maxItems: number = 10): PersonContext | null {
  const db = getDb();

  const person = db.select().from(schema.people).where(eq(schema.people.id, personId)).get();
  if (!person) return null;

  // Identities
  const identities = db
    .select()
    .from(schema.personIdentities)
    .where(eq(schema.personIdentities.personId, personId))
    .all();

  // Recent messages from/to this person
  const recentMessages = db
    .select({
      subject: schema.messages.subject,
      snippet: schema.messages.snippet,
      channel: schema.messages.sourceChannel,
      timestamp: schema.messages.timestamp,
    })
    .from(schema.messages)
    .where(
      or(
        eq(schema.messages.senderPersonId, personId),
        eq(schema.messages.senderEmail, person.email || "")
      )
    )
    .orderBy(desc(schema.messages.timestamp))
    .limit(maxItems)
    .all();

  // Active commitments
  const activeCommitments = db
    .select({
      description: schema.commitments.description,
      direction: schema.commitments.direction,
      status: schema.commitments.status,
      dueDate: schema.commitments.dueDate,
    })
    .from(schema.commitments)
    .where(
      and(
        or(
          eq(schema.commitments.ownerId, personId),
          eq(schema.commitments.assigneeId, personId)
        ),
        not(eq(schema.commitments.status, "fulfilled")),
        not(eq(schema.commitments.status, "cancelled"))
      )
    )
    .limit(maxItems)
    .all();

  // Open tasks related to this person
  const taskLinks = db
    .select({ taskId: schema.taskPeople.taskId })
    .from(schema.taskPeople)
    .where(eq(schema.taskPeople.personId, personId))
    .all();

  const openTasks: Array<{ title: string; priority: string; status: string }> = [];
  for (const link of taskLinks.slice(0, maxItems)) {
    const task = db
      .select({ title: schema.tasks.title, priority: schema.tasks.priority, status: schema.tasks.status })
      .from(schema.tasks)
      .where(
        and(
          eq(schema.tasks.id, link.taskId),
          not(eq(schema.tasks.status, "completed")),
          not(eq(schema.tasks.status, "dropped"))
        )
      )
      .get();
    if (task) openTasks.push(task);
  }

  // Shared topics
  const topicLinks = db
    .select({ topicId: schema.personTopics.topicId, messageCount: schema.personTopics.messageCount })
    .from(schema.personTopics)
    .where(eq(schema.personTopics.personId, personId))
    .all();

  const sharedTopics: Array<{ label: string; messageCount: number }> = [];
  for (const link of topicLinks.slice(0, maxItems)) {
    const topic = db
      .select({ label: schema.topics.label })
      .from(schema.topics)
      .where(eq(schema.topics.id, link.topicId))
      .get();
    if (topic) {
      sharedTopics.push({ label: topic.label, messageCount: link.messageCount || 0 });
    }
  }

  return {
    person: {
      id: person.id,
      name: person.name,
      email: person.email,
      organization: person.organization,
      role: person.role,
      seniority: person.seniority || 0,
      interactionCount: person.interactionCount || 0,
      firstSeen: person.firstSeen,
      lastSeen: person.lastSeen,
    },
    identities: identities.map((i) => ({ channel: i.channel, identifier: i.identifier })),
    recentMessages,
    activeCommitments,
    openTasks,
    sharedTopics,
  };
}

/**
 * Build context for a topic, for use in deduplication and classification.
 */
export function buildTopicContext(topicId: string) {
  const db = getDb();

  const topic = db.select().from(schema.topics).where(eq(schema.topics.id, topicId)).get();
  if (!topic) return null;

  // Messages in this topic
  const messageLinks = db
    .select({ messageId: schema.messageTopics.messageId })
    .from(schema.messageTopics)
    .where(eq(schema.messageTopics.topicId, topicId))
    .limit(20)
    .all();

  const messages = [];
  for (const link of messageLinks) {
    const msg = db
      .select({
        subject: schema.messages.subject,
        snippet: schema.messages.snippet,
        senderName: schema.messages.senderName,
        timestamp: schema.messages.timestamp,
        channel: schema.messages.sourceChannel,
      })
      .from(schema.messages)
      .where(eq(schema.messages.id, link.messageId))
      .get();
    if (msg) messages.push(msg);
  }

  // People involved in this topic
  const peopleLinks = db
    .select({ personId: schema.personTopics.personId, role: schema.personTopics.role })
    .from(schema.personTopics)
    .where(eq(schema.personTopics.topicId, topicId))
    .all();

  const people = [];
  for (const link of peopleLinks) {
    const person = db
      .select({ name: schema.people.name, email: schema.people.email })
      .from(schema.people)
      .where(eq(schema.people.id, link.personId))
      .get();
    if (person) people.push({ ...person, role: link.role });
  }

  return {
    topic: {
      id: topic.id,
      label: topic.label,
      description: topic.description,
      messageCount: topic.messageCount,
      firstSeen: topic.firstSeen,
      lastActive: topic.lastActive,
    },
    messages,
    people,
  };
}

/**
 * Format context into a string for LLM prompt injection.
 * Truncates to fit within a token budget (rough: 1 token ≈ 4 chars).
 */
export function formatContextForLLM(
  personContext: PersonContext | null,
  maxChars: number = 2000
): string {
  if (!personContext) return "";

  const parts: string[] = [];

  // Person info
  const p = personContext.person;
  parts.push(`Person: ${p.name} (${p.email || "no email"})`);
  if (p.organization) parts.push(`Org: ${p.organization}`);
  if (p.role) parts.push(`Role: ${p.role}`);
  parts.push(`Interactions: ${p.interactionCount}, First seen: ${p.firstSeen.split("T")[0]}`);

  // Identities
  if (personContext.identities.length > 1) {
    parts.push(
      `Known as: ${personContext.identities.map((i) => `${i.identifier} (${i.channel})`).join(", ")}`
    );
  }

  // Recent messages (last 5)
  if (personContext.recentMessages.length > 0) {
    parts.push("\nRecent messages:");
    for (const msg of personContext.recentMessages.slice(0, 5)) {
      parts.push(
        `- [${msg.channel}] ${msg.subject || "(no subject)"}: ${(msg.snippet || "").slice(0, 100)}`
      );
    }
  }

  // Active commitments
  if (personContext.activeCommitments.length > 0) {
    parts.push("\nActive commitments:");
    for (const c of personContext.activeCommitments) {
      parts.push(`- ${c.description} (${c.direction}, ${c.status}${c.dueDate ? `, due: ${c.dueDate}` : ""})`);
    }
  }

  // Open tasks
  if (personContext.openTasks.length > 0) {
    parts.push("\nOpen tasks:");
    for (const t of personContext.openTasks) {
      parts.push(`- [${t.priority}] ${t.title} (${t.status})`);
    }
  }

  // Topics
  if (personContext.sharedTopics.length > 0) {
    parts.push("\nTopics: " + personContext.sharedTopics.map((t) => t.label).join(", "));
  }

  let result = parts.join("\n");
  if (result.length > maxChars) {
    result = result.slice(0, maxChars - 3) + "...";
  }

  return result;
}
