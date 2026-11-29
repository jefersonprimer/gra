import type { CityPoiFeature } from '../city/CityTypes';
import type { PreparedPolyline, PreparedRoad, RoadGenerationConfig, RoadSurfaceStyle } from './RoadConfig';
import { ROAD_RENDER_PRIORITY, samplePolylineAt } from './RoadGeometryGenerator';

export interface IntersectionLeg {
  roadId: string;
  polyIdx: number;
  isForward: boolean;
  /** Outgoing angle (rad) leaving the junction center. */
  angle: number;
  ux: number;
  uy: number;
  widthPixels: number;
  halfWidth: number;
  surfaceStyle: RoadSurfaceStyle;
  priority: number;
  oneway: boolean;
  hasSidewalk: boolean;
  hasCurb: boolean;
  availableLength: number;
  /** Distance from intersection center to crosswalk center along this leg (if any). */
  crosswalkDist?: number;
  /** Distance from intersection center to stop line along this leg (if any). */
  stopLineDist?: number;
}

export interface IntersectionFilletCorner {
  /** Base leg A outgoing point at fillet radius */
  ax: number;
  ay: number;
  /** Junction corner apex control point */
  cx: number;
  cy: number;
  /** Base leg B outgoing point at fillet radius */
  bx: number;
  by: number;
  hasSidewalk: boolean;
  hasCurb: boolean;
}

