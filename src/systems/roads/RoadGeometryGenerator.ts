import type { CityRoadFeature, XY } from '../city/CityTypes';
import {
  hashStringSeed,
  type PreparedPolyline,
  type PreparedRoad,
  type RoadGenerationConfig,
  type RoadProceduralOverride,
  type RoadSurfaceStyle,
} from './RoadConfig';

export const ROAD_RENDER_PRIORITY: Record<CityRoadFeature['category'], number> = {
  service: 1,
  pedestrian: 2,
  cycle: 2,
  local: 3,
  arterial: 4,
  highway: 5,
};

export function inferSurfaceStyle(road: CityRoadFeature): RoadSurfaceStyle {
  const rawSurf = (
    road.surface ??
    (typeof road.properties?.surface === 'string' ? road.properties.surface : '')
  )
    .trim()
    .toLowerCase();

  if (
    rawSurf === 'unpaved' ||
    rawSurf === 'gravel' ||
    rawSurf === 'fine_gravel' ||
    rawSurf === 'compacted' ||
    rawSurf === 'pebblestone'
  ) {
    return 'unpaved';
  }
  if (rawSurf === 'dirt' || rawSurf === 'earth' || rawSurf === 'ground' || rawSurf === 'mud' || rawSurf === 'sand') {
    return 'dirt';
  }
  if (
    rawSurf === 'paving_stones' ||
    rawSurf === 'cobblestone' ||
    rawSurf === 'unhewn_cobblestone' ||
    rawSurf === 'sett'
  ) {
    return 'paving_stones';
  }
  if (rawSurf === 'concrete' || rawSurf === 'concrete:plates') {
    return 'concrete';
  }
  if (rawSurf === 'asphalt' || rawSurf === 'paved') {
    if (road.category === 'highway' || road.highway === 'primary' || road.highway === 'secondary') {
      return 'asphalt';
    }
    return 'aged_asphalt';
  }

  // Coherent defaults when OSM surface tag is absent
  if (road.highway === 'track') return 'dirt';
  if (road.category === 'highway' || road.highway === 'primary' || road.highway === 'secondary') {
    return 'asphalt';
  }
  if (road.category === 'pedestrian') return 'paving_stones';
  return 'aged_asphalt';
}

export function inferSidewalkEnabled(
  road: CityRoadFeature,
  surfaceStyle: RoadSurfaceStyle,
  config: RoadGenerationConfig
): boolean {
  if (config.sidewalkWidthPx < 2) return false;
  const swTag =
    typeof road.properties?.sidewalk === 'string'
      ? road.properties.sidewalk.trim().toLowerCase()
      : '';
  if (swTag === 'no' || swTag === 'none') return false;
  if (swTag === 'both' || swTag === 'left' || swTag === 'right' || swTag === 'yes') {
    return true;
  }

  if (
    road.category === 'pedestrian' ||
    road.category === 'cycle' ||
    road.highway === 'motorway' ||
    road.highway === 'motorway_link' ||
    road.highway === 'track'
  ) {
    return false;
  }
  if (surfaceStyle === 'dirt' || surfaceStyle === 'unpaved') {
    return false;
  }
  if (road.category === 'service' && road.widthPixels < 26) {
    return false;
  }
  return true;
}

export function inferLaneCount(road: CityRoadFeature, resolvedWidthPx: number): number {
  if (typeof road.lanes === 'number' && road.lanes >= 1) {
    return Math.min(6, Math.round(road.lanes));
  }
  const propLanes = road.properties?.lanes;
  if (typeof propLanes === 'number' && propLanes >= 1) {
    return Math.min(6, Math.round(propLanes));
  }
  if (typeof propLanes === 'string') {
    const parsed = parseInt(propLanes, 10);
    if (Number.isFinite(parsed) && parsed >= 1) return Math.min(6, parsed);
  }
  if (road.category === 'highway') return road.oneway ? 2 : 4;
  if (road.highway === 'primary' || road.highway === 'secondary') {
    return resolvedWidthPx >= 64 ? 4 : 2;
  }
  if (road.oneway) return resolvedWidthPx >= 52 ? 2 : 1;
  return 2;
}

export function resolveRoadWidthPixels(
  road: CityRoadFeature,
  config: RoadGenerationConfig,
  override?: RoadProceduralOverride
): number {
  if (override?.widthPixels !== undefined && override.widthPixels > 6) {
    return override.widthPixels;
  }
  const scaleRatio = config.defaultRoadWidthMeters / 7.0;
  let w = road.widthPixels * scaleRatio;

  // Enforce readable urban hierarchy matching vehicle widths (~24-30px cars)
  if (road.category === 'highway') {
    w = Math.max(66 * scaleRatio, w);
  } else if (road.category === 'arterial') {
    const minArt = road.highway === 'primary' ? 58 : road.highway === 'secondary' ? 52 : 44;
    w = Math.max(minArt * scaleRatio, w);
  } else if (road.category === 'local') {
    w = Math.max(36 * scaleRatio, w);
  } else if (road.category === 'service') {
    w = Math.max(22 * scaleRatio, w);
  } else if (road.category === 'pedestrian') {
    w = Math.max(18, w);
  } else {
    w = Math.max(14, w);
  }
  return Math.round(w * 10) / 10;
}

