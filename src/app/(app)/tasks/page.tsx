"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";

interface Task {
  id: string;
  status: string;
  type: string;
  priority: string;
  title: string;
  summary: string | null;
  suggestedResponse: string | null;
  topicLabel: string | null;
  personIds: string[];
  dueDate: string | null;
  createdAt: string;
  sourceMessageId: string | null;
  classificationConfidence: number | null;
  responseChannel: string | null;
}

const PRIORITY_ORDER: Record<string, number> = {
  P0_urgent: 0, P1_high: 1, P2_medium: 2, P3_low: 3, P4_someday: 4,
};

const PRIORITY_COLORS: Record<string, string> = {
  P0_urgent: "border-l-red-500",
  P1_high: "border-l-orange-500",
  P2_medium: "border-l-yellow-500",
  P3_low: "border-l-blue-400",
  P4_someday: "border-l-gray-300",
};

const PRIORITY_BADGES: Record<string, string> = {
  P0_urgent: "bg-red-100 text-red-700",
  P1_high: "bg-orange-100 text-orange-700",
  P2_medium: "bg-yellow-100 text-yellow-700",
  P3_low: "bg-blue-100 text-blue-700",
  P4_someday: "bg-gray-100 text-gray-500",
};

const TYPE_ICONS: Record<string, string> = {
  action: "A",
  response: "R",
  waiting: "W",
  fyi: "i",
  meeting_prep: "M",
};

const TYPE_COLORS: Record<string, string> = {
  action: "bg-blue-500",
  response: "bg-purple-500",
  waiting: "bg-amber-500",
  fyi: "bg-gray-400",
  meeting_prep: "bg-green-500",
};

// Pipeline stages in order
const PIPELINE_STAGES = [
  { key: "draft", label: "Review", description: "AI needs your confirmation", color: "border-gray-300", headerBg: "bg-gray-50", count_color: "text-gray-500" },
  { key: "open", label: "To Do", description: "Ready to work on", color: "border-blue-300", headerBg: "bg-blue-50", count_color: "text-blue-600" },
  { key: "active", label: "In Progress", description: "Currently working", color: "border-green-300", headerBg: "bg-green-50", count_color: "text-green-600" },
  { key: "waiting", label: "Blocked", description: "Waiting on others", color: "border-purple-300", headerBg: "bg-purple-50", count_color: "text-purple-600" },
  { key: "completed", label: "Done", description: "Completed", color: "border-emerald-300", headerBg: "bg-emerald-50", count_color: "text-emerald-600" },
];

const NEXT_STATUS: Record<string, string> = {
  draft: "open",
  open: "active",
  active: "completed",
  waiting: "active",
  snoozed: "open",
};

