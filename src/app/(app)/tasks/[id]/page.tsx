"use client";

import { useState, useEffect, use } from "react";
import Link from "next/link";

interface AuditEntry {
  id: string;
  timestamp: string;
  eventType: string;
  details: Record<string, unknown>;
  llmModel?: string;
  llmTokensUsed?: number;
  llmLatencyMs?: number;
}

interface TaskDetail {
  task: {
    id: string;
    status: string;
    type: string;
    priority: string;
    title: string;
    summary: string | null;
    suggestedResponse: string | null;
    classificationReasoning: string | null;
    classificationConfidence: number | null;
    classificationRaw: string | null;
    personIds: string[];
    topicLabel: string | null;
    automationTier: string | null;
    responseRecipients: Array<{ email: string; name?: string }>;
    responseChannel: string | null;
    responseThreadId: string | null;
    dueDate: string | null;
    createdAt: string;
    updatedAt: string;
    createdBy: string;
    sourceMessageId: string | null;
  };
  sourceMessage: {
    id: string;
    sourceChannel: string;
    senderEmail: string | null;
    senderName: string | null;
    subject: string | null;
    body: string;
    snippet: string | null;
    timestamp: string;
  } | null;
  linkedPeople: Array<{
    id: string;
    name: string;
    email: string | null;
    role: string;
    interactionCount: number | null;
  }> | null;
  topic: {
    id: string;
    label: string;
    messageCount: number | null;
    lastActive: string;
  } | null;
  commitments: Array<{
    id: string;
    description: string;
    direction: string;
    status: string | null;
    dueDate: string | null;
    verbatimQuote: string | null;
  }>;
  trustPattern: {
    score: number | null;
    confidence: number | null;
    approvals: number | null;
    rejections: number | null;
    total: number | null;
    autoApprove: boolean | null;
  } | null;
  auditTrail: AuditEntry[];
}

const PRIORITY_OPTIONS = [
  { value: "P0_urgent", label: "P0 - Urgent" },
  { value: "P1_high", label: "P1 - High" },
  { value: "P2_medium", label: "P2 - Medium" },
  { value: "P3_low", label: "P3 - Low" },
  { value: "P4_someday", label: "P4 - Someday" },
];

const STATUS_OPTIONS = [
  { value: "draft", label: "Draft" },
  { value: "open", label: "Open" },
  { value: "active", label: "Active" },
  { value: "waiting", label: "Waiting" },
  { value: "completed", label: "Completed" },
  { value: "dropped", label: "Dropped" },
];

