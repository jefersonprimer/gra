import type { CityMapData } from '../../world/districts/DistrictTypes';
import type { CityPolygonGeometry, CityRoadFeature, ImportedCityBundle } from '../city/CityTypes';
import { renderProceduralCurbGutters, renderProceduralCurbs } from './CurbGenerator';
import {
  analyzeIntersectionsAndCrosswalks,
  type CrosswalkPlacement,
  type IntersectionHub,
  type PolylineBreakInterval,
} from './IntersectionGenerator';
import {
  createSeededRng,
  hashRoadConfig,
  resolveRoadConfig,
  type PreparedRoad,
  type RoadGenerationConfig,
  type RoadProceduralOverride,
  type RoadRenderLod,
  type RoadSurfaceStyle,
} from './RoadConfig';
import {
  generateRoadDetailsForNetwork,
  renderRoadDetailsInChunk,
  renderRoadTireWearTracks,
  type RoadDetailItem,
} from './RoadDetailsGenerator';
import { prepareCityRoads } from './RoadGeometryGenerator';
import { renderProceduralRoadMarkings } from './RoadMarkingGenerator';
import { roadMaterialManager } from './RoadMaterialManager';
import { renderProceduralSidewalks } from './SidewalkGenerator';

const BUCKET_CELL = 400;

export interface OsmRoadRenderOptions {
  lod?: RoadRenderLod;
  roadConfig?: Partial<RoadGenerationConfig>;
  roadOverrides?: Record<string, RoadProceduralOverride>;
}

export interface PreparedRoadNetwork {
  configHash: string;
  config: RoadGenerationConfig;
  roads: PreparedRoad[];
  roadById: Map<string, PreparedRoad>;
  rawAreasByRoadId: Map<string, CityPolygonGeometry[]>;
  hubs: IntersectionHub[];
  crosswalks: CrosswalkPlacement[];
  markingBreaks: Map<string, PolylineBreakInterval[]>;
  details: RoadDetailItem[];
  roadBuckets: Map<string, PreparedRoad[]>;
  hubBuckets: Map<string, IntersectionHub[]>;
  crosswalkBuckets: Map<string, CrosswalkPlacement[]>;
  detailBuckets: Map<string, RoadDetailItem[]>;
}

function insertIntoBuckets<T>(
  buckets: Map<string, T[]>,
  item: T,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): void {
  const c0 = Math.floor(minX / BUCKET_CELL);
  const c1 = Math.floor(maxX / BUCKET_CELL);
  const r0 = Math.floor(minY / BUCKET_CELL);
  const r1 = Math.floor(maxY / BUCKET_CELL);
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const k = `${c},${r}`;
      let arr = buckets.get(k);
      if (!arr) {
        arr = [];
        buckets.set(k, arr);
      }
      arr.push(item);
    }
  }
}

function queryBuckets<T>(
  buckets: Map<string, T[]>,
  ox: number,
  oy: number,
  cw: number,
  ch: number,
  pad = 40
): T[] {
  const c0 = Math.floor((ox - pad) / BUCKET_CELL);
  const c1 = Math.floor((ox + cw + pad) / BUCKET_CELL);
  const r0 = Math.floor((oy - pad) / BUCKET_CELL);
  const r1 = Math.floor((oy + ch + pad) / BUCKET_CELL);
  const seen = new Set<T>();
  const out: T[] = [];
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const list = buckets.get(`${c},${r}`);
      if (!list) continue;
      for (const item of list) {
        if (!seen.has(item)) {
          seen.add(item);
          out.push(item);
        }
      }
    }
  }
  return out;
}

function pointToSegDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 0.001) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

function tracePolyline(ctx: CanvasRenderingContext2D, pts: Array<[number, number]>): void {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i][0], pts[i][1]);
  }
}

class ProceduralRoadGeneratorService {
  private networkCache = new WeakMap<
    CityRoadFeature[],
    { configHash: string; poisCount: number; network: PreparedRoadNetwork }
  >();

