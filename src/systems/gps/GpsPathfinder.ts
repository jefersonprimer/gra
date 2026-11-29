import type { Vec2 } from '../../engine/core/Types';
import type { GpsRoadGraph } from './GpsRoadGraph';
import type {
  GpsDirectedEdge,
  GpsPathResult,
  GpsRoadProjection,
  GpsRoutingOptions,
} from './GpsTypes';

interface HeapItem {
  nodeId: string;
  f: number;
}

class MinHeap {
  private data: HeapItem[] = [];

  get size(): number {
    return this.data.length;
  }

  push(item: HeapItem): void {
    const d = this.data;
    d.push(item);
    let idx = d.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (d[parent].f <= d[idx].f) break;
      const tmp = d[parent];
      d[parent] = d[idx];
      d[idx] = tmp;
      idx = parent;
    }
  }

  pop(): HeapItem | undefined {
    const d = this.data;
    if (d.length === 0) return undefined;
    const top = d[0];
    const last = d.pop()!;
    if (d.length > 0) {
      d[0] = last;
      let idx = 0;
      const len = d.length;
      while (true) {
        const left = idx * 2 + 1;
        const right = left + 1;
        let smallest = idx;
        if (left < len && d[left].f < d[smallest].f) smallest = left;
        if (right < len && d[right].f < d[smallest].f) smallest = right;
        if (smallest === idx) break;
        const tmp = d[idx];
        d[idx] = d[smallest];
        d[smallest] = tmp;
        idx = smallest;
      }
    }
    return top;
  }
}

const VIRTUAL_GOAL_ID = '__GPS_GOAL__';
const MIN_HEURISTIC_FACTOR = 0.85;

function dedupePoints(pts: Vec2[]): Vec2[] {
  if (pts.length === 0) return [];
  const out: Vec2[] = [{ x: Math.round(pts[0].x * 10) / 10, y: Math.round(pts[0].y * 10) / 10 }];
  for (let i = 1; i < pts.length; i++) {
    const prev = out[out.length - 1];
    const cx = Math.round(pts[i].x * 10) / 10;
    const cy = Math.round(pts[i].y * 10) / 10;
    if (Math.hypot(cx - prev.x, cy - prev.y) >= 1.2) {
      out.push({ x: cx, y: cy });
    }
  }
  return out;
}

/**
 * Binary-heap A* pathfinder operating over `GpsRoadGraph` with virtual
 * start/goal street projections so routes follow curved road geometry accurately
 * from mid-block start to mid-block destination without cutting through city blocks.
 */
export class GpsPathfinder {
  private graph: GpsRoadGraph;

  constructor(graph: GpsRoadGraph) {
    this.graph = graph;
  }

  findRoute(
    startWorld: Vec2,
    goalWorld: Vec2,
    options: GpsRoutingOptions = {
      respectOneway: true,
      allowReverseOnewayFallback: true,
      reverseOnewayPenalty: 4.5,
    }
  ): GpsPathResult {
    const startProj = this.graph.projectPointToNearestEdge(startWorld.x, startWorld.y, true);
    const goalProj = this.graph.projectPointToNearestEdge(goalWorld.x, goalWorld.y, true);

    if (!startProj || !goalProj) {
      return {
        reachable: false,
        points: [],
        totalDistancePx: 0,
        streetNames: [],
        usedReverseFallback: false,
      };
    }

    // 1. Primary pass respecting requested one-way rules
    const primary = this.runAStar(
      startProj,
      goalProj,
      options.respectOneway,
      options.reverseOnewayPenalty ?? 4.5
    );
    if (primary.reachable) {
      return primary;
    }

    // 2. Fallback if strict one-way clipped border / pedestrian access prevented reaching goal
    if (options.respectOneway && options.allowReverseOnewayFallback !== false) {
      const fallback = this.runAStar(
        startProj,
        goalProj,
        false,
        options.reverseOnewayPenalty ?? 4.5
      );
      if (fallback.reachable) {
        return {
          ...fallback,
          usedReverseFallback: true,
        };
      }
    }

    return primary;
  }

