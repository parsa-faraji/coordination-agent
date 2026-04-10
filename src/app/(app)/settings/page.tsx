"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";

interface ExclusionRule {
  id: string;
  ruleType: string;
  matchValue: string;
  matchSource: string | null;
  action: string;
  isActive: boolean;
  description: string | null;
  createdAt: string;
}

const CHANNEL_CONFIG: Record<string, { label: string; envKey: string; setupSteps: string[]; connectUrl?: string }> = {
  gmail: {
    label: "Gmail",
    envKey: "GOOGLE_CLIENT_ID",
    connectUrl: "/api/auth/google/callback",
    setupSteps: [
      "Create Google Cloud project, enable Gmail API",
      "Create OAuth 2.0 credentials (Web application)",
      "Add redirect URI: http://localhost:3000/api/auth/google/callback",
      "Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI in .env.local",
    ],
  },
  slack: {
    label: "Slack",
    envKey: "SLACK_BOT_TOKEN",
    setupSteps: [
      "Create Slack App at api.slack.com/apps",
      "Add Bot Token Scopes: channels:history, groups:history, im:history, chat:write, users:read",
      "Install app to workspace",
      "Set SLACK_BOT_TOKEN in .env.local",
    ],
  },
  discord: {
    label: "Discord",
    envKey: "DISCORD_BOT_TOKEN",
    setupSteps: [
      "Create Discord App at discord.com/developers/applications",
      "Create Bot, enable MESSAGE CONTENT intent",
      "Invite bot with Read Messages, Send Messages, Read Message History permissions",
      "Set DISCORD_BOT_TOKEN in .env.local",
    ],
  },
  telegram: {
    label: "Telegram",
    envKey: "TELEGRAM_BOT_TOKEN",
    setupSteps: [
      "Message @BotFather on Telegram",
      "Create bot with /newbot",
      "Copy the token",
      "Set TELEGRAM_BOT_TOKEN in .env.local",
    ],
  },
  calendar: {
    label: "Google Calendar",
    envKey: "GOOGLE_CLIENT_ID",
    connectUrl: "/api/auth/google/callback",
    setupSteps: [
      "Uses same Google OAuth as Gmail",
      "Enable Google Calendar API in your Cloud project",
      "Calendar connects automatically when Gmail is connected",
    ],
  },
};

const RULE_TYPES = [
  { value: "person", label: "Person (email/name)" },
  { value: "keyword", label: "Keyword" },
  { value: "channel", label: "Channel" },
  { value: "category", label: "Category (medical/legal/financial)" },
  { value: "regex", label: "Regex pattern" },
  { value: "thread", label: "Thread ID" },
];

const RULE_ACTIONS = [
  { value: "drop", label: "Drop (never store)" },
  { value: "store_no_process", label: "Store but don't process" },
  { value: "anonymize", label: "Anonymize (strip PII)" },
];

