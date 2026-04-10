"use client";

import { useAutoSync, SyncContext } from "@/hooks/use-auto-sync";

export default function SyncProvider({ children }: { children: React.ReactNode }) {
  const syncState = useAutoSync(60000); // Poll every 60 seconds

  return (
    <SyncContext.Provider value={syncState}>
      {children}
    </SyncContext.Provider>
  );
}
