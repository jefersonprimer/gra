import type { GeoJsonObject } from 'geojson';
import type { Vec2 } from '../../engine/core/Types';
import type {
  BuildingFootprint,
  CityMapData,
  DistrictDefinition,
  DistrictId,
  GasStationPump,
  MapCollisionBox,
  MapPedEdge,
  MapPedNode,
  MapPropObject,
  MapRoadEdge,
  MapTrafficSignal,
  ParkedVehicleSpot,
  PickupSpawn,
  RoadNode,
  TileTerrainType,
} from '../../world/districts/DistrictTypes';
import {
  FREDERICO_WESTPHALEN_CONFIG,
  OSM_LAYER_DEFINITIONS,
  type CityAreasJson,
  type CityBuildingsJson,
  type CityMetadataJson,
  type CityPoisJson,
  type CityPolygonGeometry,
  type CityRoadFeature,
  type CityRoadsJson,
  type ImportedCityBundle,
  type OsmLayerId,
  type XY,
} from './CityTypes';
import { convertLayeredGeoJsonToCityBundle } from './GeoJsonConverter';
import { proceduralRoadGenerator } from '../roads/ProceduralRoadGenerator';

export const BUILTIN_FREDERICO_MAP_ID = 'builtin_frederico_osm';

export interface OsmPlayableOptions {
  worldScale?: number;
  tileSize?: number;
  id?: string;
}

function pointInRing(px: number, py: number, ring: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPolygon(px: number, py: number, poly: CityPolygonGeometry): boolean {
  if (!pointInRing(px, py, poly.outer)) return false;
  for (const hole of poly.holes) {
    if (pointInRing(px, py, hole)) return false;
  }
  return true;
}

function scaleBundle(bundle: ImportedCityBundle, scale: number): ImportedCityBundle {
  const scaleXY = ([x, y]: XY): XY => [
    Math.round(x * scale * 100) / 100,
    Math.round(y * scale * 100) / 100,
  ];
  const scalePoly = (poly: CityPolygonGeometry): CityPolygonGeometry => ({
    outer: poly.outer.map(scaleXY),
    holes: poly.holes.map((h) => h.map(scaleXY)),
  });

  const minRoadWidthPx = (cat: CityRoadFeature['category'], rawPx: number): number => {
    const scaled = rawPx * scale;
    if (cat === 'highway') return Math.max(108, scaled);
    if (cat === 'arterial') return Math.max(84, scaled);
    if (cat === 'local') return Math.max(68, scaled);
    if (cat === 'service') return Math.max(40, scaled);
    if (cat === 'pedestrian') return Math.max(32, scaled);
    return Math.max(26, scaled);
  };

  return {
    metadata: {
      ...bundle.metadata,
      pixelsPerMeter: bundle.metadata.pixelsPerMeter * scale,
      dimensionsPixels: {
        width: Math.round(bundle.metadata.dimensionsPixels.width * scale),
        height: Math.round(bundle.metadata.dimensionsPixels.height * scale),
      },
    },
    roads: {
      ...bundle.roads,
      pixelsPerMeter: bundle.roads.pixelsPerMeter * scale,
      roads: bundle.roads.roads.map((r) => ({
        ...r,
        widthPixels: Math.round(minRoadWidthPx(r.category, r.widthPixels) * 10) / 10,
        lines: r.lines.map((line) => line.map(scaleXY)),
        areas: r.areas?.map(scalePoly),
        points: r.points?.map(scaleXY),
      })),
    },
    buildings: {
      ...bundle.buildings,
      pixelsPerMeter: bundle.buildings.pixelsPerMeter * scale,
      buildings: bundle.buildings.buildings.map((b) => ({
        ...b,
        polygons: b.polygons.map(scalePoly),
        points: b.points?.map(scaleXY),
        bounds: {
          minX: b.bounds.minX * scale,
          minY: b.bounds.minY * scale,
          maxX: b.bounds.maxX * scale,
          maxY: b.bounds.maxY * scale,
        },
      })),
    },
    areas: {
      ...bundle.areas,
      pixelsPerMeter: bundle.areas.pixelsPerMeter * scale,
      areas: bundle.areas.areas.map((a) => ({
        ...a,
        widthPixels: a.widthPixels ? a.widthPixels * scale : undefined,
        polygons: a.polygons.map(scalePoly),
        lines: a.lines?.map((line) => line.map(scaleXY)),
        points: a.points?.map(scaleXY),
      })),
    },
    pois: bundle.pois
      ? {
          ...bundle.pois,
          pixelsPerMeter: bundle.pois.pixelsPerMeter * scale,
          pois: bundle.pois.pois.map((p) => ({
            ...p,
            x: Math.round(p.x * scale * 100) / 100,
            y: Math.round(p.y * scale * 100) / 100,
            lines: p.lines?.map((line) => line.map(scaleXY)),
            polygons: p.polygons?.map(scalePoly),
          })),
        }
      : undefined,
  };
}

/**
 * Decomposes angled OSM building footprints into tight axis-aligned collision boxes
 * so vehicles & pedestrians collide accurately with diagonal buildings without clipping streets.
 */
function buildCollisionsFromOsmBuildings(scaled: ImportedCityBundle): MapCollisionBox[] {
  const boxes: MapCollisionBox[] = [];
  const cell = 24;
  let colIdx = 1;

  for (const b of scaled.buildings.buildings) {
    const label = b.name ?? b.buildingType ?? 'Edifício OSM';
    for (const poly of b.polygons) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const [x, y] of poly.outer) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      if (!Number.isFinite(minX)) continue;

      const x0 = Math.floor(minX / cell) * cell;
      const y0 = Math.floor(minY / cell) * cell;
      const x1 = Math.ceil(maxX / cell) * cell;
      const y1 = Math.ceil(maxY / cell) * cell;

      let addedForPoly = 0;
      for (let y = y0; y < y1; y += cell) {
        let runStart: number | null = null;
        for (let x = x0; x <= x1; x += cell) {
          const inside = x < x1 && pointInPolygon(x + cell * 0.5, y + cell * 0.5, poly);
          if (inside && runStart === null) {
            runStart = x;
          } else if (!inside && runStart !== null) {
            boxes.push({
              id: `osm_col_${colIdx++}`,
              x: runStart,
              y,
              w: x - runStart,
              h: cell,
              label,
            });
            addedForPoly++;
            runStart = null;
          }
        }
      }

      // Fallback tight center box for tiny sheds smaller than one cell
      if (addedForPoly === 0 && maxX - minX >= 10 && maxY - minY >= 10) {
        const w = Math.max(20, (maxX - minX) * 0.72);
        const h = Math.max(20, (maxY - minY) * 0.72);
        boxes.push({
          id: `osm_col_${colIdx++}`,
          x: (minX + maxX) * 0.5 - w * 0.5,
          y: (minY + maxY) * 0.5 - h * 0.5,
          w,
          h,
          label,
        });
      }
    }
  }

  // Decompose water areas (lakes, ponds, rivers) into solid boundary boxes so vehicles stay on land/bridges
  const waterCell = 36;
  for (const area of scaled.areas.areas) {
    if (area.category !== 'water' && area.category !== 'lake' && area.category !== 'river') {
      continue;
    }
    const label = area.name ?? 'Água OSM';
    for (const poly of area.polygons) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const [x, y] of poly.outer) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      if (!Number.isFinite(minX)) continue;
      const x0 = Math.floor(minX / waterCell) * waterCell;
      const y0 = Math.floor(minY / waterCell) * waterCell;
      const x1 = Math.ceil(maxX / waterCell) * waterCell;
      const y1 = Math.ceil(maxY / waterCell) * waterCell;

      for (let y = y0; y < y1; y += waterCell) {
        let runStart: number | null = null;
        for (let x = x0; x <= x1; x += waterCell) {
          const inside = x < x1 && pointInPolygon(x + waterCell * 0.5, y + waterCell * 0.5, poly);
          if (inside && runStart === null) {
            runStart = x;
          } else if (!inside && runStart !== null) {
            boxes.push({
              id: `osm_water_${colIdx++}`,
              x: runStart,
              y,
              w: x - runStart,
              h: waterCell,
              label,
            });
            runStart = null;
          }
        }
      }
    }
  }

  return boxes;
}

