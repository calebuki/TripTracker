import "server-only";
import { NextResponse } from "next/server";

import { checkRateLimit, getClientIp } from "@/lib/server/rate-limit";
import {
  createUnlockSetCookieHeader,
  verifyTripPasscode,
  type DbTripRow,
} from "@/lib/server/viewer-access";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

function json(body: unknown, status = 200, extraHeaders?: HeadersInit) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      ...extraHeaders,
    },
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ shareSlug: string }> },
) {
  const { shareSlug } = await params;
  const normalizedSlug = shareSlug.trim();

  if (!normalizedSlug || normalizedSlug.length > 160) {
    return json({ error: "Trip not found." }, 404);
  }

  const ip = getClientIp(request);
  const rate = checkRateLimit(`unlock:${ip}:${normalizedSlug}`, {
    limit: 10,
    windowMs: 15 * 60 * 1000,
  });

  if (!rate.allowed) {
    return json(
      { error: "Too many passcode attempts. Please wait a few minutes." },
      429,
      { "Retry-After": String(rate.retryAfterSeconds) },
    );
  }

  const payload = (await request.json().catch(() => null)) as {
    passcode?: unknown;
  } | null;
  const passcode = typeof payload?.passcode === "string" ? payload.passcode : "";

  if (!passcode.trim() || passcode.length > 256) {
    return json({ error: "That passcode doesn't match." }, 401);
  }

  try {
    const { data, error } = await getSupabaseServerClient()
      .from("trips")
      .select("id, share_slug, privacy_mode, viewer_passcode_hash")
      .eq("share_slug", normalizedSlug)
      .eq("privacy_mode", "private_link")
      .maybeSingle();

    if (error) {
      console.error("Failed to verify trip passcode", error.code);
      return json({ error: "Could not verify this passcode." }, 500);
    }

    const trip = data as Pick<
      DbTripRow,
      "id" | "share_slug" | "privacy_mode" | "viewer_passcode_hash"
    > | null;

    if (!trip) {
      return json({ error: "Trip not found." }, 404);
    }

    if (
      trip.viewer_passcode_hash &&
      !verifyTripPasscode(trip.share_slug, passcode, trip.viewer_passcode_hash)
    ) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return json({ error: "That passcode doesn't match." }, 401);
    }

    const setCookie = createUnlockSetCookieHeader(request, trip.id);
    return json({ unlocked: true }, 200, { "Set-Cookie": setCookie });
  } catch (error) {
    console.error(
      "Unexpected error verifying passcode",
      error instanceof Error ? error.name : "Error",
    );
    return json({ error: "Could not verify this passcode." }, 500);
  }
}
