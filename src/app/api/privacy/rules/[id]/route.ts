import { NextResponse } from "next/server";
import {
  deleteExclusionRule,
  toggleExclusionRule,
} from "@/pipeline/privacy-filter";

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const deleted = deleteExclusionRule(id);

  if (!deleted) {
    return NextResponse.json({ error: "Rule not found" }, { status: 404 });
  }

  return NextResponse.json({ message: "Rule deleted" });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const body = await request.json();

  if (typeof body.isActive === "boolean") {
    toggleExclusionRule(id, body.isActive);
    return NextResponse.json({ message: "Rule updated" });
  }

  return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
}
