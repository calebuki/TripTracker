import "server-only";
import { NextResponse } from "next/server";

import { checkRateLimit, getClientIp } from "@/lib/server/rate-limit";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const codePattern = /^[A-Z0-9]{4,12}$/;

function json(body: unknown, status = 200, extraHeaders?: HeadersInit) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const rate = checkRateLimit(`resolve-code:${ip}`, {
    limit: 15,
    windowMs: 15 * 60 * 1000,
  });

  if (!rate.allowed) {
    return json(
      { error: "Too many code attempts. Please wait a bit and try again." },
      429,
      { "Retry-After": String(rate.retryAfterSeconds) },
    );
  }

  const payload = (await request.json().catch(() => null)) as {
    code?: unknown;
  } | null;
  const code =
    typeof payload?.code === "string"
      ? payload.code.trim().toUpperCase()
      : "";

  if (!codePattern.test(code)) {
    return json({ error: "Enter a valid crumb code." }, 400);
  }

  try {
    const { data, error } = await getSupabaseServerClient()
      .from("trips")
      .select("share_slug")
      .eq("share_code", code)
      .eq("privacy_mode", "private_link")
      .maybeSingle();

    if (error) {
      console.error("Failed to resolve crumb code", error.code);
      return json({ error: "Could not look up this code right now." }, 500);
    }

    if (!data?.share_slug) {
      return json({ error: "We couldn't find a trip with that code." }, 404);
    }

    return json({ shareSlug: data.share_slug });
  } catch (error) {
    console.error(
      "Unexpected error resolving crumb code",
      error instanceof Error ? error.name : "Error",
    );
    return json({ error: "Could not look up this code right now." }, 500);
  }
}
