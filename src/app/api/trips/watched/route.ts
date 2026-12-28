import "server-only";
import { NextResponse } from "next/server";

import {
  getAuthenticatedUserId,
  mapDbTrip,
  type DbTripRow,
} from "@/lib/server/viewer-access";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import type { Database } from "@/types/database";

export const runtime = "nodejs";

type WatchRow = Database["public"]["Tables"]["trip_watches"]["Row"];

function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function GET(request: Request) {
  try {
    const userId = await getAuthenticatedUserId(request);

    if (!userId) {
      return json({ error: "Please sign in to view watched trips." }, 401);
    }

    const supabase = getSupabaseServerClient();
    const { data: watchRows, error: watchError } = await supabase
      .from("trip_watches")
      .select("trip_id, user_id, created_at, last_viewed_at")
      .eq("user_id", userId)
      .order("last_viewed_at", { ascending: false });

    if (watchError) {
      console.error("Failed to list watched trips", watchError.code);
      return json({ error: "Could not load watched trips." }, 500);
    }

    const watches = (watchRows ?? []) as WatchRow[];

    if (watches.length === 0) {
      return json({ watchedTrips: [] });
    }

    const { data: tripRows, error: tripError } = await supabase
      .from("trips")
      .select("*")
      .in(
        "id",
        watches.map((watch) => watch.trip_id),
      );

    if (tripError) {
      console.error("Failed to fetch watched trip records", tripError.code);
      return json({ error: "Could not load watched trips." }, 500);
    }

    const tripsById = new Map<string, DbTripRow>(
      ((tripRows ?? []) as DbTripRow[])
        .filter(
          (trip) =>
            trip.owner_id === userId || trip.privacy_mode === "private_link",
        )
        .map((trip) => [trip.id, trip]),
    );

    const watchedTrips = watches
      .map((watch) => {
        const trip = tripsById.get(watch.trip_id);
        if (!trip) return null;
        return {
          trip: mapDbTrip(trip, false),
          watchedAt: watch.created_at,
          lastViewedAt: watch.last_viewed_at,
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

    return json({ watchedTrips });
  } catch (error) {
    console.error(
      "Unexpected error loading watched trips",
      error instanceof Error ? error.name : "Error",
    );
    return json({ error: "Could not load watched trips." }, 500);
  }
}
