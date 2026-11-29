import type { Vec2 } from '../../engine/core/Types';
import type { CityMapData } from '../../world/districts/DistrictTypes';

export type CardinalDir = 0 | 1 | 2 | 3; // 0=East(+x), 1=South(+y), 2=West(-x), 3=North(-y)

export interface RoadNeighborEdge {
  dir: CardinalDir;
  dirVec: Vec2;
  nodeId: string;
  bidirectional: boolean;
  lanes: 1 | 2;
  roadType: 'street' | 'avenue';
  distance: number;
}

export interface RoadIntersectionNode {
  id: string;
  col: number;
  row: number;
  x: number;
  y: number;
  neighbors: RoadNeighborEdge[];
}

export const LANE_OFFSET = 26;

export const DIR_VEC: Record<CardinalDir, Vec2> = {
  0: { x: 1, y: 0 },
  1: { x: 0, y: 1 },
  2: { x: -1, y: 0 },
  3: { x: 0, y: -1 },
};

export const DIR_ANGLE: Record<CardinalDir, number> = {
  0: 0,
  1: Math.PI / 2,
  2: Math.PI,
  3: -Math.PI / 2,
};

function vectorToCardinalDir(dx: number, dy: number): CardinalDir {
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? 0 : 2;
  }
  return dy >= 0 ? 1 : 3;
}

/**
 * Directed urban road graph built from either explicit editor roadNodes/roadEdges
 * or Liberty Bay's procedural intersection grid.
 * Supports arbitrary-angle streets, one-way & two-way roads, 1-2 lanes, A* routing, stop lines, and turn arcs.
 */
export class RoadGraph {
  readonly nodes = new Map<string, RoadIntersectionNode>();
  readonly nodeList: RoadIntersectionNode[] = [];
  readonly roadCenters: number[];
  readonly stopLineOffset: number;
  readonly defaultLaneOffset: number;

