import {
  getMomentTimestamp,
  getTripDayIndex,
  getTripDayKey,
  sortMomentsChronologically,
} from "@/lib/time";
import {
  formatMomentLocalTime,
  getMomentTimeColor,
  getTimeGradientStops,
  type TimeGradientStop,
} from "@/lib/time-of-day";
import type { Moment } from "@/types/crumbs";

const tripColors = [
  "var(--route-tomato)",
  "var(--route-cobalt)",
  "var(--route-jade)",
  "var(--route-sun)",
  "var(--route-magenta)",
  "var(--route-sky)",
  "var(--route-tangerine)",
  "var(--route-plum)",
] as const;

// A trip keeps the same marker colour everywhere it is listed.
export function getRouteColorForKey(key: string) {
  let hash = 0;

  for (const character of key) {
    hash = (hash * 31 + character.charCodeAt(0)) | 0;
  }

  return tripColors[Math.abs(hash) % tripColors.length];
}

export interface RouteStation {
  id: string;
  x: number;
  y: number;
  label: string | null;
  caption: string | null;
  dayIndex: number;
  isDayStart: boolean;
  isLast: boolean;
  // Time-of-day colour, matching the map.
  color: string;
  timeLabel: string;
  // Position along the line, used to time the station's entrance.
  order: number;
  // Normalised cumulative arc-length position (0..1) along the full route path.
  pathProgress: number;
}

// The stretch of line between two neighbouring stations.
export interface RouteSegment {
  index: number;
  d: string;
  from: Point;
  to: Point;
  // Sampled points along the drawn curve, so labels can steer cleanly around it.
  points: Point[];
  stops: TimeGradientStop[];
  length: number;
  startProgress: number;
  endProgress: number;
  crossesDay: boolean;
}

export interface RouteDiagramLayout {
  width: number;
  height: number;
  segments: RouteSegment[];
  stations: RouteStation[];
  path: string;
  totalLength: number;
}

export interface Point {
  x: number;
  y: number;
}

interface RouteDiagramOptions {
  width: number;
  height: number;
  padding?: number;
  minGap?: number;
  maxStations?: number;
  // When given, days are numbered from the trip's start, as on the trip page.
  startDate?: string;
}

function round(value: number) {
  return Math.round(value * 10) / 10;
}

function pointString({ x, y }: Point) {
  return `${round(x)} ${round(y)}`;
}

function distanceBetween(a: Point, b: Point) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function unitVector(from: Point, to: Point): Point {
  const length = distanceBetween(from, to);

  if (length < 1e-6) {
    return { x: 1, y: 0 };
  }

  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
}

function pointToSegmentDistance(point: Point, a: Point, b: Point) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;

  if (lengthSq < 1e-6) {
    return distanceBetween(point, a);
  }

  const t = Math.max(
    0,
    Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq),
  );
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

function orientation(a: Point, b: Point, c: Point) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function segmentsProperlyIntersect(a1: Point, a2: Point, b1: Point, b2: Point) {
  // Ignore segments that share an endpoint.
  const eps = 0.5;
  if (
    distanceBetween(a1, b1) < eps ||
    distanceBetween(a1, b2) < eps ||
    distanceBetween(a2, b1) < eps ||
    distanceBetween(a2, b2) < eps
  ) {
    return false;
  }

  const o1 = orientation(a1, a2, b1);
  const o2 = orientation(a1, a2, b2);
  const o3 = orientation(b1, b2, a1);
  const o4 = orientation(b1, b2, a2);

  return o1 * o2 < 0 && o3 * o4 < 0;
}

function polylineDistance(polyA: Point[], polyB: Point[]) {
  let minimum = Infinity;

  for (let i = 1; i < polyA.length; i += 1) {
    for (let j = 1; j < polyB.length; j += 1) {
      const a1 = polyA[i - 1];
      const a2 = polyA[i];
      const b1 = polyB[j - 1];
      const b2 = polyB[j];

      if (segmentsProperlyIntersect(a1, a2, b1, b2)) {
        return 0;
      }

      minimum = Math.min(
        minimum,
        pointToSegmentDistance(a1, b1, b2),
        pointToSegmentDistance(a2, b1, b2),
        pointToSegmentDistance(b1, a1, a2),
        pointToSegmentDistance(b2, a1, a2),
      );
    }
  }

  return minimum;
}

