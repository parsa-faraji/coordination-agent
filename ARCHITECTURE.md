# Architecture: Personal Coordination Agent

## Context

**Problem:** People act as manual integration layers across email, Slack, WhatsApp, Telegram, Discord, calendar, CRM, and more. They must remember who said what, where, what it belongs to, and what happens next.

**Insight:** The real unit of coordination is the *task*, not the message. Every communication becomes one of: a reply, a follow-up, a decision, a delegation, a reminder, or a waiting state.

**Solution:** A single-tenant agent that ingests all communication channels, builds a persistent context model (knowledge graph of people/topics/commitments), and surfaces everything as actionable tasks in one unified interface. Responses route back through the originating channel.

---

## High-Level Architecture

```
┌─────────────────────────────────┐
│       Unified Task Dashboard     │
│       (Next.js PWA)              │
└──────────────┬──────────────────┘
               │ REST / SSE
┌──────────────▼──────────────────┐
│          API Gateway             │
│  (Auth, Rate Limiting, Routing)  │
└──────────────┬──────────────────┘
               │
┌──────────────▼──────────────────────────────────────┐
│                  Event Bus (NATS JetStream)           │
│  Channels: ingestion.* | enrichment.* | task.* |     │
│            response.* | audit.*                      │
└───┬──────┬──────┬──────┬──────┬──────┬──────────────┘
    │      │      │      │      │      │
    ▼      ▼      ▼      ▼      ▼      ▼
 Ingest  Enrich  Class  Task   Graph  Audit
 Pipe    Pipe    Engine Engine Engine  Log
    │
    ▼
┌──────────────────────────────────────────────────────┐
│              Channel Adapter Layer                     │
│  Gmail | Slack | WhatsApp | Telegram | Discord | Cal  │
└──────────────────────────────────────────────────────┘
```

**Core principles:**
- **Single-tenant by construction** — one deployment = one person. No multi-tenancy code paths.
- **Event-driven** — every inbound message is an immutable event; derived state (tasks, graph) built from replay.
- **LLMs are stateless pipeline stages** — called as functions, never as persistent agents. System retains all state.
- **Human-in-the-loop by default** — every automated action is gated until trust is earned.

---

## Layer 1: Channel Adapters

Each channel implements a shared `ChannelAdapter` interface (connect, disconnect, onMessage, sendResponse, healthCheck).

| Channel | Strategy | Auth | Notes |
|---------|----------|------|-------|
| Gmail | Google Pub/Sub push + periodic sync | OAuth 2.0 | Watch via `users.watch()`, full sync every 15min |
| Slack | Socket Mode (WebSocket) | Bot + User token | No public URL needed |
| WhatsApp | Business API webhook | API key | Requires registered business number |
| Telegram | Long polling (`getUpdates`) | Bot token | Preferred over webhooks for self-hosted |
| Discord | Gateway WebSocket | Bot token | REST for sending |
| Calendar | Push notifications + polling | OAuth 2.0 | Watch channels for changes |

**Key design decision:** For a self-hosted system, **polling is often preferable** (no public URL, no SSL management). For services like Gmail where push is dramatically more efficient, use a tiny cloud relay (e.g., Cloudflare Worker) that receives the webhook and forwards via outbound WebSocket.

Each adapter runs in its own async task with independent error handling. A Channel Supervisor monitors all adapters, restarts failed ones with exponential backoff, and publishes health events.

---

## Layer 2: Ingestion Pipeline

Six event-driven stages, each idempotent and replayable:

```
RawChannelEvent → Normalize → Privacy Filter → Deduplicate → Enrich → Classify → Route
```

### Stage 1: Normalization
Converts channel-specific formats into a **Canonical Message Envelope**: id, source channel, timestamp, sender (as `ParticipantRef`), recipients, subject, body (plaintext), attachments, thread context, raw payload.

### Stage 2: Privacy Filter
**Before any LLM processing**, apply exclusion rules:
- Excluded people (specific identifiers)
- Excluded channels/threads
- Excluded keyword patterns
- Excluded categories (medical, legal, etc.)
- PII redaction rules

Dropped messages generate an audit log entry noting the drop reason but not the content. **Defense-in-depth:** a second check runs at the LLM call boundary.

### Stage 3: Cross-Channel Deduplication (Three Levels)