export default function TaskDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const [data, setData] = useState<TaskDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [showProvenance, setShowProvenance] = useState(false);
  const [showComposer, setShowComposer] = useState(false);
  const [responseBody, setResponseBody] = useState("");
  const [sending, setSending] = useState(false);
  const [sendResult, setSendResult] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/tasks/${id}`)
      .then((r) => r.json())
      .then((d) => {
        setData(d);
        if (d.task?.suggestedResponse) {
          setResponseBody(d.task.suggestedResponse);
        }
        setLoading(false);
      });
  }, [id]);

  const updateTask = async (updates: Record<string, string>) => {
    await fetch(`/api/tasks/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates),
    });
    const res = await fetch(`/api/tasks/${id}`);
    setData(await res.json());
  };

  const sendResponse = async () => {
    setSending(true);
    setSendResult(null);
    try {
      const res = await fetch(`/api/tasks/${id}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          body: responseBody,
          subject: data?.sourceMessage?.subject
            ? `Re: ${data.sourceMessage.subject}`
            : undefined,
        }),
      });
      const result = await res.json();
      if (result.success) {
        setSendResult("Response sent successfully!");
        setShowComposer(false);
        // Refresh task data
        const refreshed = await fetch(`/api/tasks/${id}`);
        setData(await refreshed.json());
      } else {
        setSendResult(`Error: ${result.error}`);
      }
    } catch (err) {
      setSendResult(
        `Error: ${err instanceof Error ? err.message : "Send failed"}`
      );
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center text-gray-400">
        Loading...
      </div>
    );
  }

  if (!data?.task) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div>
          <p className="text-gray-400">Task not found</p>
          <Link href="/" className="text-blue-600 text-sm mt-2 block">
            &larr; Back to tasks
          </Link>
        </div>
      </div>
    );
  }

  const { task, sourceMessage, auditTrail, linkedPeople, topic, commitments, trustPattern } = data;

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white border-b border-gray-200">
        <div className="max-w-4xl mx-auto px-4 py-4">
          <Link
            href="/"
            className="text-sm text-blue-600 hover:text-blue-700 mb-3 inline-block"
          >
            &larr; Back to tasks
          </Link>
          <div className="flex items-start justify-between">
            <div className="flex-1">
              <h1 className="text-xl font-semibold text-gray-900">
                {task.title}
              </h1>
              {task.topicLabel && (
                <span className="text-sm text-gray-400 bg-gray-100 px-2 py-0.5 rounded mt-1 inline-block">
                  {task.topicLabel}
                </span>
              )}
            </div>
            <div className="flex gap-2 items-center">
              <select
                value={task.priority}
                onChange={(e) => updateTask({ priority: e.target.value })}
                className="text-sm border border-gray-200 rounded px-2 py-1 bg-white"
              >
                {PRIORITY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <select
                value={task.status}
                onChange={(e) => updateTask({ status: e.target.value })}
                className="text-sm border border-gray-200 rounded px-2 py-1 bg-white"
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-6 space-y-6">
        {sendResult && (
          <div
            className={`text-sm px-3 py-2 rounded ${
              sendResult.startsWith("Error")
                ? "bg-red-50 text-red-700"
                : "bg-green-50 text-green-700"
            }`}
          >
            {sendResult}
          </div>
        )}

        {/* Task Summary */}
        <section className="bg-white border border-gray-200 rounded-lg p-4">
          <h2 className="text-sm font-medium text-gray-500 uppercase tracking-wide mb-2">
            Summary
          </h2>
          <p className="text-gray-700">{task.summary || "No summary"}</p>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4 text-sm">
            <div>
              <span className="text-gray-400 block">Type</span>
              <span className="text-gray-700 capitalize">{task.type}</span>
            </div>
            <div>
              <span className="text-gray-400 block">Created by</span>
              <span className="text-gray-700 capitalize">{task.createdBy}</span>
            </div>
            <div>
              <span className="text-gray-400 block">Confidence</span>
              <span className="text-gray-700">
                {task.classificationConfidence
                  ? `${Math.round(task.classificationConfidence * 100)}%`
                  : "N/A"}
              </span>
            </div>
            <div>
              <span className="text-gray-400 block">Due date</span>
              <span className="text-gray-700">
                {task.dueDate
                  ? new Date(task.dueDate).toLocaleDateString()
                  : "None"}
              </span>
            </div>
          </div>

          {/* People (from knowledge graph) */}
          {linkedPeople && linkedPeople.length > 0 && (
            <div className="mt-4">
              <span className="text-sm text-gray-400 block mb-1">People (Knowledge Graph)</span>
              <div className="flex gap-2 flex-wrap">
                {linkedPeople.map((p, i) => (
                  <span
                    key={i}
                    className="text-sm bg-gray-100 text-gray-600 px-2 py-0.5 rounded"
                  >
                    {p.name} {p.email && <span className="text-gray-400">({p.email})</span>}
                    <span className="text-gray-400 ml-1 text-xs">{p.role}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Topic */}
          {topic && (
            <div className="mt-4">
              <span className="text-sm text-gray-400 block mb-1">Topic Cluster</span>
              <span className="text-sm bg-blue-50 text-blue-700 px-2 py-1 rounded border border-blue-100">
                {topic.label}
                <span className="text-blue-400 ml-2 text-xs">
                  {topic.messageCount} msgs
                </span>
              </span>
            </div>
          )}

          {/* Trust Score */}
          {trustPattern && (
            <div className="mt-4">
              <span className="text-sm text-gray-400 block mb-1">Trust Score (Bayesian)</span>
              <div className="text-sm bg-gray-50 border border-gray-200 rounded p-2">
                <div className="flex items-center gap-4">
                  <span>
                    Score: <strong>{((trustPattern.score || 0) * 100).toFixed(0)}%</strong>
                  </span>
                  <span>
                    Confidence: {((trustPattern.confidence || 0) * 100).toFixed(0)}%
                  </span>
                  <span>
                    History: {trustPattern.approvals || 0} approved / {trustPattern.rejections || 0} rejected / {trustPattern.total || 0} total
                  </span>
                  <span className={`px-2 py-0.5 rounded text-xs font-medium ${
                    task.automationTier === "C" ? "bg-green-100 text-green-700" :
                    task.automationTier === "B" ? "bg-yellow-100 text-yellow-700" :
                    "bg-gray-100 text-gray-600"
                  }`}>
                    Tier {task.automationTier || "A"}
                    {task.automationTier === "A" && " (Manual)"}
                    {task.automationTier === "B" && " (Semi-auto)"}
                    {task.automationTier === "C" && " (Auto)"}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Commitments */}
          {commitments && commitments.length > 0 && (
            <div className="mt-4">
              <span className="text-sm text-gray-400 block mb-1">
                Commitments detected
              </span>
              <div className="space-y-2">
                {commitments.map((c, i) => (
                  <div
                    key={i}
                    className="text-sm bg-purple-50 border border-purple-100 rounded p-2"
                  >
                    <p className="text-purple-800">
                      {c.description}
                      {c.dueDate && (
                        <span className="text-purple-600">
                          {" "}(by {c.dueDate})
                        </span>
                      )}
                    </p>
                    {c.verbatimQuote && (
                      <p className="text-purple-500 text-xs mt-1 italic">
                        &ldquo;{c.verbatimQuote}&rdquo;
                      </p>
                    )}
                    <span className="text-xs text-purple-400">
                      {c.direction.replace(/_/g, " ")} &middot; {c.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Source Message */}
        {sourceMessage && (
          <section className="bg-white border border-gray-200 rounded-lg p-4">
            <h2 className="text-sm font-medium text-gray-500 uppercase tracking-wide mb-2">
              Source Message
            </h2>
            <div className="text-sm space-y-1 text-gray-500 mb-3">
              <p>
                <span className="text-gray-400">From:</span>{" "}
                {sourceMessage.senderName || sourceMessage.senderEmail}
                {sourceMessage.senderName && sourceMessage.senderEmail && (
                  <span className="text-gray-400">
                    {" "}
                    &lt;{sourceMessage.senderEmail}&gt;
                  </span>
                )}
              </p>
              {sourceMessage.subject && (
                <p>
                  <span className="text-gray-400">Subject:</span>{" "}
                  {sourceMessage.subject}
                </p>
              )}
              <p>
                <span className="text-gray-400">Date:</span>{" "}
                {new Date(sourceMessage.timestamp).toLocaleString()}
              </p>
              <p>
                <span className="text-gray-400">Channel:</span>{" "}
                {sourceMessage.sourceChannel}
              </p>
            </div>
            <div className="bg-gray-50 border border-gray-100 rounded p-3 text-sm text-gray-700 whitespace-pre-wrap max-h-64 overflow-y-auto">
              {sourceMessage.body.slice(0, 3000)}
            </div>
          </section>
        )}

        {/* Response Composer */}
        {task.status !== "completed" && task.status !== "dropped" && (
          <section className="bg-white border border-gray-200 rounded-lg p-4">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-sm font-medium text-gray-500 uppercase tracking-wide">
                Respond
              </h2>
              <button
                onClick={() => setShowComposer(!showComposer)}
                className="text-sm text-blue-600 hover:text-blue-700"
              >
                {showComposer ? "Collapse" : "Compose reply"}
              </button>
            </div>

            {task.suggestedResponse && !showComposer && (
              <div className="bg-blue-50 border border-blue-100 rounded p-3 text-sm text-blue-800">
                <p className="text-xs text-blue-500 mb-1 font-medium">
                  AI-suggested response:
                </p>
                <p>{task.suggestedResponse}</p>
                <button
                  onClick={() => {
                    setResponseBody(task.suggestedResponse!);
                    setShowComposer(true);
                  }}
                  className="mt-2 text-xs text-blue-600 hover:text-blue-700 font-medium"
                >
                  Use this as draft &rarr;
                </button>
              </div>
            )}

            {showComposer && (
              <div className="space-y-3">
                <div className="text-sm text-gray-500">
                  <span className="text-gray-400">To: </span>
                  {task.responseRecipients
                    .map(
                      (r) => r.name || r.email
                    )
                    .join(", ") || "No recipients"}
                  <span className="text-gray-400 ml-2">
                    via {task.responseChannel || "gmail"}
                  </span>
                </div>
                <textarea
                  value={responseBody}
                  onChange={(e) => setResponseBody(e.target.value)}
                  className="w-full h-40 border border-gray-200 rounded p-3 text-sm text-gray-700 resize-y focus:border-blue-400 focus:ring-1 focus:ring-blue-400 outline-none"
                  placeholder="Type your response..."
                />
                <div className="flex gap-2 justify-end">
                  <button
                    onClick={() => setShowComposer(false)}
                    className="px-3 py-1.5 text-sm text-gray-500 hover:text-gray-700 border border-gray-200 rounded"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={sendResponse}
                    disabled={sending || !responseBody.trim()}
                    className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
                  >
                    {sending ? "Sending..." : "Send via Gmail"}
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Provenance / Audit Trail */}
        <section className="bg-white border border-gray-200 rounded-lg p-4">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-sm font-medium text-gray-500 uppercase tracking-wide">
              Why this task? (Provenance)
            </h2>
            <button
              onClick={() => setShowProvenance(!showProvenance)}
              className="text-sm text-blue-600 hover:text-blue-700"
            >
              {showProvenance ? "Hide details" : "Show full trace"}
            </button>
          </div>

          {/* Classification reasoning - always visible */}
          {task.classificationReasoning && (
            <div className="bg-amber-50 border border-amber-100 rounded p-3 text-sm text-amber-800 mb-3">
              <p className="text-xs text-amber-500 mb-1 font-medium">
                Classification reasoning:
              </p>
              <p>{task.classificationReasoning}</p>
            </div>
          )}

          {showProvenance && (
            <div className="space-y-3">
              {/* Full audit trail */}
              <div className="border-l-2 border-gray-200 pl-4 space-y-3">
                {auditTrail.map((entry) => (
                  <div key={entry.id} className="text-sm">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 bg-gray-300 rounded-full -ml-[1.3rem]" />
                      <span className="font-medium text-gray-700">
                        {entry.eventType.replace(/_/g, " ")}
                      </span>
                      <span className="text-gray-400">
                        {new Date(entry.timestamp).toLocaleString()}
                      </span>
                    </div>
                    {entry.llmModel && (
                      <p className="text-xs text-gray-400 ml-0">
                        Model: {entry.llmModel} | Tokens:{" "}
                        {entry.llmTokensUsed} | Latency: {entry.llmLatencyMs}ms
                      </p>
                    )}
                    <pre className="text-xs text-gray-500 bg-gray-50 rounded p-2 mt-1 overflow-x-auto max-h-32 overflow-y-auto">
                      {JSON.stringify(entry.details, null, 2)}
                    </pre>
                  </div>
                ))}
              </div>

              {/* Raw classification output */}
              {task.classificationRaw && (
                <details className="text-sm">
                  <summary className="text-gray-400 cursor-pointer hover:text-gray-600">
                    Raw LLM output
                  </summary>
                  <pre className="text-xs text-gray-500 bg-gray-50 rounded p-3 mt-2 overflow-x-auto max-h-64 overflow-y-auto">
                    {task.classificationRaw}
                  </pre>
                </details>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
