import type { CrosswalkPlacement, PolylineBreakInterval } from './IntersectionGenerator';
import type { PreparedPolyline, PreparedRoad, RoadGenerationConfig, RoadRenderLod } from './RoadConfig';
import { samplePolylineAt } from './RoadGeometryGenerator';

interface IntervalSpan {
  start: number;
  end: number;
}

function subtractBreakIntervals(
  totalLength: number,
  breaks: PolylineBreakInterval[] | undefined
): IntervalSpan[] {
  if (!breaks || breaks.length === 0) {
    return totalLength > 2 ? [{ start: 0, end: totalLength }] : [];
  }
  const spans: IntervalSpan[] = [];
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

function strokePolylineIntervalOffset(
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

  // Step through interior vertices between startDist and endDist using averaged vertex normals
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
      // Clamp miter boost on sharp corners
      const dot = Math.max(0.45, sPrev.nx * nx + sPrev.ny * ny);
      const adj = Math.min(1.8, 1 / dot);
      ctx.lineTo(pts[i][0] + nx * lateralOffset * adj, pts[i][1] + ny * lateralOffset * adj);
    }
  }

  const last = samplePolylineAt(poly, endDist, lateralOffset);
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
}

function drawDirectionalArrow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  tx: number,
  ty: number,
  scale = 1,
  variant: 'straight' | 'turn_hint' = 'straight'
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(ty, tx));
  ctx.scale(scale, scale);

  ctx.fillStyle = 'rgba(241, 245, 249, 0.72)';
  // Arrow shaft + arrowhead pointing +X
  ctx.beginPath();
  ctx.moveTo(-10, -1.6);
  ctx.lineTo(3, -1.6);
  ctx.lineTo(3, -4.6);
  ctx.lineTo(11, 0);
  ctx.lineTo(3, 4.6);
  ctx.lineTo(3, 1.6);
  ctx.lineTo(-10, 1.6);
  ctx.closePath();
  ctx.fill();

  if (variant === 'turn_hint') {
    ctx.beginPath();
    ctx.moveTo(-3, 1.5);
    ctx.lineTo(1, 5.5);
    ctx.lineTo(4, 3.8);
    ctx.lineTo(-1, 0);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Renders geometry-following road markings: yellow centerlines, white dashed lane dividers,
 * shoulder edge lines, crosswalks, stop bars, directional arrows, and roadside parking stalls.
 */
export function renderProceduralRoadMarkings(
  ctx: CanvasRenderingContext2D,
  roads: PreparedRoad[],
  crosswalks: CrosswalkPlacement[],
  markingBreaks: Map<string, PolylineBreakInterval[]>,
  config: RoadGenerationConfig,
  lod: RoadRenderLod
): void {
  if (config.markingDensity <= 0.02) return;

  ctx.save();
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';

  const paintAlphaMod = 0.88 - config.wearIntensity * 0.18;

  for (const road of roads) {
    if (!road.showMarkings) continue;

    for (let polyIdx = 0; polyIdx < road.polylines.length; polyIdx++) {
      const poly = road.polylines[polyIdx];
      const breaks = markingBreaks.get(`${road.id}:${polyIdx}`);
      const spans = subtractBreakIntervals(poly.totalLength, breaks);
      if (spans.length === 0) continue;

      const isHighwayOrMajor = road.category === 'highway' || road.highway === 'primary' || road.highway === 'secondary';
      const isDoubleYellow = !road.oneway && isHighwayOrMajor && road.widthPixels >= 42;
      const isMultiLanePerDir = road.oneway ? road.lanes >= 2 && road.widthPixels >= 44 : road.lanes >= 4 && road.widthPixels >= 68;

      for (const span of spans) {
        const spanLen = span.end - span.start;
        if (spanLen < 12) continue;

        // 1. Shoulder edge lines on highways & primaries
        if ((road.category === 'highway' || road.highway === 'primary') && road.widthPixels >= 52) {
          ctx.setLineDash([]);
          ctx.strokeStyle = `rgba(241, 245, 249, ${(0.55 * paintAlphaMod).toFixed(2)})`;
          ctx.lineWidth = 1.5;
          const edgeOff = road.halfWidth - 4.5;
          strokePolylineIntervalOffset(ctx, poly, span.start, span.end, edgeOff);
          strokePolylineIntervalOffset(ctx, poly, span.start, span.end, -edgeOff);
        }

        // 2. Centerlines (two-way roads)
        if (!road.oneway && road.widthPixels >= 34) {
          if (isDoubleYellow) {
            ctx.setLineDash([]);
            ctx.strokeStyle = `rgba(245, 190, 28, ${(0.94 * paintAlphaMod).toFixed(2)})`;
            ctx.lineWidth = 1.9;
            strokePolylineIntervalOffset(ctx, poly, span.start, span.end, -2.2);
            strokePolylineIntervalOffset(ctx, poly, span.start, span.end, 2.2);
          } else {
            ctx.setLineDash([12, 12]);
            ctx.strokeStyle = `rgba(245, 190, 28, ${(0.88 * paintAlphaMod).toFixed(2)})`;
            ctx.lineWidth = 1.75;
            strokePolylineIntervalOffset(ctx, poly, span.start, span.end, 0);
            ctx.setLineDash([]);
          }
        }

        // 3. White dashed lane dividers (multi-lane roads / one-way streets)
        if (isMultiLanePerDir) {
          ctx.setLineDash([10, 14]);
          ctx.strokeStyle = `rgba(241, 245, 249, ${(0.68 * paintAlphaMod).toFixed(2)})`;
          ctx.lineWidth = 1.3;
          if (road.oneway) {
            const laneCount = Math.min(3, road.lanes);
            for (let l = 1; l < laneCount; l++) {
              const offset = -road.halfWidth + (road.widthPixels * l) / laneCount;
              strokePolylineIntervalOffset(ctx, poly, span.start, span.end, offset);
            }
          } else {
            const laneMid = road.halfWidth * 0.5;
            strokePolylineIntervalOffset(ctx, poly, span.start, span.end, laneMid);
            strokePolylineIntervalOffset(ctx, poly, span.start, span.end, -laneMid);
          }
          ctx.setLineDash([]);
        }

        // 4. Directional arrows (close/medium LOD only)
        if (
          lod !== 'overview' &&
          config.showDirectionalArrows &&
          road.showArrows &&
          config.markingDensity >= 0.35 &&
          spanLen >= 86
        ) {
          const laneSign = road.oneway ? 0 : 0.45;
          const step = Math.max(120, Math.round(210 - config.markingDensity * 75));
          for (let d = span.start + 46; d < span.end - 38; d += step) {
            if (road.oneway) {
              const s = samplePolylineAt(poly, d, 0);
              drawDirectionalArrow(ctx, s.x, s.y, s.tx, s.ty, Math.min(1.05, road.widthPixels / 48));
            } else {
              const offset = road.halfWidth * laneSign;
              const sFwd = samplePolylineAt(poly, d, offset);
              drawDirectionalArrow(ctx, sFwd.x, sFwd.y, sFwd.tx, sFwd.ty, 0.8);
              const sRev = samplePolylineAt(poly, d, -offset);
              drawDirectionalArrow(ctx, sRev.x, sRev.y, -sRev.tx, -sRev.ty, 0.8);
            }
          }
        }

        // 5. Roadside parallel parking bay stalls (local/commercial straight stretches away from junctions)
        if (
          lod === 'high' &&
          road.showParking &&
          config.showParkingMarkings &&
          config.markingDensity >= 0.5 &&
          spanLen >= 130 &&
          road.widthPixels >= 38
        ) {
          const bayStep = 44;
          const stallDepth = 6.5;
          const curbEdge = road.halfWidth - 2;
          ctx.setLineDash([]);
          ctx.strokeStyle = `rgba(226, 232, 240, ${(0.42 * paintAlphaMod).toFixed(2)})`;
          ctx.lineWidth = 1.2;

          for (let d = span.start + 38; d <= span.end - 44; d += bayStep) {
            const p0 = samplePolylineAt(poly, d, curbEdge);
            const p1 = samplePolylineAt(poly, d, curbEdge - stallDepth);
            const p2 = samplePolylineAt(poly, d + 10, curbEdge - stallDepth);
            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
            ctx.stroke();

            if (!road.oneway && road.widthPixels >= 44) {
              const q0 = samplePolylineAt(poly, d, -curbEdge);
              const q1 = samplePolylineAt(poly, d, -curbEdge + stallDepth);
              const q2 = samplePolylineAt(poly, d + 10, -curbEdge + stallDepth);
              ctx.beginPath();
              ctx.moveTo(q0.x, q0.y);
              ctx.lineTo(q1.x, q1.y);
              ctx.lineTo(q2.x, q2.y);
              ctx.stroke();
            }
          }
        }
      }
    }
  }

  // 6. Intersection & OSM Crosswalks + White Stop Lines (linhas de retenção)
  ctx.setLineDash([]);
  for (const cw of crosswalks) {
    ctx.save();
    ctx.translate(cw.x, cw.y);
    ctx.rotate(Math.atan2(cw.ty, cw.tx));

    const halfW = cw.widthPx * 0.5;
    const halfD = cw.depthPx * 0.5;
    const stripePitch = 7.0;
    const stripeThick = 3.6;

    ctx.fillStyle = `rgba(244, 246, 250, ${(0.88 * paintAlphaMod).toFixed(2)})`;
    for (let y = -halfW + 1.5; y <= halfW - 2.5; y += stripePitch) {
      ctx.fillRect(-halfD, y - stripeThick * 0.5, cw.depthPx, stripeThick);
    }

    if (cw.hasStopLine) {
      ctx.fillStyle = `rgba(248, 250, 252, ${(0.92 * paintAlphaMod).toFixed(2)})`;
      if (cw.oneway) {
        ctx.fillRect(cw.stopLineOffsetPx * cw.onewaySign - 1.6, -halfW, 3.2, cw.widthPx);
      } else {
        ctx.fillRect(cw.stopLineOffsetPx - 1.6, 2, 3.2, halfW - 2);
        if (lod === 'high' && cw.widthPx >= 46) {
          ctx.save();
          ctx.translate(cw.stopLineOffsetPx + 11, halfW * 0.52);
          ctx.rotate(-Math.PI * 0.5);
          ctx.fillStyle = `rgba(244, 246, 250, ${(0.76 * paintAlphaMod).toFixed(2)})`;
          ctx.font = 'bold 7.5px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('PARE', 0, 0);
          ctx.restore();
        }
      }
    }
    ctx.restore();
  }

  ctx.restore();
}
