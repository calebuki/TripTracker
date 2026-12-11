"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";

import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion";
import type { RouteDiagramLayout, RouteSegment } from "@/lib/route-diagram";
import { cn } from "@/lib/utils";

interface LabelPlacement {
  x: number;
  y: number;
  anchor: "start" | "end" | "middle";
  preferencePenalty: number;
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function overlaps(a: Box, b: Box) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

// Small clearance boxes along every drawn curve, inflated past the dark ink casing
// so labels keep generous breathing room from the line.
function lineBoxes(segments: RouteSegment[], strokeWidth: number, casingExtra: number) {
  const half = (strokeWidth + casingExtra) / 2 + 5;
  const stepSize = Math.max(4, half * 0.55);
  const boxes: Box[] = [];

  for (const segment of segments) {
    for (let index = 1; index < segment.points.length; index += 1) {
      const from = segment.points[index - 1];
      const to = segment.points[index];
      const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / stepSize));

      for (let step = 0; step <= steps; step += 1) {
        const x = from.x + ((to.x - from.x) * step) / steps;
        const y = from.y + ((to.y - from.y) * step) / steps;
        boxes.push({ left: x - half, right: x + half, top: y - half, bottom: y + half });
      }
    }
  }

  return boxes;
}

// Tries sides, centered top/bottom, and edge-aligned top/bottom corners, keeping
// the cleanest spot that clears the route casing, all stations, and earlier labels.
function placeLabels(
  layout: RouteDiagramLayout,
  stationRadius: number,
  strokeWidth: number,
  casingExtra: number,
  labelSize: number,
) {
  const { stations, width, height } = layout;
  const placed = new Map<string, LabelPlacement>();
  const stationPad = stationRadius + strokeWidth * 0.45 + 6;
  const stationBoxes: Box[] = stations.map((station) => ({
    left: station.x - stationPad,
    right: station.x + stationPad,
    top: station.y - stationPad,
    bottom: station.y + stationPad,
  }));
  const routeBoxes = lineBoxes(layout.segments, strokeWidth, casingExtra);
  const labelBoxes: Box[] = [];

  for (const station of stations) {
    if (!station.label) {
      continue;
    }

    const textWidth = station.label.length * labelSize * 0.64 + 6;
    const gap = stationRadius + strokeWidth * 0.35 + 11;
    const verticalGap = gap + 3;
    const sideways = (anchor: "start" | "end", penalty = 0): LabelPlacement => ({
      anchor,
      x: station.x + (anchor === "start" ? gap : -gap),
      y: station.y + labelSize * 0.34,
      preferencePenalty: penalty,
    });
    const preferRight = station.x + gap + textWidth <= width;
    const edgeAlignOffset = stationRadius * 0.75;
    const candidates: LabelPlacement[] = [
      sideways(preferRight ? "start" : "end", 0),
      sideways(preferRight ? "end" : "start", 1),
      {
        anchor: "middle",
        x: station.x,
        y: station.y - verticalGap,
        preferencePenalty: 2,
      },
      {
        anchor: "middle",
        x: station.x,
        y: station.y + verticalGap + labelSize * 0.74,
        preferencePenalty: 2,
      },
      {
        anchor: "end",
        x: station.x + edgeAlignOffset,
        y: station.y - verticalGap,
        preferencePenalty: 3,
      },
      {
        anchor: "start",
        x: station.x - edgeAlignOffset,
        y: station.y - verticalGap,
        preferencePenalty: 3,
      },
      {
        anchor: "end",
        x: station.x + edgeAlignOffset,
        y: station.y + verticalGap + labelSize * 0.74,
        preferencePenalty: 4,
      },
      {
        anchor: "start",
        x: station.x - edgeAlignOffset,
        y: station.y + verticalGap + labelSize * 0.74,
        preferencePenalty: 4,
      },
    ];
    const boxFor = (placement: LabelPlacement, padX = 0, padY = 0): Box => {
      const left =
        placement.anchor === "start"
          ? placement.x
          : placement.anchor === "end"
            ? placement.x - textWidth
            : placement.x - textWidth / 2;
      return {
        left: left - padX,
        right: left + textWidth + padX,
        top: placement.y - labelSize * 0.85 - padY,
        bottom: placement.y + labelSize * 0.28 + padY,
      };
    };
    const ownStation = stations.indexOf(station);
    const ownClearance = stationRadius + strokeWidth * 0.6;
    const count = (boxes: Box[], box: Box, skip = -1) =>
      boxes.filter((other, index) => index !== skip && overlaps(box, other)).length;
    const countRouteHits = (box: Box) =>
      routeBoxes.filter((other) => {
        const cx = (other.left + other.right) / 2;
        const cy = (other.top + other.bottom) / 2;
        // Ignore the route stubs right inside the station's own dot so open
        // sides between diverging diagonals remain selectable.
        if (Math.hypot(cx - station.x, cy - station.y) < ownClearance) {
          return false;
        }
        return overlaps(box, other);
      }).length;
    const cost = (placement: LabelPlacement) => {
      const textBox = boxFor(placement);
      const labelSpacingBox = boxFor(placement, 10, 4);
      const sideOverhang =
        Math.max(0, -textBox.left) + Math.max(0, textBox.right - width);
      const verticalOverhang =
        Math.max(0, -textBox.top) + Math.max(0, textBox.bottom - height);
      return (
        placement.preferencePenalty +
        (sideOverhang > 14 ? 1000 : sideOverhang > 0 ? 8 + sideOverhang * 0.6 : 0) +
        (verticalOverhang > 10 ? 500 : verticalOverhang > 0 ? 6 + verticalOverhang : 0) +
        count(labelBoxes, labelSpacingBox) * 1500 +
        count(stationBoxes, textBox, ownStation) * 200 +
        // Labels never sit on the route when open sky is available.
        countRouteHits(textBox) * 90
      );
    };
    const choice = candidates.reduce((best, candidate) =>
      cost(candidate) < cost(best) ? candidate : best,
    );

    placed.set(station.id, choice);
    labelBoxes.push(boxFor(choice, 10, 4));
  }

  return placed;
}