function countCrossings(candidate: Point[], existing: Point[][]) {
  let crossings = 0;

  for (const prior of existing) {
    for (let i = 1; i < candidate.length; i += 1) {
      for (let j = 1; j < prior.length; j += 1) {
        if (
          segmentsProperlyIntersect(
            candidate[i - 1],
            candidate[i],
            prior[j - 1],
            prior[j],
          )
        ) {
          crossings += 1;
        }
      }
    }
  }

  return crossings;
}

function dedupePolyline(points: Point[]) {
  const result: Point[] = [];

  for (const point of points) {
    const previous = result[result.length - 1];

    if (!previous || distanceBetween(previous, point) > 6) {
      result.push(point);
    }
  }

  // Always preserve the exact destination point.
  const end = points[points.length - 1];
  if (result.length > 0 && end) {
    result[result.length - 1] = end;
  }

  return result;
}

/**
 * Generates candidate octilinear routes between two stations (straight-first L,
 * diagonal-first L, split-middle S, plus direct when nearly aligned) and picks
 * the cleanest one that avoids crossing prior legs or grazing other stations.
 */
function chooseOctilinearPolyline(
  from: Point,
  to: Point,
  arrivedDirection: Point | null,
  priorPolylines: Point[][],
  otherStations: Point[],
  bounds: { minX: number; maxX: number; minY: number; maxY: number },
) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  const horizontal = adx >= ady;
  const straightDelta = horizontal
    ? { x: sx * (adx - ady), y: 0 }
    : { x: 0, y: sy * (ady - adx) };
  const diagonalDelta = { x: sx * Math.min(adx, ady), y: sy * Math.min(adx, ady) };

  const candidates: Point[][] = [];

  // Snap micro-jogs into a clean direct line when already near axis or 45°.
  if (Math.min(adx, ady) < 18 || Math.abs(adx - ady) < 18) {
    candidates.push([from, to]);
  }

  // Single-elbow L-bends: straight-first and diagonal-first.
  candidates.push(
    dedupePolyline([
      from,
      { x: from.x + straightDelta.x, y: from.y + straightDelta.y },
      to,
    ]),
  );
  candidates.push(
    dedupePolyline([
      from,
      { x: from.x + diagonalDelta.x, y: from.y + diagonalDelta.y },
      to,
    ]),
  );

  // Two-elbow S-bend (split straight run) as a fallback to steer around obstacles.
  candidates.push(
    dedupePolyline([
      from,
      { x: from.x + straightDelta.x / 2, y: from.y + straightDelta.y / 2 },
      {
        x: from.x + straightDelta.x / 2 + diagonalDelta.x,
        y: from.y + straightDelta.y / 2 + diagonalDelta.y,
      },
      to,
    ]),
  );

  let best = candidates[0];
  let bestScore = Infinity;

  for (const candidate of candidates) {
    if (candidate.length < 2) {
      continue;
    }

    let score = 0;

    // 1. Strongly penalise self-crossings with earlier stretches.
    score += countCrossings(candidate, priorPolylines) * 1200;

    // 2. Penalise crowding non-adjacent earlier stretches.
    for (let index = 0; index < priorPolylines.length - 1; index += 1) {
      const clearance = polylineDistance(candidate, priorPolylines[index]);
      if (clearance < 28) {
        score += (28 - clearance) * 18;
      }
    }

    // 3. Penalise grazing any other station.
    for (const station of otherStations) {
      let minDist = Infinity;

      for (let i = 1; i < candidate.length; i += 1) {
        minDist = Math.min(
          minDist,
          pointToSegmentDistance(station, candidate[i - 1], candidate[i]),
        );
      }

      if (minDist < 36) {
        score += 450 + (36 - minDist) * 20;
      }
    }

    // 4. Prefer flowing forward out of the previous segment instead of hairpin reversals.
    if (arrivedDirection) {
      const depart = unitVector(candidate[0], candidate[1]);
      const dot = arrivedDirection.x * depart.x + arrivedDirection.y * depart.y;

      if (dot < -0.7) {
        score += 600;
      } else if (dot < -0.25) {
        score += 140;
      } else if (dot > 0.7) {
        // Gentle continuity bonus when the bend flows smoothly onward.
        score -= 12;
      }
    }

    // 5. Keep interior corners within the sheet bounds.
    for (let i = 1; i < candidate.length - 1; i += 1) {
      const corner = candidate[i];
      if (
        corner.x < bounds.minX ||
        corner.x > bounds.maxX ||
        corner.y < bounds.minY ||
        corner.y > bounds.maxY
      ) {
        score += 320;
      }
    }

    // 6. Prefer fewer corners (a crisp 1-bend elbow beats a 2-bend zig-zag).
    score += (candidate.length - 2) * 22;

    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  return best;
}