function pointHitsCollisions(
  x: number,
  y: number,
  pad: number,
  collisions: MapCollisionBox[]
): boolean {
  for (let i = 0; i < collisions.length; i++) {
    const c = collisions[i];
    if (x >= c.x - pad && x <= c.x + c.w + pad && y >= c.y - pad && y <= c.y + c.h + pad) {
      return true;
    }
  }
  return false;
}

interface RawGraphNode {
  id: string;
  x: number;
  y: number;
  neighbors: Set<string>;
}

interface RawDirectedEdge {
  from: string;
  to: string;
  bidirectional: boolean;
  lanes: 1 | 2;
  roadType: 'street' | 'avenue';
  widthPixels: number;
}

function buildRoadAndPedestrianNetwork(
  scaled: ImportedCityBundle,
  worldW: number,
  worldH: number,
  collisions: MapCollisionBox[]
): {
  roadNodes: RoadNode[];
  roadEdges: MapRoadEdge[];
  trafficSignals: MapTrafficSignal[];
  pedNodes: MapPedNode[];
  pedEdges: MapPedEdge[];
  parkedSpots: ParkedVehicleSpot[];
} {
  const snapPx = 4;
  const nodeByKey = new Map<string, RawGraphNode>();
  const rawNodes: RawGraphNode[] = [];
  const rawEdges: RawDirectedEdge[] = [];
  let nid = 1;

  const getOrCreateNode = (x: number, y: number): RawGraphNode => {
    const gx = Math.round(x / snapPx) * snapPx;
    const gy = Math.round(y / snapPx) * snapPx;
    const key = `${gx},${gy}`;
    const existing = nodeByKey.get(key);
    if (existing) return existing;
    const node: RawGraphNode = {
      id: `osm_rn_${nid++}`,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      neighbors: new Set(),
    };
    nodeByKey.set(key, node);
    rawNodes.push(node);
    return node;
  };

  for (const road of scaled.roads.roads) {
    if (road.category === 'pedestrian' || road.category === 'cycle' || road.category === 'service') {
      continue;
    }
    const roadType: 'street' | 'avenue' =
      road.category === 'highway' || road.category === 'arterial' ? 'avenue' : 'street';
    const lanes: 1 | 2 = road.category === 'highway' ? 2 : 1;

    for (const line of road.lines) {
      for (let i = 0; i < line.length - 1; i++) {
        const a = getOrCreateNode(line[i][0], line[i][1]);
        const b = getOrCreateNode(line[i + 1][0], line[i + 1][1]);
        if (a.id === b.id) continue;
        a.neighbors.add(b.id);
        b.neighbors.add(a.id);
        rawEdges.push({
          from: a.id,
          to: b.id,
          bidirectional: !road.oneway,
          lanes,
          roadType,
          widthPixels: road.widthPixels,
        });
      }
    }
  }

  // Simplify degree-2 collinear/gentle curve pass-through vertices to keep node graph clean & responsive
  const nodeMap = new Map(rawNodes.map((n) => [n.id, n]));
  const removed = new Set<string>();

  let changed = true;
  while (changed) {
    changed = false;
    for (const node of rawNodes) {
      if (removed.has(node.id)) continue;
      if (node.neighbors.size !== 2) continue;

      const [idA, idB] = Array.from(node.neighbors);
      const nA = nodeMap.get(idA);
      const nB = nodeMap.get(idB);
      if (!nA || !nB || idA === idB) continue;

      // Never merge if node sits right on map border
      if (node.x <= 4 || node.x >= worldW - 4 || node.y <= 4 || node.y >= worldH - 4) continue;

      const e1Idx = rawEdges.findIndex(
        (e) => (e.from === idA && e.to === node.id) || (e.from === node.id && e.to === idA)
      );
      const e2Idx = rawEdges.findIndex(
        (e) => (e.from === idB && e.to === node.id) || (e.from === node.id && e.to === idB)
      );
      if (e1Idx < 0 || e2Idx < 0 || e1Idx === e2Idx) continue;

      const e1 = rawEdges[e1Idx];
      const e2 = rawEdges[e2Idx];
      // Must share directionality & road type
      if (e1.bidirectional !== e2.bidirectional || e1.roadType !== e2.roadType) continue;
      if (!e1.bidirectional) {
        const sameFlow =
          (e1.from === idA && e1.to === node.id && e2.from === node.id && e2.to === idB) ||
          (e2.from === idB && e2.to === node.id && e1.from === node.id && e1.to === idA);
        if (!sameFlow) continue;
      }

      const v1x = node.x - nA.x;
      const v1y = node.y - nA.y;
      const v2x = nB.x - node.x;
      const v2y = nB.y - node.y;
      const l1 = Math.hypot(v1x, v1y);
      const l2 = Math.hypot(v2x, v2y);
      if (l1 < 1 || l2 < 1) continue;

      const dot = (v1x * v2x + v1y * v2y) / (l1 * l2);
      const chordLen = Math.hypot(nB.x - nA.x, nB.y - nA.y);
      // Merge nearly straight segments or tiny sub-36px kinks, keep sharp corners & long curves
      const isGentle = dot > 0.935 && chordLen < 420;
      const isTinyKink = (l1 < 32 || l2 < 32) && dot > 0.72;
      if (!isGentle && !isTinyKink) continue;

      const mergedFrom =
        !e1.bidirectional && e2.from === idB && e2.to === node.id ? idB : idA;
      const mergedTo = mergedFrom === idA ? idB : idA;

      // Avoid creating duplicate edge if A-B already connected directly
      const alreadyLinked = rawEdges.some(
        (e, idx) =>
          idx !== e1Idx &&
          idx !== e2Idx &&
          ((e.from === mergedFrom && e.to === mergedTo) ||
            (e.from === mergedTo && e.to === mergedFrom))
      );
      if (alreadyLinked) continue;

      removed.add(node.id);
      nA.neighbors.delete(node.id);
      nB.neighbors.delete(node.id);
      nA.neighbors.add(idB);
      nB.neighbors.add(idA);

      const maxIdx = Math.max(e1Idx, e2Idx);
      const minIdx = Math.min(e1Idx, e2Idx);
      rawEdges.splice(maxIdx, 1);
      rawEdges.splice(minIdx, 1);
      rawEdges.push({
        from: mergedFrom,
        to: mergedTo,
        bidirectional: e1.bidirectional,
        lanes: e1.lanes,
        roadType: e1.roadType,
        widthPixels: Math.max(e1.widthPixels, e2.widthPixels),
      });
      changed = true;
    }
  }

  // Deduplicate edges and prevent one-way border dead-end traps (where outDegree === 0 or inDegree === 0)
  const finalNodes = rawNodes.filter((n) => !removed.has(n.id) && n.neighbors.size > 0);
  const edgeDedup = new Map<string, RawDirectedEdge>();
  for (const e of rawEdges) {
    if (removed.has(e.from) || removed.has(e.to) || e.from === e.to) continue;
    const key = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
    const prev = edgeDedup.get(key);
    if (!prev) {
      edgeDedup.set(key, { ...e });
    } else if (e.bidirectional || prev.from !== e.from) {
      prev.bidirectional = true;
    }
  }

  const finalRawEdges = Array.from(edgeDedup.values());

  // Make terminal dead-end one-way stubs bidirectional so traffic never stalls at map clip boundaries
  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  for (const e of finalRawEdges) {
    outDeg.set(e.from, (outDeg.get(e.from) ?? 0) + 1);
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
    if (e.bidirectional) {
      outDeg.set(e.to, (outDeg.get(e.to) ?? 0) + 1);
      inDeg.set(e.from, (inDeg.get(e.from) ?? 0) + 1);
    }
  }
  for (const e of finalRawEdges) {
    if (!e.bidirectional) {
      const toDead = (outDeg.get(e.to) ?? 0) === 0;
      const fromDead = (inDeg.get(e.from) ?? 0) === 0;
      if (toDead || fromDead) {
        e.bidirectional = true;
      }
    }
  }

  const roadNodes: RoadNode[] = finalNodes.map((n) => ({
    id: n.id,
    x: n.x,
    y: n.y,
    col: Math.round(n.x / 50),
    row: Math.round(n.y / 50),
  }));

  const roadEdges: MapRoadEdge[] = finalRawEdges.map((e, idx) => ({
    id: `osm_re_${idx + 1}`,
    fromNodeId: e.from,
    toNodeId: e.to,
    bidirectional: e.bidirectional,
    lanes: e.lanes,
    roadType: e.roadType,
  }));

  // Traffic signals at major intersections (degree >= 3, involving arterial/highway, spaced >= 240px)
  const finalNodeMap = new Map(finalNodes.map((n) => [n.id, n]));
  const trafficSignals: MapTrafficSignal[] = [];
  const nodeHasAvenue = new Set<string>();
  for (const e of finalRawEdges) {
    if (e.roadType === 'avenue') {
      nodeHasAvenue.add(e.from);
      nodeHasAvenue.add(e.to);
    }
  }

  for (const n of finalNodes) {
    if (n.neighbors.size < 3 || !nodeHasAvenue.has(n.id)) continue;
    const tooClose = trafficSignals.some((s) => Math.hypot(s.x - n.x, s.y - n.y) < 240);
    if (tooClose) continue;
    trafficSignals.push({
      id: `osm_sig_${trafficSignals.length + 1}`,
      nodeId: n.id,
      x: n.x,
      y: n.y,
      phaseOffsetSec: (trafficSignals.length % 4) * 3.5,
    });
  }

  // Also snap explicit OSM highway=traffic_signals POIs to nearest road intersection
  if (scaled.pois?.pois) {
    for (const poi of scaled.pois.pois) {
      if (poi.category !== 'traffic_infra' || !poi.sourceTag.includes('traffic_signals')) {
        continue;
      }
      let bestNode: RawGraphNode | null = null;
      let bestDist = 80;
      for (const n of finalNodes) {
        if (n.neighbors.size < 2) continue;
        const d = Math.hypot(n.x - poi.x, n.y - poi.y);
        if (d < bestDist) {
          bestDist = d;
          bestNode = n;
        }
      }
      if (bestNode && !trafficSignals.some((s) => s.nodeId === bestNode!.id)) {
        trafficSignals.push({
          id: `osm_sig_${trafficSignals.length + 1}`,
          nodeId: bestNode.id,
          x: bestNode.x,
          y: bestNode.y,
          phaseOffsetSec: (trafficSignals.length % 4) * 3.5,
        });
      }
    }
  }

  // Build Pedestrian sidewalk + crosswalk graph alongside streets, painted crosswalks & park walkways
  const pedNodes: MapPedNode[] = [];
  const pedEdges: MapPedEdge[] = [];
  const pedNodeByKey = new Map<string, MapPedNode>();
  const signalNodeSet = new Set(trafficSignals.map((s) => s.nodeId));
  let pnId = 1;
  let peId = 1;

  const ensurePedNode = (x: number, y: number, intersectionId?: string, clearR = 10): MapPedNode | null => {
    const cx = Math.max(20, Math.min(worldW - 20, Math.round(x)));
    const cy = Math.max(20, Math.min(worldH - 20, Math.round(y)));
    if (clearR > 0 && pointHitsCollisions(cx, cy, clearR, collisions)) return null;
    const key = `${Math.round(cx / 18)},${Math.round(cy / 18)}`;
    const existing = pedNodeByKey.get(key);
    if (existing) {
      if (intersectionId && !existing.intersectionId) existing.intersectionId = intersectionId;
      return existing;
    }
    const node: MapPedNode = {
      id: `osm_pn_${pnId++}`,
      x: cx,
      y: cy,
      intersectionId,
    };
    pedNodeByKey.set(key, node);
    pedNodes.push(node);
    return node;
  };

  const pedEdgeSet = new Set<string>();
  const pedAdj = new Map<string, string[]>();
  const linkPed = (
    a: MapPedNode | null,
    b: MapPedNode | null,
    kind: 'sidewalk' | 'crosswalk',
    intersectionId?: string
  ) => {
    if (!a || !b || a.id === b.id) return;
    const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
    if (pedEdgeSet.has(key)) return;
    pedEdgeSet.add(key);
    pedEdges.push({
      id: `osm_pe_${peId++}`,
      fromId: a.id,
      toId: b.id,
      kind,
      intersectionId,
      crossingAxis:
        kind === 'crosswalk'
          ? Math.abs(b.x - a.x) >= Math.abs(b.y - a.y)
            ? 'vertical_road'
            : 'horizontal_road'
          : undefined,
    });
    const listA = pedAdj.get(a.id) ?? [];
    listA.push(b.id);
    pedAdj.set(a.id, listA);
    const listB = pedAdj.get(b.id) ?? [];
    listB.push(a.id);
    pedAdj.set(b.id, listB);
  };

  // Precompute road centerline segments so sidewalk links never jump across street asphalt
  const roadCenterSegs: Array<{
    ax: number;
    ay: number;
    bx: number;
    by: number;
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    halfW: number;
  }> = [];

  for (const e of finalRawEdges) {
    const a = finalNodeMap.get(e.from);
    const b = finalNodeMap.get(e.to);
    if (!a || !b) continue;
    const hw = e.widthPixels * 0.5;
    roadCenterSegs.push({
      ax: a.x,
      ay: a.y,
      bx: b.x,
      by: b.y,
      minX: Math.min(a.x, b.x) - hw,
      minY: Math.min(a.y, b.y) - hw,
      maxX: Math.max(a.x, b.x) + hw,
      maxY: Math.max(a.y, b.y) + hw,
      halfW: hw,
    });
  }

  const segCrossesAnyRoad = (x1: number, y1: number, x2: number, y2: number): boolean => {
    const minX = Math.min(x1, x2);
    const minY = Math.min(y1, y2);
    const maxX = Math.max(x1, x2);
    const maxY = Math.max(y1, y2);
    const midX = (x1 + x2) * 0.5;
    const midY = (y1 + y2) * 0.5;
    const dx1 = x2 - x1;
    const dy1 = y2 - y1;

    for (let i = 0; i < roadCenterSegs.length; i++) {
      const s = roadCenterSegs[i];
      if (maxX < s.minX || minX > s.maxX || maxY < s.minY || minY > s.maxY) continue;
      const dx2 = s.bx - s.ax;
      const dy2 = s.by - s.ay;
      const denom = dx1 * dy2 - dy1 * dx2;
      if (Math.abs(denom) > 1e-6) {
        const t = ((s.ax - x1) * dy2 - (s.ay - y1) * dx2) / denom;
        const u = ((s.ax - x1) * dy1 - (s.ay - y1) * dx1) / denom;
        if (t >= 0.04 && t <= 0.96 && u >= -0.04 && u <= 1.04) {
          return true;
        }
      }
      const lenSq = dx2 * dx2 + dy2 * dy2;
      if (lenSq > 0.01) {
        const proj = Math.max(0, Math.min(1, ((midX - s.ax) * dx2 + (midY - s.ay) * dy2) / lenSq));
        const distSq = (midX - (s.ax + proj * dx2)) ** 2 + (midY - (s.ay + proj * dy2)) ** 2;
        if (distSq < (s.halfW * 0.68) ** 2) return true;
      }
    }
    return false;
  };

  const intersectionSidewalks = new Map<string, MapPedNode[]>();
  const sidewalkBackboneEdges: Array<{ a: MapPedNode; b: MapPedNode }> = [];
  const parkedSpots: ParkedVehicleSpot[] = [];

  for (const e of finalRawEdges) {
    const a = finalNodeMap.get(e.from);
    const b = finalNodeMap.get(e.to);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 36) continue;

    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const sidewalkOff = e.widthPixels * 0.5 + 14;
    const inset = Math.min(len * 0.28, e.widthPixels * 0.5 + 12);

    const aInt = signalNodeSet.has(a.id) ? a.id : undefined;
    const bInt = signalNodeSet.has(b.id) ? b.id : undefined;

    const leftA = ensurePedNode(a.x + ux * inset + nx * sidewalkOff, a.y + uy * inset + ny * sidewalkOff, aInt);
    const leftB = ensurePedNode(b.x - ux * inset + nx * sidewalkOff, b.y - uy * inset + ny * sidewalkOff, bInt);
    const rightA = ensurePedNode(a.x + ux * inset - nx * sidewalkOff, a.y + uy * inset - ny * sidewalkOff, aInt);
    const rightB = ensurePedNode(b.x - ux * inset - nx * sidewalkOff, b.y - uy * inset - ny * sidewalkOff, bInt);

    // Same-side sidewalks only — street crossings are strictly anchored to painted crosswalks below
    linkPed(leftA, leftB, 'sidewalk');
    linkPed(rightA, rightB, 'sidewalk');
    if (leftA && leftB && leftA.id !== leftB.id) sidewalkBackboneEdges.push({ a: leftA, b: leftB });
    if (rightA && rightB && rightA.id !== rightB.id) sidewalkBackboneEdges.push({ a: rightA, b: rightB });

    const registerAtInt = (intId: string, pn: MapPedNode | null) => {
      if (!pn) return;
      const arr = intersectionSidewalks.get(intId) ?? [];
      arr.push(pn);
      intersectionSidewalks.set(intId, arr);
    };
    registerAtInt(a.id, leftA);
    registerAtInt(a.id, rightA);
    registerAtInt(b.id, leftB);
    registerAtInt(b.id, rightB);

    // Place curb-parked cars on roomy mid-block stretches away from intersections & buildings
    if (len > 300 && parkedSpots.length < 18) {
      const midT = 0.5 + ((parkedSpots.length % 3) - 1) * 0.14;
      const side = parkedSpots.length % 2 === 0 ? 1 : -1;
      const curbOffset = e.widthPixels * 0.5 - 6;
      const px = a.x + dx * midT + nx * side * curbOffset;
      const py = a.y + dy * midT + ny * side * curbOffset;
      if (
        px > 80 &&
        px < worldW - 80 &&
        py > 80 &&
        py < worldH - 80 &&
        !pointHitsCollisions(px, py, 24, collisions)
      ) {
        const angle = Math.atan2(dy, dx) + (side < 0 ? Math.PI : 0);
        const tooClose = parkedSpots.some((s) => Math.hypot(s.x - px, s.y - py) < 220);
        if (!tooClose) {
          parkedSpots.push({
            x: Math.round(px),
            y: Math.round(py),
            angle,
            preferredTypes:
              e.roadType === 'avenue'
                ? ['chevrolet_onix', 'toyota_hilux', 'fiat_toro', 'vw_gol']
                : ['fiat_uno', 'vw_saveiro', 'fiat_strada', 'renault_master'],
            regionX: Math.floor(px / 800),
            regionY: Math.floor(py / 800),
          });
        }
      }
    }
  }

  // Connect adjacent same-block sidewalk corners at intersections WITHOUT crossing street asphalt
  intersectionSidewalks.forEach((list, intId) => {
    const center = finalNodeMap.get(intId);
    if (!center || list.length < 2) return;
    const unique = Array.from(new Map(list.map((p) => [p.id, p])).values());
    unique.sort(
      (p1, p2) =>
        Math.atan2(p1.y - center.y, p1.x - center.x) -
        Math.atan2(p2.y - center.y, p2.x - center.x)
    );
    for (let i = 0; i < unique.length; i++) {
      const p1 = unique[i];
      const p2 = unique[(i + 1) % unique.length];
      if (
        Math.hypot(p2.x - p1.x, p2.y - p1.y) < 165 &&
        !segCrossesAnyRoad(p1.x, p1.y, p2.x, p2.y)
      ) {
        linkPed(p1, p2, 'sidewalk');
      }
    }
  });

  // Connect pedestrian/footway OSM lines cleanly into the sidewalk network
  const footwayNodes: MapPedNode[] = [];
  for (const road of scaled.roads.roads) {
    if (road.category !== 'pedestrian') continue;
    for (const line of road.lines) {
      let prev: MapPedNode | null = null;
      for (const [px, py] of line) {
        const curr = ensurePedNode(px, py);
        if (curr) footwayNodes.push(curr);
        if (prev && curr) linkPed(prev, curr, 'sidewalk');
        prev = curr;
      }
    }
  }

  // Place pedestrian 'crosswalk' edges strictly at rendered zebra crosswalks from ProceduralRoadGenerator
  const roadNetwork = proceduralRoadGenerator.getOrCreateNetwork(scaled);
  const ensureCrosswalkCurb = (
    px: number,
    py: number,
    tx: number,
    ty: number,
    sigId?: string
  ): MapPedNode | null => {
    return (
      ensurePedNode(px, py, sigId, 8) ??
      ensurePedNode(px + tx * 9, py + ty * 9, sigId, 6) ??
      ensurePedNode(px - tx * 9, py - ty * 9, sigId, 6) ??
      ensurePedNode(px, py, sigId, 0)
    );
  };

  const attachCurbToSameSideSidewalk = (curb: MapPedNode, opposite: MapPedNode) => {
    // Prefer linking into a passing sidewalk edge on the same side of the road (handles mid-block crossings)
    let linkedEdge = false;
    for (const sw of sidewalkBackboneEdges) {
      if (sw.a.id === curb.id || sw.b.id === curb.id || sw.a.id === opposite.id || sw.b.id === opposite.id) {
        continue;
      }
      const vx = sw.b.x - sw.a.x;
      const vy = sw.b.y - sw.a.y;
      const lenSq = vx * vx + vy * vy;
      if (lenSq < 1) continue;
      const t = Math.max(0, Math.min(1, ((curb.x - sw.a.x) * vx + (curb.y - sw.a.y) * vy) / lenSq));
      const d = Math.hypot(curb.x - (sw.a.x + t * vx), curb.y - (sw.a.y + t * vy));
      if (
        d < 34 &&
        !segCrossesAnyRoad(curb.x, curb.y, sw.a.x, sw.a.y) &&
        !segCrossesAnyRoad(curb.x, curb.y, sw.b.x, sw.b.y)
      ) {
        linkPed(curb, sw.a, 'sidewalk');
        linkPed(curb, sw.b, 'sidewalk');
        linkedEdge = true;
      }
    }

    // Also link nearest same-side sidewalk nodes around the intersection corner
    const nearCandidates: Array<{ node: MapPedNode; d: number }> = [];
    for (const n of pedNodes) {
      if (n.id === curb.id || n.id === opposite.id) continue;
      const d = Math.hypot(n.x - curb.x, n.y - curb.y);
      if (d > (linkedEdge ? 95 : 175)) continue;
      if (segCrossesAnyRoad(curb.x, curb.y, n.x, n.y)) continue;
      nearCandidates.push({ node: n, d });
    }
    nearCandidates.sort((a, b) => a.d - b.d);
    const maxLinks = linkedEdge ? 1 : 2;
    for (let i = 0; i < Math.min(maxLinks, nearCandidates.length); i++) {
      linkPed(curb, nearCandidates[i].node, 'sidewalk');
    }
  };

  for (const cw of roadNetwork.crosswalks) {
    let nearestSigId: string | undefined;
    let bestSigD = 155;
    for (const sig of trafficSignals) {
      const d = Math.hypot(sig.x - cw.x, sig.y - cw.y);
      if (d < bestSigD) {
        bestSigD = d;
        nearestSigId = sig.nodeId;
      }
    }
    const curbOff = cw.widthPx * 0.5 + 14;
    const c1 = ensureCrosswalkCurb(cw.x + cw.nx * curbOff, cw.y + cw.ny * curbOff, cw.tx, cw.ty, nearestSigId);
    const c2 = ensureCrosswalkCurb(cw.x - cw.nx * curbOff, cw.y - cw.ny * curbOff, cw.tx, cw.ty, nearestSigId);
    if (c1 && c2 && c1.id !== c2.id) {
      linkPed(c1, c2, 'crosswalk', nearestSigId);
      attachCurbToSameSideSidewalk(c1, c2);
      attachCurbToSameSideSidewalk(c2, c1);
    }
  }

  // Connect footway endpoints into nearest same-side sidewalk/crosswalk node
  for (const fn of footwayNodes) {
    let best: MapPedNode | null = null;
    let bestD = 95;
    for (const other of pedNodes) {
      if (other.id === fn.id) continue;
      const d = Math.hypot(other.x - fn.x, other.y - fn.y);
      if (d < bestD && !segCrossesAnyRoad(fn.x, fn.y, other.x, other.y)) {
        bestD = d;
        best = other;
      }
    }
    if (best) linkPed(fn, best, 'sidewalk');
  }

  // Guarantee graph connectivity for any isolated sidewalk islands via at most one clean crossing edge
  if (pedNodes.length > 0) {
    const visited = new Set<string>();
    const components: MapPedNode[][] = [];
    for (const start of pedNodes) {
      if (visited.has(start.id)) continue;
      const comp: MapPedNode[] = [];
      const queue = [start.id];
      visited.add(start.id);
      while (queue.length > 0) {
        const id = queue.shift()!;
        const node = pedNodes.find((p) => p.id === id);
        if (node) comp.push(node);
        for (const nb of pedAdj.get(id) ?? []) {
          if (!visited.has(nb)) {
            visited.add(nb);
            queue.push(nb);
          }
        }
      }
      components.push(comp);
    }

    if (components.length > 1) {
      components.sort((a, b) => b.length - a.length);
      const mainSet = new Set(components[0].map((n) => n.id));
      for (let c = 1; c < components.length; c++) {
        let bestPair: [MapPedNode, MapPedNode, number] | null = null;
        for (const u of components[c]) {
          for (const v of components[0]) {
            if (!mainSet.has(v.id)) continue;
            const d = Math.hypot(v.x - u.x, v.y - u.y);
            if (!bestPair || d < bestPair[2]) {
              bestPair = [u, v, d];
            }
          }
        }
        if (bestPair && bestPair[2] < 240) {
          const crosses = segCrossesAnyRoad(bestPair[0].x, bestPair[0].y, bestPair[1].x, bestPair[1].y);
          linkPed(bestPair[0], bestPair[1], crosses ? 'crosswalk' : 'sidewalk');
        }
      }
    }
  }

  return {
    roadNodes,
    roadEdges,
    trafficSignals,
    pedNodes,
    pedEdges,
    parkedSpots,
  };
}

