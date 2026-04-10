import { NextResponse } from "next/server";
import { fetchAllChannels } from "@/adapters";
import { processMessages } from "@/pipeline/task-generator";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const maxResults = body.maxResults || 50;
    const since = body.since || undefined;
    const channels = body.channels || undefined; // optional: ["gmail", "slack", ...]

    // Fetch from all connected channels
    const { messages, results: channelResults } = await fetchAllChannels({
      maxResultsPerChannel: maxResults,
      since,
      channels,
    });

    if (messages.length === 0) {
      return NextResponse.json({
        message: "No new messages found",
        channels: channelResults,
        results: [],
      });
    }

    // Process all messages through the full pipeline:
    // Privacy Filter → Triage → Classify → Knowledge Graph → Dedup → Trust → Task
    const results = await processMessages(messages);

    const summary = {
      total: results.length,
      tasksCreated: results.filter((r) => r.taskId && !r.skipped).length,
      duplicatesSkipped: results.filter((r) => r.skipReason === "duplicate" || r.skipReason === "semantic_duplicate").length,
      noiseFiltered: results.filter((r) => r.skipReason === "classified_as_noise").length,
      privacyExcluded: results.filter((r) => r.skipReason === "privacy_excluded" || r.skipReason === "privacy_no_process").length,
      failed: results.filter((r) => r.skipReason === "classification_failed").length,
      tiers: {
        tier1_filtered: results.filter((r) => r.tier === 1 && r.skipped).length,
        tier2_processed: results.filter((r) => r.tier === 2).length,
        tier3_escalated: results.filter((r) => r.tier === 3).length,
      },
      automation: {
        tierA_manual: results.filter((r) => r.trustDecision?.tier === "A").length,
        tierB_semi: results.filter((r) => r.trustDecision?.tier === "B").length,
        tierC_auto: results.filter((r) => r.trustDecision?.tier === "C").length,
      },
    };

    return NextResponse.json({
      message: "Sync complete",
      summary,
      channels: channelResults,
      results,
    });
  } catch (err) {
    console.error("Sync error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Sync failed" },
      { status: 500 }
    );
  }
}
