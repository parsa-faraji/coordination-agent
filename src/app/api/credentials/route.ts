import { NextResponse } from "next/server";
import { getCurrentUserId } from "@/lib/auth";
import {
  saveChannelToken,
  deleteChannelToken,
  listConnectedProviders,
  getChannelToken,
} from "@/lib/credential-store";

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const providers = listConnectedProviders(userId);
  return NextResponse.json(providers);
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const { provider, token } = body;

  if (!provider || !token) {
    return NextResponse.json({ error: "provider and token are required" }, { status: 400 });
  }

  const validProviders = ["slack", "discord", "telegram"];
  if (!validProviders.includes(provider)) {
    return NextResponse.json({ error: `Invalid provider. Must be one of: ${validProviders.join(", ")}` }, { status: 400 });
  }

  const id = saveChannelToken(userId, provider, token);
  return NextResponse.json({ id, message: `${provider} connected` }, { status: 201 });
}

export async function DELETE(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const provider = searchParams.get("provider");

  if (!provider) {
    return NextResponse.json({ error: "provider query param required" }, { status: 400 });
  }

  const deleted = deleteChannelToken(userId, provider);
  if (!deleted) {
    return NextResponse.json({ error: "Credential not found" }, { status: 404 });
  }

  return NextResponse.json({ message: `${provider} disconnected` });
}