function findNearestRoadNodePos(x: number, y: number, nodes: RoadNode[]): Vec2 {
  if (nodes.length === 0) return { x, y };
  let best = nodes[0];
  let bestD = Infinity;
  for (const n of nodes) {
    const d = Math.hypot(n.x - x, n.y - y);
    if (d < bestD) {
      bestD = d;
      best = n;
    }
  }
  return { x: best.x, y: best.y };
}

function createOsmDistricts(cityName: string): Record<DistrictId, DistrictDefinition> {
  return {
    residential: {
      id: 'residential',
      name: `${cityName} · Centro Norte`,
      subtitle: 'Praça da Matriz & Comércio',
      ambientColor: 0x2b313c,
      sidewalkColor: 0x8f9499,
    },
    downtown: {
      id: 'downtown',
      name: `${cityName} · Zona Leste`,
      subtitle: 'Bairro Residencial',
      ambientColor: 0x3b4d3b,
      sidewalkColor: 0x8f9499,
    },
    commercial: {
      id: 'commercial',
      name: `${cityName} · Setor Sul`,
      subtitle: 'Av. Luiz Milani & Posto',
      ambientColor: 0x363846,
      sidewalkColor: 0x9398a0,
    },
    harbor: {
      id: 'harbor',
      name: `${cityName} · Trevo BR-386`,
      subtitle: 'Rodoviária & Acesso Rodoviário',
      ambientColor: 0x2c363f,
      sidewalkColor: 0x7c828a,
    },
  };
}