  getOrCreateNetwork(
    bundle: ImportedCityBundle,
    partialConfig?: Partial<RoadGenerationConfig>,
    overrides?: Record<string, RoadProceduralOverride>
  ): PreparedRoadNetwork {
    const config = resolveRoadConfig(partialConfig);
    const configHash = hashRoadConfig(config, overrides);
    const poisCount = bundle.pois?.pois?.length ?? 0;

    const cached = this.networkCache.get(bundle.roads.roads);
    if (cached && cached.configHash === configHash && cached.poisCount === poisCount) {
      return cached.network;
    }

    const roads = prepareCityRoads(bundle.roads.roads, config, overrides);
    const roadById = new Map<string, PreparedRoad>(roads.map((r) => [r.id, r]));
    const rawAreasByRoadId = new Map<string, CityPolygonGeometry[]>();
    for (const r of bundle.roads.roads) {
      if (r.areas && r.areas.length > 0) {
        rawAreasByRoadId.set(r.id, r.areas);
      }
    }

    const { hubs, crosswalks, markingBreaks } = analyzeIntersectionsAndCrosswalks(
      roads,
      bundle.pois?.pois,
      config
    );
    const details = generateRoadDetailsForNetwork(roads, hubs, config);

    const roadBuckets = new Map<string, PreparedRoad[]>();
    for (const road of roads) {
      insertIntoBuckets(roadBuckets, road, road.minX, road.minY, road.maxX, road.maxY);
    }

    const hubBuckets = new Map<string, IntersectionHub[]>();
    for (const hub of hubs) {
      insertIntoBuckets(hubBuckets, hub, hub.minX, hub.minY, hub.maxX, hub.maxY);
    }

    const crosswalkBuckets = new Map<string, CrosswalkPlacement[]>();
    for (const cw of crosswalks) {
      const pad = Math.max(cw.widthPx, cw.depthPx) * 0.6 + 12;
      insertIntoBuckets(crosswalkBuckets, cw, cw.x - pad, cw.y - pad, cw.x + pad, cw.y + pad);
    }

    const detailBuckets = new Map<string, RoadDetailItem[]>();
    for (const det of details) {
      const pad = Math.max(det.width, det.length) + 16;
      insertIntoBuckets(detailBuckets, det, det.x - pad, det.y - pad, det.x + pad, det.y + pad);
    }

    const network: PreparedRoadNetwork = {
      configHash,
      config,
      roads,
      roadById,
      rawAreasByRoadId,
      hubs,
      crosswalks,
      markingBreaks,
      details,
      roadBuckets,
      hubBuckets,
      crosswalkBuckets,
      detailBuckets,
    };

    this.networkCache.set(bundle.roads.roads, {
      configHash,
      poisCount,
      network,
    });
    return network;
  }