function quadPoint(p0: Point, p1: Point, p2: Point, t: number): Point {
  const mt = 1 - t;
  return {
    x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
    y: mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
  };
}

/**
 * Converts an octilinear polyline into a smooth transit-diagram SVG path with
 * rounded quadratic bends, plus dense sampled points and accurate arc length.
 */
function roundPolylineToSvg(corners: Point[], cornerRadius: number) {
  const start = corners[0];
  const commands: string[] = [];
  const sampled: Point[] = [{ x: round(start.x), y: round(start.y) }];
  let cursor = start;
  let totalLength = 0;

  for (let i = 1; i < corners.length - 1; i += 1) {
    const prev = corners[i - 1];
    const corner = corners[i];
    const next = corners[i + 1];
    const dIn = distanceBetween(prev, corner);
    const dOut = distanceBetween(corner, next);
    const radius = Math.min(cornerRadius, dIn * 0.42, dOut * 0.42);

    if (radius < 2) {
      commands.push(`L${pointString(corner)}`);
      totalLength += distanceBetween(cursor, corner);
      sampled.push({ x: round(corner.x), y: round(corner.y) });
      cursor = corner;
      continue;
    }

    const uIn = unitVector(corner, prev);
    const uOut = unitVector(corner, next);
    const entry: Point = {
      x: corner.x + uIn.x * radius,
      y: corner.y + uIn.y * radius,
    };
    const exit: Point = {
      x: corner.x + uOut.x * radius,
      y: corner.y + uOut.y * radius,
    };

    commands.push(`L${pointString(entry)}`);
    totalLength += distanceBetween(cursor, entry);
    sampled.push({ x: round(entry.x), y: round(entry.y) });

    commands.push(`Q${pointString(corner)} ${pointString(exit)}`);

    // Integrate quadratic Bezier arc length and capture curve points for label avoidance.
    const steps = 8;
    let curveCursor = entry;
    for (let step = 1; step <= steps; step += 1) {
      const point = quadPoint(entry, corner, exit, step / steps);
      totalLength += distanceBetween(curveCursor, point);
      if (step % 2 === 0) {
        sampled.push({ x: round(point.x), y: round(point.y) });
      }
      curveCursor = point;
    }

    cursor = exit;
  }

  const end = corners[corners.length - 1];
  commands.push(`L${pointString(end)}`);
  totalLength += distanceBetween(cursor, end);
  sampled.push({ x: round(end.x), y: round(end.y) });

  const continuation = commands.join(" ");
  const d = `M${pointString(start)} ${continuation}`;

  return {
    d,
    continuation,
    sampled,
    length: Math.max(1, totalLength),
  };
}

/**
 * Gently spreads clustered stations apart (like real transit schematics do for
 * dense city centres) while preserving overall geographic bearings and bounds.
 */
function relaxStations<T extends Point>(
  stations: T[],
  {
    width,
    height,
    padding,
    minGap,
  }: { width: number; height: number; padding: number; minGap: number },
): T[] {
  if (stations.length <= 2) {
    return stations;
  }

  const innerWidth = width - padding * 2;
  const innerHeight = height - padding * 2;
  const densityCap =
    Math.sqrt((innerWidth * innerHeight) / stations.length) * 0.56;
  const targetGap = Math.min(Math.max(minGap * 2.6, 72), densityCap);
  const anchors = stations.map((station) => ({ x: station.x, y: station.y }));
  const points = stations.map((station) => ({ x: station.x, y: station.y }));

  for (let iteration = 0; iteration < 36; iteration += 1) {
    const forces = points.map(() => ({ x: 0, y: 0 }));

    // Pairwise repulsion for stops that sit closer than targetGap.
    for (let i = 0; i < points.length; i += 1) {
      for (let j = i + 1; j < points.length; j += 1) {
        let dx = points[j].x - points[i].x;
        let dy = points[j].y - points[i].y;
        let dist = Math.hypot(dx, dy);

        if (dist < 1e-3) {
          const angle = ((i + j) * 2.39996) % (Math.PI * 2);
          dx = Math.cos(angle);
          dy = Math.sin(angle);
          dist = 1;
        }

        if (dist < targetGap) {
          const push = ((targetGap - dist) / targetGap) * 5.2;
          const nx = dx / dist;
          const ny = dy / dist;
          forces[i].x -= nx * push;
          forces[i].y -= ny * push;
          forces[j].x += nx * push;
          forces[j].y += ny * push;
        }
      }
    }

    // Light tether back toward real projected position so geography stays recognisable.
    for (let i = 0; i < points.length; i += 1) {
      forces[i].x += (anchors[i].x - points[i].x) * 0.045;
      forces[i].y += (anchors[i].y - points[i].y) * 0.045;
    }

    for (let i = 0; i < points.length; i += 1) {
      points[i].x = Math.max(
        padding,
        Math.min(width - padding, points[i].x + forces[i].x),
      );
      points[i].y = Math.max(
        padding,
        Math.min(height - padding, points[i].y + forces[i].y),
      );
    }
  }

  // Re-centre the relaxed bounding box cleanly inside the sheet.
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const offsetX = padding + (innerWidth - (maxX - minX)) / 2 - minX;
  const offsetY = padding + (innerHeight - (maxY - minY)) / 2 - minY;

  return stations.map((station, index) => ({
    ...station,
    x: points[index].x + offsetX,
    y: points[index].y + offsetY,
  }));
}