| Level | Method | Speed |
|-------|--------|-------|
| **Exact** | Hash of (sender + normalized_body + timestamp within 5min) | Instant |
| **Semantic** | Embedding cosine similarity within 4hr window from same person | Fast |
| **Topic** | Knowledge graph topic-node matching (entity overlap + temporal proximity + semantic similarity) | Async |

Thresholds: >0.92 = auto-merge; 0.75-0.92 = flag for review; <0.75 = independent.

### Stage 4: Enrichment (Entity Extraction)

**Deterministic extractors run first** (fast): dates/times, URLs, emails, phone numbers, @mentions, ICS parsing.

**LLM extraction** (on enriched text, using a small/fast model): people mentioned (with roles), commitments made, questions asked, deadlines, topics/projects, sentiment/urgency signals. Output as structured JSON via tool-use/function-calling mode.

### Stage 5: Classification

The core LLM decision point. Determines what action a message requires:

| Classification | Meaning |
|---------------|---------|
| `ACTION_REQUIRED` | I need to do something |
| `RESPONSE_NEEDED` | Someone is waiting for my reply |
| `WAITING_ON_OTHERS` | I'm blocked on someone else |
| `FYI_IMPORTANT` | No action, but should read |
| `FYI_LOW` | Informational, can batch |
| `NOISE` | Newsletters, notifications |
| `COMMITMENT_UPDATE` | Status change on existing work |

Output includes: classification, confidence score, reasoning (chain-of-thought), suggested priority (P0-P4), related existing task IDs, and whether human review is required.

**Confidence gating:**
- >= 0.9 AND action type previously approved → auto-create task
- >= 0.9 BUT new action type → create as "draft", notify user
- < 0.9 → create as "needs review"
- Money/legal/sensitive → always require approval

### Stage 6: Routing
Emit events to downstream: `task.create`/`task.update` → Task Engine, `graph.update` → Knowledge Graph, `audit.decision` → Audit Log (always).

---

## Layer 3: Knowledge Graph / Context Layer

### Technology: PostgreSQL + Apache AGE + pgvector

Single database engine for relational, graph, and vector search. For a single-tenant system, operational simplicity trumps theoretical performance gains from polyglot persistence.

### Entity Schema

**Nodes:** Person, Topic, Commitment, Interaction, Organization, ChannelThread, Task, CalendarEvent, Document

**Key relationships:**
```
PERSON  --[KNOWS]-->           PERSON
PERSON  --[CONTACTED_VIA]-->   CHANNEL_THREAD
PERSON  --[COMMITTED_TO]-->    COMMITMENT
TOPIC   --[SUBTOPIC_OF]-->     TOPIC
TOPIC   --[DISCUSSED_IN]-->    INTERACTION
TASK    --[DERIVED_FROM]-->    INTERACTION
TASK    --[BLOCKED_BY]-->      TASK
```

### Identity Resolution (Cross-Channel)

The same person may appear as `john.smith@company.com` (email), `@johnsmith` (Slack), `+1-555-0123` (WhatsApp).

1. **Deterministic:** Exact email/phone match, Slack API → email lookup, OAuth cross-linking
2. **Probabilistic:** Fuzzy name matching (Jaro-Winkler) + co-occurrence signals + temporal correlation
3. **LLM-assisted:** Only for ambiguous cases (confidence 0.6-0.85)
4. **Human confirmation:** Ambiguous merges presented as suggestions, never auto-merged below 0.85

### Context Window Construction

When the LLM needs context about a person/topic, the system traverses the graph to assemble: core person info, recent interactions (30 days), active commitments, open tasks, shared topics — truncated to fit the model's token budget.

---

## Layer 4: Task Engine

### Task State Machine

```
DRAFT → OPEN → ACTIVE → NEEDS_APPROVAL → COMPLETED
                  ↓            ↑
               WAITING ────────┘ (response arrives)
                  ↓
               SNOOZED ──→ OPEN (timer expires)

Any state → DROPPED (user dismisses or auto-decay after 90 days)
```

### Task Data Model

Each task carries: type, priority, status, title, summary, suggested response, **full provenance** (source messages, classification reasoning, enrichment data, created by system/user, automation level), relationships (people, topics, commitments, blocked-by), lifecycle dates, and response routing info (channel, thread, recipients).

### Task Deduplication (Four Layers)