export interface IntersectionHub {
  id: string;
  x: number;
  y: number;
  radius: number;
  dominantSurface: RoadSurfaceStyle;
  hasSidewalk: boolean;
  hasCurb: boolean;
  legs: IntersectionLeg[];
  fillets: IntersectionFilletCorner[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface CrosswalkPlacement {
  id: string;
  x: number;
  y: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  widthPx: number;
  depthPx: number;
  hasStopLine: boolean;
  stopLineOffsetPx: number;
  oneway: boolean;
  onewaySign: 1 | -1;
}

export interface PolylineBreakInterval {
  startDist: number;
  endDist: number;
}

export interface IntersectionAnalysisResult {
  hubs: IntersectionHub[];
  crosswalks: CrosswalkPlacement[];
  /** Keyed by `${roadId}:${polyIdx}` -> cleared intervals (junction interiors + crosswalk zones). */
  markingBreaks: Map<string, PolylineBreakInterval[]>;
}

interface RawLegRef {
  road: PreparedRoad;
  polyIdx: number;
  poly: PreparedPolyline;
  distOnPoly: number;
  isEndpointStart: boolean;
  isEndpointEnd: boolean;
  x: number;
  y: number;
}

const CLUSTER_RADIUS = 13;

function addBreakInterval(
  map: Map<string, PolylineBreakInterval[]>,
  roadId: string,
  polyIdx: number,
  startDist: number,
  endDist: number
): void {
  if (endDist <= startDist) return;
  const key = `${roadId}:${polyIdx}`;
  let arr = map.get(key);
  if (!arr) {
    arr = [];
    map.set(key, arr);
  }
  arr.push({ startDist, endDist });
}

function mergeBreakIntervals(intervals: PolylineBreakInterval[]): PolylineBreakInterval[] {
  if (intervals.length <= 1) return intervals;
  const sorted = [...intervals].sort((a, b) => a.startDist - b.startDist);
  const merged: PolylineBreakInterval[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const last = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.startDist <= last.endDist + 2) {
      last.endDist = Math.max(last.endDist, curr.endDist);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

function projectPointToSeg(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): { t: number; dist: number; x: number; y: number } {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 0.01) {
    const d = Math.hypot(px - ax, py - ay);
    return { t: 0, dist: d, x: ax, y: ay };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  const x = ax + t * vx;
  const y = ay + t * vy;
  return { t, dist: Math.hypot(px - x, py - y), x, y };
}

function intersectSegments(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): { t: number; u: number; x: number; y: number } | null {
  const rX = bx - ax;
  const rY = by - ay;
  const sX = dx - cx;
  const sY = dy - cy;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-4) return null;

  const qpx = cx - ax;
  const qpy = cy - ay;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;
  if (t >= 0.03 && t <= 0.97 && u >= 0.03 && u <= 0.97) {
    return { t, u, x: ax + t * rX, y: ay + t * rY };
  }
  return null;
}

export function analyzeIntersectionsAndCrosswalks(
  roads: PreparedRoad[],
  pois: CityPoiFeature[] | undefined,
  config: RoadGenerationConfig
): IntersectionAnalysisResult {
  const drivableRoads = roads.filter((r) => r.isDrivable);

  // Spatial bucket for vertices/segments (cell = 160px)
  const cellSize = 160;
  interface ClusterNode {
    id: string;
    x: number;
    y: number;
    sumX: number;
    sumY: number;
    count: number;
    refs: RawLegRef[];
  }
  const clusters: ClusterNode[] = [];
  const clusterGrid = new Map<string, ClusterNode[]>();

  const registerClusterRef = (
    x: number,
    y: number,
    ref: RawLegRef
  ): ClusterNode => {
    const cx = Math.floor(x / cellSize);
    const cy = Math.floor(y / cellSize);
    let best: ClusterNode | null = null;
    let bestD = CLUSTER_RADIUS;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const list = clusterGrid.get(`${cx + dx},${cy + dy}`);
        if (!list) continue;
        for (const c of list) {
          const d = Math.hypot(c.x - x, c.y - y);
          if (d < bestD) {
            bestD = d;
            best = c;
          }
        }
      }
    }

    if (!best) {
      best = {
        id: `hub_${clusters.length + 1}`,
        x,
        y,
        sumX: x,
        sumY: y,
        count: 1,
        refs: [ref],
      };
      clusters.push(best);
      const key = `${cx},${cy}`;
      const list = clusterGrid.get(key) ?? [];
      list.push(best);
      clusterGrid.set(key, list);
      return best;
    }

    // Avoid adding duplicate identical ref for the same polyline vertex
    const already = best.refs.some(
      (r) =>
        r.road.id === ref.road.id &&
        r.polyIdx === ref.polyIdx &&
        Math.abs(r.distOnPoly - ref.distOnPoly) < 10
    );
    if (!already) {
      best.refs.push(ref);
      best.sumX += x;
      best.sumY += y;
      best.count++;
      best.x = best.sumX / best.count;
      best.y = best.sumY / best.count;
    }
    return best;
  };

  // Index all segments for T-junction & segment-crossing detection
  interface SegItem {
    road: PreparedRoad;
    polyIdx: number;
    poly: PreparedPolyline;
    segIdx: number;
    ax: number;
    ay: number;
    bx: number;
    by: number;
  }
  const segGrid = new Map<string, SegItem[]>();
  const allSegs: SegItem[] = [];

  for (const road of drivableRoads) {
    for (let polyIdx = 0; polyIdx < road.polylines.length; polyIdx++) {
      const poly = road.polylines[polyIdx];
      const pts = poly.points;

      for (let v = 0; v < pts.length; v++) {
        const isStart = v === 0;
        const isEnd = v === pts.length - 1;
        registerClusterRef(pts[v][0], pts[v][1], {
          road,
          polyIdx,
          poly,
          distOnPoly: poly.cumDist[v],
          isEndpointStart: isStart,
          isEndpointEnd: isEnd,
          x: pts[v][0],
          y: pts[v][1],
        });
      }

      for (let s = 0; s < pts.length - 1; s++) {
        const ax = pts[s][0];
        const ay = pts[s][1];
        const bx = pts[s + 1][0];
        const by = pts[s + 1][1];
        const item: SegItem = { road, polyIdx, poly, segIdx: s, ax, ay, bx, by };
        allSegs.push(item);

        const minC = Math.floor(Math.min(ax, bx) / cellSize);
        const maxC = Math.floor(Math.max(ax, bx) / cellSize);
        const minR = Math.floor(Math.min(ay, by) / cellSize);
        const maxR = Math.floor(Math.max(ay, by) / cellSize);
        for (let gy = minR; gy <= maxR; gy++) {
          for (let gx = minC; gx <= maxC; gx++) {
            const key = `${gx},${gy}`;
            const list = segGrid.get(key) ?? [];
            list.push(item);
            segGrid.set(key, list);
          }
        }
      }
    }
  }

  // Detect T-junctions where a road endpoint snaps near an interior segment of another road
  for (const c of clusters) {
    if (c.refs.length !== 1) continue;
    const ref = c.refs[0];
    if (!ref.isEndpointStart && !ref.isEndpointEnd) continue;

    const gx = Math.floor(c.x / cellSize);
    const gy = Math.floor(c.y / cellSize);
    let bestHit: { seg: SegItem; dist: number; t: number; x: number; y: number } | null = null;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const candidates = segGrid.get(`${gx + dx},${gy + dy}`);
        if (!candidates) continue;
        for (const seg of candidates) {
          if (seg.road.id === ref.road.id && seg.polyIdx === ref.polyIdx) continue;
          const proj = projectPointToSeg(c.x, c.y, seg.ax, seg.ay, seg.bx, seg.by);
          const tol = Math.max(seg.road.halfWidth * 0.65, ref.road.halfWidth * 0.65, 14);
          if (proj.dist <= tol && (!bestHit || proj.dist < bestHit.dist)) {
            bestHit = { seg, ...proj };
          }
        }
      }
    }