  constructor(map: CityMapData) {
    this.roadCenters = map.roadCenters;
    this.stopLineOffset = map.roadWidth * 0.5 + 16;
    this.defaultLaneOffset = Math.min(LANE_OFFSET, Math.max(15, Math.round(map.roadWidth * 0.25)));

    const hasExplicitGraph =
      Array.isArray(map.roadEdges) && map.roadEdges.length > 0 && map.roadNodes.length > 0;

    if (hasExplicitGraph) {
      for (const rn of map.roadNodes) {
        const node: RoadIntersectionNode = {
          id: rn.id,
          col: rn.col,
          row: rn.row,
          x: rn.x,
          y: rn.y,
          neighbors: [],
        };
        this.nodes.set(node.id, node);
        this.nodeList.push(node);
      }

      for (const edge of map.roadEdges!) {
        const from = this.nodes.get(edge.fromNodeId);
        const to = this.nodes.get(edge.toNodeId);
        if (!from || !to || from.id === to.id) continue;

        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const dist = Math.hypot(dx, dy);
        const ux = dist > 0.001 ? dx / dist : 1;
        const uy = dist > 0.001 ? dy / dist : 0;

        from.neighbors.push({
          dir: vectorToCardinalDir(dx, dy),
          dirVec: { x: ux, y: uy },
          nodeId: to.id,
          bidirectional: edge.bidirectional,
          lanes: edge.lanes,
          roadType: edge.roadType,
          distance: dist,
        });

        if (edge.bidirectional) {
          to.neighbors.push({
            dir: vectorToCardinalDir(-dx, -dy),
            dirVec: { x: -ux, y: -uy },
            nodeId: from.id,
            bidirectional: true,
            lanes: edge.lanes,
            roadType: edge.roadType,
            distance: dist,
          });
        }
      }
      return;
    }

    // Standard Liberty Bay rectangular grid
    const cols = map.roadCenters.length;
    const rows = map.roadCenters.length;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const id = `n_${c}_${r}`;
        const neighbors: RoadNeighborEdge[] = [];
        if (c < cols - 1) {
          neighbors.push({
            dir: 0,
            dirVec: { ...DIR_VEC[0] },
            nodeId: `n_${c + 1}_${r}`,
            bidirectional: true,
            lanes: 1,
            roadType: 'street',
            distance: Math.abs(map.roadCenters[c + 1] - map.roadCenters[c]),
          });
        }
        if (r < rows - 1) {
          neighbors.push({
            dir: 1,
            dirVec: { ...DIR_VEC[1] },
            nodeId: `n_${c}_${r + 1}`,
            bidirectional: true,
            lanes: 1,
            roadType: 'street',
            distance: Math.abs(map.roadCenters[r + 1] - map.roadCenters[r]),
          });
        }
        if (c > 0) {
          neighbors.push({
            dir: 2,
            dirVec: { ...DIR_VEC[2] },
            nodeId: `n_${c - 1}_${r}`,
            bidirectional: true,
            lanes: 1,
            roadType: 'street',
            distance: Math.abs(map.roadCenters[c] - map.roadCenters[c - 1]),
          });
        }
        if (r > 0) {
          neighbors.push({
            dir: 3,
            dirVec: { ...DIR_VEC[3] },
            nodeId: `n_${c}_${r - 1}`,
            bidirectional: true,
            lanes: 1,
            roadType: 'street',
            distance: Math.abs(map.roadCenters[r] - map.roadCenters[r - 1]),
          });
        }

        const node: RoadIntersectionNode = {
          id,
          col: c,
          row: r,
          x: map.roadCenters[c],
          y: map.roadCenters[r],
          neighbors,
        };
        this.nodes.set(id, node);
        this.nodeList.push(node);
      }
    }
  }

  getNode(id: string): RoadIntersectionNode | undefined {
    return this.nodes.get(id);
  }

  getEdge(fromId: string, toId: string): RoadNeighborEdge | undefined {
    return this.nodes.get(fromId)?.neighbors.find((e) => e.nodeId === toId);
  }

  findNearestNode(x: number, y: number): RoadIntersectionNode {
    let best = this.nodeList[0];
    let bestDist = Infinity;
    for (let i = 0; i < this.nodeList.length; i++) {
      const n = this.nodeList[i];
      const d = (n.x - x) * (n.x - x) + (n.y - y) * (n.y - y);
      if (d < bestDist) {
        bestDist = d;
        best = n;
      }
    }
    return best;
  }

  getDirectionBetween(from: RoadIntersectionNode, to: RoadIntersectionNode): CardinalDir {
    return vectorToCardinalDir(to.x - from.x, to.y - from.y);
  }

  getUnitVectorBetween(from: RoadIntersectionNode, to: RoadIntersectionNode): Vec2 {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const d = Math.hypot(dx, dy);
    if (d < 0.001) return { x: 1, y: 0 };
    return { x: dx / d, y: dy / d };
  }

  getLaneOffsetForEdge(edge?: RoadNeighborEdge): number {
    if (edge && !edge.bidirectional && edge.lanes === 1) {
      return 0;
    }
    return this.defaultLaneOffset;
  }

  getLanePointAlongVec(
    node: RoadIntersectionNode,
    dirVec: Vec2,
    alongOffset = 0,
    laneOffset = this.defaultLaneOffset
  ): Vec2 {
    return {
      x: node.x + dirVec.x * alongOffset - dirVec.y * laneOffset,
      y: node.y + dirVec.y * alongOffset + dirVec.x * laneOffset,
    };
  }

  getStopLinePointAlong(
    from: RoadIntersectionNode | undefined,
    to: RoadIntersectionNode,
    fallbackVec: Vec2 = { x: 1, y: 0 },
    laneOffset = this.defaultLaneOffset
  ): Vec2 {
    const dirVec = from ? this.getUnitVectorBetween(from, to) : fallbackVec;
    const segLen = from ? Math.hypot(to.x - from.x, to.y - from.y) : 300;
    const along = Math.min(this.stopLineOffset, Math.max(12, segLen * 0.38));
    return this.getLanePointAlongVec(to, dirVec, -along, laneOffset);
  }

  getExitPointAlong(
    from: RoadIntersectionNode,
    to: RoadIntersectionNode,
    laneOffset = this.defaultLaneOffset
  ): Vec2 {
    const dirVec = this.getUnitVectorBetween(from, to);
    const segLen = Math.hypot(to.x - from.x, to.y - from.y);
    const along = Math.min(this.stopLineOffset, Math.max(12, segLen * 0.38));
    return this.getLanePointAlongVec(from, dirVec, along, laneOffset);
  }

  buildIntersectionWaypointsAlong(
    prev: RoadIntersectionNode | undefined,
    curr: RoadIntersectionNode,
    next: RoadIntersectionNode,
    fallbackInVec: Vec2 = { x: 1, y: 0 }
  ): Vec2[] {
    const inEdge = prev ? this.getEdge(prev.id, curr.id) : undefined;
    const outEdge = this.getEdge(curr.id, next.id);
    const inVec = prev ? this.getUnitVectorBetween(prev, curr) : fallbackInVec;
    const outVec = this.getUnitVectorBetween(curr, next);
    const inLane = this.getLaneOffsetForEdge(inEdge);
    const outLane = this.getLaneOffsetForEdge(outEdge);

    const exitPt = this.getExitPointAlong(curr, next, outLane);
    const alignDot = inVec.x * outVec.x + inVec.y * outVec.y;
    if (alignDot > 0.94 && Math.abs(inLane - outLane) < 1) {
      return [exitPt];
    }

    const entryPt = this.getStopLinePointAlong(prev, curr, inVec, inLane);
    const segInLen = prev ? Math.hypot(curr.x - prev.x, curr.y - prev.y) : 240;
    const inPull = Math.min(this.stopLineOffset, Math.max(12, segInLen * 0.38));
    const ctrlX = entryPt.x + inVec.x * (inPull * 0.9);
    const ctrlY = entryPt.y + inVec.y * (inPull * 0.9);
    const mid: Vec2 = {
      x: 0.25 * entryPt.x + 0.5 * ctrlX + 0.25 * exitPt.x,
      y: 0.25 * entryPt.y + 0.5 * ctrlY + 0.25 * exitPt.y,
    };
    return [mid, exitPt];
  }

  /**
   * Computes the right-hand lane centerline position at a given node when traveling in `dir`.
   */
  getLanePointAtNode(
    node: RoadIntersectionNode,
    dir: CardinalDir,
    alongOffset = 0,
    laneOffset = this.defaultLaneOffset
  ): Vec2 {
    if (dir === 0) return { x: node.x + alongOffset, y: node.y + laneOffset };
    if (dir === 2) return { x: node.x - alongOffset, y: node.y - laneOffset };
    if (dir === 1) return { x: node.x - laneOffset, y: node.y + alongOffset };
    return { x: node.x + laneOffset, y: node.y - alongOffset };
  }

  getStopLinePoint(node: RoadIntersectionNode, approachDir: CardinalDir): Vec2 {
    return this.getLanePointAtNode(node, approachDir, -this.stopLineOffset);
  }

  getExitPoint(node: RoadIntersectionNode, exitDir: CardinalDir): Vec2 {
    return this.getLanePointAtNode(node, exitDir, this.stopLineOffset);
  }

  buildIntersectionWaypoints(
    node: RoadIntersectionNode,
    inDir: CardinalDir,
    outDir: CardinalDir
  ): Vec2[] {
    const exitPt = this.getExitPoint(node, outDir);
    if (inDir === outDir) {
      return [exitPt];
    }
    const entryPt = this.getStopLinePoint(node, inDir);
    const vIn = DIR_VEC[inDir];
    const ctrlX = entryPt.x + vIn.x * (this.stopLineOffset * 0.9);
    const ctrlY = entryPt.y + vIn.y * (this.stopLineOffset * 0.9);
    const mid: Vec2 = {
      x: 0.25 * entryPt.x + 0.5 * ctrlX + 0.25 * exitPt.x,
      y: 0.25 * entryPt.y + 0.5 * ctrlY + 0.25 * exitPt.y,
    };
    return [mid, exitPt];
  }

  /**
   * A* pathfinding across intersection nodes. Avoids immediate U-turns at start when possible,
   * and avoids any blocked edge pairs `fromId->toId` when calculating detour routes.
   */
  findRoute(
    startNodeId: string,
    goalNodeId: string,
    forbiddenFirstNodeId?: string,
    blockedEdgeKeys?: Set<string>
  ): string[] {
    const start = this.nodes.get(startNodeId);
    const goal = this.nodes.get(goalNodeId);
    if (!start || !goal) return [];
    if (start.id === goal.id) return [start.id];

    const runSearch = (allowBlockedPenalty: boolean): string[] => {
      const open = new Set<string>([start.id]);
      const cameFrom = new Map<string, string>();
      const gScore = new Map<string, number>([[start.id, 0]]);
      const fScore = new Map<string, number>([
        [start.id, Math.hypot(goal.x - start.x, goal.y - start.y)],
      ]);

      while (open.size > 0) {
        let currentId = '';
        let bestF = Infinity;
        open.forEach((id) => {
          const f = fScore.get(id) ?? Infinity;
          if (f < bestF) {
            bestF = f;
            currentId = id;
          }
        });

        if (currentId === goal.id) {
          const path: string[] = [currentId];
          let curr = currentId;
          while (cameFrom.has(curr)) {
            curr = cameFrom.get(curr)!;
            path.unshift(curr);
          }
          return path;
        }

        open.delete(currentId);
        const currNode = this.nodes.get(currentId)!;
        const currG = gScore.get(currentId) ?? Infinity;

        for (const edge of currNode.neighbors) {
          if (currentId === start.id && edge.nodeId === forbiddenFirstNodeId) {
            continue;
          }
          const isBlocked =
            blockedEdgeKeys !== undefined &&
            (blockedEdgeKeys.has(`${currentId}->${edge.nodeId}`) ||
              blockedEdgeKeys.has(`${edge.nodeId}->${currentId}`));
          if (isBlocked && !allowBlockedPenalty) {
            continue;
          }
          const neighbor = this.nodes.get(edge.nodeId);
          if (!neighbor) continue;
          const stepCost = Math.max(1, edge.distance) + (isBlocked ? 25000 : 0);
          const tentativeG = currG + stepCost;
          if (tentativeG < (gScore.get(neighbor.id) ?? Infinity)) {
            cameFrom.set(neighbor.id, currentId);
            gScore.set(neighbor.id, tentativeG);
            const h = Math.hypot(goal.x - neighbor.x, goal.y - neighbor.y);
            fScore.set(neighbor.id, tentativeG + h);
            open.add(neighbor.id);
          }
        }
      }

      return [];
    };

    const strictRoute = runSearch(false);
    if (strictRoute.length > 0 || !blockedEdgeKeys || blockedEdgeKeys.size === 0) {
      return strictRoute;
    }
    return runSearch(true);
  }

  pickRandomDestination(excludeId: string, minStepsOrDist = 2): RoadIntersectionNode {
    const origin = this.nodes.get(excludeId);
    const minDist = minStepsOrDist * 260;
    const candidates = this.nodeList.filter((n) => {
      if (n.id === excludeId) return false;
      if (!origin) return true;
      return Math.hypot(n.x - origin.x, n.y - origin.y) >= minDist;
    });
    const pool = candidates.length > 0 ? candidates : this.nodeList;
    return pool[Math.floor(Math.random() * pool.length)];
  }
}
