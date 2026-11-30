import type { CityPolygonGeometry } from '../city/CityTypes';
import type { IntersectionHub } from './IntersectionGenerator';
import type { PreparedRoad, RoadGenerationConfig, RoadRenderLod } from './RoadConfig';
import { roadMaterialManager } from './RoadMaterialManager';

function tracePolyline(ctx: CanvasRenderingContext2D, pts: Array<[number, number]>): void {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i][0], pts[i][1]);
  }
}

function tracePolyArea(ctx: CanvasRenderingContext2D, poly: CityPolygonGeometry): void {
  const ring = poly.outer;
  if (ring.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(ring[0][0], ring[0][1]);
  for (let i = 1; i < ring.length; i++) {
    ctx.lineTo(ring[i][0], ring[i][1]);
  }
  ctx.closePath();
  for (const hole of poly.holes) {
    if (hole.length < 3) continue;
    ctx.moveTo(hole[0][0], hole[0][1]);
    for (let i = 1; i < hole.length; i++) {
      ctx.lineTo(hole[i][0], hole[i][1]);
    }
    ctx.closePath();
  }
}

/**
 * Renders interlocking concrete paver sidewalks with terracotta tactile paver strips on neighborhood streets,
 * and iconic Copacabana black-and-white wave mosaic sidewalks along major arteries and boulevards.
 */
export function renderProceduralSidewalks(
  ctx: CanvasRenderingContext2D,
  roads: PreparedRoad[],
  hubs: IntersectionHub[],
  rawAreasByRoadId: Map<string, CityPolygonGeometry[]>,
  config: RoadGenerationConfig,
  lod: RoadRenderLod
): void {
  if (config.sidewalkWidthPx < 2) return;

  const sidewalkFill =
    lod === 'overview' ? '#beb8af' : roadMaterialManager.getSidewalkFill(ctx, config);
  const copacabanaFill =
    lod === 'overview' ? '#dcd6ca' : roadMaterialManager.getCopacabanaPaverFill(ctx, config);
  const paverFill =
    lod === 'overview' ? '#8f8c86' : roadMaterialManager.getPedestrianPaverFill(ctx, config);

  const isBoulevard = (r: PreparedRoad) =>
    r.category === 'highway' || r.highway === 'primary' || r.highway === 'trunk';

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. Soft ambient drop shadow beneath outer sidewalk slab rim (2.5D separation from lots/grass)
  if (lod !== 'overview') {
    ctx.strokeStyle = 'rgba(8, 11, 16, 0.38)';
    for (const road of roads) {
      if (!road.hasSidewalk) continue;
      ctx.lineWidth = road.widthPixels + (config.curbHeightPx + config.sidewalkWidthPx) * 2 + 5;
      for (const poly of road.polylines) {
        tracePolyline(ctx, poly.points);
        ctx.stroke();
      }
    }
  }

  // 2a. Standard warm concrete interlocking paver sidewalks
  ctx.strokeStyle = sidewalkFill;
  for (const road of roads) {
    if (!road.hasSidewalk || isBoulevard(road)) continue;
    ctx.lineWidth = road.widthPixels + (config.curbHeightPx + config.sidewalkWidthPx) * 2;
    for (const poly of road.polylines) {
      tracePolyline(ctx, poly.points);
      ctx.stroke();
    }
  }

  // 2b. Terracotta-red tactile/accent paver edge band along urban concrete sidewalks (matches Ref #3 & #10)
  if (lod === 'high' && config.sidewalkWidthPx >= 12) {
    ctx.strokeStyle = 'rgba(196, 78, 66, 0.86)';
    for (const road of roads) {
      if (!road.hasSidewalk || isBoulevard(road) || road.category === 'service') continue;
      ctx.lineWidth = road.widthPixels + (config.curbHeightPx + 7.5) * 2;
      for (const poly of road.polylines) {
        tracePolyline(ctx, poly.points);
        ctx.stroke();
      }
    }
    // Restore inner curb margin of regular pavers right between red tactile stripe and curb
    ctx.strokeStyle = sidewalkFill;
    for (const road of roads) {
      if (!road.hasSidewalk || isBoulevard(road) || road.category === 'service') continue;
      ctx.lineWidth = road.widthPixels + (config.curbHeightPx + 3.2) * 2;
      for (const poly of road.polylines) {
        tracePolyline(ctx, poly.points);
        ctx.stroke();
      }
    }
  }

  // 2c. Copacabana Portuguese mosaic sidewalks along highways & major avenues (matches Ref #2-#9)
  ctx.strokeStyle = copacabanaFill;
  for (const road of roads) {
    if (!road.hasSidewalk || !isBoulevard(road)) continue;
    ctx.lineWidth = road.widthPixels + (config.curbHeightPx + config.sidewalkWidthPx * 1.15) * 2;
    for (const poly of road.polylines) {
      tracePolyline(ctx, poly.points);
      ctx.stroke();
    }
  }

  // 3. Smooth flared junction sidewalk corners at intersections
  for (const hub of hubs) {
    if (!hub.hasSidewalk) continue;
    ctx.fillStyle = sidewalkFill;
    ctx.beginPath();
    ctx.arc(hub.x, hub.y, hub.radius + config.curbHeightPx + config.sidewalkWidthPx * 0.9, 0, Math.PI * 2);
    ctx.fill();
  }

  // 4. Pedestrian-only paved plazas / walkways
  for (const road of roads) {
    if (road.category !== 'pedestrian') continue;
    const areas = rawAreasByRoadId.get(road.id);
    if (areas && areas.length > 0) {
      ctx.fillStyle = paverFill;
      for (const area of areas) {
        tracePolyArea(ctx, area);
        ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(203, 213, 225, 0.42)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    }
    if (road.polylines.length > 0) {
      ctx.strokeStyle = paverFill;
      ctx.lineWidth = road.widthPixels;
      for (const poly of road.polylines) {
        tracePolyline(ctx, poly.points);
        ctx.stroke();
      }
    }
  }

  ctx.restore();
}