interface DrawTimeline {
  segmentTimings: { delayMs: number; durationMs: number }[];
  stationDelays: number[];
  totalDrawMs: number;
}

/**
 * Computes length-weighted draw timings with natural breaths at day boundaries
 * so the route draws with narrative cadence rather than a rigid metronome.
 */
function buildDrawTimeline(layout: RouteDiagramLayout): DrawTimeline {
  const segmentTimings: { delayMs: number; durationMs: number }[] = [];
  const stationDelays: number[] = layout.stations.length > 0 ? [40] : [];
  let cursorMs = 90;

  for (let index = 0; index < layout.segments.length; index += 1) {
    const segment = layout.segments[index];
    const durationMs = Math.round(
      Math.min(580, Math.max(240, 150 + segment.length * 1.45)),
    );
    const pauseBeforeMs = index === 0 ? 0 : segment.crossesDay ? 120 : 45;
    const delayMs = cursorMs + pauseBeforeMs;

    segmentTimings.push({ delayMs, durationMs });
    // Overlap the station bloom with the final 35ms of the arriving stroke.
    stationDelays.push(delayMs + Math.max(120, durationMs - 35));
    cursorMs = delayMs + durationMs;
  }

  return {
    segmentTimings,
    stationDelays,
    totalDrawMs: cursorMs + 220,
  };
}

interface TrainSchedule {
  durationSec: number;
  keyTimes: string;
  keyPoints: string;
  keySplines: string;
  opacityValues: string;
  haloOpacityValues: string;
  haloScaleValues: string;
  haloKeySplines: string;
}

/**
 * Builds a station-to-station transit motion schedule: the marker accelerates
 * smoothly out of each stop, glides through curves proportional to leg length,
 * brakes gently to a brief dwell at the next stop, and fades cleanly at the
 * terminus before departing again from the origin.
 */