  private runAStar(
    startProj: GpsRoadProjection,
    goalProj: GpsRoadProjection,
    strictOneway: boolean,
    reversePenalty: number
  ): GpsPathResult {
    const sSeg = startProj.segment;
    const gSeg = goalProj.segment;
    const sx = startProj.projX;
    const sy = startProj.projY;
    const gx = goalProj.projX;
    const gy = goalProj.projY;

    const open = new MinHeap();
    const gScore = new Map<string, number>();
    const cameFrom = new Map<string, string>();
    const viaEdge = new Map<string, GpsDirectedEdge | null>();
    const closed = new Set<string>();

    const heuristic = (nx: number, ny: number): number =>
      Math.hypot(gx - nx, gy - ny) * MIN_HEURISTIC_FACTOR;

    // Direct same-segment optimization (when moving along same street edge without going around a block)
    if (sSeg.id === gSeg.id) {
      const movingForward = goalProj.t >= startProj.t;
      const directEdge = movingForward ? sSeg.forwardEdge : sSeg.backwardEdge;
      if (directEdge && (!strictOneway || !directEdge.isReverseOneway)) {
        const directDist = Math.hypot(gx - sx, gy - sy);
        const penalty = directEdge.isReverseOneway ? reversePenalty : directEdge.costFactor;
        const directCost = directDist * penalty;
        gScore.set(VIRTUAL_GOAL_ID, directCost);
        cameFrom.set(VIRTUAL_GOAL_ID, '__DIRECT__');
        viaEdge.set(VIRTUAL_GOAL_ID, directEdge);
        open.push({ nodeId: VIRTUAL_GOAL_ID, f: directCost });
      }
    }

    const seedStartEndpoint = (
      targetId: string,
      edge: GpsDirectedEdge | null
    ) => {
      if (!edge) return;
      if (strictOneway && edge.isReverseOneway) return;
      const targetNode = this.graph.nodes.get(targetId);
      if (!targetNode) return;
      const dist = Math.hypot(targetNode.x - sx, targetNode.y - sy);
      const mult = edge.isReverseOneway ? reversePenalty : edge.costFactor;
      const cost = dist * mult;
      if (cost < (gScore.get(targetId) ?? Infinity)) {
        gScore.set(targetId, cost);
        cameFrom.set(targetId, '__START__');
        viaEdge.set(targetId, edge);
        open.push({ nodeId: targetId, f: cost + heuristic(targetNode.x, targetNode.y) });
      }
    };

    // From projected start on sSeg: can go toward vId (forwardEdge) or uId (backwardEdge)
    seedStartEndpoint(sSeg.vId, sSeg.forwardEdge);
    seedStartEndpoint(sSeg.uId, sSeg.backwardEdge);

    // Precompute which goal segment endpoints can legally reach goalProj
    const goalEntryCost = new Map<string, { cost: number; edge: GpsDirectedEdge }>();
    const registerGoalEntry = (fromId: string, edge: GpsDirectedEdge | null) => {
      if (!edge) return;
      if (strictOneway && edge.isReverseOneway) return;
      const fromNode = this.graph.nodes.get(fromId);
      if (!fromNode) return;
      const dist = Math.hypot(gx - fromNode.x, gy - fromNode.y);
      const mult = edge.isReverseOneway ? reversePenalty : edge.costFactor;
      goalEntryCost.set(fromId, { cost: dist * mult, edge });
    };
    // To end at goalProj on gSeg (uId -> vId):
    // Approaching from uId uses forwardEdge; approaching from vId uses backwardEdge
    registerGoalEntry(gSeg.uId, gSeg.forwardEdge);
    registerGoalEntry(gSeg.vId, gSeg.backwardEdge);

    let iterations = 0;
    const maxIterations = Math.max(4000, this.graph.nodeList.length * 4);

    while (open.size > 0 && iterations++ < maxIterations) {
      const top = open.pop()!;
      const currId = top.nodeId;

      if (currId === VIRTUAL_GOAL_ID) {
        return this.reconstructPath(sx, sy, gx, gy, cameFrom, viaEdge);
      }

      if (closed.has(currId)) continue;
      closed.add(currId);

      const currG = gScore.get(currId) ?? Infinity;
      const currNode = this.graph.nodes.get(currId);
      if (!currNode) continue;

      // Transition to virtual goal if currId is an endpoint of the destination segment
      const goalTransition = goalEntryCost.get(currId);
      if (goalTransition) {
        const totalG = currG + goalTransition.cost;
        if (totalG < (gScore.get(VIRTUAL_GOAL_ID) ?? Infinity)) {
          gScore.set(VIRTUAL_GOAL_ID, totalG);
          cameFrom.set(VIRTUAL_GOAL_ID, currId);
          viaEdge.set(VIRTUAL_GOAL_ID, goalTransition.edge);
          open.push({ nodeId: VIRTUAL_GOAL_ID, f: totalG });
        }
      }

      for (let i = 0; i < currNode.edges.length; i++) {
        const edge = currNode.edges[i];
        if (strictOneway && edge.isReverseOneway) continue;
        if (closed.has(edge.toId)) continue;

        const nextNode = this.graph.nodes.get(edge.toId);
        if (!nextNode) continue;

        const mult = edge.isReverseOneway ? reversePenalty : edge.costFactor;
        const tentativeG = currG + edge.length * mult;
        if (tentativeG < (gScore.get(edge.toId) ?? Infinity)) {
          gScore.set(edge.toId, tentativeG);
          cameFrom.set(edge.toId, currId);
          viaEdge.set(edge.toId, edge);
          open.push({
            nodeId: edge.toId,
            f: tentativeG + heuristic(nextNode.x, nextNode.y),
          });
        }
      }
    }

    return {
      reachable: false,
      points: [],
      totalDistancePx: 0,
      streetNames: [],
      usedReverseFallback: false,
    };
  }