/**
 * Converts any ImportedCityBundle (e.g., Frederico Westphalen OpenStreetMap export)
 * into a complete playable and editable GTA Classic CityMapData.
 */
export function convertImportedCityToPlayableMap(
  bundle: ImportedCityBundle,
  options: OsmPlayableOptions = {}
): CityMapData {
  const scale = options.worldScale ?? 3.0;
  const tileSize = options.tileSize ?? 50;
  const scaled = scaleBundle(bundle, scale);

  const width = Math.max(800, scaled.metadata.dimensionsPixels.width);
  const height = Math.max(800, scaled.metadata.dimensionsPixels.height);
  const gridCols = Math.max(8, Math.min(256, Math.round(width / tileSize)));
  const gridRows = Math.max(8, Math.min(256, Math.round(height / tileSize)));
  const regionSize = 800;

  // Transparent `'empty'` grid lets `osmVectorBase` render crisply underneath while allowing tile edits on top
  const terrainGrid = new Array<TileTerrainType>(gridCols * gridRows).fill('empty');

  const collisions = buildCollisionsFromOsmBuildings(scaled);
  const { roadNodes, roadEdges, trafficSignals, pedNodes, pedEdges, parkedSpots } =
    buildRoadAndPedestrianNetwork(scaled, width, height, collisions);

  const poisList = scaled.pois?.pois ?? [];

  // Locate key OSM landmarks for spawn, hospital & police anchors using real POI layers first
  const plazaArea = scaled.areas.areas.find(
    (a) => a.category === 'park' || (a.name?.toLowerCase().includes('praça') ?? false)
  );
  let startGuess: Vec2 = { x: width * 0.5, y: height * 0.5 };
  if (plazaArea && plazaArea.polygons[0]?.outer.length) {
    const outer = plazaArea.polygons[0].outer;
    const cx = outer.reduce((s, p) => s + p[0], 0) / outer.length;
    const cy = outer.reduce((s, p) => s + p[1], 0) / outer.length;
    startGuess = { x: cx, y: cy };
  }
  const playerStartPos = findNearestRoadNodePos(startGuess.x, startGuess.y, roadNodes);

  const hospitalPoi = poisList.find(
    (p) => p.category === 'hospital' && (p.name?.toLowerCase().includes('hospital') ?? true)
  );
  const healthBld = scaled.buildings.buildings.find(
    (b) => b.category === 'health' || (b.name?.toLowerCase().includes('saúde') ?? false)
  );
  const hospitalPos = hospitalPoi
    ? findNearestRoadNodePos(hospitalPoi.x, hospitalPoi.y, roadNodes)
    : healthBld
      ? findNearestRoadNodePos(
          (healthBld.bounds.minX + healthBld.bounds.maxX) * 0.5,
          (healthBld.bounds.minY + healthBld.bounds.maxY) * 0.5,
          roadNodes
        )
      : findNearestRoadNodePos(width * 0.25, height * 0.65, roadNodes);

  const policePoi = poisList.find((p) => p.category === 'police');
  const civicBld = scaled.buildings.buildings.find(
    (b) => b.category === 'civic' || (b.name?.toLowerCase().includes('rodoviária') ?? false)
  );
  const policeStationPos = policePoi
    ? findNearestRoadNodePos(policePoi.x, policePoi.y, roadNodes)
    : civicBld
      ? findNearestRoadNodePos(
          (civicBld.bounds.minX + civicBld.bounds.maxX) * 0.5,
          (civicBld.bounds.minY + civicBld.bounds.maxY) * 0.5,
          roadNodes
        )
      : findNearestRoadNodePos(width * 0.55, height * 0.55, roadNodes);

  const firePoi = poisList.find((p) => {
    const lower = (p.name ?? '').toLowerCase();
    return p.category === 'public_service' && (lower.includes('bombeiro') || lower.includes('fire'));
  }) ?? poisList.find((p) => (p.name ?? '').toLowerCase().includes('bombeiro'));
  const fireStationPos = firePoi
    ? findNearestRoadNodePos(firePoi.x, firePoi.y, roadNodes)
    : findNearestRoadNodePos(width * 0.64, height * 0.42, roadNodes);

  // Add editable pickups near landmarks, banks, hospitals, pharmacies & police
  const pickups: PickupSpawn[] = [];
  const addPickup = (
    x: number,
    y: number,
    kind: PickupSpawn['kind'],
    amount: number,
    weaponId?: PickupSpawn['weaponId']
  ) => {
    const cx = Math.max(40, Math.min(width - 40, Math.round(x)));
    const cy = Math.max(40, Math.min(height - 40, Math.round(y)));
    if (pointHitsCollisions(cx, cy, 10, collisions)) return;
    if (pickups.some((p) => Math.hypot(p.x - cx, p.y - cy) < 120)) return;
    pickups.push({
      id: `osm_pk_${pickups.length + 1}`,
      x: cx,
      y: cy,
      kind,
      weaponId,
      amount,
      respawnTimer: 0,
      regionX: Math.floor(cx / regionSize),
      regionY: Math.floor(cy / regionSize),
    });
  };

  addPickup(playerStartPos.x + 42, playerStartPos.y - 24, 'weapon', 36, 'smg');
  addPickup(playerStartPos.x - 40, playerStartPos.y + 30, 'cash', 150);
  addPickup(hospitalPos.x, hospitalPos.y + 26, 'health', 60);
  addPickup(policeStationPos.x + 36, policeStationPos.y, 'armor', 50);

  for (const poi of poisList) {
    if (poi.category === 'bank') {
      addPickup(poi.x + 22, poi.y + 22, 'cash', 300);
    } else if (poi.category === 'pharmacy' || poi.category === 'hospital') {
      addPickup(poi.x, poi.y + 24, 'health', 50);
    } else if (poi.category === 'police') {
      addPickup(poi.x + 26, poi.y, 'armor', 50);
    }
  }

  if (roadNodes.length >= 6) {
    const step = Math.max(1, Math.floor(roadNodes.length / 6));
    const kinds: Array<{ kind: PickupSpawn['kind']; amount: number; weaponId?: PickupSpawn['weaponId'] }> = [
      { kind: 'cash', amount: 200 },
      { kind: 'weapon', amount: 16, weaponId: 'shotgun' },
      { kind: 'health', amount: 45 },
      { kind: 'armor', amount: 40 },
      { kind: 'cash', amount: 250 },
    ];
    for (let i = 0; i < kinds.length; i++) {
      const node = roadNodes[Math.min(roadNodes.length - 1, (i + 1) * step)];
      addPickup(node.x + 28, node.y + 24, kinds[i].kind, kinds[i].amount, kinds[i].weaponId);
    }
  }

  // Convert real gas-stations.geojson POIs into interactive explosive fuel pumps
  const gasPumps: GasStationPump[] = [];
  for (const poi of poisList) {
    if (poi.category !== 'gas_station') continue;
    const gx = Math.max(48, Math.min(width - 48, Math.round(poi.x)));
    const gy = Math.max(48, Math.min(height - 48, Math.round(poi.y)));
    if (pointHitsCollisions(gx, gy, 14, collisions)) continue;
    if (gasPumps.some((g) => Math.hypot(g.x - gx, g.y - gy) < 70)) continue;
    gasPumps.push({
      id: `osm_pump_${gasPumps.length + 1}`,
      x: gx,
      y: gy,
      destroyed: false,
      regionX: Math.floor(gx / regionSize),
      regionY: Math.floor(gy / regionSize),
    });
  }

  if (gasPumps.length === 0) {
    const commBld = scaled.buildings.buildings.find((b) => b.category === 'commercial');
    if (commBld) {
      const gx = Math.max(60, Math.min(width - 60, commBld.bounds.minX - 42));
      const gy = Math.max(60, Math.min(height - 60, (commBld.bounds.minY + commBld.bounds.maxY) * 0.5));
      if (!pointHitsCollisions(gx, gy, 14, collisions)) {
        gasPumps.push({
          id: 'osm_pump_1',
          x: Math.round(gx),
          y: Math.round(gy),
          destroyed: false,
          regionX: Math.floor(gx / regionSize),
          regionY: Math.floor(gy / regionSize),
        });
      }
    }
  }

  // Populate trees & barriers from parks/vegetation/traffic-infrastructure
  const props: MapPropObject[] = [];
  for (const area of scaled.areas.areas) {
    if ((area.category === 'park' || area.category === 'greenery') && area.points) {
      for (const [tx, ty] of area.points) {
        if (props.length >= 160) break;
        if (!pointHitsCollisions(tx, ty, 12, collisions)) {
          props.push({
            id: `osm_tree_${props.length + 1}`,
            kind: 'tree',
            x: Math.round(tx),
            y: Math.round(ty),
            solid: true,
          });
        }
      }
    }
  }

  const slug = bundle.metadata.cityName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

  const buildings: BuildingFootprint[] = [];

  return {
    version: 2,
    id: options.id ?? `osm_${slug || 'city'}`,
    name: bundle.metadata.cityName,
    updatedAt: new Date().toISOString(),
    gridCols,
    gridRows,
    tileSize,
    terrainGrid,
    width,
    height,
    regionSize,
    regionsCols: Math.max(1, Math.ceil(width / regionSize)),
    regionsRows: Math.max(1, Math.ceil(height / regionSize)),
    roadCenters: [],
    roadWidth: 78,
    sidewalkWidth: 22,
    districts: createOsmDistricts(bundle.metadata.cityName),
    buildings,
    collisions,
    props,
    gasPumps,
    pickups,
    roadNodes,
    roadEdges,
    trafficSignals,
    pedNodes,
    pedEdges,
    sidewalks: [],
    parkedSpots,
    hospitalPos,
    policeStationPos,
    fireStationPos,
    playerStartPos,
    osmVectorBase: scaled,
    osmLayerVisibility: {
      addresses: false,
    },
  };
}

