import "server-only";

import { checkRateLimit, getClientIp } from "@/lib/server/rate-limit";
import { getAuthenticatedUserId } from "@/lib/server/viewer-access";

export const runtime = "nodejs";

const geocodeCache = new Map<string, { placeName: string | null; expiresAt: number }>();
const CACHE_TTL_MS = 60 * 60 * 1000;

function buildPlaceName(address: Record<string, string | undefined>) {
  const locality =
    address.city ??
    address.town ??
    address.village ??
    address.hamlet ??
    address.municipality ??
    address.county ??
    address.state;
  const country = address.country;

  if (locality && country) {
    return `${locality}, ${country}`;
  }

  return locality ?? country ?? null;
}

export async function GET(request: Request) {
  const userId = await getAuthenticatedUserId(request);

  if (!userId) {
    return Response.json(
      { error: "Please sign in to look up locations." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const rate = checkRateLimit(`geocode:${userId}:${getClientIp(request)}`, {
    limit: 30,
    windowMs: 60 * 1000,
  });

  if (!rate.allowed) {
    return Response.json(
      { error: "Too many location lookups. Please wait a moment." },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(rate.retryAfterSeconds),
        },
      },
    );
  }

  const { searchParams } = new URL(request.url);
  const latitude = Number(searchParams.get("latitude"));
  const longitude = Number(searchParams.get("longitude"));

  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return Response.json(
      { error: "Valid latitude and longitude are required." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const cacheKey = `${latitude.toFixed(4)},${longitude.toFixed(4)}`;
  const cached = geocodeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return Response.json(
      { placeName: cached.placeName },
      { headers: { "Cache-Control": "private, max-age=300" } },
    );
  }

  const search = new URLSearchParams({
    lat: latitude.toString(),
    lon: longitude.toString(),
    format: "jsonv2",
  });
  try {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/reverse?${search.toString()}`,
      {
        cache: "no-store",
        headers: {
          "User-Agent": "Crumbs/1.0 (trip setup)",
        },
      },
    );

    if (!response.ok) {
      return Response.json(
        { error: "Could not look up this location." },
        { status: 502 },
      );
    }

    const payload = (await response.json()) as {
      address?: Record<string, string | undefined>;
      display_name?: string;
    };
    const placeName = buildPlaceName(payload.address ?? {}) ?? payload.display_name ?? null;

    if (geocodeCache.size > 1000) {
      geocodeCache.clear();
    }
    geocodeCache.set(cacheKey, {
      placeName,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });

    return Response.json(
      { placeName },
      { headers: { "Cache-Control": "private, max-age=300" } },
    );
  } catch {
    return Response.json(
      { error: "Could not look up this location." },
      { status: 502 },
    );
  }
}
