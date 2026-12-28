import "server-only";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";

import { publicEnv } from "@/lib/env";
import { createR2Client, getR2Config } from "@/lib/r2-config.mjs";
import { getAuthenticatedUserId, uuidPattern } from "@/lib/server/viewer-access";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ momentId: string }> },
) {
  try {
    const { momentId } = await params;

    if (!uuidPattern.test(momentId)) {
      return json({ error: "Moment not found." }, 404);
    }

    const userId = await getAuthenticatedUserId(request);

    if (!userId) {
      return json({ error: "Please sign in to delete this moment." }, 401);
    }

    const supabase = getSupabaseServerClient();
    const { data: moment, error: readError } = await supabase
      .from("moments")
      .select("id, trip_id, image_storage_path")
      .eq("id", momentId)
      .maybeSingle();

    if (readError) {
      console.error("Failed to read moment for deletion", readError.code);
      return json({ error: "Could not delete this moment." }, 500);
    }

    if (!moment) {
      return json({ error: "Moment not found." }, 404);
    }

    const { data: trip, error: tripError } = await supabase
      .from("trips")
      .select("id, owner_id")
      .eq("id", moment.trip_id)
      .maybeSingle();

    if (tripError || !trip) {
      return json({ error: "Trip not found." }, 404);
    }

    if (trip.owner_id !== userId) {
      return json({ error: "You do not have permission to delete this moment." }, 403);
    }

    // Best-effort cleanup of the stored media file so deleted photos don't remain orphaned.
    if (moment.image_storage_path) {
      if (moment.image_storage_path.startsWith("r2:")) {
        const key = moment.image_storage_path.slice(3);
        if (key.startsWith(`${userId}/`)) {
          try {
            const config = getR2Config();
            await createR2Client(config).send(
              new DeleteObjectCommand({ Bucket: config.bucket, Key: key }),
            );
          } catch (r2Error) {
            console.error(
              "Could not delete R2 object for moment",
              r2Error instanceof Error ? r2Error.name : "R2Error",
            );
          }
        }
      } else if (moment.image_storage_path.startsWith(`${userId}/`)) {
        await supabase.storage
          .from(publicEnv.storageBucket)
          .remove([moment.image_storage_path])
          .catch(() => undefined);
      }
    }

    const { error: deleteError } = await supabase
      .from("moments")
      .delete()
      .eq("id", momentId);

    if (deleteError) {
      console.error("Failed to delete moment row", deleteError.code);
      return json({ error: "Could not delete this moment." }, 500);
    }

    await supabase
      .from("trips")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", moment.trip_id);

    return json({ deleted: true });
  } catch (error) {
    console.error(
      "Unexpected error deleting moment",
      error instanceof Error ? error.name : "Error",
    );
    return json({ error: "Could not delete this moment." }, 500);
  }
}
