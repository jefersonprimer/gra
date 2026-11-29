import type { CityMapData } from '../../world/districts/DistrictTypes';
import type {
  GpsDirectedEdge,
  GpsNode,
  GpsRoadCategory,
  GpsRoadProjection,
  GpsUndirectedSegment,
} from './GpsTypes';

function categoryCostFactor(cat: GpsRoadCategory): number {
  switch (cat) {
    case 'highway':
      return 0.85;
    case 'arterial':
      return 0.92;
    case 'local':
    case 'grid':
      return 1.0;
    case 'service':
      return 1.38;
  }
}

function pointToSegmentProjection(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): { projX: number; projY: number; t: number; distSq: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) {
    const ox = px - ax;
    const oy = py - ay;
    return { projX: ax, projY: ay, t: 0, distSq: ox * ox + oy * oy };
  }
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const projX = ax + dx * t;
  const projY = ay + dy * t;
  const ox = px - projX;
  const oy = py - projY;
  return { projX, projY, t, distSq: ox * ox + oy * oy };
}

interface RawSegmentInput {
  uX: number;
  uY: number;
  vX: number;
  vY: number;
  oneway: boolean;
  streetName: string | null;
  category: GpsRoadCategory;
  widthPixels: number;
}

/**
 * High-precision urban road graph built directly from the map's existing street geometry
 * (OpenStreetMap polylines, custom editor roadEdges, Liberty Bay roadCenters, or tile roads).
 * Preserves curved street geometry, street names, and one-way directionality.
 */
export class GpsRoadGraph {
  readonly nodes = new Map<string, GpsNode>();
  readonly nodeList: GpsNode[] = [];
  readonly segments: GpsUndirectedSegment[] = [];
  readonly mainComponentId: number;
  readonly pixelsPerMeter: number;

