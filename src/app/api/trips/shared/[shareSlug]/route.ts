import "server-only";
import { NextResponse } from "next/server";

import {
  getAuthenticatedUserId,
  isMomentPublishedForViewer,
  isTripUnlockedForViewer,
  mapDbMoment,
  mapDbTrip,
  type DbMomentRow,
  type DbTripRow,
} from "@/lib/server/viewer-access";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { sortMomentsChronologically } from "@/lib/time";

export const runtime = "nodejs";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ shareSlug: string }> },
) {
  try {
    const { shareSlug } = await params;
    const normalizedSlug = shareSlug.trim();

    if (!normalizedSlug || normalizedSlug.length > 160) {
      return json({ error: "Trip not found." }, 404);
    }

    const supabase = getSupabaseServerClient();
    const [tripResult, userId] = await Promise.all([
      supabase
        .from("trips")
        .select("*")
        .eq("share_slug", normalizedSlug)
        .maybeSingle(),
      getAuthenticatedUserId(request),
    ]);

    if (tripResult.error) {
      console.error("Failed to load shared trip", tripResult.error.code);
      return json({ error: "Could not load this trip." }, 500);
    }

    const trip = tripResult.data as DbTripRow | null;

    if (!trip) {
      return json({ error: "Trip not found." }, 404);
    }

    const isOwner = Boolean(userId && userId === trip.owner_id);

    if (!isOwner && trip.privacy_mode !== "private_link") {
      return json({ error: "Trip not found." }, 404);
    }

    const unlocked = isTripUnlockedForViewer(request, trip, userId);

    if (!unlocked) {
      // Return only minimal header details required to render the passcode prompt.
      // No moments, coordinates, shareCode, or viewerPasscodeHash leave the server.
      return json({
        locked: true,
        record: {
          locked: true,
          trip: {
            id: trip.id,
            ownerId: "",
            title: trip.title,
            description: null,
            startDate: trip.start_date,
            endDate: trip.end_date,
            timezone: trip.timezone,
            shareSlug: trip.share_slug,
            shareCode: "",
            viewerPasscodeHash: null,
            privacyMode: trip.privacy_mode,
            locationPrivacyMode: trip.location_privacy_mode,
            publishDelayHours: trip.publish_delay_hours,
            theme: trip.theme,
            coverLocationName: null,
            coverLatitude: null,
            coverLongitude: null,
            createdAt: trip.created_at,
            updatedAt: trip.updated_at,
          },
          moments: [],
        },
      });
    }

    const momentsQuery = supabase
      .from("moments")
      .select("*")
      .eq("trip_id", trip.id);

    if (!isOwner) {
      momentsQuery.eq("visibility", "visible");
    }

    const { data: momentRows, error: momentsError } = await momentsQuery;

    if (momentsError) {
      console.error("Failed to load shared trip moments", momentsError.code);
      return json({ error: "Could not load this trip." }, 500);
    }

    const visibleMoments = ((momentRows ?? []) as DbMomentRow[])
      .filter((moment) => isOwner || isMomentPublishedForViewer(moment, trip))
      .map(mapDbMoment);

    return json({
      locked: false,
      record: {
        locked: false,
        trip: mapDbTrip(trip, false),
        moments: sortMomentsChronologically(visibleMoments),
      },
    });
  } catch (error) {
    console.error(
      "Unexpected error loading shared trip",
      error instanceof Error ? error.name : "Error",
    );
    return json({ error: "Could not load this trip." }, 500);
  }
}
