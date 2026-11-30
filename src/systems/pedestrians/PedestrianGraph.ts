import type { CityMapData } from '../../world/districts/DistrictTypes';

export interface SidewalkNode {
  id: string;
  x: number;
  y: number;
  intersectionId: string;
  col: number;
  row: number;
  corner: 'nw' | 'ne' | 'sw' | 'se';
  regionX: number;
  regionY: number;
  edges: SidewalkEdge[];
}

export interface SidewalkEdge {
  toId: string;
  kind: 'sidewalk' | 'crosswalk';
  intersectionId: string;
  crossingAxis?: 'horizontal_road' | 'vertical_road';
  length: number;
}

/**
 * Connected sidewalk and zebra-crosswalk navigation graph.
 * Reads custom `pedNodes`/`pedEdges` from Map Editor maps when present,
 * or constructs Liberty Bay's corner-grid sidewalk network.
 */
export class PedestrianGraph {
  readonly nodes = new Map<string, SidewalkNode>();
  readonly nodeList: SidewalkNode[] = [];
  readonly cornerOffset: number;

  constructor(map: CityMapData) {
    this.cornerOffset = map.roadWidth * 0.5 + map.sidewalkWidth * 0.5;

    if (Array.isArray(map.pedNodes) && Array.isArray(map.pedEdges)) {
      for (const pn of map.pedNodes) {
        const node: SidewalkNode = {
          id: pn.id,
          x: pn.x,
          y: pn.y,
          intersectionId: pn.intersectionId ?? '',
          col: 0,
          row: 0,
          corner: 'nw',
          regionX: Math.floor(pn.x / map.regionSize),
          regionY: Math.floor(pn.y / map.regionSize),
          edges: [],
        };
        this.nodes.set(node.id, node);
        this.nodeList.push(node);
      }

      for (const pe of map.pedEdges) {
        const a = this.nodes.get(pe.fromId);
        const b = this.nodes.get(pe.toId);
        if (!a || !b || a.id === b.id) continue;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        const intId = pe.intersectionId ?? a.intersectionId ?? b.intersectionId ?? '';
        const axis =
          pe.crossingAxis ??
          (Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? 'vertical_road' : 'horizontal_road');
        a.edges.push({
          toId: b.id,
          kind: pe.kind,
          intersectionId: intId,
          crossingAxis: pe.kind === 'crosswalk' ? axis : undefined,
          length: len,
        });
        b.edges.push({
          toId: a.id,
          kind: pe.kind,
          intersectionId: intId,
          crossingAxis: pe.kind === 'crosswalk' ? axis : undefined,
          length: len,
        });
      }
      return;
    }

    const cols = map.roadCenters.length;
    const rows = map.roadCenters.length;
    if (cols === 0) return;

    const idOf = (c: number, r: number, corner: 'nw' | 'ne' | 'sw' | 'se') =>
      `sw_${c}_${r}_${corner}`;

    const cornerOffsets: Record<'nw' | 'ne' | 'sw' | 'se', { dx: number; dy: number }> = {
      nw: { dx: -this.cornerOffset, dy: -this.cornerOffset },
      ne: { dx: this.cornerOffset, dy: -this.cornerOffset },
      sw: { dx: -this.cornerOffset, dy: this.cornerOffset },
      se: { dx: this.cornerOffset, dy: this.cornerOffset },
    };

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const ix = map.roadCenters[c];
        const iy = map.roadCenters[r];
        const intId = `n_${c}_${r}`;

        (['nw', 'ne', 'sw', 'se'] as const).forEach((corner) => {
          const off = cornerOffsets[corner];
          const x = ix + off.dx;
          const y = iy + off.dy;
          const node: SidewalkNode = {
            id: idOf(c, r, corner),
            x,
            y,
            intersectionId: intId,
            col: c,
            row: r,
            corner,
            regionX: Math.floor(x / map.regionSize),
            regionY: Math.floor(y / map.regionSize),
            edges: [],
          };
          this.nodes.set(node.id, node);
          this.nodeList.push(node);
        });
      }
    }

    const link = (
      aId: string,
      bId: string,
      kind: 'sidewalk' | 'crosswalk',
      intersectionId: string,
      crossingAxis?: 'horizontal_road' | 'vertical_road'
    ) => {
      const a = this.nodes.get(aId);
      const b = this.nodes.get(bId);
      if (!a || !b) return;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      a.edges.push({ toId: bId, kind, intersectionId, crossingAxis, length: len });
      b.edges.push({ toId: aId, kind, intersectionId, crossingAxis, length: len });
    };

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const intId = `n_${c}_${r}`;
        link(idOf(c, r, 'nw'), idOf(c, r, 'ne'), 'crosswalk', intId, 'vertical_road');
        link(idOf(c, r, 'sw'), idOf(c, r, 'se'), 'crosswalk', intId, 'vertical_road');
        link(idOf(c, r, 'nw'), idOf(c, r, 'sw'), 'crosswalk', intId, 'horizontal_road');
        link(idOf(c, r, 'ne'), idOf(c, r, 'se'), 'crosswalk', intId, 'horizontal_road');

        if (c < cols - 1) {
          link(idOf(c, r, 'ne'), idOf(c + 1, r, 'nw'), 'sidewalk', intId);
          link(idOf(c, r, 'se'), idOf(c + 1, r, 'sw'), 'sidewalk', intId);
        }
        if (r < rows - 1) {
          link(idOf(c, r, 'sw'), idOf(c, r + 1, 'nw'), 'sidewalk', intId);
          link(idOf(c, r, 'se'), idOf(c, r + 1, 'ne'), 'sidewalk', intId);
        }
      }
    }
  }

  getNode(id: string): SidewalkNode | undefined {
    return this.nodes.get(id);
  }

  getEdge(fromId: string, toId: string): SidewalkEdge | undefined {
    return this.nodes.get(fromId)?.edges.find((e) => e.toId === toId);
  }

  findNearestNode(x: number, y: number): SidewalkNode | undefined {
    let best: SidewalkNode | undefined = this.nodeList[0];
    let bestD = Infinity;
    for (let i = 0; i < this.nodeList.length; i++) {
      const n = this.nodeList[i];
      const d = (n.x - x) * (n.x - x) + (n.y - y) * (n.y - y);
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  findRoute(startId: string, goalId: string): string[] {
    const start = this.nodes.get(startId);
    const goal = this.nodes.get(goalId);
    if (!start || !goal || startId === goalId) return [];

    const open = new Set<string>([startId]);
    const cameFrom = new Map<string, string>();
    const gScore = new Map<string, number>([[startId, 0]]);
    const fScore = new Map<string, number>([
      [startId, Math.hypot(goal.x - start.x, goal.y - start.y)],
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

      if (currentId === goalId) {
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

      for (const edge of currNode.edges) {
        const neighbor = this.nodes.get(edge.toId);
        if (!neighbor) continue;
        const weight = edge.kind === 'crosswalk' ? edge.length * 1.02 : edge.length;
        const tentG = currG + weight;
        if (tentG < (gScore.get(edge.toId) ?? Infinity)) {
          cameFrom.set(edge.toId, currentId);
          gScore.set(edge.toId, tentG);
          const h = Math.hypot(goal.x - neighbor.x, goal.y - neighbor.y);
          fScore.set(edge.toId, tentG + h);
          open.add(edge.toId);
        }
      }
    }

    return [];
  }

  pickRandomGoal(fromNode: SidewalkNode): SidewalkNode {
    const candidates = this.nodeList.filter((n) => {
      if (n.id === fromNode.id) return false;
      const d = Math.hypot(n.x - fromNode.x, n.y - fromNode.y);
      return d >= 260 && d <= 1400;
    });
    const pool = candidates.length > 0 ? candidates : this.nodeList;
    return pool[Math.floor(Math.random() * pool.length)];
  }
}
