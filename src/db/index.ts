import { drizzle } from "drizzle-orm/better-sqlite3";
import Database from "better-sqlite3";
import * as schema from "./schema";
import path from "path";
import fs from "fs";

const DB_PATH = process.env.DATABASE_PATH || path.join(process.cwd(), "coordination-agent.db");

let _db: ReturnType<typeof drizzle> | null = null;

export function getDb() {
  if (!_db) {
    // Ensure directory exists
    const dir = path.dirname(DB_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const sqlite = new Database(DB_PATH);
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("foreign_keys = ON");

    // Auto-create tables if they don't exist
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS auth_users (
        id TEXT PRIMARY KEY,
        name TEXT,
        email TEXT UNIQUE,
        emailVerified INTEGER,
        image TEXT,
        onboarding_completed INTEGER DEFAULT 0,
        created_at TEXT
      );
      CREATE TABLE IF NOT EXISTS auth_accounts (
        id TEXT PRIMARY KEY,
        userId TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        provider TEXT NOT NULL,
        providerAccountId TEXT NOT NULL,
        refresh_token TEXT,
        access_token TEXT,
        expires_at INTEGER,
        token_type TEXT,
        scope TEXT,
        id_token TEXT,
        session_state TEXT
      );
      CREATE TABLE IF NOT EXISTS auth_sessions (
        id TEXT PRIMARY KEY,
        sessionToken TEXT NOT NULL UNIQUE,
        userId TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
        expires INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS auth_verification_tokens (
        identifier TEXT NOT NULL,
        token TEXT NOT NULL UNIQUE,
        expires INTEGER NOT NULL,
        PRIMARY KEY (identifier, token)
      );
      CREATE TABLE IF NOT EXISTS user_credentials (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        encrypted_value TEXT NOT NULL,
        iv TEXT NOT NULL,
        is_active INTEGER DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sync_state (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
        last_sync_at TEXT,
        last_sync_status TEXT,
        last_sync_summary TEXT,
        sync_interval_ms INTEGER DEFAULT 60000
      );
      CREATE TABLE IF NOT EXISTS people (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT,
        channel TEXT NOT NULL,
        channel_identifier TEXT NOT NULL,
        organization TEXT,
        role TEXT,
        seniority INTEGER DEFAULT 0,
        interaction_count INTEGER DEFAULT 0,
        trust_level REAL DEFAULT 0.5,
        first_seen TEXT NOT NULL,
        last_seen TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS person_identities (
        id TEXT PRIMARY KEY,
        person_id TEXT NOT NULL REFERENCES people(id),
        channel TEXT NOT NULL,
        identifier TEXT NOT NULL,
        display_name TEXT,
        verified INTEGER DEFAULT 0,
        merge_confidence REAL DEFAULT 1.0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS topics (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        description TEXT,
        parent_topic_id TEXT,
        status TEXT DEFAULT 'active',
        message_count INTEGER DEFAULT 0,
        embedding TEXT,
        first_seen TEXT NOT NULL,
        last_active TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS commitments (
        id TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        owner_id TEXT REFERENCES people(id),
        assignee_id TEXT REFERENCES people(id),
        direction TEXT NOT NULL,
        status TEXT DEFAULT 'detected',
        due_date TEXT,
        verbatim_quote TEXT,
        source_message_id TEXT,
        task_id TEXT,
        confidence REAL DEFAULT 0.5,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS person_interactions (
        id TEXT PRIMARY KEY,
        person_a_id TEXT NOT NULL REFERENCES people(id),
        person_b_id TEXT NOT NULL REFERENCES people(id),
        channel TEXT NOT NULL,
        message_id TEXT,
        direction TEXT NOT NULL,
        timestamp TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS person_topics (
        id TEXT PRIMARY KEY,
        person_id TEXT NOT NULL REFERENCES people(id),
        topic_id TEXT NOT NULL REFERENCES topics(id),
        role TEXT DEFAULT 'participant',
        message_count INTEGER DEFAULT 1,
        first_seen TEXT NOT NULL,
        last_seen TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS message_topics (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        topic_id TEXT NOT NULL REFERENCES topics(id),
        confidence REAL DEFAULT 1.0,
        assigned_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        source_channel TEXT NOT NULL,
        source_message_id TEXT NOT NULL UNIQUE,
        source_thread_id TEXT,
        timestamp TEXT NOT NULL,
        ingested_at TEXT NOT NULL,
        sender_email TEXT,
        sender_name TEXT,
        sender_person_id TEXT REFERENCES people(id),
        recipients TEXT,
        subject TEXT,
        body TEXT NOT NULL,
        snippet TEXT,
        is_read INTEGER DEFAULT 0,
        labels TEXT,
        privacy_filtered INTEGER DEFAULT 0,
        privacy_filter_reason TEXT,
        embedding TEXT,
        triage_tier INTEGER,
        triage_result TEXT,
        raw_payload TEXT
      );
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL DEFAULT 'open',
        type TEXT NOT NULL,
        priority TEXT NOT NULL DEFAULT 'P2_medium',
        title TEXT NOT NULL,
        summary TEXT,
        suggested_response TEXT,
        source_message_id TEXT REFERENCES messages(id),
        classification_reasoning TEXT,
        classification_confidence REAL,
        classification_raw TEXT,
        created_by TEXT NOT NULL DEFAULT 'system',
        person_ids TEXT,
        topic_label TEXT,
        topic_id TEXT REFERENCES topics(id),
        commitment_ids TEXT,
        response_channel TEXT,
        response_thread_id TEXT,
        response_recipients TEXT,
        due_date TEXT,
        snoozed_until TEXT,
        completed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        automation_tier TEXT DEFAULT 'A',
        trust_pattern_key TEXT
      );
      CREATE TABLE IF NOT EXISTS task_topics (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id),
        topic_id TEXT NOT NULL REFERENCES topics(id)
      );
      CREATE TABLE IF NOT EXISTS task_people (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id),
        person_id TEXT NOT NULL REFERENCES people(id),
        role TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS exclusion_rules (
        id TEXT PRIMARY KEY,
        rule_type TEXT NOT NULL,
        match_value TEXT NOT NULL,
        match_source TEXT,
        action TEXT NOT NULL DEFAULT 'drop',
        is_active INTEGER DEFAULT 1,
        created_at TEXT NOT NULL,
        description TEXT
      );
      CREATE TABLE IF NOT EXISTS trust_patterns (
        id TEXT PRIMARY KEY,
        pattern_key TEXT NOT NULL UNIQUE,
        intent_type TEXT,
        channel TEXT,
        sender_category TEXT,
        topic_category TEXT,
        approvals INTEGER DEFAULT 0,
        modifications INTEGER DEFAULT 0,
        rejections INTEGER DEFAULT 0,
        total INTEGER DEFAULT 0,
        score REAL DEFAULT 0.5,
        confidence REAL DEFAULT 0.0,
        auto_approve INTEGER DEFAULT 0,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS audit_log (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        event_type TEXT NOT NULL,
        entity_type TEXT,
        entity_id TEXT,
        details TEXT NOT NULL,
        llm_model TEXT,
        llm_tokens_used INTEGER,
        llm_latency_ms INTEGER,
        caused_by TEXT,
        source_message_id TEXT
      );
    `);

    _db = drizzle(sqlite, { schema });
  }
  return _db;
}

export { schema };