export default function TaskDashboard() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<string | null>(null);
  const [view, setView] = useState<"pipeline" | "list">("pipeline");
  const [health, setHealth] = useState<{
    gmail?: { connected: boolean };
    channels?: Record<string, { connected: boolean }>;
    counts?: Record<string, number>;
  } | null>(null);

  const fetchTasks = useCallback(async () => {
    const res = await fetch("/api/tasks?status=all");
    const data = await res.json();
    setTasks(
      data.sort(
        (a: Task, b: Task) =>
          (PRIORITY_ORDER[a.priority] ?? 5) - (PRIORITY_ORDER[b.priority] ?? 5)
      )
    );
    setLoading(false);
  }, []);

  const fetchHealth = useCallback(async () => {
    try {
      const res = await fetch("/api/health");
      setHealth(await res.json());
    } catch { /* ignore */ }
  }, []);

  useEffect(() => { fetchTasks(); fetchHealth(); }, [fetchTasks, fetchHealth]);

  const handleSync = async () => {
    setSyncing(true);
    setSyncResult(null);
    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ maxResults: 50 }),
      });
      const data = await res.json();
      if (data.summary) {
        setSyncResult(
          `${data.summary.tasksCreated} new tasks from ${data.summary.total} messages | ${data.summary.noiseFiltered} noise filtered | ${data.summary.duplicatesSkipped} duplicates skipped`
        );
      } else if (data.error) {
        setSyncResult(`Error: ${data.error}`);
      }
      fetchTasks();
      fetchHealth();
    } catch (err) {
      setSyncResult(`Error: ${err instanceof Error ? err.message : "Sync failed"}`);
    } finally {
      setSyncing(false);
    }
  };

  const updateTask = async (id: string, updates: Record<string, string>) => {
    await fetch(`/api/tasks/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates),
    });
    fetchTasks();
  };

  const advanceTask = (e: React.MouseEvent, task: Task) => {
    e.preventDefault();
    e.stopPropagation();
    const next = NEXT_STATUS[task.status];
    if (next) updateTask(task.id, { status: next });
  };

  const dropTask = (e: React.MouseEvent, taskId: string) => {
    e.preventDefault();
    e.stopPropagation();
    updateTask(taskId, { status: "dropped" });
  };

  const getTasksForStage = (stage: string) =>
    tasks.filter((t) => t.status === stage);

  const connectedCount = health?.channels
    ? Object.values(health.channels).filter((c) => c.connected).length
    : 0;

  const activeTasks = tasks.filter((t) => !["completed", "dropped"].includes(t.status));
  const urgentCount = activeTasks.filter((t) => t.priority === "P0_urgent" || t.priority === "P1_high").length;

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-6 py-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
              Tasks
              {urgentCount > 0 && (
                <span className="text-xs bg-red-100 text-red-700 px-2 py-0.5 rounded-full font-medium">
                  {urgentCount} urgent
                </span>
              )}
            </h1>
            <p className="text-xs text-gray-400">{activeTasks.length} active tasks</p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex border border-gray-200 rounded overflow-hidden">
              <button
                onClick={() => setView("pipeline")}
                className={`px-3 py-1 text-xs ${view === "pipeline" ? "bg-gray-900 text-white" : "bg-white text-gray-500 hover:bg-gray-50"}`}
              >
                Pipeline
              </button>
              <button
                onClick={() => setView("list")}
                className={`px-3 py-1 text-xs ${view === "list" ? "bg-gray-900 text-white" : "bg-white text-gray-500 hover:bg-gray-50"}`}
              >
                List
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Main content */}
      <div className="flex-1 overflow-hidden">
        {loading ? (
          <div className="text-center py-12 text-gray-400">Loading...</div>
        ) : tasks.length === 0 ? (
          <div className="text-center py-20">
            <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-gray-100 flex items-center justify-center">
              <svg className="w-8 h-8 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
              </svg>
            </div>
            <p className="text-gray-500 font-medium mb-1">No tasks yet</p>
            <p className="text-sm text-gray-400 mb-4">Connect a channel and sync to get started</p>
            <div className="flex gap-2 justify-center">
              <Link href="/settings" className="text-sm text-blue-600 hover:text-blue-700 font-medium">
                Connect channels &rarr;
              </Link>
            </div>
          </div>
        ) : view === "pipeline" ? (
          /* ============ PIPELINE VIEW ============ */
          <div className="h-[calc(100vh-64px)] overflow-x-auto">
            <div className="flex gap-4 p-4 min-w-max h-full">
              {PIPELINE_STAGES.map((stage) => {
                const stageTasks = getTasksForStage(stage.key);
                return (
                  <div
                    key={stage.key}
                    className={`w-[300px] flex flex-col bg-white rounded-lg border-t-2 ${stage.color} shadow-sm`}
                  >
                    {/* Column header */}
                    <div className={`px-3 py-2.5 ${stage.headerBg} rounded-t-lg border-b border-gray-100`}>
                      <div className="flex items-center justify-between">
                        <div>
                          <h3 className="text-sm font-semibold text-gray-800">{stage.label}</h3>
                          <p className="text-[10px] text-gray-400">{stage.description}</p>
                        </div>
                        <span className={`text-lg font-bold ${stage.count_color}`}>
                          {stageTasks.length}
                        </span>
                      </div>
                    </div>

                    {/* Cards */}
                    <div className="flex-1 overflow-y-auto p-2 space-y-2">
                      {stageTasks.length === 0 && (
                        <div className="text-center py-8 text-gray-300 text-xs">
                          No tasks
                        </div>
                      )}
                      {stageTasks.map((task) => (
                        <Link
                          key={task.id}
                          href={`/tasks/${task.id}`}
                          className={`block bg-white border border-gray-200 rounded-lg p-3 hover:shadow-md hover:border-gray-300 transition-all border-l-[3px] ${PRIORITY_COLORS[task.priority] || "border-l-gray-200"}`}
                        >
                          {/* Type badge + priority */}
                          <div className="flex items-center justify-between mb-1.5">
                            <div className="flex items-center gap-1.5">
                              <span className={`w-5 h-5 rounded flex items-center justify-center text-white text-[10px] font-bold ${TYPE_COLORS[task.type] || "bg-gray-400"}`}>
                                {TYPE_ICONS[task.type] || "?"}
                              </span>
                              <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${PRIORITY_BADGES[task.priority] || ""}`}>
                                {task.priority.split("_")[0]}
                              </span>
                              {task.topicLabel && (
                                <span className="text-[10px] text-gray-400 bg-gray-50 px-1.5 py-0.5 rounded truncate max-w-[100px]">
                                  {task.topicLabel}
                                </span>
                              )}
                            </div>
                            {task.responseChannel && (
                              <span className="text-[10px] text-gray-400">{task.responseChannel}</span>
                            )}
                          </div>

                          {/* Title */}
                          <h4 className="text-sm font-medium text-gray-900 leading-snug mb-1">
                            {task.title}
                          </h4>

                          {/* Summary */}
                          {task.summary && (
                            <p className="text-xs text-gray-500 line-clamp-2 mb-2">
                              {task.summary}
                            </p>
                          )}

                          {/* Footer */}
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2 text-[10px] text-gray-400">
                              {task.dueDate && (
                                <span className="text-orange-500 font-medium">
                                  Due {new Date(task.dueDate).toLocaleDateString()}
                                </span>
                              )}
                              {task.classificationConfidence !== null && (
                                <span>{Math.round(task.classificationConfidence * 100)}%</span>
                              )}
                            </div>

                            {/* Action buttons */}
                            <div className="flex gap-1">
                              {NEXT_STATUS[task.status] && (
                                <button
                                  onClick={(e) => advanceTask(e, task)}
                                  className="text-[10px] px-2 py-0.5 rounded bg-blue-50 text-blue-600 hover:bg-blue-100 font-medium"
                                  title={`Move to ${NEXT_STATUS[task.status]}`}
                                >
                                  {task.status === "draft" ? "Approve" :
                                   task.status === "open" ? "Start" :
                                   task.status === "active" ? "Done" :
                                   task.status === "waiting" ? "Unblock" : "Next"} &rarr;
                                </button>
                              )}
                              {!["completed", "dropped"].includes(task.status) && (
                                <button
                                  onClick={(e) => dropTask(e, task.id)}
                                  className="text-[10px] px-1.5 py-0.5 rounded text-gray-400 hover:bg-red-50 hover:text-red-500"
                                  title="Drop"
                                >
                                  &times;
                                </button>
                              )}
                            </div>
                          </div>
                        </Link>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          /* ============ LIST VIEW ============ */
          <div className="max-w-4xl mx-auto px-4 py-4 space-y-2">
            {tasks
              .filter((t) => t.status !== "dropped")
              .map((task) => (
                <Link
                  key={task.id}
                  href={`/tasks/${task.id}`}
                  className={`flex items-center gap-3 bg-white border border-gray-200 rounded-lg px-4 py-3 hover:shadow-sm transition-all border-l-[3px] ${PRIORITY_COLORS[task.priority]}`}
                >
                  {/* Type icon */}
                  <span className={`w-7 h-7 shrink-0 rounded flex items-center justify-center text-white text-xs font-bold ${TYPE_COLORS[task.type] || "bg-gray-400"}`}>
                    {TYPE_ICONS[task.type] || "?"}
                  </span>

                  {/* Content */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-0.5">
                      <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${PRIORITY_BADGES[task.priority]}`}>
                        {task.priority.split("_")[0]}
                      </span>
                      {task.topicLabel && (
                        <span className="text-[10px] text-gray-400 bg-gray-50 px-1.5 py-0.5 rounded">{task.topicLabel}</span>
                      )}
                      {task.dueDate && (
                        <span className="text-[10px] text-orange-500 font-medium">Due {new Date(task.dueDate).toLocaleDateString()}</span>
                      )}
                    </div>
                    <h4 className="text-sm font-medium text-gray-900 truncate">{task.title}</h4>
                    {task.summary && <p className="text-xs text-gray-500 truncate">{task.summary}</p>}
                  </div>

                  {/* Status + actions */}
                  <div className="flex items-center gap-2 shrink-0">
                    {NEXT_STATUS[task.status] && (
                      <button
                        onClick={(e) => advanceTask(e, task)}
                        className="text-xs px-2.5 py-1 rounded bg-blue-50 text-blue-600 hover:bg-blue-100 font-medium"
                      >
                        {task.status === "draft" ? "Approve" :
                         task.status === "open" ? "Start" :
                         task.status === "active" ? "Done" :
                         task.status === "waiting" ? "Unblock" : "Next"}
                      </button>
                    )}
                    {!["completed", "dropped"].includes(task.status) && (
                      <button
                        onClick={(e) => dropTask(e, task.id)}
                        className="text-xs p-1 rounded text-gray-400 hover:bg-red-50 hover:text-red-500"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    )}
                  </div>
                </Link>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}
