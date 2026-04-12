# Coordination Agent

[![CI/CD](https://github.com/parsa-faraji/coordination-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/parsa-faraji/coordination-agent/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-blue.svg)](https://www.typescriptlang.org/)

**Personal coordination layer: communication chaos to task clarity.**

A single-tenant agent that ingests communications from all channels, builds a persistent context model, and surfaces everything as actionable tasks in one unified interface. Responses route back through the originating channel.

## The Problem

Every person is a manual integration layer across email, Slack, WhatsApp, Telegram, Discord, calendar, and more. The problem isn't "too many channels" — it's that channels capture information but don't produce action. Every communication ultimately becomes one of: a reply, a follow-up, a decision, a delegation, a reminder, or a waiting state.

## Architecture

```
                    +---------------------------+
                    |   Unified Task Dashboard  |
                    |      (Next.js PWA)        |
                    +-------------+-------------+
                                  | REST / SSE
                    +-------------v-------------+
                    |       API Gateway         |
                    +-------------+-------------+
                                  |
                    +-------------v-----------------------------+
                    |         Event Bus (NATS JetStream)        |
                    +--+-----+-----+-----+-----+-----+---------+
                       |     |     |     |     |     |
                       v     v     v     v     v     v
                    Ingest Enrich Class Task  Graph Audit
                    Pipe   Pipe   Engine Engine Engine Log
                       |
                       v
                    +----------------------------------------------+
                    |           Channel Adapter Layer               |
                    | Gmail | Slack | WhatsApp | Telegram | Discord |
                    +----------------------------------------------+
```

### Core Principles

- **Single-tenant by construction** — one deployment = one person. No multi-tenancy code paths.
- **Event-driven** — every inbound message is an immutable event; derived state (tasks, graph) built from replay.
- **LLMs are stateless pipeline stages** — called as functions, never persistent agents. System retains all state.
- **Human-in-the-loop by default** — every automated action is gated until trust is earned.

### Seven Layers

| Layer | Purpose |
|-------|---------|
| **1. Channel Adapters** | Connect to Gmail, Slack, WhatsApp, Telegram, Discord, Calendar via their native APIs |
| **2. Ingestion Pipeline** | Normalize, privacy-filter, deduplicate, enrich (entity extraction), classify (LLM), route |
| **3. Knowledge Graph** | PostgreSQL + AGE + pgvector: persistent model of people, topics, commitments, relationships |
| **4. Task Engine** | State machine (draft -> open -> active -> completed), deduplication, aging, provenance tracking |
| **5. AI/ML Pipeline** | Three-tier model strategy (filter/extract/reason), Bayesian trust scoring, commitment tracking |
| **6. Response Router** | Compose once, route back through originating channel with proper threading |
| **7. Privacy & Security** | Single-tenant isolation, exclusion rules, PII sanitization, envelope encryption, full audit trail |

## Prototype

This prototype demonstrates the core loop with Gmail:

```
Gmail -> Normalize -> Classify (Claude Sonnet) -> Extract Entities -> Generate Task -> Dashboard -> Respond via Gmail
```

### What it shows

1. **Connect Gmail** via OAuth -> emails flow in
2. **Each email is classified** by intent (action needed? reply needed? FYI? noise?)
3. **Actionable emails become tasks** with: title, priority, source context, suggested response
4. **Full provenance** — click any task to see exactly why it was created (source message, LLM reasoning, confidence score, audit trail)
5. **Respond from the dashboard** — compose a reply that sends through Gmail with proper threading
6. **Deduplication** — same email won't create duplicate tasks

### Setup

1. **Prerequisites**: Node.js 20+, an Anthropic API key, Google Cloud project with Gmail API enabled

2. **Clone and install**:
   ```bash
   cd coordination-agent
   npm install
   ```

3. **Configure environment**:
   ```bash
   cp .env.example .env.local
   # Edit .env.local with your keys:
   # ANTHROPIC_API_KEY=sk-ant-...
   # GOOGLE_CLIENT_ID=...
   # GOOGLE_CLIENT_SECRET=...
   ```

4. **Initialize database**:
   ```bash
   npx drizzle-kit push
   ```

5. **Run**:
   ```bash
   npm run dev
   ```

6. **Connect Gmail**: Visit http://localhost:3000/settings and follow the OAuth flow

7. **Sync**: Click "Sync Gmail" on the main dashboard to fetch and classify emails

### Tech Stack

| Component | Technology |
|-----------|-----------|
| Framework | Next.js 15 (App Router) |
| Database | SQLite via Drizzle ORM |
| LLM | Claude Sonnet (Anthropic API) |
| Email | Gmail API (OAuth 2.0) |
| UI | Tailwind CSS |

### Project Structure

```
src/
  adapters/
    types.ts            # ChannelAdapter interface, CanonicalMessage type
    gmail.ts            # Gmail adapter (OAuth, fetch, send)
  pipeline/
    classifier.ts       # Claude API classification + entity extraction
    task-generator.ts   # Message -> Task pipeline with audit logging
  db/
    schema.ts           # Drizzle schema: messages, tasks, people, audit_log
    index.ts            # Database connection
  app/
    page.tsx            # Task dashboard (list, filter, quick actions)
    tasks/[id]/page.tsx # Task detail (provenance, response composer)
    settings/page.tsx   # Gmail connection + system stats
    api/
      sync/route.ts     # POST /sync — trigger Gmail fetch + classification
      tasks/route.ts    # GET /tasks — list with filters
      tasks/[id]/       # GET (detail), PATCH (update status/priority)
      tasks/[id]/respond/ # POST — send reply via Gmail
      messages/route.ts # GET /messages — raw ingested messages
      health/route.ts   # GET /health — system status
      auth/google/callback/ # OAuth flow
```

## Full Architecture (Production Roadmap)

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the complete design covering:

- **Cross-channel deduplication** — detecting when a Slack message, email, and WhatsApp text are about the same work
- **Identity resolution** — resolving "John" in Slack to "john.smith@company.com" to the same person entity
- **Knowledge graph** — PostgreSQL + Apache AGE for persistent context (people, topics, commitments, relationships)
- **Bayesian trust scoring** — progressive automation: starts fully supervised, earns autonomy per pattern
- **Three-tier LLM pipeline** — filter (cheap/local) -> extract (medium) -> reason (large), ~$10/month per user
- **Single-tenant deployment** — Docker Compose for self-hosted, K8s namespaces for managed
- **Privacy controls** — exclusion rules, PII sanitization before LLM calls, envelope encryption
- **GDPR/CCPA compliance** — data export, deletion, right to explanation via audit trail

### Key Design Decisions

| Decision | Choice | Why |
|----------|--------|-----|
| Single DB vs polyglot | PostgreSQL for everything | Operational simplicity at single-user scale |
| NATS vs Kafka | NATS JetStream | Embeddable, lower footprint |
| TypeScript everywhere | Yes | Single language across full stack |
| Local-first | Yes, cloud LLM optional | Privacy requirement demands self-hosted capability |
| Trust model | Bayesian Beta distribution | Handles cold-start gracefully, conservative by default |