1. **Source message dedup** — same `sourceMessageId`? Update, don't create.
2. **Commitment matching** — relates to existing commitment? Attach to existing task.
3. **Semantic matching** — weighted score of embedding similarity (0.4), person overlap (0.3), topic overlap (0.2), temporal proximity (0.1). >0.85 auto-merge, 0.65-0.85 suggest.
4. **Retroactive clustering** — hourly background job re-evaluates and suggests missed merges.

### Task Aging
- 7 days no update → reduce priority
- 30 days → move to "stale" view
- 90 days → auto-archive
- User can pin tasks to prevent decay

---

## Layer 5: AI/ML Pipeline

### Three-Tier Model Strategy

| Tier | Model | Cost | Purpose | Latency |
|------|-------|------|---------|---------|
| **1: Filter** | Haiku / local 8B | ~$0.02/day | Binary triage: actionable or noise? | <100ms |
| **2: Extract** | Haiku 4.5 / GPT-4o-mini | ~$0.13/day | Intent classification, entity extraction, commitments | 200-500ms |
| **3: Reason** | Sonnet 4 / GPT-4o | ~$0.18/day | Complex disambiguation, full-context task generation | 1-3s |

**Embeddings:** `text-embedding-3-small` (truncated to 512 dims via Matryoshka), stored in pgvector. Enriched representation (channel + sender + topic + message + thread summary) for better semantic matching.

**Total estimated cost:** ~$10/month per active user (~500 messages/day).

### Topic Clustering (Incremental)

Online clustering with nearest-centroid assignment:
- Similarity >= 0.78 → assign to cluster, update centroid
- 0.60-0.78 → LLM verification check
- < 0.60 → create new singleton cluster

Periodic maintenance: merge drifted centroids, split high-variance clusters, archive inactive clusters.

### Commitment Tracking

Detect patterns like "I'll {action} by {time}", "Can you {action}?", "Let me {action}". Track state: DETECTED → ACTIVE → FULFILLED / OVERDUE / CANCELLED. When commitments go overdue, auto-generate a follow-up reminder task.

### Trust & Automation Scoring (Bayesian)

```
trust_score = (alpha_prior + approvals) / (alpha_prior + beta_prior + total)
```

With Beta(2,2) prior: starts uncertain at 0.50, requires ~20 consecutive approvals to reach auto-approve threshold (0.90). Patterns are hierarchical: intent_type → +channel → +sender_category → +specific_sender+topic.

**Automation tiers:**
- **Tier A** (trust < 0.70): Fully manual review queue
- **Tier B** (0.70-0.90): Auto-accepts after 2 hours if user doesn't intervene
- **Tier C** (>= 0.90 + confidence >= 0.80): Fully automated, appears in daily digest

### Cold-Start Strategy

1. **Day 1:** Connect channels, import org directory/contacts, backfill 7 days of messages
2. **Weeks 1-4:** All tasks go to review queue; every user decision trains the trust model
3. **Weeks 5-12:** High-confidence patterns move to Tier B
4. **Month 4+:** Trusted patterns reach Tier C; fine-tuned Tier 1 classifier deployed

---

## Layer 6: Response Routing

```
User composes in dashboard → [Response Drafter (optional LLM)] → [Approval Gate]
  → [Format Adapter (channel-specific)] → [Channel Adapter .sendResponse()] → [Delivery Tracker]
```

- Each task carries `responseChannel`, `responseThreadId`, `responseRecipients`
- User can override (e.g., respond via email instead of Slack — system warns about thread continuity)
- Multi-channel response supported
- Draft responses are ALWAYS presented for review; acceptance/edit/rejection feedback improves future drafts

---

## Layer 7: Privacy, Security & Deployment

### Single-Tenant Isolation

Three deployment options:
- **Managed (K8s):** Dedicated namespace per user with network policies, dedicated DB, scale-to-zero when idle (~$50-100/month)
- **Dedicated VM / Firecracker microVM:** Hardware-level isolation for high-security users (~2-3x managed cost)
- **Self-hosted (Docker Compose):** User runs everything on their own infrastructure ($0 + electricity)

### Storage Architecture

