import type { IntersectionHub, PolylineBreakInterval } from './IntersectionGenerator';
import type { PreparedPolyline, PreparedRoad, RoadGenerationConfig, RoadRenderLod } from './RoadConfig';
import { samplePolylineAt } from './RoadGeometryGenerator';

function tracePolyline(ctx: CanvasRenderingContext2D, pts: Array<[number, number]>): void {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i][0], pts[i][1]);
  }
}

function subtractBreakIntervals(
  totalLength: number,
  breaks: PolylineBreakInterval[] | undefined
): Array<{ start: number; end: number }> {
  if (!breaks || breaks.length === 0) {
    return totalLength > 4 ? [{ start: 0, end: totalLength }] : [];
  }
  const spans: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  for (const b of breaks) {
    if (b.startDist > cursor + 2) {
      spans.push({ start: cursor, end: Math.min(totalLength, b.startDist) });
    }
    cursor = Math.max(cursor, b.endDist);
  }
  if (cursor < totalLength - 2) {
    spans.push({ start: cursor, end: totalLength });
  }
  return spans;
}

function strokeMiteredSpanOffset(
  ctx: CanvasRenderingContext2D,
  poly: PreparedPolyline,
  startDist: number,
  endDist: number,
  lateralOffset: number
): void {
  if (endDist - startDist < 4) return;
  const first = samplePolylineAt(poly, startDist, lateralOffset);
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);

  const pts = poly.points;
  const cum = poly.cumDist;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = cum[i];
    if (d > startDist + 1 && d < endDist - 1) {
      const sPrev = poly.segDirs[i - 1];
      const sNext = poly.segDirs[i];
      let nx = sPrev.nx + sNext.nx;
      let ny = sPrev.ny + sNext.ny;
      const nLen = Math.hypot(nx, ny) || 1;
      nx /= nLen;
      ny /= nLen;
      const dot = Math.max(0.45, sPrev.nx * nx + sPrev.ny * ny);
      const adj = Math.min(1.8, 1 / dot);
      ctx.lineTo(pts[i][0] + nx * lateralOffset * adj, pts[i][1] + ny * lateralOffset * adj);
    }
  }

  const last = samplePolylineAt(poly, endDist, lateralOffset);
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
}

/**
 * Renders 2.5D top-down raised concrete curbs with directional lighting bevels,
 * corner fillets, and dark road-edge gutter ambient occlusion.
 */
export function renderProceduralCurbs(
  ctx: CanvasRenderingContext2D,
  roads: PreparedRoad[],
  hubs: IntersectionHub[],
  config: RoadGenerationConfig,
  lod: RoadRenderLod
): void {
  const curbW = Math.max(1.5, config.curbHeightPx);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Outer curb shadow edge (top/left sunlit concrete curb vs dark edge)
  ctx.strokeStyle = lod === 'overview' ? '#8c949e' : '#969ea8';
  for (const road of roads) {
    if (!road.hasCurb) continue;
    ctx.lineWidth = road.widthPixels + curbW * 2;
    for (const poly of road.polylines) {
      tracePolyline(ctx, poly.points);
      ctx.stroke();
    }
  }

  // Shaded 2.5D south-east curb bevel (for slightly tilted GTA top-down camera illusion)
  if (lod !== 'overview') {
    ctx.save();
    ctx.translate(1.2, 1.4);
    ctx.strokeStyle = 'rgba(20, 25, 34, 0.32)';
    for (const road of roads) {
      if (!road.hasCurb) continue;
      ctx.lineWidth = road.widthPixels + curbW * 1.4;
      for (const poly of road.polylines) {
        tracePolyline(ctx, poly.points);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Curb outer rounded fillets at intersection corners
  for (const hub of hubs) {
    if (!hub.hasCurb) continue;
    for (const f of hub.fillets) {
      if (!f.hasCurb) continue;
      ctx.strokeStyle = '#9aa2ac';
      ctx.lineWidth = curbW * 2.2;
      ctx.beginPath();
      ctx.moveTo(f.ax, f.ay);
      ctx.quadraticCurveTo(f.cx, f.cy, f.bx, f.by);
      ctx.stroke();
    }
  }

  ctx.restore();
}

/**
 * Renders subtle dark gutter AO shadow just inside the asphalt edge after asphalt is painted,
 * cleanly clipped outside intersection hubs so no gutter lines cut through junctions.
 */
export function renderProceduralCurbGutters(
  ctx: CanvasRenderingContext2D,
  roads: PreparedRoad[],
  markingBreaks: Map<string, PolylineBreakInterval[]>,
  config: RoadGenerationConfig,
  lod: RoadRenderLod
): void {
  if (lod === 'overview') return;

  ctx.save();
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(10, 13, 19, 0.42)';
  ctx.lineWidth = 2.0;

  for (const road of roads) {
    if (!road.hasCurb) continue;
    for (let polyIdx = 0; polyIdx < road.polylines.length; polyIdx++) {
      const poly = road.polylines[polyIdx];
      if (poly.points.length < 2) continue;
      const breaks = markingBreaks.get(`${road.id}:${polyIdx}`);
      const spans = subtractBreakIntervals(poly.totalLength, breaks);

      for (const span of spans) {
        for (const side of [-1, 1] as const) {
          strokeMiteredSpanOffset(ctx, poly, span.start, span.end, side * (road.halfWidth - 1));
        }
      }
    }
  }

  void config;
  ctx.restore();
}