  private reconstructPath(
    sx: number,
    sy: number,
    gx: number,
    gy: number,
    cameFrom: Map<string, string>,
    viaEdge: Map<string, GpsDirectedEdge | null>
  ): GpsPathResult {
    const prevOfGoal = cameFrom.get(VIRTUAL_GOAL_ID);
    if (prevOfGoal === '__DIRECT__') {
      const e = viaEdge.get(VIRTUAL_GOAL_ID);
      const pts = dedupePoints([
        { x: sx, y: sy },
        { x: gx, y: gy },
      ]);
      return {
        reachable: true,
        points: pts,
        totalDistancePx: Math.hypot(gx - sx, gy - sy),
        streetNames: [e?.streetName ?? null],
        usedReverseFallback: Boolean(e?.isReverseOneway),
      };
    }

    const nodeIds: string[] = [];
    const streetNames: Array<string | null> = [];
    let usedReverseFallback = false;

    const goalEdge = viaEdge.get(VIRTUAL_GOAL_ID);
    if (goalEdge) {
      streetNames.unshift(goalEdge.streetName);
      if (goalEdge.isReverseOneway) usedReverseFallback = true;
    }

    let cursor = prevOfGoal;
    while (cursor && cursor !== '__START__') {
      nodeIds.unshift(cursor);
      const edge = viaEdge.get(cursor);
      if (edge) {
        streetNames.unshift(edge.streetName);
        if (edge.isReverseOneway) usedReverseFallback = true;
      }
      cursor = cameFrom.get(cursor);
    }

    const rawPoints: Vec2[] = [{ x: sx, y: sy }];
    for (const id of nodeIds) {
      const n = this.graph.nodes.get(id);
      if (n) rawPoints.push({ x: n.x, y: n.y });
    }
    rawPoints.push({ x: gx, y: gy });

    const points = dedupePoints(rawPoints);
    let totalDistancePx = 0;
    for (let i = 1; i < points.length; i++) {
      totalDistancePx += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    }

    return {
      reachable: true,
      points,
      totalDistancePx,
      streetNames,
      usedReverseFallback,
    };
  }
}
