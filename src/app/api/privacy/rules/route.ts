import { NextResponse } from "next/server";
import {
  listExclusionRules,
  createExclusionRule,
} from "@/pipeline/privacy-filter";

export async function GET() {
  const rules = listExclusionRules();
  return NextResponse.json(rules);
}

export async function POST(request: Request) {
  const body = await request.json();

  if (!body.ruleType || !body.matchValue) {
    return NextResponse.json(
      { error: "ruleType and matchValue are required" },
      { status: 400 }
    );
  }

  const validTypes = ["person", "thread", "channel", "category", "keyword", "source", "regex"];
  if (!validTypes.includes(body.ruleType)) {
    return NextResponse.json(
      { error: `ruleType must be one of: ${validTypes.join(", ")}` },
      { status: 400 }
    );
  }

  const id = createExclusionRule({
    ruleType: body.ruleType,
    matchValue: body.matchValue,
    matchSource: body.matchSource,
    action: body.action || "drop",
    description: body.description,
  });

  return NextResponse.json({ id, message: "Rule created" }, { status: 201 });
}
