import "server-only";
import { createHash, createHmac, scryptSync, timingSafeEqual } from "node:crypto";

import { getSupabaseServerClient } from "@/lib/supabase/server";
import type { Database } from "@/types/database";
import type { Moment, Trip } from "@/types/crumbs";

export type DbTripRow = Database["public"]["Tables"]["trips"]["Row"];
export type DbMomentRow = Database["public"]["Tables"]["moments"]["Row"];

const UNLOCK_COOKIE = "crumbs_trip_unlocks";
const UNLOCK_TTL_SECONDS = 60 * 60 * 24 * 14;
const MAX_UNLOCKED_TRIPS = 32;

export const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getCookieSecret() {
  const base =
    process.env.CRUMBS_SESSION_SECRET?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    "";

  if (!base) {
    throw new Error("Server signing secret is not configured.");
  }

  return createHash("sha256")
    .update(`crumbs-viewer-unlock-v1:${base}`)
    .digest();
}

function signPayload(payloadB64: string) {
  return createHmac("sha256", getCookieSecret())
    .update(payloadB64)
    .digest("base64url");
}

function constantTimeStringEqual(left: string, right: string) {
  const leftHash = createHash("sha256").update(left).digest();
  const rightHash = createHash("sha256").update(right).digest();
  return timingSafeEqual(leftHash, rightHash);
}

function isHttpsRequest(request: Request) {
  const forwarded = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();

  if (forwarded === "https" || forwarded === "http") {
    return forwarded === "https";
  }

  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return process.env.NODE_ENV === "production";
  }
}

export function getUnlockedTripIds(request: Request): Set<string> {
  const rawCookie = (request.headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${UNLOCK_COOKIE}=`))
    ?.slice(UNLOCK_COOKIE.length + 1);

  if (!rawCookie) {
    return new Set();
  }

  const parts = rawCookie.split(".");

  if (parts.length !== 2) {
    return new Set();
  }

  const [payloadB64, providedSig] = parts;

  if (!payloadB64 || !providedSig) {
    return new Set();
  }

  try {
    const expectedSig = signPayload(payloadB64);

    if (!constantTimeStringEqual(providedSig, expectedSig)) {
      return new Set();
    }

    const parsed = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8"),
    ) as { ids?: unknown; exp?: unknown };

    if (
      typeof parsed.exp !== "number" ||
      !Number.isFinite(parsed.exp) ||
      parsed.exp * 1000 <= Date.now() ||
      !Array.isArray(parsed.ids)
    ) {
      return new Set();
    }

    return new Set(
      parsed.ids.filter(
        (id): id is string => typeof id === "string" && uuidPattern.test(id),
      ),
    );
  } catch {
    return new Set();
  }
}

export function createUnlockSetCookieHeader(
  request: Request,
  tripId: string,
): string {
  const existing = [...getUnlockedTripIds(request)].filter((id) => id !== tripId);
  const ids = [tripId, ...existing].slice(0, MAX_UNLOCKED_TRIPS);
  const exp = Math.floor(Date.now() / 1000) + UNLOCK_TTL_SECONDS;
  const payloadB64 = Buffer.from(JSON.stringify({ ids, exp }), "utf8").toString(
    "base64url",
  );
  const signature = signPayload(payloadB64);
  const secure = isHttpsRequest(request) ? "; Secure" : "";

  return `${UNLOCK_COOKIE}=${payloadB64}.${signature}; Path=/; Max-Age=${UNLOCK_TTL_SECONDS}; HttpOnly; SameSite=Lax${secure}`;
}

export function verifyTripPasscode(
  shareSlug: string,
  passcode: string,
  storedHash: string,
): boolean {
  const normalized = passcode.trim();

  if (!normalized || !storedHash) {
    return false;
  }

  // Support scrypt$salt$hex hashes as well as legacy SHA-256(shareSlug:passcode) hashes.
  if (storedHash.startsWith("scrypt$")) {
    const parts = storedHash.split("$");
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    if (!salt || !expectedHex) return false;
    const derivedHex = scryptSync(normalized, salt, 32).toString("hex");
    return constantTimeStringEqual(derivedHex, expectedHex);
  }

  const legacyHex = createHash("sha256")
    .update(`${shareSlug}:${normalized}`)
    .digest("hex");

  return constantTimeStringEqual(legacyHex, storedHash);
}

export async function getAuthenticatedUserId(request: Request) {
  const authorization = request.headers.get("authorization");
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];

  if (!token) {
    return null;
  }

  const { data, error } = await getSupabaseServerClient().auth.getUser(token);
  return error || !data.user ? null : data.user.id;
}

export function isTripUnlockedForViewer(
  request: Request,
  trip: Pick<DbTripRow, "id" | "owner_id" | "privacy_mode" | "viewer_passcode_hash">,
  authenticatedUserId: string | null,
) {
  if (authenticatedUserId && authenticatedUserId === trip.owner_id) {
    return true;
  }

  if (trip.privacy_mode !== "private_link") {
    return false;
  }

  if (!trip.viewer_passcode_hash) {
    return true;
  }

  return getUnlockedTripIds(request).has(trip.id);
}

export function isMomentPublishedForViewer(
  moment: Pick<DbMomentRow, "visibility" | "posted_at">,
  trip: Pick<DbTripRow, "location_privacy_mode" | "publish_delay_hours">,
) {
  if (moment.visibility !== "visible") {
    return false;
  }

  if (trip.location_privacy_mode !== "delayed") {
    return true;
  }

  const postedMs = Date.parse(moment.posted_at);
  if (!Number.isFinite(postedMs)) {
    return false;
  }

  const cutoffMs = Date.now() - Math.max(0, trip.publish_delay_hours) * 3_600_000;
  return postedMs <= cutoffMs;
}

export function mapDbTrip(row: DbTripRow, includePasscodeHash = false): Trip {
  return {
    id: row.id,
    ownerId: row.owner_id,
    title: row.title,
    description: row.description,
    startDate: row.start_date,
    endDate: row.end_date,
    timezone: row.timezone,
    shareSlug: row.share_slug,
    shareCode: row.share_code,
    viewerPasscodeHash: includePasscodeHash ? row.viewer_passcode_hash : null,
    privacyMode: row.privacy_mode,
    locationPrivacyMode: row.location_privacy_mode,
    publishDelayHours: row.publish_delay_hours,
    theme: row.theme,
    coverLocationName: row.cover_location_name,
    coverLatitude: row.cover_latitude,
    coverLongitude: row.cover_longitude,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapDbMoment(row: DbMomentRow): Moment {
  return {
    id: row.id,
    tripId: row.trip_id,
    authorId: row.author_id,
    type: row.type,
    caption: row.caption,
    thoughtText: row.thought_text,
    imageUrl: row.image_url,
    imageStoragePath: row.image_storage_path,
    latitude: row.latitude,
    longitude: row.longitude,
    placeName: row.place_name,
    locationSource: row.location_source,
    accuracyMeters: row.accuracy_meters,
    takenAt: row.taken_at,
    postedAt: row.posted_at,
    timezone: row.timezone,
    visibility: row.visibility,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
