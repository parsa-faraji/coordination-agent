"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useSyncState } from "@/hooks/use-auto-sync";

interface Message {
  id: string;
  sourceChannel: string;
  senderEmail: string | null;
  senderName: string | null;
  subject: string | null;
  body: string;
  snippet: string | null;
  timestamp: string;
  triageResult: string | null;
  linkedTaskId?: string;
  linkedTaskStatus?: string;
  linkedTaskTitle?: string;
}

const CHANNEL_COLORS: Record<string, { bg: string; text: string; label: string }> = {
  gmail: { bg: "bg-red-100", text: "text-red-700", label: "Gmail" },
  slack: { bg: "bg-purple-100", text: "text-purple-700", label: "Slack" },
  discord: { bg: "bg-indigo-100", text: "text-indigo-700", label: "Discord" },
  telegram: { bg: "bg-blue-100", text: "text-blue-700", label: "Telegram" },
  calendar: { bg: "bg-green-100", text: "text-green-700", label: "Calendar" },
};

function timeAgo(isoString: string): string {
  const diff = Date.now() - new Date(isoString).getTime();
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export default function InboxPage() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [channelFilter, setChannelFilter] = useState<string>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { lastSync, syncing, syncNow } = useSyncState();

  const fetchMessages = useCallback(async () => {
    const res = await fetch("/api/messages");
    const data = await res.json();
    setMessages(data);
    setLoading(false);
  }, []);

  useEffect(() => { fetchMessages(); }, [fetchMessages]);

  // Refresh when sync completes
  useEffect(() => { if (lastSync) fetchMessages(); }, [lastSync, fetchMessages]);

  const filtered = channelFilter === "all"
    ? messages
    : messages.filter((m) => m.sourceChannel === channelFilter);

  const channels = [...new Set(messages.map((m) => m.sourceChannel))];

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-6 py-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-semibold text-gray-900">Inbox</h1>
            <p className="text-xs text-gray-400">
              {messages.length} messages across {channels.length} channel{channels.length !== 1 ? "s" : ""}
            </p>
          </div>
          <button
            onClick={syncNow}
            disabled={syncing}
            className="px-3 py-1.5 bg-blue-600 text-white text-xs font-medium rounded hover:bg-blue-700 disabled:opacity-50"
          >
            {syncing ? "Syncing..." : "Sync Now"}
          </button>
        </div>

        {/* Channel filter pills */}
        <div className="flex gap-1.5 mt-3">
          <button
            onClick={() => setChannelFilter("all")}
            className={`px-2.5 py-1 text-xs rounded-full border ${
              channelFilter === "all"
                ? "bg-gray-900 text-white border-gray-900"
                : "bg-white text-gray-500 border-gray-200 hover:bg-gray-50"
            }`}
          >
            All ({messages.length})
          </button>
          {channels.map((ch) => {
            const config = CHANNEL_COLORS[ch] || { bg: "bg-gray-100", text: "text-gray-600", label: ch };
            const count = messages.filter((m) => m.sourceChannel === ch).length;
            return (
              <button
                key={ch}
                onClick={() => setChannelFilter(ch)}
                className={`px-2.5 py-1 text-xs rounded-full border ${
                  channelFilter === ch
                    ? `${config.bg} ${config.text} border-current`
                    : "bg-white text-gray-500 border-gray-200 hover:bg-gray-50"
                }`}
              >
                {config.label} ({count})
              </button>
            );
          })}
        </div>
      </div>

      {/* Message list */}
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="text-center py-12 text-gray-400 text-sm">Loading messages...</div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-16">
            <p className="text-gray-400 mb-1">No messages yet</p>
            <p className="text-xs text-gray-300">Click "Sync Now" to pull from connected channels</p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {filtered.map((msg) => {
              const config = CHANNEL_COLORS[msg.sourceChannel] || { bg: "bg-gray-100", text: "text-gray-600", label: msg.sourceChannel };
              const isExpanded = expandedId === msg.id;
              const isNoise = msg.triageResult === "noise";

              return (
                <div
                  key={msg.id}
                  className={`px-6 py-3 hover:bg-gray-50 cursor-pointer transition-colors ${isNoise ? "opacity-50" : ""}`}
                  onClick={() => setExpandedId(isExpanded ? null : msg.id)}
                >
                  <div className="flex items-start gap-3">
                    {/* Channel badge */}
                    <span className={`${config.bg} ${config.text} text-[10px] font-medium px-1.5 py-0.5 rounded mt-0.5 shrink-0`}>
                      {config.label}
                    </span>

                    {/* Content */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-gray-900 truncate">
                          {msg.senderName || msg.senderEmail || "Unknown"}
                        </span>
                        <span className="text-xs text-gray-400 shrink-0">
                          {timeAgo(msg.timestamp)}
                        </span>
                        {isNoise && (
                          <span className="text-[10px] bg-gray-100 text-gray-400 px-1.5 py-0.5 rounded">noise</span>
                        )}
                      </div>

                      {msg.subject && (
                        <p className="text-sm text-gray-700 truncate">{msg.subject}</p>
                      )}

                      {!isExpanded && (
                        <p className="text-xs text-gray-400 truncate mt-0.5">
                          {msg.snippet || msg.body.slice(0, 120)}
                        </p>
                      )}

                      {/* Expanded view */}
                      {isExpanded && (
                        <div className="mt-3 space-y-3">
                          <div className="bg-gray-50 rounded-lg p-3 text-sm text-gray-700 whitespace-pre-wrap max-h-60 overflow-y-auto border border-gray-100">
                            {msg.body.slice(0, 2000)}
                          </div>

                          {/* Linked task info */}
                          {msg.linkedTaskId && (
                            <Link
                              href={`/tasks/${msg.linkedTaskId}`}
                              className="inline-flex items-center gap-2 text-xs bg-blue-50 text-blue-600 px-2.5 py-1.5 rounded-lg hover:bg-blue-100"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span>Linked task: {msg.linkedTaskTitle || "View task"}</span>
                              <span className="text-blue-400">&rarr;</span>
                            </Link>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