| Store | Technology | Purpose |
|-------|-----------|---------|
| Primary DB | PostgreSQL 16 + AGE + pgvector | Tasks, people, topics, relationships, embeddings, search |
| Event Store | PostgreSQL (partitioned by month) | Immutable event log |
| Object Storage | MinIO / local FS | Attachments, raw payloads |
| Event Bus | NATS JetStream (embedded) | Inter-service messaging |

**Why a single database?** For one user's data (~1,000 messages/day max), PostgreSQL with extensions handles all workloads. Each additional DB engine is another thing to back up, upgrade, monitor, and secure.

### Encryption

- **At rest:** AES-256 via envelope encryption (DEK per user, encrypted by KEK in KMS/Vault). DEK rotates every 90 days.
- **In transit:** TLS 1.3 everywhere, mTLS between services.
- **OAuth tokens:** Encrypted with user's DEK before storage, never logged or included in LLM prompts.

### LLM Data Privacy (Three Tiers)

1. **Self-hosted models (max privacy):** Ollama/vLLM locally; data never leaves infrastructure
2. **Cloud API with DPA (balanced):** PII-stripped via local NER before sending; zero-retention endpoints
3. **Hybrid (recommended default):** Local model for classification + sensitivity detection + PII stripping; cloud API for complex reasoning

**Sanitization pipeline:** Raw content → Local NER/PII filter (replace SSN, credit cards, names with `[REDACTED_*]` tokens) → Context minimizer (only relevant sentences) → Cloud LLM call → Re-hydrate redacted tokens locally.

### Human-in-the-Loop Approval

Sensitivity classifier scores each action:
- **LOW** (create reminder) → auto-execute if user has enabled
- **MEDIUM** (reply to Slack DM) → queue for approval, push notification
- **HIGH** (email client with contract terms) → queue + require TOTP/biometric
- **CRITICAL** (financial actions) → BLOCK, never auto-execute, 15-min cooling period

### Audit & Traceability

Every automated decision recorded with: what happened, why (input data, context used, prompt version, model ID, chain-of-thought reasoning, confidence), and what the user did about it (approved/modified/rejected).

"Why?" button on every task shows: source messages → classification reasoning → task extraction logic → confidence level → human review status.

### GDPR/CCPA Compliance

- Exclusion rules engine enforces privacy at ingestion boundary
- Data export (ZIP with messages.jsonl, tasks.jsonl, audit_log.jsonl)
- Full deletion with signed certificate (72hr completion)
- Right to explanation via audit trail (Article 22)
- No telemetry, no data sale, no cross-tenant data sharing

---

## Technology Stack

| Layer | Choice | Rationale |
|-------|--------|-----------|
| Services | TypeScript (Node.js 22+ / Bun) | Single language across stack, type safety |
| API | Fastify | Fastest Node.js HTTP framework |
| Event Bus | NATS JetStream | Lightweight, embeddable, exactly-once delivery |
| Database | PostgreSQL 16 + AGE + pgvector | Unified data layer |
| ORM | Drizzle ORM + raw SQL for graph | Type-safe, lightweight |
| Dashboard | Next.js 15 (App Router) | SSR + React |
| State | Zustand + React Query | Lightweight, good SSE integration |
| Local LLM | Ollama | Simple API, GPU support |
| Cloud LLM | Anthropic Claude API | Best reasoning quality |
| Containers | Docker + Docker Compose | Standard, simple |
| Reverse Proxy | Caddy | Auto-HTTPS |
| Real-time | Server-Sent Events | Simpler than WebSocket, unidirectional sufficient |

---

## Implementation Phases

| Phase | Weeks | Scope |
|-------|-------|-------|
| **1: Foundation** | 1-3 | PostgreSQL + extensions, NATS, API skeleton, basic dashboard, Gmail adapter, normalization pipeline |
| **2: Intelligence** | 4-6 | LLM integration (classification + extraction), task engine with state machine, basic knowledge graph |
| **3: Multi-Channel** | 7-9 | Slack + Telegram adapters, cross-channel dedup, identity resolution, response routing |
| **4: Context** | 10-12 | Full knowledge graph (topics, commitments), context-aware classification, response drafting, semantic search |
| **5: Polish** | 13-15 | Remaining adapters, trust/automation system, privacy controls UI, audit trail UI, deployment hardening |

---

---

## Prototype (1-3 Day Build)

The prototype demonstrates the core loop — **ingest → classify → extract → task → respond** — with enough fidelity to show the architecture works.

### Scope

