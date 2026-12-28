import "server-only";
import { NextResponse } from "next/server";

import { checkRateLimit, getClientIp } from "@/lib/server/rate-limit";
import {
  getAuthenticatedUserId,
  isTripUnlockedForViewer,
  uuidPattern,
} from "@/lib/server/viewer-access";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

function createError(message: string, status = 400, extraHeaders?: HeadersInit) {
  return NextResponse.json(
    { error: message },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        ...extraHeaders,
      },
    },
  );
}

function createCountResponse(uniqueViewerCount: number) {
  return NextResponse.json(
    { uniqueViewerCount },
    { headers: { "Cache-Control": "no-store" } },
  );
}

async function getTripAndUser(request: Request, tripId: string) {
  const [tripResult, userId] = await Promise.all([
    getSupabaseServerClient()
      .from("trips")
      .select("id, owner_id, privacy_mode, viewer_passcode_hash")
      .eq("id", tripId)
      .maybeSingle(),
    getAuthenticatedUserId(request),
  ]);

  if (tripResult.error) {
    throw new Error(tripResult.error.message);
  }

  return { trip: tripResult.data, userId };
}

async function countTripViewers(tripId: string) {
  const [anonymousResult, userResult] = await Promise.all([
    getSupabaseServerClient()
      .from("trip_anonymous_views")
      .select("trip_id", { count: "exact", head: true })
      .eq("trip_id", tripId),
    getSupabaseServerClient()
      .from("trip_user_views")
      .select("trip_id", { count: "exact", head: true })
      .eq("trip_id", tripId),
  ]);

  if (anonymousResult.error || userResult.error) {
    throw new Error(
      anonymousResult.error?.message ??
        userResult.error?.message ??
        "Could not count trip viewers.",
    );
  }

  return (anonymousResult.count ?? 0) + (userResult.count ?? 0);
}

async function resolveAccessibleTrip(request: Request, tripId: string) {
  if (!uuidPattern.test(tripId)) {
    return null;
  }

  const { trip, userId } = await getTripAndUser(request, tripId);

  if (!trip || !isTripUnlockedForViewer(request, trip, userId)) {
    return null;
  }

  return { trip, userId };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ tripId: string }> },
) {
  try {
    const { tripId } = await params;
    const access = await resolveAccessibleTrip(request, tripId);

    if (!access) {
      return createError("Trip not found.", 404);
    }

    return createCountResponse(await countTripViewers(tripId));
  } catch (error) {
    console.error(
      "Could not load viewer count",
      error instanceof Error ? error.name : "Error",
    );
    return createError("Could not load this viewer count.", 500);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ tripId: string }> },
) {
  try {
    const { tripId } = await params;
    const rate = checkRateLimit(`viewers:${getClientIp(request)}:${tripId}`, {
      limit: 30,
      windowMs: 10 * 60 * 1000,
    });

    if (!rate.allowed) {
      return createError("Too many requests.", 429, {
        "Retry-After": String(rate.retryAfterSeconds),
      });
    }

    const access = await resolveAccessibleTrip(request, tripId);

    if (!access) {
      return createError("Trip not found.", 404);
    }

    if (access.trip.owner_id === access.userId) {
      return createCountResponse(await countTripViewers(tripId));
    }

    const payload = (await request.json().catch(() => null)) as
      | { visitorId?: unknown }
      | null;
    const visitorId =
      typeof payload?.visitorId === "string" ? payload.visitorId : "";

    if (!access.userId && !uuidPattern.test(visitorId)) {
      return createError("Could not identify this browser.");
    }

    const { error } = access.userId
      ? await getSupabaseServerClient().from("trip_user_views").insert({
          trip_id: tripId,
          user_id: access.userId,
        })
      : await getSupabaseServerClient().from("trip_anonymous_views").insert({
          trip_id: tripId,
          visitor_id: visitorId,
        });

    if (error && error.code !== "23505") {
      throw new Error(error.message);
    }

    return createCountResponse(await countTripViewers(tripId));
  } catch (error) {
    console.error(
      "Could not record trip view",
      error instanceof Error ? error.name : "Error",
    );
    return createError("Could not record this trip view.", 500);
  }
}
