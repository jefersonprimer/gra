import { SpatialGrid } from '../../engine/physics/SpatialGrid';
import type { BuildingFootprint, CityMapData, MapCollisionBox } from '../../world/districts/DistrictTypes';
import type {
  InteractiveAccessPoint,
  ProceduralWorldData,
} from './ProceduralWorldTypes';

/**
 * Synchronizes procedural buildings, perimeter walls/fences, solid tree trunks,
 * and road poles into the map's collision system and provides fast access-point queries.
 */
export class ProceduralCollisionManager {
  private proceduralCollisionGrid = new SpatialGrid<BuildingFootprint & { cx: number; cy: number }>(240);
  private accessPoints: InteractiveAccessPoint[] = [];

  rebuildFromProceduralWorld(map: CityMapData, data?: ProceduralWorldData): MapCollisionBox[] {
    this.proceduralCollisionGrid = new SpatialGrid(240);
    const source = data ?? map.proceduralWorld;
    if (!source) {
      this.accessPoints = [];
      return [];
    }

    this.accessPoints = source.accessPoints ?? [];
    const boxes: MapCollisionBox[] = [];
    const regionSize = map.regionSize || 800;

    // 1. Manual or new procedural buildings (avoid duplicating existing map.collisions for OSM footprints)
    for (const b of source.buildings) {
      if (!b.solid) continue;
      // If sourced from an OSM building and map already has osm_col boxes, skip duplicate unless manual
      if (!b.manual && b.sourceBuildingId && map.osmVectorBase) continue;
      const bw = Math.max(12, b.w * 0.9);
      const bd = Math.max(12, b.d * 0.9);
      const box: MapCollisionBox = {
        id: `pcol_b_${b.id}`,
        x: b.x - bw * 0.5,
        y: b.y - bd * 0.5,
        w: bw,
        h: bd,
        label: b.label ?? b.archetype,
      };
      boxes.push(box);
      this.proceduralCollisionGrid.insert({
        id: box.id,
        x: box.x,
        y: box.y,
        w: box.w,
        h: box.h,
        kind: 'building',
        roofColor: b.roofColor,
        accentColor: b.accentColor,
        heightLevel: b.floors >= 3 ? 3 : b.floors === 2 ? 2 : 1,
        solid: true,
        regionX: Math.floor(b.x / regionSize),
        regionY: Math.floor(b.y / regionSize),
        cx: b.x,
        cy: b.y,
      });
    }

    // 2. Solid tree trunks (tight core trunk radius so player/cars can drive near foliage edge cleanly)
    for (const v of source.vegetation) {
      if (!v.solid || v.kind !== 'tree') continue;
      const trunkSize = Math.max(6, Math.round(7 * v.scale));
      const box: MapCollisionBox = {
        id: `pcol_v_${v.id}`,
        x: v.x - trunkSize * 0.5,
        y: v.y - trunkSize * 0.5,
        w: trunkSize,
        h: trunkSize,
        label: v.species ?? 'Árvore',
      };
      boxes.push(box);
      this.proceduralCollisionGrid.insert({
        id: box.id,
        x: box.x,
        y: box.y,
        w: box.w,
        h: box.h,
        kind: 'building',
        roofColor: 0,
        accentColor: 0,
        heightLevel: 1,
        solid: true,
        regionX: v.regionX,
        regionY: v.regionY,
        cx: v.x,
        cy: v.y,
      });
    }

    // 3. Solid urban objects (poles, traffic signals, walls, fences, gates, bus shelters, power boxes)
    for (const u of source.urbanObjects) {
      if (!u.solid) continue;
      let w = 6;
      let h = 6;
      if (u.kind === 'traffic_signal') {
        w = 3.8;
        h = 3.8;
      } else if (u.kind === 'streetlight' || u.kind === 'traffic_sign' || u.kind === 'street_sign') {
        w = 3.2;
        h = 3.2;
      } else if (u.kind === 'wall' || u.kind === 'fence' || u.kind === 'gate') {
        const len = u.length ?? 28;
        const isHoriz = Math.abs(Math.cos(u.rotation)) >= Math.abs(Math.sin(u.rotation));
        w = isHoriz ? len : 4;
        h = isHoriz ? 4 : len;
      } else if (u.kind === 'bus_shelter') {
        w = 16;
        h = 8;
      } else if (u.kind === 'bench') {
        w = 10;
        h = 5;
      }
      const box: MapCollisionBox = {
        id: `pcol_u_${u.id}`,
        x: u.x - w * 0.5,
        y: u.y - h * 0.5,
        w,
        h,
        label: u.kind,
      };
      boxes.push(box);
      this.proceduralCollisionGrid.insert({
        id: box.id,
        x: box.x,
        y: box.y,
        w: box.w,
        h: box.h,
        kind: 'building',
        roofColor: 0,
        accentColor: 0,
        heightLevel: 1,
        solid: true,
        regionX: u.regionX,
        regionY: u.regionY,
        cx: u.x,
        cy: u.y,
      });
    }

    return boxes;
  }

  /**
   * Syncs procedural collision boxes into `map.collisions` cleanly while stripping old `pcol_` entries.
   */
  syncCollisionsIntoMap(map: CityMapData, data?: ProceduralWorldData): number {
    const manualCols = (map.collisions ?? []).filter((c) => !c.id.startsWith('pcol_'));
    const generated = this.rebuildFromProceduralWorld(map, data);
    map.collisions = [...manualCols, ...generated];
    return generated.length;
  }

  queryNearbyProceduralSolids(x: number, y: number, radius: number): BuildingFootprint[] {
    return this.proceduralCollisionGrid.queryRadius(x, y, radius + 40);
  }

  findNearestAccessPoint(x: number, y: number, maxRadius = 42): InteractiveAccessPoint | null {
    let best: InteractiveAccessPoint | null = null;
    let bestD = maxRadius;
    for (const ap of this.accessPoints) {
      const d = Math.hypot(ap.x - x, ap.y - y);
      const limit = Math.min(maxRadius, ap.radius);
      if (d <= limit && d < bestD) {
        bestD = d;
        best = ap;
      }
    }
    return best;
  }

  getAccessPoints(): InteractiveAccessPoint[] {
    return this.accessPoints;
  }
}

export const proceduralCollisionManager = new ProceduralCollisionManager();
