/**
 * Embedding Service
 *
 * Generates text embeddings for semantic similarity.
 * Uses a simple approach: hash-based embeddings for the prototype
 * with an interface that can be swapped for OpenAI/Voyage embeddings.
 *
 * In production, this would call text-embedding-3-small or voyage-3-lite.
 * For the prototype, we use a deterministic hash-based embedding that still
 * provides meaningful cosine similarity for similar texts.
 */

/**
 * Generate a simple embedding vector from text.
 * Uses character n-gram hashing to produce a fixed-size vector.
 * This is a prototype — production would use text-embedding-3-small.
 */
export function generateEmbedding(text: string, dimensions: number = 128): number[] {
  const normalized = text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  const vector = new Array(dimensions).fill(0);

  // Character trigram hashing
  for (let i = 0; i < normalized.length - 2; i++) {
    const trigram = normalized.slice(i, i + 3);
    const hash = simpleHash(trigram);
    const idx = Math.abs(hash) % dimensions;
    vector[idx] += hash > 0 ? 1 : -1;
  }

  // Word unigram hashing (weighted higher)
  const words = normalized.split(" ").filter((w) => w.length > 2);
  for (const word of words) {
    const hash = simpleHash(word);
    const idx = Math.abs(hash) % dimensions;
    vector[idx] += (hash > 0 ? 2 : -2);
  }

  // Word bigram hashing
  for (let i = 0; i < words.length - 1; i++) {
    const bigram = words[i] + " " + words[i + 1];
    const hash = simpleHash(bigram);
    const idx = Math.abs(hash) % dimensions;
    vector[idx] += hash > 0 ? 1.5 : -1.5;
  }

  // L2 normalize
  const magnitude = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0));
  if (magnitude > 0) {
    for (let i = 0; i < vector.length; i++) {
      vector[i] /= magnitude;
    }
  }

  return vector;
}

/**
 * Generate an enriched embedding that includes metadata context.
 * This produces better semantic matching than raw text alone.
 */
export function generateEnrichedEmbedding(params: {
  channel: string;
  senderName?: string;
  topic?: string;
  messageText: string;
  threadSummary?: string;
}): number[] {
  const parts: string[] = [];

  parts.push(`[${params.channel}]`);
  if (params.senderName) parts.push(`From: ${params.senderName}.`);
  if (params.topic) parts.push(`Topic: ${params.topic}.`);
  parts.push(`Message: ${params.messageText.slice(0, 2000)}`);
  if (params.threadSummary) parts.push(`Context: ${params.threadSummary}`);

  return generateEmbedding(parts.join(" "));
}

function simpleHash(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash + char) | 0;
  }
  return hash;
}