  constructor(map: CityMapData) {
    this.pixelsPerMeter = map.osmVectorBase?.metadata.pixelsPerMeter ?? 3.5;
    const rawSegments: RawSegmentInput[] = [];

    // 1. Real OpenStreetMap vector road polylines (preserves exact street curves & names)
    if (map.osmVectorBase && map.osmVectorBase.roads.roads.length > 0) {
      for (const road of map.osmVectorBase.roads.roads) {
        if (road.category === 'pedestrian' || road.category === 'cycle') continue;
        const cat: GpsRoadCategory =
          road.category === 'highway'
            ? 'highway'
            : road.category === 'arterial'
              ? 'arterial'
              : road.category === 'service'
                ? 'service'
                : 'local';
        const refProp = typeof road.properties?.ref === 'string' ? road.properties.ref : null;
        const streetName = road.name ?? refProp ?? null;

        for (const line of road.lines) {
          for (let i = 0; i < line.length - 1; i++) {
            const [x1, y1] = line[i];
            const [x2, y2] = line[i + 1];
            if (Math.hypot(x2 - x1, y2 - y1) < 1) continue;
            rawSegments.push({
              uX: x1,
              uY: y1,
              vX: x2,
              vY: y2,
              oneway: road.oneway,
              streetName,
              category: cat,
              widthPixels: road.widthPixels,
            });
          }
        }
      }
    }

    // 2. Explicit Editor roadNodes + roadEdges (when no OSM vector base, or custom map)
    if (rawSegments.length === 0 && map.roadEdges && map.roadEdges.length > 0 && map.roadNodes.length > 0) {
      const rnMap = new Map(map.roadNodes.map((n) => [n.id, n]));
      for (const edge of map.roadEdges) {
        const a = rnMap.get(edge.fromNodeId);
        const b = rnMap.get(edge.toNodeId);
        if (!a || !b || a.id === b.id) continue;
        rawSegments.push({
          uX: a.x,
          uY: a.y,
          vX: b.x,
          vY: b.y,
          oneway: !edge.bidirectional,
          streetName: edge.roadType === 'avenue' ? 'Avenida Principal' : 'Rua Urbana',
          category: edge.roadType === 'avenue' ? 'arterial' : 'local',
          widthPixels: map.roadWidth,
        });
      }
    }

    // 3. Liberty Bay parametric roadCenters grid
    if (rawSegments.length === 0 && map.roadCenters.length > 0) {
      const centers = map.roadCenters;
      for (let r = 0; r < centers.length; r++) {
        for (let c = 0; c < centers.length; c++) {
          if (c < centers.length - 1) {
            rawSegments.push({
              uX: centers[c],
              uY: centers[r],
              vX: centers[c + 1],
              vY: centers[r],
              oneway: false,
              streetName: `Rua ${r + 1}`,
              category: 'grid',
              widthPixels: map.roadWidth,
            });
          }
          if (r < centers.length - 1) {
            rawSegments.push({
              uX: centers[c],
              uY: centers[r],
              vX: centers[c],
              vY: centers[r + 1],
              oneway: false,
              streetName: `Avenida ${c + 1}`,
              category: 'grid',
              widthPixels: map.roadWidth,
            });
          }
        }
      }
    }

    // 4. Custom tile-grid roads (hand-painted editor maps without explicit roadEdges)
    if (
      rawSegments.length === 0 &&
      map.terrainGrid &&
      map.gridCols &&
      map.gridRows &&
      map.tileSize
    ) {
      const cols = map.gridCols;
      const rows = map.gridRows;
      const ts = map.tileSize;
      const isRoad = (c: number, r: number): boolean => {
        if (c < 0 || r < 0 || c >= cols || r >= rows) return false;
        const t = map.terrainGrid![r * cols + c];
        return t === 'road' || t === 'avenue' || t === 'crosswalk';
      };
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (!isRoad(c, r)) continue;
          const x = (c + 0.5) * ts;
          const y = (r + 0.5) * ts;
          const t = map.terrainGrid[r * cols + c];
          const cat: GpsRoadCategory = t === 'avenue' ? 'arterial' : 'local';
          if (isRoad(c + 1, r)) {
            rawSegments.push({
              uX: x,
              uY: y,
              vX: (c + 1.5) * ts,
              vY: y,
              oneway: false,
              streetName: t === 'avenue' ? 'Avenida' : 'Rua',
              category: cat,
              widthPixels: ts,
            });
          }
          if (isRoad(c, r + 1)) {
            rawSegments.push({
              uX: x,
              uY: y,
              vX: x,
              vY: (r + 1.5) * ts,
              oneway: false,
              streetName: t === 'avenue' ? 'Avenida' : 'Rua',
              category: cat,
              widthPixels: ts,
            });
          }
        }
      }
    }

    this.buildGraphFromRawSegments(rawSegments);
    this.mainComponentId = this.computeConnectedComponents();
  }

  private buildGraphFromRawSegments(rawSegments: RawSegmentInput[]): void {
    const snapPx = 4;
    const nodeByKey = new Map<string, GpsNode>();
    let nextNodeId = 1;

    const getOrCreateNode = (x: number, y: number): GpsNode => {
      const gx = Math.round(x / snapPx) * snapPx;
      const gy = Math.round(y / snapPx) * snapPx;
      const key = `${gx},${gy}`;
      const existing = nodeByKey.get(key);
      if (existing) return existing;
      const node: GpsNode = {
        id: `gps_n_${nextNodeId++}`,
        x: Math.round(x * 100) / 100,
        y: Math.round(y * 100) / 100,
        componentId: 0,
        edges: [],
      };
      nodeByKey.set(key, node);
      this.nodes.set(node.id, node);
      this.nodeList.push(node);
      return node;
    };

    const segEdgeMap = new Map<string, GpsUndirectedSegment>();
    let nextEdgeId = 1;
    let nextSegId = 1;

    const addDirected = (
      from: GpsNode,
      to: GpsNode,
      seg: GpsUndirectedSegment,
      oneway: boolean,
      isReverseOneway: boolean,
      costFactor: number,
      streetName: string | null,
      category: GpsRoadCategory,
      widthPixels: number
    ): GpsDirectedEdge => {
      const existing = from.edges.find(
        (e) => e.toId === to.id && e.isReverseOneway === isReverseOneway
      );
      if (existing) {
        if (!streetName && existing.streetName) {
          // keep existing name
        } else if (streetName && !existing.streetName) {
          existing.streetName = streetName;
        }
        return existing;
      }

      const edge: GpsDirectedEdge = {
        id: `gps_e_${nextEdgeId++}`,
        fromId: from.id,
        toId: to.id,
        length: seg.length,
        costFactor,
        oneway,
        isReverseOneway,
        streetName,
        category,
        widthPixels,
      };
      from.edges.push(edge);
      return edge;
    };

    for (const raw of rawSegments) {
      const a = getOrCreateNode(raw.uX, raw.uY);
      const b = getOrCreateNode(raw.vX, raw.vY);
      if (a.id === b.id) continue;

      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length < 0.5) continue;

      const pairKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
      let seg = segEdgeMap.get(pairKey);
      if (!seg) {
        seg = {
          id: `gps_s_${nextSegId++}`,
          uId: a.id,
          vId: b.id,
          ux: a.x,
          uy: a.y,
          vx: b.x,
          vy: b.y,
          length,
          forwardEdge: null,
          backwardEdge: null,
          streetName: raw.streetName,
          category: raw.category,
          componentId: 0,
        };
        segEdgeMap.set(pairKey, seg);
        this.segments.push(seg);
      } else if (!seg.streetName && raw.streetName) {
        seg.streetName = raw.streetName;
      }

      const cost = categoryCostFactor(raw.category);
      const isForward = seg.uId === a.id;

      const fwd = addDirected(
        a,
        b,
        seg,
        raw.oneway,
        false,
        cost,
        raw.streetName,
        raw.category,
        raw.widthPixels
      );
      if (isForward) seg.forwardEdge = fwd;
      else seg.backwardEdge = fwd;

      if (!raw.oneway) {
        const rev = addDirected(
          b,
          a,
          seg,
          false,
          false,
          cost,
          raw.streetName,
          raw.category,
          raw.widthPixels
        );
        if (isForward) seg.backwardEdge = rev;
        else seg.forwardEdge = rev;
      } else {
        // Store reverse-oneway shadow edge for strict-deadend/pedestrian fallback only
        const revShadow = addDirected(
          b,
          a,
          seg,
          true,
          true,
          cost,
          raw.streetName,
          raw.category,
          raw.widthPixels
        );
        if (isForward && !seg.backwardEdge) seg.backwardEdge = revShadow;
        else if (!isForward && !seg.forwardEdge) seg.forwardEdge = revShadow;
      }
    }

    // T-junction safety bridge: connect degree-1 endpoints lying within 7px of another segment's interior
    this.bridgeNearTouchJunctions(addDirected, segEdgeMap);
  }

  private bridgeNearTouchJunctions(
    addDirected: (
      from: GpsNode,
      to: GpsNode,
      seg: GpsUndirectedSegment,
      oneway: boolean,
      isReverseOneway: boolean,
      costFactor: number,
      streetName: string | null,
      category: GpsRoadCategory,
      widthPixels: number
    ) => GpsDirectedEdge,
    segEdgeMap: Map<string, GpsUndirectedSegment>
  ): void {
    const deg = new Map<string, number>();
    for (const s of this.segments) {
      deg.set(s.uId, (deg.get(s.uId) ?? 0) + 1);
      deg.set(s.vId, (deg.get(s.vId) ?? 0) + 1);
    }

    for (const node of this.nodeList) {
      if ((deg.get(node.id) ?? 0) > 1) continue;

      let bestSeg: GpsUndirectedSegment | null = null;
      let bestDistSq = 49; // 7px threshold
      let bestProj: { projX: number; projY: number; t: number } | null = null;

      for (const seg of this.segments) {
        if (seg.uId === node.id || seg.vId === node.id) continue;
        const proj = pointToSegmentProjection(node.x, node.y, seg.ux, seg.uy, seg.vx, seg.vy);
        if (proj.distSq < bestDistSq) {
          bestDistSq = proj.distSq;
          bestSeg = seg;
          bestProj = proj;
        }
      }

      if (!bestSeg || !bestProj) continue;
      const targetId = bestProj.t < 0.5 ? bestSeg.uId : bestSeg.vId;
      const targetNode = this.nodes.get(targetId);
      if (!targetNode) continue;

      const bridgeLen = Math.hypot(targetNode.x - node.x, targetNode.y - node.y);
      if (bridgeLen > 14) continue; // only merge true nearby junction vertices

      const pairKey = node.id < targetNode.id
        ? `${node.id}|${targetNode.id}`
        : `${targetNode.id}|${node.id}`;
      if (segEdgeMap.has(pairKey)) continue;

      const bridgeSeg: GpsUndirectedSegment = {
        id: `gps_sb_${this.segments.length + 1}`,
        uId: node.id,
        vId: targetNode.id,
        ux: node.x,
        uy: node.y,
        vx: targetNode.x,
        vy: targetNode.y,
        length: Math.max(1, bridgeLen),
        forwardEdge: null,
        backwardEdge: null,
        streetName: bestSeg.streetName,
        category: bestSeg.category,
        componentId: 0,
      };
      bridgeSeg.forwardEdge = addDirected(
        node,
        targetNode,
        bridgeSeg,
        false,
        false,
        1.0,
        bestSeg.streetName,
        bestSeg.category,
        40
      );
      bridgeSeg.backwardEdge = addDirected(
        targetNode,
        node,
        bridgeSeg,
        false,
        false,
        1.0,
        bestSeg.streetName,
        bestSeg.category,
        40
      );
      segEdgeMap.set(pairKey, bridgeSeg);
      this.segments.push(bridgeSeg);
    }
  }

  private computeConnectedComponents(): number {
    const visited = new Set<string>();
    let compId = 0;
    let largestCompId = 0;
    let largestSize = -1;

    for (const start of this.nodeList) {
      if (visited.has(start.id)) continue;
      compId++;
      const queue: GpsNode[] = [start];
      visited.add(start.id);
      let count = 0;

      while (queue.length > 0) {
        const curr = queue.pop()!;
        curr.componentId = compId;
        count++;
        for (const edge of curr.edges) {
          if (visited.has(edge.toId)) continue;
          const nb = this.nodes.get(edge.toId);
          if (!nb) continue;
          visited.add(nb.id);
          queue.push(nb);
        }
      }

      if (count > largestSize) {
        largestSize = count;
        largestCompId = compId;
      }
    }

    for (const seg of this.segments) {
      seg.componentId = this.nodes.get(seg.uId)?.componentId ?? 0;
    }

    return largestCompId;
  }

  /**
   * Projects any world coordinate onto the closest road segment in the graph.
   * Prefers segments in the main connected road network so clicks near border stubs still route cleanly.
   */
  projectPointToNearestEdge(
    x: number,
    y: number,
    preferMainComponent = true
  ): GpsRoadProjection | null {
    if (this.segments.length === 0) return null;

    let bestMain: GpsRoadProjection | null = null;
    let bestAny: GpsRoadProjection | null = null;

    for (let i = 0; i < this.segments.length; i++) {
      const seg = this.segments[i];
      const proj = pointToSegmentProjection(x, y, seg.ux, seg.uy, seg.vx, seg.vy);

      if (!bestAny || proj.distSq < bestAny.distSq) {
        bestAny = {
          segment: seg,
          projX: proj.projX,
          projY: proj.projY,
          t: proj.t,
          distSq: proj.distSq,
          dist: Math.sqrt(proj.distSq),
          streetName: seg.streetName,
        };
      }

      if (
        preferMainComponent &&
        seg.componentId === this.mainComponentId &&
        (!bestMain || proj.distSq < bestMain.distSq)
      ) {
        bestMain = {
          segment: seg,
          projX: proj.projX,
          projY: proj.projY,
          t: proj.t,
          distSq: proj.distSq,
          dist: Math.sqrt(proj.distSq),
          streetName: seg.streetName,
        };
      }
    }

    if (bestMain && (!bestAny || bestMain.dist <= bestAny.dist + 120)) {
      return bestMain;
    }
    return bestAny;
  }
}
