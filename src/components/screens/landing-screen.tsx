"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { AccountDashboardScreen } from "@/components/screens/account-dashboard-screen";
import { LoadingShell } from "@/components/loading-shell";
import { RouteDiagram } from "@/components/route-diagram";
import { TripCodeEntry } from "@/components/trip-code-entry";
import { CrumbsBrand } from "@/components/crumbs-brand";
import { SiteFooter } from "@/components/site-footer";
import { Button } from "@/components/ui/button";
import { useCrumbsAuth } from "@/hooks/use-crumbs-auth";
import { useDevPreview } from "@/hooks/use-dev-preview";
import { getDemoTripRecord } from "@/lib/demo-data";
import { TimeOfDayLegend } from "@/components/time-of-day-legend";
import { buildRouteDiagram } from "@/lib/route-diagram";

export function LandingScreen() {
  const { user, loading, isDemoMode } = useCrumbsAuth();
  const previewWelcome = useDevPreview("welcome");

  if (previewWelcome) {
    return <WelcomeScreen />;
  }

  if (loading && !isDemoMode) {
    return <LoadingShell label="Opening your Crumbs…" />;
  }

  if (user || isDemoMode) {
    if (!user) {
      return null;
    }

    return <AccountDashboardScreen isDemoMode={isDemoMode} user={user} />;
  }

  return <WelcomeScreen />;
}

export function WelcomeScreen() {
  const sample = useMemo(() => getDemoTripRecord(), []);
  const layout = useMemo(
    () =>
      buildRouteDiagram(sample.moments, sample.trip.timezone, {
        width: 560,
        height: 470,
        padding: 52,
        minGap: 30,
        startDate: sample.trip.startDate,
      }),
    [sample],
  );
  // Phones get their own sheet so station names stay legible at small sizes.
  const narrowLayout = useMemo(
    () =>
      buildRouteDiagram(sample.moments, sample.trip.timezone, {
        width: 360,
        height: 330,
        padding: 28,
        minGap: 24,
        startDate: sample.trip.startDate,
      }),
    [sample],
  );
  const [activeStationId, setActiveStationId] = useState<string | null>(null);
  const activeStation =
    layout.stations.find((station) => station.id === activeStationId) ??
    layout.stations[layout.stations.length - 1];

  return (
    <main className="flex min-h-dvh flex-col">
      <div className="flex flex-1 flex-col px-4 pt-6 pb-6 sm:px-8 sm:pt-8 sm:pb-8">
        <nav
          aria-label="Main navigation"
          className="mx-auto grid w-full max-w-6xl grid-cols-[1fr_auto_1fr] items-center gap-3"
        >
          <div aria-hidden />
          <Link
            aria-label="Crumbs home"
            className="justify-self-center"
            href="/"
          >
            <CrumbsBrand className="h-10 sm:h-24 md:h-28 lg:h-32" />
          </Link>
          <div className="justify-self-end">
            <Button asChild size="sm" variant="outline">
              <Link href="/auth">Sign in</Link>
            </Button>
          </div>
        </nav>

        <div className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-12 pt-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-16 lg:pt-0">
          <section aria-labelledby="landing-title" className="max-w-xl">
            <h1
              className="font-display text-[clamp(3.25rem,8.5vw,6rem)] leading-[0.92] text-balance"
              id="landing-title"
            >
              Got a crumb code?
            </h1>
            <div className="mt-9">
              <TripCodeEntry autoFocus hideLabel />
            </div>
            <p className="mt-10 text-[15px] font-semibold text-[var(--ink-soft)]">
              Traveling yourself?{" "}
              <Link
                className="text-[var(--ink)] underline decoration-[var(--route-tomato)] decoration-[3px] underline-offset-4 transition-colors hover:decoration-[var(--ink)]"
                href="/auth"
              >
                Sign in to post your trip
              </Link>
            </p>
          </section>

          <figure className="min-w-0">
            <RouteDiagram
              activeStationId={activeStation?.id}
              className="hidden sm:block"
              label={`Sample trip through ${sample.trip.coverLocationName ?? "Paris"}`}
              labelSize={15.5}
              layout={layout}
              onStationSelect={setActiveStationId}
              showLabels
              stationRadius={8.5}
              strokeWidth={10}
              train
            />
            <RouteDiagram
              activeStationId={activeStation?.id}
              className="sm:hidden"
              label={`Sample trip through ${sample.trip.coverLocationName ?? "Paris"}`}
              labelSize={12.5}
              layout={narrowLayout}
              onStationSelect={setActiveStationId}
              showLabels
              stationRadius={6.5}
              strokeWidth={7.5}
              train
            />
            <figcaption className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 sm:max-w-xs">
                {activeStation ? (
                  <div className="crumbs-station-note" key={activeStation.id}>
                    <p className="text-sm font-bold text-[var(--ink-soft)]">
                      Day {activeStation.dayIndex + 1} · {activeStation.timeLabel} ·{" "}
                      {activeStation.label}
                    </p>
                    <p className="mt-1 text-lg font-semibold leading-snug">
                      {activeStation.caption}
                    </p>
                  </div>
                ) : null}
              </div>
              <div className="w-60 shrink-0">
                <TimeOfDayLegend />
              </div>
            </figcaption>
          </figure>
        </div>
      </div>

      <SiteFooter />
    </main>
  );
}