  /**
   * Renders all procedural roads, concrete sidewalks, 2.5D curbs, intersection aprons/fillets,
   * road markings, crosswalks, cracks, stains, drains, manholes, and speed bumps inside [ox, oy, cw, ch].
   */
  renderOsmRoadsToCanvas(
    ctx: CanvasRenderingContext2D,
    bundle: ImportedCityBundle,
    ox: number,
    oy: number,
    cw: number,
    ch: number,
    options: OsmRoadRenderOptions = {}
  ): void {
    const lod: RoadRenderLod = options.lod ?? 'high';
    const net = this.getOrCreateNetwork(bundle, options.roadConfig, options.roadOverrides);

    const localRoads = queryBuckets(net.roadBuckets, ox, oy, cw, ch, 80);
    if (localRoads.length === 0) return;

    // Keep consistent road priority order inside chunk
    localRoads.sort((a, b) => {
      const order = (r: PreparedRoad) =>
        r.category === 'service'
          ? 1
          : r.category === 'pedestrian' || r.category === 'cycle'
            ? 2
            : r.category === 'local'
              ? 3
              : r.category === 'arterial'
                ? 4
                : 5;
      return order(a) - order(b);
    });

    const localHubs = queryBuckets(net.hubBuckets, ox, oy, cw, ch, 80);
    const localCrosswalks = queryBuckets(net.crosswalkBuckets, ox, oy, cw, ch, 50);
    const localDetails =
      lod === 'overview' ? [] : queryBuckets(net.detailBuckets, ox, oy, cw, ch, 40);

    ctx.save();
    ctx.translate(-ox, -oy);

    // Pass 1: Sidewalks & pedestrian paved zones
    renderProceduralSidewalks(
      ctx,
      localRoads,
      localHubs,
      net.rawAreasByRoadId,
      net.config,
      lod
    );

    // Pass 2: 2.5D Concrete Curbs & rounded intersection corner curbs
    renderProceduralCurbs(ctx, localRoads, localHubs, net.config, lod);

    // Pass 3: Procedural Asphalt Roadways & Intersection Junction Pads / Corner Fillets
    this.renderAsphaltPass(ctx, localRoads, localHubs, net.config, lod);

    // Pass 4: Gutter AO, Tire Wear Ruts, Cracks, Stains, Drains, Manholes & Speed Bumps
    if (lod !== 'overview') {
      renderProceduralCurbGutters(ctx, localRoads, net.markingBreaks, net.config, lod);
      renderRoadTireWearTracks(ctx, localRoads, net.config, lod);
      renderRoadDetailsInChunk(ctx, localDetails, lod);
    }

    // Pass 5: Lane Markings, Centerlines, Arrows, Parking Stalls, Crosswalks & Stop Bars
    renderProceduralRoadMarkings(
      ctx,
      localRoads,
      localCrosswalks,
      net.markingBreaks,
      net.config,
      lod
    );

    ctx.restore();
  }

  private renderAsphaltPass(
    ctx: CanvasRenderingContext2D,
    roads: PreparedRoad[],
    hubs: IntersectionHub[],
    config: RoadGenerationConfig,
    lod: RoadRenderLod
  ): void {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const flatColors: Record<RoadSurfaceStyle, string> = {
      asphalt: '#1c2028',
      aged_asphalt: '#262b34',
      concrete: '#585e68',
      paving_stones: '#484d57',
      unpaved: '#564335',
      dirt: '#5b412e',
    };

    const getFill = (surf: RoadSurfaceStyle) =>
      lod === 'overview'
        ? flatColors[surf]
        : roadMaterialManager.getSurfaceFill(ctx, surf, config);

    for (const road of roads) {
      if (road.category === 'pedestrian') continue;
      if (road.category === 'cycle') {
        ctx.strokeStyle = '#33526e';
        ctx.lineWidth = Math.max(2, road.widthPixels);
        for (const poly of road.polylines) {
          tracePolyline(ctx, poly.points);
          ctx.stroke();
        }
        continue;
      }

      ctx.strokeStyle = getFill(road.surfaceStyle);
      ctx.lineWidth = Math.max(2, road.widthPixels);
      for (const poly of road.polylines) {
        tracePolyline(ctx, poly.points);
        ctx.stroke();
      }
    }

    // Smooth intersection junction aprons & curved corner fillets bridging width transitions
    for (const hub of hubs) {
      const fill = getFill(hub.dominantSurface);
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(hub.x, hub.y, hub.radius, 0, Math.PI * 2);
      ctx.fill();

      for (const f of hub.fillets) {
        ctx.beginPath();
        ctx.moveTo(hub.x, hub.y);
        ctx.lineTo(f.ax, f.ay);
        ctx.quadraticCurveTo(f.cx, f.cy, f.bx, f.by);
        ctx.closePath();
        ctx.fill();
      }
    }

    ctx.restore();
  }