export function buildPreparedPolyline(pts: XY[], padPx: number): PreparedPolyline | null {
  if (pts.length < 2) return null;
  const clean: XY[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = clean[clean.length - 1];
    const curr = pts[i];
    if (Math.hypot(curr[0] - prev[0], curr[1] - prev[1]) >= 0.5) {
      clean.push(curr);
    }
  }
  if (clean.length < 2) return null;

  const cumDist: number[] = [0];
  const segDirs: PreparedPolyline['segDirs'] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < clean.length; i++) {
    const [x, y] = clean[i];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;

    if (i > 0) {
      const [px, py] = clean[i - 1];
      const dx = x - px;
      const dy = y - py;
      const len = Math.hypot(dx, dy) || 1;
      const tx = dx / len;
      const ty = dy / len;
      segDirs.push({ tx, ty, nx: -ty, ny: tx, len });
      cumDist.push(cumDist[cumDist.length - 1] + len);
    }
  }

  return {
    points: clean,
    cumDist,
    totalLength: cumDist[cumDist.length - 1],
    segDirs,
    minX: minX - padPx,
    minY: minY - padPx,
    maxX: maxX + padPx,
    maxY: maxY + padPx,
  };
}

export function samplePolylineAt(
  poly: PreparedPolyline,
  dist: number,
  lateralOffset = 0
): { x: number; y: number; tx: number; ty: number; nx: number; ny: number } {
  const clamped = Math.max(0, Math.min(poly.totalLength, dist));
  const segs = poly.segDirs;
  const pts = poly.points;
  const cum = poly.cumDist;

  // Binary search segment containing clamped distance
  let lo = 0;
  let hi = segs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= clamped) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  const seg = segs[lo];
  const a = pts[lo];
  const localDist = clamped - cum[lo];
  const x = a[0] + seg.tx * localDist + seg.nx * lateralOffset;
  const y = a[1] + seg.ty * localDist + seg.ny * lateralOffset;
  return { x, y, tx: seg.tx, ty: seg.ty, nx: seg.nx, ny: seg.ny };
}

export function prepareCityRoads(
  rawRoads: CityRoadFeature[],
  config: RoadGenerationConfig,
  overrides?: Record<string, RoadProceduralOverride>
): PreparedRoad[] {
  const sorted = [...rawRoads].sort(
    (a, b) => ROAD_RENDER_PRIORITY[a.category] - ROAD_RENDER_PRIORITY[b.category]
  );

  const prepared: PreparedRoad[] = [];
  for (const r of sorted) {
    const ov = overrides?.[r.id];
    const widthPixels = resolveRoadWidthPixels(r, config, ov);
    const halfWidth = widthPixels * 0.5;
    const surfaceStyle = ov?.surfaceStyle ?? inferSurfaceStyle(r);
    const hasSidewalk = ov?.hasSidewalk ?? inferSidewalkEnabled(r, surfaceStyle, config);
    const isDrivable = r.category !== 'pedestrian' && r.category !== 'cycle';
    const hasCurb =
      isDrivable &&
      surfaceStyle !== 'dirt' &&
      surfaceStyle !== 'unpaved' &&
      (hasSidewalk || r.category !== 'service');

    const padPx = halfWidth + (hasSidewalk ? config.sidewalkWidthPx : 0) + config.curbHeightPx + 18;
    const polylines: PreparedPolyline[] = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const line of r.lines) {
      const pp = buildPreparedPolyline(line, padPx);
      if (!pp) continue;
      polylines.push(pp);
      if (pp.minX < minX) minX = pp.minX;
      if (pp.minY < minY) minY = pp.minY;
      if (pp.maxX > maxX) maxX = pp.maxX;
      if (pp.maxY > maxY) maxY = pp.maxY;
    }

    if (polylines.length === 0) continue;

    const lanes = ov?.lanes ?? inferLaneCount(r, widthPixels);
    const isPavedDrivable = isDrivable && surfaceStyle !== 'dirt' && surfaceStyle !== 'unpaved';
    const showMarkings = ov?.showMarkings ?? (isPavedDrivable && r.category !== 'service');
    const showCrosswalks = ov?.showCrosswalks ?? isPavedDrivable;
    const showArrows = ov?.showArrows ?? (showMarkings && (r.oneway || r.category === 'arterial' || r.category === 'highway'));
    const showParking =
      ov?.showParking ??
      (config.showParkingMarkings &&
        isPavedDrivable &&
        (r.category === 'local' || r.highway === 'tertiary' || r.highway === 'secondary') &&
        widthPixels >= 36);

    const hasTrafficCalming =
      typeof r.properties?.traffic_calming === 'string' && r.properties.traffic_calming !== 'no';
    const speedBumpCount = ov?.speedBumpCount ?? (hasTrafficCalming ? 2 : 0);

    const isLit =
      r.properties?.lit === 'yes' ||
      r.properties?.lit === true ||
      r.category === 'highway' ||
      r.category === 'arterial';

    const baseSeed = config.seed ^ hashStringSeed(r.id) ^ ((ov?.seedOffset ?? 0) * 2654435761);

    prepared.push({
      id: r.id,
      osmId: r.osmId,
      name: r.name,
      highway: r.highway,
      category: r.category,
      surfaceStyle,
      widthPixels,
      halfWidth,
      lanes,
      oneway: r.oneway,
      hasSidewalk,
      hasCurb,
      isDrivable,
      isLit,
      hasTrafficCalming,
      showMarkings,
      showCrosswalks,
      showArrows,
      showParking,
      speedBumpCount,
      seed: baseSeed >>> 0,
      polylines,
      minX,
      minY,
      maxX,
      maxY,
    });
  }

  return prepared;
}
