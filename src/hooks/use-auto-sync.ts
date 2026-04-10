"use client";

import { useState, useEffect, useCallback, useRef, createContext, useContext } from "react";

interface SyncState {
  lastSync: string | null;
  syncing: boolean;
  error: string | null;
  lastResult: { tasksCreated: number; total: number; noiseFiltered: number } | null;
  syncNow: () => void;
}

const SyncContext = createContext<SyncState>({
  lastSync: null,
  syncing: false,
  error: null,
  lastResult: null,
  syncNow: () => {},
});

export function useSyncState() {
  return useContext(SyncContext);
}

export { SyncContext };

export function useAutoSync(intervalMs: number = 60000) {
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<{ tasksCreated: number; total: number; noiseFiltered: number } | null>(null);
  const syncingRef = useRef(false);

  const doSync = useCallback(async () => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    setError(null);

    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ maxResults: 50 }),
      });

      if (!res.ok) {
        throw new Error(`Sync failed: ${res.status}`);
      }

      const data = await res.json();
      setLastSync(new Date().toISOString());

      if (data.summary) {
        setLastResult({
          tasksCreated: data.summary.tasksCreated || 0,
          total: data.summary.total || 0,
          noiseFiltered: data.summary.noiseFiltered || 0,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sync failed");
    } finally {
      setSyncing(false);
      syncingRef.current = false;
    }
  }, []);

  // Auto-sync on interval
  useEffect(() => {
    const interval = setInterval(doSync, intervalMs);
    return () => clearInterval(interval);
  }, [doSync, intervalMs]);

  return {
    lastSync,
    syncing,
    error,
    lastResult,
    syncNow: doSync,
  };
}