**In scope:**
- Gmail adapter (OAuth 2.0, read inbox, send replies)
- Single-pass LLM pipeline (Claude API: classify + extract entities + generate task in one structured call)
- Task dashboard (Next.js) with: task list, status management, provenance view ("why this task?"), approve/reject/snooze, compose & send reply
- SQLite database (zero-ops, ships as a file) with: messages, tasks, people, audit_log
- Basic deduplication (exact match on message ID)
- Full provenance chain visible in UI

**Out of scope for prototype (documented as "next steps"):**
- Multi-channel (Slack, WhatsApp, etc.) — architecture supports it, adapter interface is defined
- Semantic deduplication / embeddings / vector search
- Knowledge graph (AGE) — use simple relational joins
- Trust/automation scoring — everything goes through human review
- Encryption / privacy filter — noted as requirement, not implemented in demo
- Docker / deployment packaging

### Prototype File Structure

```
coordination-agent/
├── src/
│   ├── adapters/
│   │   ├── types.ts              # ChannelAdapter interface + CanonicalMessage type
│   │   └── gmail.ts              # Gmail adapter (OAuth, fetch, send)
│   ├── pipeline/
│   │   ├── classifier.ts         # Claude API: classify + extract → structured output
│   │   └── task-generator.ts     # Convert classification result → Task record
│   ├── db/
│   │   ├── schema.ts             # Drizzle schema (SQLite): messages, tasks, people, audit
│   │   └── index.ts              # DB connection + migrations
│   ├── api/
│   │   ├── tasks.ts              # GET /tasks, PATCH /tasks/:id, POST /tasks/:id/respond
│   │   ├── messages.ts           # GET /messages (raw ingested messages)
│   │   ├── sync.ts               # POST /sync (trigger Gmail fetch)
│   │   └── auth.ts               # Gmail OAuth callback
│   └── app/                      # Next.js dashboard
│       ├── page.tsx              # Task list (main view)
│       ├── tasks/[id]/page.tsx   # Task detail + provenance + response composer
│       └── settings/page.tsx     # Gmail connection status
├── drizzle.config.ts
├── package.json
└── README.md                     # Architecture overview + setup instructions
```

### Prototype Implementation Steps

1. **Project setup** — Next.js 15, Drizzle ORM + SQLite, Anthropic SDK, Google APIs client
2. **Database schema** — messages, tasks (with provenance fields), people, audit_log tables
3. **Gmail adapter** — OAuth flow, fetch recent emails, normalize to CanonicalMessage
4. **Classification pipeline** — Single Claude API call with structured output (tool_use) that returns: intent classification, extracted entities (people, dates, commitments), suggested task title/description/priority
5. **Task engine** — Create tasks from classification results, state transitions (open → active → completed/dropped), link to source messages
6. **Dashboard** — Task list with priority/status filters, task detail view showing full provenance chain ("Why this task?"), inline response composer that sends via Gmail
7. **Sync endpoint** — Button to trigger email fetch → pipeline → task creation (manual trigger for demo, would be automated in production)

### What the Demo Shows

The interviewer will see:
1. Connect Gmail → emails flow in
2. Each email is automatically classified (action needed? FYI? noise?)
3. Actionable emails become tasks with: title, priority, source context, suggested response
4. Click any task → see exactly why it was created (provenance chain)
5. Compose a reply from the task view → it sends through Gmail
6. The architecture doc explains how this extends to N channels, knowledge graph, trust scoring, etc.

---

## Key Trade-offs

| Decision | Chosen | Why |
|----------|--------|-----|
| Single DB vs polyglot | PostgreSQL for everything | Operational simplicity at single-tenant scale |
| NATS vs Kafka | NATS JetStream | Embeddable, lower footprint, Kafka overkill for single-tenant |
| TypeScript vs Go/Rust | TypeScript | Single language across full stack |
| Local-first vs cloud-first | Local-first, cloud optional | Privacy requirement demands self-hosted capability |
| Full event sourcing vs CRUD | Hybrid (ES for ingestion, CRUD for tasks) | Ingestion is naturally append-only; tasks need mutable state |
| Trust model | Bayesian with hierarchical patterns | Handles cold-start gracefully, conservative by default |
| Prompt chains vs fine-tuning | Chains first, fine-tune at month 3+ | No training data at launch; iterate prompts daily |