function buildTrainSchedule(layout: RouteDiagramLayout): TrainSchedule | null {
  if (layout.segments.length === 0 || layout.stations.length < 2) {
    return null;
  }

  const easeInOut = "0.77 0 0.175 1";
  const easeOut = "0.23 1 0.32 1";
  const linear = "0 0 1 1";

  interface Frame {
    dt: number;
    point: number;
    opacity: number;
    haloOpacity: number;
    haloScale: number;
    spline: string;
    haloSpline: string;
  }

  const frames: Frame[] = [
    // Start invisible at origin, then fade in calmly.
    {
      dt: 0,
      point: 0,
      opacity: 0,
      haloOpacity: 0,
      haloScale: 1,
      spline: linear,
      haloSpline: linear,
    },
    {
      dt: 0.36,
      point: 0,
      opacity: 1,
      haloOpacity: 0,
      haloScale: 1,
      spline: easeOut,
      haloSpline: linear,
    },
    {
      dt: 0.22,
      point: 0,
      opacity: 1,
      haloOpacity: 0,
      haloScale: 1,
      spline: linear,
      haloSpline: linear,
    },
  ];

  for (let index = 0; index < layout.segments.length; index += 1) {
    const segment = layout.segments[index];
    const arrivalStation = layout.stations[index + 1];
    const isLast = index === layout.segments.length - 1;
    const travelSec = Math.min(
      1.75,
      Math.max(0.72, 0.46 + segment.length * 0.0044 + (segment.crossesDay ? 0.16 : 0)),
    );
    const dwellSec = isLast ? 0.85 : arrivalStation?.isDayStart ? 0.58 : 0.42;

    // Glide from previous station to this station with strong ease-in-out physics.
    frames.push({
      dt: travelSec,
      point: segment.endProgress,
      opacity: 1,
      haloOpacity: 0,
      haloScale: 1,
      spline: easeInOut,
      haloSpline: linear,
    });

    // Trigger arrival ripple right as the train settles into the station.
    frames.push({
      dt: 0.03,
      point: segment.endProgress,
      opacity: 1,
      haloOpacity: 0.45,
      haloScale: 1.05,
      spline: linear,
      haloSpline: linear,
    });

    // Dwell at the station while the arrival halo blooms outward and fades out.
    frames.push({
      dt: Math.max(0.28, dwellSec - 0.06),
      point: segment.endProgress,
      opacity: 1,
      haloOpacity: 0,
      haloScale: 2.15,
      spline: linear,
      haloSpline: easeOut,
    });

    // Reset halo radius invisibly before departing for the next station.
    frames.push({
      dt: 0.03,
      point: segment.endProgress,
      opacity: 1,
      haloOpacity: 0,
      haloScale: 1,
      spline: linear,
      haloSpline: linear,
    });
  }

  // Fade out gently at the final stop, then reset invisibly back to the start.
  frames.push({
    dt: 0.4,
    point: 1,
    opacity: 0,
    haloOpacity: 0,
    haloScale: 1,
    spline: easeOut,
    haloSpline: linear,
  });
  frames.push({
    dt: 0.08,
    point: 0,
    opacity: 0,
    haloOpacity: 0,
    haloScale: 1,
    spline: linear,
    haloSpline: linear,
  });
  frames.push({
    dt: 0.36,
    point: 0,
    opacity: 0,
    haloOpacity: 0,
    haloScale: 1,
    spline: linear,
    haloSpline: linear,
  });

  const totalSec = frames.reduce((sum, frame) => sum + frame.dt, 0);
  let elapsed = 0;
  const times = frames.map((frame, index) => {
    elapsed += frame.dt;
    if (index === 0) {
      return 0;
    }
    if (index === frames.length - 1) {
      return 1;
    }
    return Number((elapsed / totalSec).toFixed(4));
  });

  // Guarantee strictly increasing keyTimes required by SMIL spline interpolation.
  for (let index = 1; index < times.length - 1; index += 1) {
    if (times[index] <= times[index - 1]) {
      times[index] = Number((times[index - 1] + 0.0005).toFixed(4));
    }
  }

  return {
    durationSec: Number(totalSec.toFixed(2)),
    keyTimes: times.join(";"),
    keyPoints: frames.map((frame) => Number(frame.point.toFixed(4))).join(";"),
    keySplines: frames
      .slice(1)
      .map((frame) => frame.spline)
      .join(";"),
    opacityValues: frames.map((frame) => frame.opacity).join(";"),
    haloOpacityValues: frames.map((frame) => frame.haloOpacity).join(";"),
    haloScaleValues: frames.map((frame) => frame.haloScale).join(";"),
    haloKeySplines: frames
      .slice(1)
      .map((frame) => frame.haloSpline)
      .join(";"),
  };
}

interface RouteDiagramProps {
  layout: RouteDiagramLayout;
  label: string;
  animate?: boolean;
  train?: boolean;
  showLabels?: boolean;
  strokeWidth?: number;
  stationRadius?: number;
  labelSize?: number;
  activeStationId?: string | null;
  onStationSelect?: (stationId: string) => void;
  className?: string;
}

