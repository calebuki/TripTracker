"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Lock } from "lucide-react";

import { CenteredPage } from "@/components/centered-page";
import { LoadingShell } from "@/components/loading-shell";
import { TripExperience } from "@/components/trip-experience";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCrumbsAuth } from "@/hooks/use-crumbs-auth";
import { useTripRecord } from "@/hooks/use-trip-record";
import { useTripViewerCount } from "@/hooks/use-trip-viewer-count";
import { hashPasscode } from "@/lib/crypto";
import { getTripRepository } from "@/lib/repositories";

interface ViewerTripScreenProps {
  shareSlug: string;
}

export function ViewerTripScreen({ shareSlug }: ViewerTripScreenProps) {
  const { record, loading, error, refresh, isDemoMode } = useTripRecord({
    role: "viewer",
    shareSlug,
  });
  const [passcode, setPasscode] = useState("");
  const [verifiedOverride, setVerifiedOverride] = useState(false);
  const [passcodeError, setPasscodeError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const { user, loading: authLoading } = useCrumbsAuth();
  const demoStoredVerification =
    isDemoMode &&
    typeof window !== "undefined" &&
    record?.trip.viewerPasscodeHash
      ? window.sessionStorage.getItem(
          `crumbs-passcode:${record.trip.shareSlug}`,
        ) === record.trip.viewerPasscodeHash
      : false;
  const requiresPasscode = Boolean(
    record &&
      (record.locked ||
        (isDemoMode &&
          record.trip.viewerPasscodeHash &&
          !demoStoredVerification &&
          !verifiedOverride)),
  );
  const verified = Boolean(record && !requiresPasscode);
  const watchedTripId = record?.trip.id;
  const watchedTripOwnerId = record?.trip.ownerId;
  const currentUserId = user?.id;
  const uniqueViewerCount = useTripViewerCount({
    tripId: watchedTripId ?? null,
    enabled: verified && !authLoading,
    recordView: watchedTripOwnerId !== currentUserId,
  });

  useEffect(() => {
    if (
      authLoading ||
      !currentUserId ||
      !watchedTripId ||
      !verified ||
      watchedTripOwnerId === currentUserId
    ) {
      return;
    }

    void getTripRepository().watchTrip(watchedTripId).catch(() => {
      // Viewing a shared trip remains available even if saving the watchlist fails.
    });
  }, [authLoading, currentUserId, verified, watchedTripId, watchedTripOwnerId]);

  if (loading) {
    return <LoadingShell label="Opening the shared trip…" />;
  }

  if (!record) {
    return (
      <CenteredPage>
        <h1 className="font-display text-5xl">Trip not found</h1>
        <p className="mt-3 text-lg font-medium text-[var(--ink-soft)]">
          {error ?? "The link may have changed, or the trip was removed."}
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button onClick={() => void refresh()} type="button">
            Try again
          </Button>
          <Button asChild variant="outline">
            <Link href="/">Enter a different code</Link>
          </Button>
        </div>
      </CenteredPage>
    );
  }

  if (requiresPasscode) {
    const trip = record.trip;

    return (
      <CenteredPage>
        <p className="flex items-center gap-2 text-[15px] font-bold text-[var(--ink-soft)]">
          <Lock aria-hidden className="h-4 w-4" />
          Passcode required
        </p>
        <h1 className="mt-3 font-display text-5xl">{trip.title}</h1>
        <form
          className="mt-8 space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            setUnlocking(true);
            setPasscodeError(null);

            try {
              const unlocked = await getTripRepository().unlockSharedTrip(
                trip.shareSlug,
                passcode,
              );

              if (!unlocked) {
                setPasscodeError(
                  "That passcode doesn't match. Check it with the traveler.",
                );
                return;
              }

              if (isDemoMode && trip.viewerPasscodeHash) {
                const hashed = await hashPasscode(trip.shareSlug, passcode);
                window.sessionStorage.setItem(
                  `crumbs-passcode:${trip.shareSlug}`,
                  hashed ?? "",
                );
                setVerifiedOverride(true);
                return;
              }

              await refresh();
            } catch (unlockError) {
              setPasscodeError(
                unlockError instanceof Error
                  ? unlockError.message
                  : "Could not verify that passcode right now.",
              );
            } finally {
              setUnlocking(false);
            }
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="viewer-passcode">Passcode from the traveler</Label>
            <Input
              aria-describedby={passcodeError ? "viewer-passcode-error" : undefined}
              aria-invalid={Boolean(passcodeError)}
              autoComplete="off"
              id="viewer-passcode"
              onChange={(event) => {
                setPasscode(event.target.value);
                setPasscodeError(null);
              }}
              type="password"
              value={passcode}
            />
            {passcodeError ? (
              <p
                className="text-sm font-semibold text-[var(--danger)]"
                id="viewer-passcode-error"
                role="alert"
              >
                {passcodeError}
              </p>
            ) : null}
          </div>
          <Button className="w-full" disabled={unlocking} size="lg" type="submit">
            {unlocking ? "Checking…" : "Open trip"}
          </Button>
        </form>
      </CenteredPage>
    );
  }

  return (
    <TripExperience
      record={record}
      role="viewer"
      isDemoMode={isDemoMode}
      onRefresh={refresh}
      uniqueViewerCount={uniqueViewerCount}
    />
  );
}