    if (bestHit) {
      const seg = bestHit.seg;
      const distOnTarget =
        seg.poly.cumDist[seg.segIdx] +
        bestHit.t * seg.poly.segDirs[seg.segIdx].len;
      registerClusterRef(bestHit.x, bestHit.y, {
        road: seg.road,
        polyIdx: seg.polyIdx,
        poly: seg.poly,
        distOnPoly: distOnTarget,
        isEndpointStart: distOnTarget < 6,
        isEndpointEnd: distOnTarget > seg.poly.totalLength - 6,
        x: bestHit.x,
        y: bestHit.y,
      });
    }
  }

  // Detect mid-segment geometric crossings between distinct roads that didn't share a vertex
  const seenSegPairs = new Set<string>();
  for (const a of allSegs) {
    const minC = Math.floor(Math.min(a.ax, a.bx) / cellSize);
    const maxC = Math.floor(Math.max(a.ax, a.bx) / cellSize);
    const minR = Math.floor(Math.min(a.ay, a.by) / cellSize);
    const maxR = Math.floor(Math.max(a.ay, a.by) / cellSize);
    for (let gy = minR; gy <= maxR; gy++) {
      for (let gx = minC; gx <= maxC; gx++) {
        const list = segGrid.get(`${gx},${gy}`);
        if (!list) continue;
        for (const b of list) {
          if (a.road.id >= b.road.id) continue;
          const pairKey = `${a.road.id}:${a.polyIdx}:${a.segIdx}|${b.road.id}:${b.polyIdx}:${b.segIdx}`;
          if (seenSegPairs.has(pairKey)) continue;
          seenSegPairs.add(pairKey);

          const hit = intersectSegments(a.ax, a.ay, a.bx, a.by, b.ax, b.ay, b.bx, b.by);
          if (!hit) continue;

          const distA = a.poly.cumDist[a.segIdx] + hit.t * a.poly.segDirs[a.segIdx].len;
          const distB = b.poly.cumDist[b.segIdx] + hit.u * b.poly.segDirs[b.segIdx].len;

          const cNode = registerClusterRef(hit.x, hit.y, {
            road: a.road,
            polyIdx: a.polyIdx,
            poly: a.poly,
            distOnPoly: distA,
            isEndpointStart: false,
            isEndpointEnd: false,
            x: hit.x,
            y: hit.y,
          });
          registerClusterRef(hit.x, hit.y, {
            road: b.road,
            polyIdx: b.polyIdx,
            poly: b.poly,
            distOnPoly: distB,
            isEndpointStart: false,
            isEndpointEnd: false,
            x: hit.x,
            y: hit.y,
          });
          void cNode;
        }
      }
    }
  }

  // Convert qualifying clusters into IntersectionHubs
  const hubs: IntersectionHub[] = [];
  const markingBreaks = new Map<string, PolylineBreakInterval[]>();
  const crosswalks: CrosswalkPlacement[] = [];

  for (const c of clusters) {
    // Expand each cluster ref into outgoing directional legs
    const rawLegs: Array<IntersectionLeg & { poly: PreparedPolyline; distOnPoly: number }> = [];
    for (const ref of c.refs) {
      const { road, polyIdx, poly, distOnPoly } = ref;
      const sampleForward = distOnPoly < poly.totalLength - 4;
      const sampleBackward = distOnPoly > 4;

      if (sampleForward) {
        const lookDist = Math.min(poly.totalLength, distOnPoly + 16);
        const s = samplePolylineAt(poly, lookDist);
        const angle = Math.atan2(s.ty, s.tx);
        rawLegs.push({
          roadId: road.id,
          polyIdx,
          isForward: true,
          angle,
          ux: s.tx,
          uy: s.ty,
          widthPixels: road.widthPixels,
          halfWidth: road.halfWidth,
          surfaceStyle: road.surfaceStyle,
          priority: ROAD_RENDER_PRIORITY[road.category],
          oneway: road.oneway,
          hasSidewalk: road.hasSidewalk,
          hasCurb: road.hasCurb,
          availableLength: poly.totalLength - distOnPoly,
          poly,
          distOnPoly,
        });
      }

      if (sampleBackward) {
        const lookDist = Math.max(0, distOnPoly - 16);
        const s = samplePolylineAt(poly, lookDist);
        const ux = -s.tx;
        const uy = -s.ty;
        const angle = Math.atan2(uy, ux);
        rawLegs.push({
          roadId: road.id,
          polyIdx,
          isForward: false,
          angle,
          ux,
          uy,
          widthPixels: road.widthPixels,
          halfWidth: road.halfWidth,
          surfaceStyle: road.surfaceStyle,
          priority: ROAD_RENDER_PRIORITY[road.category],
          oneway: road.oneway,
          hasSidewalk: road.hasSidewalk,
          hasCurb: road.hasCurb,
          availableLength: distOnPoly,
          poly,
          distOnPoly,
        });
      }
    }

    if (rawLegs.length < 2) continue;

    // Filter out pass-through vertices on a single continuous street with gentle curvature and same width
    const distinctRoads = new Set(c.refs.map((r) => r.road.id));
    if (rawLegs.length === 2 && distinctRoads.size === 1) continue;

    let maxHalfW = 0;
    let widthDiff = 0;
    let minW = Infinity;
    let maxW = 0;
    let domPriority = -1;
    let domSurface: RoadSurfaceStyle = 'aged_asphalt';
    let anySidewalk = false;
    let anyCurb = false;

    for (const leg of rawLegs) {
      if (leg.halfWidth > maxHalfW) maxHalfW = leg.halfWidth;
      if (leg.widthPixels < minW) minW = leg.widthPixels;
      if (leg.widthPixels > maxW) maxW = leg.widthPixels;
      if (leg.priority > domPriority) {
        domPriority = leg.priority;
        domSurface = leg.surfaceStyle;
      }
      if (leg.hasSidewalk) anySidewalk = true;
      if (leg.hasCurb) anyCurb = true;
    }
    widthDiff = maxW - minW;

    if (rawLegs.length === 2) {
      const dot = rawLegs[0].ux * rawLegs[1].ux + rawLegs[0].uy * rawLegs[1].uy;
      const isGentleContinue = dot < -0.92 && widthDiff < 6;
      if (isGentleContinue) continue;
    }

    // Sort legs counter-clockwise around junction center
    rawLegs.sort((a, b) => a.angle - b.angle);
    const radius = Math.max(14, maxHalfW * 1.15);

    // Compute smooth rounded corner fillets between adjacent legs (width-transition friendly!)
    const fillets: IntersectionFilletCorner[] = [];
    if (rawLegs.length >= 2) {
      for (let i = 0; i < rawLegs.length; i++) {
        const legA = rawLegs[i];
        const legB = rawLegs[(i + 1) % rawLegs.length];
        let diff = legB.angle - legA.angle;
        if (diff <= 0) diff += Math.PI * 2;
        if (diff < 0.35 || diff > Math.PI * 1.35) continue; // only acute/right/mild-obtuse corners

        const reach = Math.min(legA.availableLength * 0.72, legB.availableLength * 0.72, maxHalfW * 1.45 + 14);
        if (reach < maxHalfW * 0.6) continue;

        // Right edge of legA meets left edge of legB at intersection corner
        const aRightX = -legA.uy;
        const aRightY = legA.ux;
        const bLeftX = legB.uy;
        const bLeftY = -legB.ux;

        const ax = c.x + legA.ux * reach + aRightX * legA.halfWidth;
        const ay = c.y + legA.uy * reach + aRightY * legA.halfWidth;
        const bx = c.x + legB.ux * reach + bLeftX * legB.halfWidth;
        const by = c.y + legB.uy * reach + bLeftY * legB.halfWidth;

        // Corner apex point inside intersection apron
        const midAng = legA.angle + diff * 0.5;
        const cornerReach = Math.max(legA.halfWidth, legB.halfWidth) * 1.12;
        const cx = c.x + Math.cos(midAng) * cornerReach;
        const cy = c.y + Math.sin(midAng) * cornerReach;

        fillets.push({
          ax,
          ay,
          cx,
          cy,
          bx,
          by,
          hasSidewalk: legA.hasSidewalk || legB.hasSidewalk,
          hasCurb: legA.hasCurb || legB.hasCurb,
        });
      }
    }

    // Clear road markings inside the intersection core and place crosswalks on qualified >=3-way junctions
    const placeCrosswalksHere =
      rawLegs.length >= 3 &&
      domSurface !== 'dirt' &&
      domSurface !== 'unpaved' &&
      config.markingDensity >= 0.15;

    for (let i = 0; i < rawLegs.length; i++) {
      const leg = rawLegs[i];
      const breakHalf = Math.max(leg.halfWidth * 0.9, maxHalfW * 0.88);
      const bStart = Math.max(0, leg.distOnPoly - breakHalf);
      const bEnd = Math.min(leg.poly.totalLength, leg.distOnPoly + breakHalf);
      addBreakInterval(markingBreaks, leg.roadId, leg.polyIdx, bStart, bEnd);

      if (!placeCrosswalksHere) continue;
      if (leg.surfaceStyle === 'dirt' || leg.surfaceStyle === 'unpaved') continue;

      const roadRef = c.refs.find((r) => r.road.id === leg.roadId)?.road;
      if (roadRef && !roadRef.showCrosswalks) continue;
      if (leg.priority <= 1 && rawLegs.length <= 3) continue; // skip service alleys unless major junction

      const cwDepth = Math.max(10, Math.min(18, leg.widthPixels * 0.28));
      const cwDistFromCenter = maxHalfW * 0.92 + cwDepth * 0.5 + 5;
      if (leg.availableLength < cwDistFromCenter + 28) continue;

      const cwPolyDist = leg.isForward
        ? leg.distOnPoly + cwDistFromCenter
        : leg.distOnPoly - cwDistFromCenter;
      if (cwPolyDist < 8 || cwPolyDist > leg.poly.totalLength - 8) continue;

      // Avoid placing two crosswalks right on top of each other on short blocks
      const s = samplePolylineAt(leg.poly, cwPolyDist);
      const tooCloseCw = crosswalks.some((cw) => Math.hypot(cw.x - s.x, cw.y - s.y) < 34);
      if (tooCloseCw) continue;

      leg.crosswalkDist = cwDistFromCenter;
      leg.stopLineDist = cwDistFromCenter + cwDepth * 0.5 + 6;

      crosswalks.push({
        id: `cw_${c.id}_${i}`,
        x: s.x,
        y: s.y,
        tx: leg.ux,
        ty: leg.uy,
        nx: -leg.uy,
        ny: leg.ux,
        widthPx: Math.max(18, leg.widthPixels - 8),
        depthPx: cwDepth,
        hasStopLine: leg.priority >= 3 || (roadRef?.lanes ?? 1) >= 2,
        stopLineOffsetPx: cwDepth * 0.5 + 6,
        oneway: leg.oneway,
        onewaySign: leg.isForward ? -1 : 1,
      });

      // Clear yellow/white lane dividers across the crosswalk + stop bar zone
      const cwBreakPad = cwDepth * 0.5 + 10;
      addBreakInterval(
        markingBreaks,
        leg.roadId,
        leg.polyIdx,
        Math.max(0, cwPolyDist - cwBreakPad),
        Math.min(leg.poly.totalLength, cwPolyDist + cwBreakPad)
      );
    }

    const pad = radius + (anySidewalk ? config.sidewalkWidthPx : 0) + config.curbHeightPx + 18;
    hubs.push({
      id: c.id,
      x: c.x,
      y: c.y,
      radius,
      dominantSurface: domSurface,
      hasSidewalk: anySidewalk,
      hasCurb: anyCurb,
      legs: rawLegs.map(({ poly: _p, distOnPoly: _d, ...rest }) => rest),
      fillets,
      minX: c.x - pad,
      minY: c.y - pad,
      maxX: c.x + pad,
      maxY: c.y + pad,
    });
  }

  // Also honor explicit OSM highway=crossing POIs from traffic-infrastructure.geojson
  if (pois && pois.length > 0 && config.markingDensity > 0.05) {
    for (const poi of pois) {
      if (poi.category !== 'traffic_infra' || !poi.sourceTag.includes('crossing')) continue;
      let bestMatch: {
        road: PreparedRoad;
        polyIdx: number;
        distOnPoly: number;
        x: number;
        y: number;
        tx: number;
        ty: number;
        nx: number;
        ny: number;
        distSq: number;
      } | null = null;

      for (const road of drivableRoads) {
        if (poi.x < road.minX - 40 || poi.x > road.maxX + 40 || poi.y < road.minY - 40 || poi.y > road.maxY + 40) {
          continue;
        }
        for (let polyIdx = 0; polyIdx < road.polylines.length; polyIdx++) {
          const poly = road.polylines[polyIdx];
          for (let s = 0; s < poly.points.length - 1; s++) {
            const a = poly.points[s];
            const b = poly.points[s + 1];
            const proj = projectPointToSeg(poi.x, poi.y, a[0], a[1], b[0], b[1]);
            const dSq = proj.dist * proj.dist;
            if (proj.dist <= road.halfWidth + 24 && (!bestMatch || dSq < bestMatch.distSq)) {
              const segDir = poly.segDirs[s];
              bestMatch = {
                road,
                polyIdx,
                distOnPoly: poly.cumDist[s] + proj.t * segDir.len,
                x: proj.x,
                y: proj.y,
                tx: segDir.tx,
                ty: segDir.ty,
                nx: segDir.nx,
                ny: segDir.ny,
                distSq: dSq,
              };
            }
          }
        }
      }

      if (bestMatch && bestMatch.road.showCrosswalks) {
        const dup = crosswalks.some((cw) => Math.hypot(cw.x - bestMatch!.x, cw.y - bestMatch!.y) < 32);
        if (!dup) {
          const cwDepth = Math.max(10, Math.min(18, bestMatch.road.widthPixels * 0.28));
          crosswalks.push({
            id: `osm_cw_${poi.id}`,
            x: bestMatch.x,
            y: bestMatch.y,
            tx: bestMatch.tx,
            ty: bestMatch.ty,
            nx: bestMatch.nx,
            ny: bestMatch.ny,
            widthPx: Math.max(18, bestMatch.road.widthPixels - 8),
            depthPx: cwDepth,
            hasStopLine: true,
            stopLineOffsetPx: cwDepth * 0.5 + 6,
            oneway: bestMatch.road.oneway,
            onewaySign: 1,
          });
          addBreakInterval(
            markingBreaks,
            bestMatch.road.id,
            bestMatch.polyIdx,
            Math.max(0, bestMatch.distOnPoly - cwDepth * 0.5 - 10),
            bestMatch.distOnPoly + cwDepth * 0.5 + 10
          );
        }
      }
    }
  }

  for (const [k, list] of markingBreaks.entries()) {
    markingBreaks.set(k, mergeBreakIntervals(list));
  }

  return { hubs, crosswalks, markingBreaks };
}
