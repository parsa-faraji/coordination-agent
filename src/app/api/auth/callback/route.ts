import { NextResponse } from "next/server";
import { handleAuthCallback } from "@/lib/auth";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");

  if (!code) {
    return NextResponse.redirect(new URL("/login?error=no_code", request.url));
  }

  try {
    const jwt = await handleAuthCallback(code);

    const response = NextResponse.redirect(new URL("/inbox", request.url));
    response.cookies.set("session", jwt, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 7 * 24 * 60 * 60, // 7 days
      path: "/",
    });

    return response;
  } catch (err) {
    console.error("Auth callback error:", err);
    return NextResponse.redirect(
      new URL(`/login?error=${encodeURIComponent(err instanceof Error ? err.message : "auth_failed")}`, request.url)
    );
  }
}