export default function SettingsPage() {
  const [health, setHealth] = useState<{
    channels?: Record<string, { connected: boolean; error?: string }>;
    gmail?: { connected: boolean; error?: string };
    counts?: Record<string, number>;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  // Privacy rules state
  const [rules, setRules] = useState<ExclusionRule[]>([]);
  const [showAddRule, setShowAddRule] = useState(false);
  const [newRule, setNewRule] = useState({ ruleType: "person", matchValue: "", action: "drop", description: "" });

  const fetchHealth = useCallback(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then((d) => { setHealth(d); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  const fetchRules = useCallback(() => {
    fetch("/api/privacy/rules")
      .then((r) => r.json())
      .then(setRules)
      .catch(() => {});
  }, []);

  useEffect(() => { fetchHealth(); fetchRules(); }, [fetchHealth, fetchRules]);

  const createRule = async () => {
    if (!newRule.matchValue.trim()) return;
    await fetch("/api/privacy/rules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newRule),
    });
    setNewRule({ ruleType: "person", matchValue: "", action: "drop", description: "" });
    setShowAddRule(false);
    fetchRules();
  };

  const toggleRule = async (id: string, isActive: boolean) => {
    await fetch(`/api/privacy/rules/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive }),
    });
    fetchRules();
  };

  const deleteRule = async (id: string) => {
    await fetch(`/api/privacy/rules/${id}`, { method: "DELETE" });
    fetchRules();
  };

  const getChannelStatus = (channelId: string) => {
    if (health?.channels?.[channelId]) return health.channels[channelId];
    if (channelId === "gmail" && health?.gmail) return health.gmail;
    return { connected: false, error: "Not checked" };
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-200">
        <div className="max-w-4xl mx-auto px-4 py-4">
          <Link href="/" className="text-sm text-blue-600 hover:text-blue-700 mb-3 inline-block">
            &larr; Back to tasks
          </Link>
          <h1 className="text-xl font-semibold text-gray-900">Settings</h1>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-6 space-y-6">
        {/* Channel Connections */}
        <section className="bg-white border border-gray-200 rounded-lg p-4">
          <h2 className="text-sm font-medium text-gray-500 uppercase tracking-wide mb-3">
            Channels
          </h2>
          <div className="space-y-3">
            {Object.entries(CHANNEL_CONFIG).map(([id, config]) => {
              const status = getChannelStatus(id);
              return (
                <div key={id} className="border border-gray-100 rounded p-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className={`w-3 h-3 rounded-full ${status.connected ? "bg-green-500" : "bg-gray-300"}`} />
                      <span className="font-medium text-gray-900">{config.label}</span>
                      <span className={`text-xs ${status.connected ? "text-green-600" : "text-gray-400"}`}>
                        {status.connected ? "Connected" : "Not connected"}
                      </span>
                    </div>
                    {config.connectUrl && !status.connected && (
                      <a href={config.connectUrl} className="text-sm text-blue-600 hover:text-blue-700 font-medium">
                        Connect &rarr;
                      </a>
                    )}
                  </div>
                  {!status.connected && (
                    <details className="mt-2">
                      <summary className="text-xs text-gray-400 cursor-pointer hover:text-gray-600">Setup instructions</summary>
                      <ol className="list-decimal list-inside text-sm text-gray-500 mt-2 space-y-1 pl-2">
                        {config.setupSteps.map((step, i) => (
                          <li key={i}>{step}</li>
                        ))}
                      </ol>
                    </details>
                  )}
                  {status.error && !status.connected && (
                    <p className="text-xs text-red-400 mt-1">{status.error}</p>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Privacy Controls */}
        <section className="bg-white border border-gray-200 rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-medium text-gray-500 uppercase tracking-wide">
              Privacy Controls (Exclusion Rules)
            </h2>
            <button
              onClick={() => setShowAddRule(!showAddRule)}
              className="text-sm text-blue-600 hover:text-blue-700 font-medium"
            >
              {showAddRule ? "Cancel" : "+ Add Rule"}
            </button>
          </div>

          <p className="text-sm text-gray-400 mb-3">
            Exclusion rules are enforced at the ingestion boundary, before any LLM processing.
            Dropped messages are never stored or sent to AI.
          </p>

          {/* Add Rule Form */}
          {showAddRule && (
            <div className="bg-gray-50 border border-gray-200 rounded p-3 mb-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-gray-500 block mb-1">Rule Type</label>
                  <select
                    value={newRule.ruleType}
                    onChange={(e) => setNewRule({ ...newRule, ruleType: e.target.value })}
                    className="w-full text-sm border border-gray-200 rounded px-2 py-1.5 bg-white"
                  >
                    {RULE_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs text-gray-500 block mb-1">Action</label>
                  <select
                    value={newRule.action}
                    onChange={(e) => setNewRule({ ...newRule, action: e.target.value })}
                    className="w-full text-sm border border-gray-200 rounded px-2 py-1.5 bg-white"
                  >
                    {RULE_ACTIONS.map((a) => (
                      <option key={a.value} value={a.value}>{a.label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="text-xs text-gray-500 block mb-1">
                  Match Value {newRule.ruleType === "person" && "(email or name)"}
                  {newRule.ruleType === "keyword" && "(word or phrase)"}
                  {newRule.ruleType === "category" && "(medical, legal, or financial)"}
                  {newRule.ruleType === "regex" && "(regex pattern)"}
                </label>
                <input
                  type="text"
                  value={newRule.matchValue}
                  onChange={(e) => setNewRule({ ...newRule, matchValue: e.target.value })}
                  placeholder={
                    newRule.ruleType === "person" ? "e.g., therapist@example.com" :
                    newRule.ruleType === "keyword" ? "e.g., confidential" :
                    newRule.ruleType === "category" ? "e.g., medical" :
                    "Enter match value..."
                  }
                  className="w-full text-sm border border-gray-200 rounded px-2 py-1.5"
                />
              </div>
              <div>
                <label className="text-xs text-gray-500 block mb-1">Description (optional)</label>
                <input
                  type="text"
                  value={newRule.description}
                  onChange={(e) => setNewRule({ ...newRule, description: e.target.value })}
                  placeholder="Why this rule exists..."
                  className="w-full text-sm border border-gray-200 rounded px-2 py-1.5"
                />
              </div>
              <button
                onClick={createRule}
                disabled={!newRule.matchValue.trim()}
                className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
              >
                Create Rule
              </button>
            </div>
          )}

          {/* Rules List */}
          {rules.length === 0 ? (
            <p className="text-sm text-gray-400">No exclusion rules configured. All messages will be processed.</p>
          ) : (
            <div className="space-y-2">
              {rules.map((rule) => (
                <div key={rule.id} className={`flex items-center justify-between border rounded p-2 ${rule.isActive ? "border-gray-200" : "border-gray-100 opacity-60"}`}>
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className={`text-xs px-1.5 py-0.5 rounded font-medium ${
                        rule.action === "drop" ? "bg-red-100 text-red-700" :
                        rule.action === "store_no_process" ? "bg-yellow-100 text-yellow-700" :
                        "bg-blue-100 text-blue-700"
                      }`}>
                        {rule.action}
                      </span>
                      <span className="text-xs bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded">{rule.ruleType}</span>
                      <span className="text-sm text-gray-700 font-medium">{rule.matchValue}</span>
                    </div>
                    {rule.description && <p className="text-xs text-gray-400 mt-0.5">{rule.description}</p>}
                  </div>
                  <div className="flex items-center gap-2 ml-3">
                    <button
                      onClick={() => toggleRule(rule.id, !rule.isActive)}
                      className={`text-xs px-2 py-1 rounded ${rule.isActive ? "text-yellow-600 hover:bg-yellow-50" : "text-green-600 hover:bg-green-50"}`}
                    >
                      {rule.isActive ? "Disable" : "Enable"}
                    </button>
                    <button
                      onClick={() => deleteRule(rule.id)}
                      className="text-xs text-red-500 hover:bg-red-50 px-2 py-1 rounded"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Stats */}
        {health?.counts && (
          <section className="bg-white border border-gray-200 rounded-lg p-4">
            <h2 className="text-sm font-medium text-gray-500 uppercase tracking-wide mb-3">
              System Stats
            </h2>
            <div className="grid grid-cols-5 gap-4">
              {[
                { label: "Messages", value: health.counts.messages },
                { label: "Tasks", value: health.counts.tasks },
                { label: "People", value: health.counts.people || 0 },
                { label: "Topics", value: health.counts.topics || 0 },
                { label: "Audit entries", value: health.counts.auditEntries },
              ].map((stat) => (
                <div key={stat.label} className="text-center">
                  <p className="text-2xl font-semibold text-gray-900">{stat.value}</p>
                  <p className="text-sm text-gray-400">{stat.label}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Architecture Info */}
        <section className="bg-white border border-gray-200 rounded-lg p-4">
          <h2 className="text-sm font-medium text-gray-500 uppercase tracking-wide mb-3">
            Architecture
          </h2>
          <div className="text-sm text-gray-600 space-y-2">
            <p>
              This prototype demonstrates the core loop of the Personal Coordination Agent architecture:
            </p>
            <div className="bg-gray-50 rounded p-3 font-mono text-xs">
              Channels &rarr; Privacy Filter &rarr; Tier 1 Triage &rarr; Tier 2/3 Classify (Claude) &rarr;
              Knowledge Graph &rarr; Semantic Dedup &rarr; Trust Score &rarr; Task &rarr; Respond
            </div>
            <p className="text-gray-400">
              See ARCHITECTURE.md for the full 7-layer design including cross-channel deduplication,
              identity resolution, Bayesian trust scoring, and single-tenant deployment.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