function median(values: number[]) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

/**
 * Lays a trip's located moments out as a schematic line. Distances from the
 * trip's centre are power-compressed and relaxed, so a city cluster stays open
 * and readable even when one stop (an airport, a day trip) sits far away.
 */
export function buildRouteDiagram(
  moments: Moment[],
  timezone: string,
  {
    width,
    height,
    padding = 24,
    minGap = 28,
    maxStations = 14,
    startDate,
  }: RouteDiagramOptions,
): RouteDiagramLayout {
  const located = sortMomentsChronologically(moments).filter(
    (moment): moment is Moment & { latitude: number; longitude: number } =>
      moment.latitude !== null && moment.longitude !== null,
  );
  const empty: RouteDiagramLayout = {
    width,
    height,
    segments: [],
    stations: [],
    path: "",
    totalLength: 0,
  };

  if (located.length === 0) {
    return empty;
  }

  const centreLat = median(located.map((moment) => moment.latitude));
  const centreLng = median(located.map((moment) => moment.longitude));
  const lngScale = Math.cos((centreLat * Math.PI) / 180);
  const projected = located.map((moment) => {
    const dx = (moment.longitude - centreLng) * lngScale;
    const dy = moment.latitude - centreLat;
    const distance = Math.hypot(dx, dy);
    const compression = distance > 0 ? Math.pow(distance, 0.44) / distance : 0;
    return { x: dx * compression, y: -dy * compression };
  });

  const xs = projected.map((point) => point.x);
  const ys = projected.map((point) => point.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const rangeX = Math.max(...xs) - minX;
  const rangeY = Math.max(...ys) - minY;
  const innerWidth = width - padding * 2;
  const innerHeight = height - padding * 2;
  const isPointLike = rangeX < 1e-9 && rangeY < 1e-9;
  // Transit maps stretch geography to fill the sheet; cap it so shapes stay recognisable.
  const maxStretch = 2.2;
  const fitX = rangeX > 1e-9 ? innerWidth / rangeX : Infinity;
  const fitY = rangeY > 1e-9 ? innerHeight / rangeY : Infinity;
  const baseScale = Math.min(fitX, fitY);
  const scaleX = Math.min(fitX, baseScale * maxStretch);
  const scaleY = Math.min(fitY, baseScale * maxStretch);

  const dayKeys: string[] = [];
  const placed = located.map((moment, index) => {
    const timestamp = getMomentTimestamp(moment);
    const dayKey = getTripDayKey(timestamp, timezone) ?? "";

    if (!dayKeys.includes(dayKey)) {
      dayKeys.push(dayKey);
    }

    const dayIndex = startDate
      ? getTripDayIndex(timestamp, timezone, startDate)
      : dayKeys.indexOf(dayKey);

    // Every stop shares one spot: lay them out left to right instead.
    const point = isPointLike
      ? {
          x:
            located.length === 1
              ? width / 2
              : padding + (innerWidth * index) / (located.length - 1),
          y: height / 2 + (index % 2 === 0 ? -1 : 1) * Math.min(18, innerHeight / 4),
        }
      : {
          x:
            padding +
            (projected[index].x - minX) * scaleX +
            (innerWidth - rangeX * scaleX) / 2,
          y:
            padding +
            (projected[index].y - minY) * scaleY +
            (innerHeight - rangeY * scaleY) / 2,
        };

    return { moment, dayIndex, ...point };
  });

  // Merge stops that would sit on top of each other, keeping each day's start.
  const kept: typeof placed = [];

  for (const entry of placed) {
    const lastKept = kept[kept.length - 1];

    if (
      !lastKept ||
      entry.dayIndex !== lastKept.dayIndex ||
      Math.hypot(entry.x - lastKept.x, entry.y - lastKept.y) >= minGap
    ) {
      kept.push(entry);
    }
  }

  let stationsSource = kept;

  if (kept.length > maxStations) {
    const required = new Set<number>([0, kept.length - 1]);
    kept.forEach((entry, index) => {
      if (index > 0 && entry.dayIndex !== kept[index - 1].dayIndex) {
        required.add(index);
      }
    });
    const slots = Math.max(0, maxStations - required.size);
    for (let slot = 1; slot <= slots; slot += 1) {
      required.add(Math.round((slot * (kept.length - 1)) / (slots + 1)));
    }
    stationsSource = kept.filter((_, index) => required.has(index));
  }

  if (!isPointLike) {
    stationsSource = relaxStations(stationsSource, {
      width,
      height,
      padding,
      minGap,
    });
  }

  const cornerRadius = Math.min(22, Math.max(10, Math.min(width, height) * 0.044));
  const bounds = {
    minX: padding * 0.45,
    maxX: width - padding * 0.45,
    minY: padding * 0.45,
    maxY: height - padding * 0.45,
  };
  const priorPolylines: Point[][] = [];
  const rawSegments: {
    index: number;
    d: string;
    continuation: string;
    from: Point;
    to: Point;
    points: Point[];
    stops: TimeGradientStop[];
    length: number;
    crossesDay: boolean;
  }[] = [];
  let arrivedDirection: Point | null = null;

  for (let index = 1; index < stationsSource.length; index += 1) {
    const from = stationsSource[index - 1];
    const to = stationsSource[index];
    const otherStations = stationsSource.filter(
      (_, stationIndex) => stationIndex !== index - 1 && stationIndex !== index,
    );
    const corners = chooseOctilinearPolyline(
      from,
      to,
      arrivedDirection,
      priorPolylines,
      otherStations,
      bounds,
    );
    const rounded = roundPolylineToSvg(corners, cornerRadius);

    priorPolylines.push(corners);
    arrivedDirection = unitVector(
      corners[corners.length - 2],
      corners[corners.length - 1],
    );
    rawSegments.push({
      index: index - 1,
      d: rounded.d,
      continuation: rounded.continuation,
      from: { x: round(from.x), y: round(from.y) },
      to: { x: round(to.x), y: round(to.y) },
      points: rounded.sampled,
      stops: getTimeGradientStops(
        getMomentTimestamp(from.moment),
        getMomentTimestamp(to.moment),
        timezone,
      ),
      length: rounded.length,
      crossesDay: to.dayIndex !== from.dayIndex,
    });
  }

  const totalLength = rawSegments.reduce((sum, segment) => sum + segment.length, 0);
  let cumulativeLength = 0;

  const segments: RouteSegment[] = rawSegments.map((segment) => {
    const startProgress = totalLength > 0 ? cumulativeLength / totalLength : 0;
    cumulativeLength += segment.length;
    const endProgress = totalLength > 0 ? cumulativeLength / totalLength : 1;

    return {
      index: segment.index,
      d: segment.d,
      from: segment.from,
      to: segment.to,
      points: segment.points,
      stops: segment.stops,
      length: segment.length,
      startProgress,
      endProgress,
      crossesDay: segment.crossesDay,
    };
  });

  const stations: RouteStation[] = stationsSource.map((entry, index) => ({
    id: entry.moment.id,
    x: round(entry.x),
    y: round(entry.y),
    label: entry.moment.placeName,
    caption: entry.moment.caption ?? entry.moment.thoughtText,
    dayIndex: entry.dayIndex,
    isDayStart: index > 0 && entry.dayIndex !== stationsSource[index - 1].dayIndex,
    isLast: index === stationsSource.length - 1,
    color: getMomentTimeColor(entry.moment, timezone),
    timeLabel: formatMomentLocalTime(entry.moment, timezone),
    order: index,
    pathProgress:
      index === 0
        ? 0
        : (segments[index - 1]?.endProgress ?? 1),
  }));

  const path =
    rawSegments.length > 0
      ? `M${pointString(rawSegments[0].from)} ${rawSegments
          .map((segment) => segment.continuation)
          .join(" ")}`
      : "";

  return {
    width,
    height,
    segments,
    stations,
    path,
    totalLength,
  };
}