export async function fetchImportedCityBundle(basePath = '/maps/frederico'): Promise<ImportedCityBundle> {
  const bust = `?t=${Date.now()}`;

  // 1. Prefer loading separated .geojson layers when available (public/maps/frederico/*.geojson)
  const layerResults = await Promise.allSettled(
    OSM_LAYER_DEFINITIONS.map(async (layer) => {
      const res = await fetch(`${basePath}/${layer.fileName}${bust}`);
      if (!res.ok) return null;
      const contentType = res.headers.get('content-type') ?? '';
      const text = await res.text();
      if (!text.trim().startsWith('{') && !contentType.includes('json')) {
        return null;
      }
      const geojson = JSON.parse(text) as GeoJsonObject;
      if (!geojson || typeof geojson !== 'object' || !('type' in geojson)) return null;
      return { layerId: layer.id as OsmLayerId, geojson };
    })
  );

  const loadedGeoJsonLayers: Array<{ layerId: OsmLayerId; geojson: GeoJsonObject }> = [];
  for (const r of layerResults) {
    if (r.status === 'fulfilled' && r.value) {
      loadedGeoJsonLayers.push(r.value);
    }
  }

  if (loadedGeoJsonLayers.length > 0) {
    return convertLayeredGeoJsonToCityBundle(loadedGeoJsonLayers, FREDERICO_WESTPHALEN_CONFIG);
  }

  // 2. Fallback to pre-baked JSON bundle (roads.json, buildings.json, areas.json, metadata.json)
  const [metaRes, roadsRes, buildingsRes, areasRes, poisRes] = await Promise.all([
    fetch(`${basePath}/metadata.json${bust}`),
    fetch(`${basePath}/roads.json${bust}`),
    fetch(`${basePath}/buildings.json${bust}`),
    fetch(`${basePath}/areas.json${bust}`),
    fetch(`${basePath}/pois.json${bust}`).catch(() => null),
  ]);

  if (!metaRes.ok || !roadsRes.ok || !buildingsRes.ok || !areasRes.ok) {
    throw new Error(`Arquivos do mapa OSM não encontrados em ${basePath}.`);
  }

  const [metadata, roads, buildings, areas] = (await Promise.all([
    metaRes.json(),
    roadsRes.json(),
    buildingsRes.json(),
    areasRes.json(),
  ])) as [CityMetadataJson, CityRoadsJson, CityBuildingsJson, CityAreasJson];

  const pois = poisRes && poisRes.ok ? ((await poisRes.json()) as CityPoisJson) : undefined;
  return { metadata, roads, buildings, areas, pois };
}

export async function loadFredericoPlayableMap(): Promise<CityMapData> {
  const bundle = await fetchImportedCityBundle('/maps/frederico');
  return convertImportedCityToPlayableMap(bundle, {
    id: BUILTIN_FREDERICO_MAP_ID,
    worldScale: 2.8,
    tileSize: 50,
  });
}