  /**
   * Renders procedural asphalt, concrete slab sidewalks, curbs, crosswalks & details
   * for Liberty Bay (`roadCenters`) and Editor tile-grid (`terrainGrid`) maps so
   * every city mode shares consistent procedural surface quality without external assets.
   */
  renderProceduralLibertyBayRoads(
    ctx: CanvasRenderingContext2D,
    map: CityMapData,
    ox: number,
    oy: number,
    size: number,
    partialConfig?: Partial<RoadGenerationConfig>
  ): void {
    if (map.roadCenters.length === 0) return;
    const cfg = resolveRoadConfig(partialConfig ?? map.proceduralRoadConfig);
    const rw = map.roadWidth;
    const halfRw = rw * 0.5;
    const curbW = Math.max(2, cfg.curbHeightPx);
    const asphaltFill = roadMaterialManager.getSurfaceFill(ctx, 'aged_asphalt', cfg);
    const sidewalkFill = roadMaterialManager.getSidewalkFill(ctx, cfg);

    ctx.save();
    ctx.translate(-ox, -oy);

    // Concrete slab sidewalks base across full city block background
    ctx.fillStyle = sidewalkFill;
    ctx.fillRect(ox, oy, size, size);

    // Raised 2.5D curbs flanking roads
    ctx.fillStyle = '#969ea8';
    for (const rc of map.roadCenters) {
      if (rc + halfRw + curbW >= ox && rc - halfRw - curbW <= ox + size) {
        ctx.fillRect(rc - halfRw - curbW, oy, rw + curbW * 2, size);
      }
      if (rc + halfRw + curbW >= oy && rc - halfRw - curbW <= oy + size) {
        ctx.fillRect(ox, rc - halfRw - curbW, size, rw + curbW * 2);
      }
    }

    // Procedural asphalt strips
    ctx.fillStyle = asphaltFill;
    for (const rc of map.roadCenters) {
      if (rc + halfRw >= ox && rc - halfRw <= ox + size) {
        ctx.fillRect(rc - halfRw, oy, rw, size);
      }
      if (rc + halfRw >= oy && rc - halfRw <= oy + size) {
        ctx.fillRect(ox, rc - halfRw, size, rw);
      }
    }

    // Gutter AO lines along road sides
    ctx.strokeStyle = 'rgba(10, 13, 19, 0.45)';
    ctx.lineWidth = 2;
    for (const rc of map.roadCenters) {
      if (rc + halfRw >= ox && rc - halfRw <= ox + size) {
        ctx.beginPath();
        ctx.moveTo(rc - halfRw + 1, oy);
        ctx.lineTo(rc - halfRw + 1, oy + size);
        ctx.moveTo(rc + halfRw - 1, oy);
        ctx.lineTo(rc + halfRw - 1, oy + size);
        ctx.stroke();
      }
      if (rc + halfRw >= oy && rc - halfRw <= oy + size) {
        ctx.beginPath();
        ctx.moveTo(ox, rc - halfRw + 1);
        ctx.lineTo(ox + size, rc - halfRw + 1);
        ctx.moveTo(ox, rc + halfRw - 1);
        ctx.lineTo(ox + size, rc + halfRw - 1);
        ctx.stroke();
      }
    }

    // Center dashed yellow lines & deterministic drains/manholes/cracks along segments
    const rng = createSeededRng(cfg.seed ^ (Math.round(ox) * 73856093) ^ (Math.round(oy) * 19349663));
    ctx.strokeStyle = 'rgba(245, 185, 24, 0.85)';
    ctx.lineWidth = 2;
    ctx.setLineDash([14, 14]);
    for (const rc of map.roadCenters) {
      if (rc >= ox && rc <= ox + size) {
        ctx.beginPath();
        ctx.moveTo(rc, oy);
        ctx.lineTo(rc, oy + size);
        ctx.stroke();
      }
      if (rc >= oy && rc <= oy + size) {
        ctx.beginPath();
        ctx.moveTo(ox, rc);
        ctx.lineTo(ox + size, rc);
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);

    // Intersection asphalt pads, crosswalks & stop bars
    for (const rxCenter of map.roadCenters) {
      for (const ryCenter of map.roadCenters) {
        if (
          rxCenter + halfRw < ox - 36 ||
          rxCenter - halfRw > ox + size + 36 ||
          ryCenter + halfRw < oy - 36 ||
          ryCenter - halfRw > oy + size + 36
        ) {
          continue;
        }
        const ix = rxCenter - halfRw;
        const iy = ryCenter - halfRw;
        ctx.fillStyle = asphaltFill;
        ctx.fillRect(ix + 1, iy + 1, rw - 2, rw - 2);

        // Zebra crosswalks & stop bars on all 4 legs
        ctx.fillStyle = 'rgba(241, 245, 249, 0.78)';
        for (let s = 10; s < rw - 12; s += 12) {
          ctx.fillRect(ix + s, iy - 13, 6, 11);
          ctx.fillRect(ix + s, iy + rw + 2, 6, 11);
          ctx.fillRect(ix - 13, iy + s, 11, 6);
          ctx.fillRect(ix + rw + 2, iy + s, 11, 6);
        }
        ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
        ctx.fillRect(ix + rw * 0.5, iy - 19, rw * 0.5 - 3, 3);
        ctx.fillRect(ix + 3, iy + rw + 16, rw * 0.5 - 3, 3);
        ctx.fillRect(ix - 19, iy + 3, 3, rw * 0.5 - 3);
        ctx.fillRect(ix + rw + 16, iy + rw * 0.5, 3, rw * 0.5 - 3);
      }
    }

    // Subtle procedural drains, manhole lids & cracks inside chunk
    if (cfg.drainFrequency > 0.1 || cfg.crackIntensity > 0.1) {
      for (const rc of map.roadCenters) {
        if (rc + halfRw >= ox && rc - halfRw <= ox + size) {
          for (let y = oy + 70; y < oy + size - 70; y += 170) {
            if (map.roadCenters.some((other) => Math.abs(other - y) < halfRw + 28)) continue;
            if (rng() < cfg.drainFrequency * 0.85) {
              const side = rng() > 0.5 ? 1 : -1;
              const dx = rc + side * (halfRw - 5);
              ctx.fillStyle = '#181d25';
              ctx.fillRect(dx - 3, y - 6, 6, 12);
              ctx.strokeStyle = '#64748b';
              ctx.lineWidth = 0.8;
              ctx.strokeRect(dx - 3, y - 6, 6, 12);
            }
            if (rng() < cfg.drainFrequency * 0.65) {
              const mx = rc + (rng() - 0.5) * rw * 0.4;
              ctx.fillStyle = '#363d48';
              ctx.beginPath();
              ctx.arc(mx, y + 40, 4.5, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = '#141820';
              ctx.lineWidth = 1;
              ctx.stroke();
            }
          }
        }
      }
    }

    ctx.restore();
  }

  /**
   * Finds the nearest OSM road under a world point (used by Map Editor inspector).
   */
  hitTestRoad(
    bundle: ImportedCityBundle,
    worldX: number,
    worldY: number,
    partialConfig?: Partial<RoadGenerationConfig>,
    overrides?: Record<string, RoadProceduralOverride>
  ): PreparedRoad | null {
    const net = this.getOrCreateNetwork(bundle, partialConfig, overrides);
    const candidates = queryBuckets(net.roadBuckets, worldX - 40, worldY - 40, 80, 80, 20);
    let best: PreparedRoad | null = null;
    let bestDist = Infinity;

    for (const road of candidates) {
      const tol = Math.max(12, road.halfWidth + 8);
      for (const poly of road.polylines) {
        if (
          worldX < poly.minX ||
          worldX > poly.maxX ||
          worldY < poly.minY ||
          worldY > poly.maxY
        ) {
          continue;
        }
        for (let i = 0; i < poly.points.length - 1; i++) {
          const d = pointToSegDist(
            worldX,
            worldY,
            poly.points[i][0],
            poly.points[i][1],
            poly.points[i + 1][0],
            poly.points[i + 1][1]
          );
          if (d <= tol && d < bestDist) {
            bestDist = d;
            best = road;
          }
        }
      }
    }
    return best;
  }

  invalidateCache(): void {
    this.networkCache = new WeakMap();
    roadMaterialManager.invalidateAll();
  }
}

export const proceduralRoadGenerator = new ProceduralRoadGeneratorService();
