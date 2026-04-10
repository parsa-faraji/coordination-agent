/**
 * Identity Resolution Service
 *
 * Resolves people across channels using a 3-layer strategy:
 * 1. Deterministic: exact email/phone match
 * 2. Probabilistic: fuzzy name matching + co-occurrence
 * 3. LLM-assisted: for ambiguous cases (not in prototype)
 *
 * Maintains the PersonEntity + PersonIdentity graph.
 */

import { eq, and, or, like } from "drizzle-orm";
import { v4 as uuid } from "uuid";
import { getDb, schema } from "../db";

export interface ResolvedPerson {
  id: string;
  name: string;
  email: string | null;
  identities: Array<{
    channel: string;
    identifier: string;
    displayName: string | null;
  }>;
  organization: string | null;
  role: string | null;
  isNew: boolean;
}

/**
 * Resolve a person from a message participant.
 * Returns existing person if found, creates new one if not.
 */
export function resolvePerson(params: {
  name?: string;
  email?: string;
  channel: string;
  channelIdentifier: string;
}): ResolvedPerson {
  const db = getDb();
  const now = new Date().toISOString();

  // Layer 1: Deterministic matching

  // 1a. Exact identity match (same channel + identifier)
  const existingIdentity = db
    .select()
    .from(schema.personIdentities)
    .where(
      and(
        eq(schema.personIdentities.channel, params.channel),
        eq(schema.personIdentities.identifier, params.channelIdentifier)
      )
    )
    .get();

  if (existingIdentity) {
    const person = db
      .select()
      .from(schema.people)
      .where(eq(schema.people.id, existingIdentity.personId))
      .get();

    if (person) {
      // Update last seen
      db.update(schema.people)
        .set({ lastSeen: now, interactionCount: (person.interactionCount || 0) + 1 })
        .where(eq(schema.people.id, person.id))
        .run();

      const identities = db
        .select()
        .from(schema.personIdentities)
        .where(eq(schema.personIdentities.personId, person.id))
        .all();

      return {
        id: person.id,
        name: person.name,
        email: person.email,
        identities: identities.map((i) => ({
          channel: i.channel,
          identifier: i.identifier,
          displayName: i.displayName,
        })),
        organization: person.organization,
        role: person.role,
        isNew: false,
      };
    }
  }

  // 1b. Email match across channels
  if (params.email) {
    const emailMatch = db
      .select()
      .from(schema.personIdentities)
      .where(eq(schema.personIdentities.identifier, params.email))
      .get();

    if (emailMatch) {
      // Add this as a new identity for the existing person
      db.insert(schema.personIdentities)
        .values({
          id: uuid(),
          personId: emailMatch.personId,
          channel: params.channel,
          identifier: params.channelIdentifier,
          displayName: params.name || null,
          verified: true,
          mergeConfidence: 1.0,
          createdAt: now,
        })
        .run();

      const person = db
        .select()
        .from(schema.people)
        .where(eq(schema.people.id, emailMatch.personId))
        .get()!;

      db.update(schema.people)
        .set({ lastSeen: now })
        .where(eq(schema.people.id, person.id))
        .run();

      const identities = db
        .select()
        .from(schema.personIdentities)
        .where(eq(schema.personIdentities.personId, person.id))
        .all();

      return {
        id: person.id,
        name: person.name,
        email: person.email,
        identities: identities.map((i) => ({
          channel: i.channel,
          identifier: i.identifier,
          displayName: i.displayName,
        })),
        organization: person.organization,
        role: person.role,
        isNew: false,
      };
    }

    // Also check the people table directly
    const directEmailMatch = db
      .select()
      .from(schema.people)
      .where(eq(schema.people.email, params.email))
      .get();

    if (directEmailMatch) {
      // Add identity
      db.insert(schema.personIdentities)
        .values({
          id: uuid(),
          personId: directEmailMatch.id,
          channel: params.channel,
          identifier: params.channelIdentifier,
          displayName: params.name || null,
          verified: true,
          mergeConfidence: 1.0,
          createdAt: now,
        })
        .run();

      db.update(schema.people)
        .set({ lastSeen: now })
        .where(eq(schema.people.id, directEmailMatch.id))
        .run();

      const identities = db
        .select()
        .from(schema.personIdentities)
        .where(eq(schema.personIdentities.personId, directEmailMatch.id))
        .all();

      return {
        id: directEmailMatch.id,
        name: directEmailMatch.name,
        email: directEmailMatch.email,
        identities: identities.map((i) => ({
          channel: i.channel,
          identifier: i.identifier,
          displayName: i.displayName,
        })),
        organization: directEmailMatch.organization,
        role: directEmailMatch.role,
        isNew: false,
      };
    }
  }

  // Layer 2: Probabilistic matching (fuzzy name)
  if (params.name) {
    const nameMatch = findByFuzzyName(params.name);
    if (nameMatch && nameMatch.confidence >= 0.85) {
      // High confidence name match — merge
      db.insert(schema.personIdentities)
        .values({
          id: uuid(),
          personId: nameMatch.personId,
          channel: params.channel,
          identifier: params.channelIdentifier,
          displayName: params.name,
          verified: false,
          mergeConfidence: nameMatch.confidence,
          createdAt: now,
        })
        .run();

      const person = db
        .select()
        .from(schema.people)
        .where(eq(schema.people.id, nameMatch.personId))
        .get()!;

      db.update(schema.people)
        .set({ lastSeen: now })
        .where(eq(schema.people.id, person.id))
        .run();

      const identities = db
        .select()
        .from(schema.personIdentities)
        .where(eq(schema.personIdentities.personId, person.id))
        .all();

      return {
        id: person.id,
        name: person.name,
        email: person.email,
        identities: identities.map((i) => ({
          channel: i.channel,
          identifier: i.identifier,
          displayName: i.displayName,
        })),
        organization: person.organization,
        role: person.role,
        isNew: false,
      };
    }
  }

  // No match found — create new person
  const personId = uuid();
  db.insert(schema.people)
    .values({
      id: personId,
      name: params.name || params.email || params.channelIdentifier,
      email: params.email || null,
      channel: params.channel,
      channelIdentifier: params.channelIdentifier,
      organization: null,
      role: null,
      seniority: 0,
      interactionCount: 1,
      trustLevel: 0.5,
      firstSeen: now,
      lastSeen: now,
    })
    .run();

  // Create identity record
  db.insert(schema.personIdentities)
    .values({
      id: uuid(),
      personId,
      channel: params.channel,
      identifier: params.channelIdentifier,
      displayName: params.name || null,
      verified: true,
      mergeConfidence: 1.0,
      createdAt: now,
    })
    .run();

  // If email differs from channelIdentifier, add email identity too
  if (params.email && params.email !== params.channelIdentifier) {
    db.insert(schema.personIdentities)
      .values({
        id: uuid(),
        personId,
        channel: "email",
        identifier: params.email,
        displayName: params.name || null,
        verified: true,
        mergeConfidence: 1.0,
        createdAt: now,
      })
      .run();
  }

  return {
    id: personId,
    name: params.name || params.email || params.channelIdentifier,
    email: params.email || null,
    identities: [
      {
        channel: params.channel,
        identifier: params.channelIdentifier,
        displayName: params.name || null,
      },
    ],
    organization: null,
    role: null,
    isNew: true,
  };
}