export function RouteDiagram({
  layout,
  label,
  animate = true,
  train = false,
  showLabels = false,
  strokeWidth = 10,
  stationRadius = 8.5,
  labelSize = 15,
  activeStationId = null,
  onStationSelect,
  className,
}: RouteDiagramProps) {
  const pathId = `route-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const reducedMotion = usePrefersReducedMotion();
  const drawsIn = animate && !reducedMotion;
  const casingExtra = Math.max(2.5, Math.round(strokeWidth * 0.3 * 2) / 2);
  const timeline = useMemo(() => buildDrawTimeline(layout), [layout]);
  const trainSchedule = useMemo(() => buildTrainSchedule(layout), [layout]);
  const [trainReady, setTrainReady] = useState(false);
  const [inView, setInView] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const motionRef = useRef<SVGAnimateMotionElement>(null);
  const opacityAnimRef = useRef<SVGAnimateElement>(null);
  const haloOpacityAnimRef = useRef<SVGAnimateElement>(null);
  const haloRadiusAnimRef = useRef<SVGAnimateElement>(null);
  const showTrain =
    train &&
    trainReady &&
    !reducedMotion &&
    layout.path !== "" &&
    trainSchedule !== null;
  const labels = useMemo(
    () =>
      showLabels
        ? placeLabels(layout, stationRadius, strokeWidth, casingExtra, labelSize)
        : new Map<string, LabelPlacement>(),
    [casingExtra, labelSize, layout, showLabels, stationRadius, strokeWidth],
  );

  // The line draws when it scrolls into view, not while it is still offscreen.
  useEffect(() => {
    const svg = svgRef.current;

    if (!svg) {
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setInView(true);
          observer.disconnect();
        }
      },
      { threshold: 0.35 },
    );
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!train || reducedMotion || !inView) {
      return;
    }

    const timeout = window.setTimeout(
      () => setTrainReady(true),
      drawsIn ? timeline.totalDrawMs : 0,
    );
    return () => window.clearTimeout(timeout);
  }, [drawsIn, inView, reducedMotion, timeline.totalDrawMs, train]);

  // SMIL clocks start with the document, so start all synced train channels together.
  useLayoutEffect(() => {
    if (showTrain) {
      motionRef.current?.beginElement();
      opacityAnimRef.current?.beginElement();
      haloOpacityAnimRef.current?.beginElement();
      haloRadiusAnimRef.current?.beginElement();
    }
  }, [showTrain]);

  function handleKeyDown(event: KeyboardEvent<SVGGElement>, stationId: string) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onStationSelect?.(stationId);
    }
  }

  const ringStrokeWidth = Math.max(3, strokeWidth * 0.42);
  const trainDotRadius = Math.max(4, strokeWidth * 0.46);
  const haloRadiusValues = trainSchedule
    ? trainSchedule.haloScaleValues
        .split(";")
        .map((scale) => Number((trainDotRadius * Number(scale)).toFixed(2)))
        .join(";")
    : "";

  return (
    <svg
      aria-label={label}
      className={cn("route-diagram", className)}
      data-animate={drawsIn ? (inView ? "true" : "waiting") : "false"}
      ref={svgRef}
      role={onStationSelect ? "group" : "img"}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
    >
      <defs>
        {layout.segments.map((segment) => {
          const samePoint =
            segment.from.x === segment.to.x && segment.from.y === segment.to.y;
          return (
            // Runs from one station to the next, so the colour follows the time
            // that passed between them.
            <linearGradient
              gradientUnits="userSpaceOnUse"
              id={`${pathId}-${segment.index}`}
              key={segment.index}
              x1={segment.from.x}
              x2={samePoint ? segment.to.x + 1 : segment.to.x}
              y1={segment.from.y}
              y2={segment.to.y}
            >
              {segment.stops.map((stop) => (
                <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
              ))}
            </linearGradient>
          );
        })}
      </defs>
      {layout.path ? <path d={layout.path} fill="none" id={pathId} /> : null}

      {/* Layer 1: Ink casings behind every stretch so joints and curves never show black seams. */}
      <g className="route-diagram-casings">
        {layout.segments.map((segment) => {
          const segmentTiming = timeline.segmentTimings[segment.index];
          const timing = {
            "--delay": `${segmentTiming?.delayMs ?? 0}ms`,
            "--draw": `${segmentTiming?.durationMs ?? 360}ms`,
          } as CSSProperties;

          return (
            <path
              className="route-diagram-path"
              d={segment.d}
              key={`casing-${segment.index}`}
              pathLength={1}
              stroke="var(--ink)"
              strokeWidth={strokeWidth + casingExtra}
              style={timing}
            />
          );
        })}
      </g>

      {/* Layer 2: Continuous time-of-day route fills cleanly layered on top. */}
      <g className="route-diagram-fills">
        {layout.segments.map((segment) => {
          const segmentTiming = timeline.segmentTimings[segment.index];
          const timing = {
            "--delay": `${segmentTiming?.delayMs ?? 0}ms`,
            "--draw": `${segmentTiming?.durationMs ?? 360}ms`,
          } as CSSProperties;

          return (
            <path
              className="route-diagram-path"
              d={segment.d}
              key={`fill-${segment.index}`}
              pathLength={1}
              stroke={`url(#${pathId}-${segment.index})`}
              strokeWidth={strokeWidth}
              style={timing}
            />
          );
        })}
      </g>

      {/* Layer 3: Interactive stations and labels. */}
      {layout.stations.map((station) => {
        const stationDelayMs = timeline.stationDelays[station.order] ?? 0;
        const stationDelay = { "--delay": `${stationDelayMs}ms` } as CSSProperties;
        const labelDelay = { "--delay": `${stationDelayMs + 50}ms` } as CSSProperties;
        const placement = labels.get(station.id);
        const isActive = activeStationId
          ? activeStationId === station.id
          : station.isLast;
        const radius = station.isDayStart ? stationRadius * 1.08 : stationRadius;
        const inkOuterRadius = radius + ringStrokeWidth * 0.5 + 1.35;

        const marker = (
          <>
            {drawsIn ? (
              <circle
                aria-hidden
                className="route-diagram-ripple"
                cx={station.x}
                cy={station.y}
                fill="none"
                r={inkOuterRadius}
                stroke={station.color}
                strokeWidth={2}
                style={stationDelay}
              />
            ) : null}
            <g className="route-diagram-station" style={stationDelay}>
              <circle
                cx={station.x}
                cy={station.y}
                fill="var(--ink)"
                r={inkOuterRadius}
              />
              <circle
                className="route-diagram-station-core"
                cx={station.x}
                cy={station.y}
                fill={isActive ? "var(--ink)" : "var(--surface)"}
                r={radius}
                stroke={station.color}
                strokeWidth={ringStrokeWidth}
              />
            </g>
            {placement && station.label ? (
              <text
                className="route-diagram-label"
                fontSize={labelSize}
                style={labelDelay}
                textAnchor={placement.anchor}
                x={placement.x}
                y={placement.y}
              >
                {station.label}
              </text>
            ) : null}
          </>
        );

        if (!onStationSelect) {
          return <g key={station.id}>{marker}</g>;
        }

        return (
          <g
            aria-label={station.label ?? "Unnamed stop"}
            aria-pressed={isActive}
            className="route-diagram-hit"
            data-active={isActive}
            key={station.id}
            onClick={() => onStationSelect(station.id)}
            onFocus={() => onStationSelect(station.id)}
            onKeyDown={(event) => handleKeyDown(event, station.id)}
            onMouseEnter={() => onStationSelect(station.id)}
            role="button"
            tabIndex={0}
          >
            <circle cx={station.x} cy={station.y} fill="transparent" r={radius * 2.5} />
            {marker}
          </g>
        );
      })}

      {/* Layer 4: Expressive station-to-station train marker. */}
      {showTrain && trainSchedule ? (
        <g aria-hidden opacity={0} pointerEvents="none">
          <animateMotion
            begin="indefinite"
            calcMode="spline"
            dur={`${trainSchedule.durationSec}s`}
            keyPoints={trainSchedule.keyPoints}
            keySplines={trainSchedule.keySplines}
            keyTimes={trainSchedule.keyTimes}
            ref={motionRef}
            repeatCount="indefinite"
          >
            <mpath href={`#${pathId}`} />
          </animateMotion>
          <animate
            attributeName="opacity"
            begin="indefinite"
            calcMode="spline"
            dur={`${trainSchedule.durationSec}s`}
            keySplines={trainSchedule.keySplines}
            keyTimes={trainSchedule.keyTimes}
            ref={opacityAnimRef}
            repeatCount="indefinite"
            values={trainSchedule.opacityValues}
          />
          <circle
            fill="none"
            opacity={0}
            r={trainDotRadius}
            stroke="var(--ink)"
            strokeWidth={2}
          >
            <animate
              attributeName="r"
              begin="indefinite"
              calcMode="spline"
              dur={`${trainSchedule.durationSec}s`}
              keySplines={trainSchedule.haloKeySplines}
              keyTimes={trainSchedule.keyTimes}
              ref={haloRadiusAnimRef}
              repeatCount="indefinite"
              values={haloRadiusValues}
            />
            <animate
              attributeName="opacity"
              begin="indefinite"
              calcMode="spline"
              dur={`${trainSchedule.durationSec}s`}
              keySplines={trainSchedule.haloKeySplines}
              keyTimes={trainSchedule.keyTimes}
              ref={haloOpacityAnimRef}
              repeatCount="indefinite"
              values={trainSchedule.haloOpacityValues}
            />
          </circle>
          <circle
            fill="var(--ink)"
            r={trainDotRadius}
            stroke="var(--surface)"
            strokeWidth={Math.max(2, strokeWidth * 0.24)}
          />
        </g>
      ) : null}
    </svg>
  );
}