/**
 * Jaro-Winkler similarity for fuzzy name matching.
 */
function jaroWinklerSimilarity(s1: string, s2: string): number {
  const a = s1.toLowerCase().trim();
  const b = s2.toLowerCase().trim();

  if (a === b) return 1.0;
  if (a.length === 0 || b.length === 0) return 0.0;

  const matchWindow = Math.max(Math.floor(Math.max(a.length, b.length) / 2) - 1, 0);

  const aMatches = new Array(a.length).fill(false);
  const bMatches = new Array(b.length).fill(false);

  let matches = 0;
  let transpositions = 0;

  for (let i = 0; i < a.length; i++) {
    const start = Math.max(0, i - matchWindow);
    const end = Math.min(i + matchWindow + 1, b.length);

    for (let j = start; j < end; j++) {
      if (bMatches[j] || a[i] !== b[j]) continue;
      aMatches[i] = true;
      bMatches[j] = true;
      matches++;
      break;
    }
  }

  if (matches === 0) return 0.0;

  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aMatches[i]) continue;
    while (!bMatches[k]) k++;
    if (a[i] !== b[k]) transpositions++;
    k++;
  }

  const jaro = (matches / a.length + matches / b.length + (matches - transpositions / 2) / matches) / 3;

  // Winkler modification: boost for common prefix
  let prefix = 0;
  for (let i = 0; i < Math.min(4, Math.min(a.length, b.length)); i++) {
    if (a[i] === b[i]) prefix++;
    else break;
  }

  return jaro + prefix * 0.1 * (1 - jaro);
}

function findByFuzzyName(name: string): { personId: string; confidence: number } | null {
  const db = getDb();
  const allPeople = db.select().from(schema.people).all();

  let bestMatch: { personId: string; confidence: number } | null = null;

  for (const person of allPeople) {
    const similarity = jaroWinklerSimilarity(name, person.name);
    if (similarity > (bestMatch?.confidence || 0.85)) {
      bestMatch = { personId: person.id, confidence: similarity };
    }
  }

  return bestMatch;
}

/**
 * Record an interaction between two people.
 */
export function recordInteraction(params: {
  senderId: string;
  recipientId: string;
  channel: string;
  messageId: string;
  timestamp: string;
}): void {
  const db = getDb();

  db.insert(schema.personInteractions)
    .values({
      id: uuid(),
      personAId: params.senderId,
      personBId: params.recipientId,
      channel: params.channel,
      messageId: params.messageId,
      direction: "a_to_b",
      timestamp: params.timestamp,
    })
    .run();
}

/**
 * Get all known identities for a person.
 */
export function getPersonIdentities(personId: string) {
  const db = getDb();
  return db
    .select()
    .from(schema.personIdentities)
    .where(eq(schema.personIdentities.personId, personId))
    .all();
}
