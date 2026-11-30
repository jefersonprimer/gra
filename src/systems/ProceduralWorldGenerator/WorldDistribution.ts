import type {
  CityBuildingFeature,
  CityPoiFeature,
  CityPolygonGeometry,
  CityRoadFeature,
  XY,
} from '../city/CityTypes';
import type { BuildingFootprint, CityMapData } from '../../world/districts/DistrictTypes';
import {
  COLOR_PRESET_PALETTES,
  DEFAULT_PROCEDURAL_OPTIONS,
  type BuildingArchetype,
  type BuildingCategory,
  type InteractiveAccessPoint,
  type ProceduralBuildingPlacement,
  type ProceduralMaterialKind,
  type ProceduralUrbanObjectPlacement,
  type ProceduralVegetationPlacement,
  type ProceduralWorldData,
  type ProceduralWorldGenerationOptions,
  type RoofStyle,
  type TreeSpecies,
} from './ProceduralWorldTypes';
import { createSeededRng } from './TextureGenerator';

interface RoadSeg {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  halfWidth: number;
  category: string;
  name: string | null;
}

interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function pointInRing(px: number, py: number, ring: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPolygon(px: number, py: number, poly: CityPolygonGeometry): boolean {
  if (!pointInRing(px, py, poly.outer)) return false;
  for (const h of poly.holes) {
    if (pointInRing(px, py, h)) return false;
  }
  return true;
}

function distToSegSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-5) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  let t = ((px - ax) * vx + (py - ay) * vy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

function computeOrientedDimsAndAngle(poly: CityPolygonGeometry): {
  cx: number;
  cy: number;
  w: number;
  d: number;
  angle: number;
} {
  const pts = poly.outer;
  if (pts.length < 3) {
    return { cx: 0, cy: 0, w: 28, d: 24, angle: 0 };
  }

  let sx = 0;
  let sy = 0;
  let longestLenSq = 0;
  let bestAngle = 0;

  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    sx += x0;
    sy += y0;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const l2 = dx * dx + dy * dy;
    if (l2 > longestLenSq) {
      longestLenSq = l2;
      bestAngle = Math.atan2(dy, dx);
    }
  }

  // Normalize angle to [-PI/2, PI/2] so buildings generally face south/street cleanly
  while (bestAngle > Math.PI * 0.5) bestAngle -= Math.PI;
  while (bestAngle < -Math.PI * 0.5) bestAngle += Math.PI;

  const cx = sx / pts.length;
  const cy = sy / pts.length;
  const cos = Math.cos(-bestAngle);
  const sin = Math.sin(-bestAngle);

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [x, y] of pts) {
    const rx = x - cx;
    const ry = y - cy;
    const u = rx * cos - ry * sin;
    const v = rx * sin + ry * cos;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  // Re-center to rotated OBB center
  const midU = (minU + maxU) * 0.5;
  const midV = (minV + maxV) * 0.5;
  const cosF = Math.cos(bestAngle);
  const sinF = Math.sin(bestAngle);
  const finalCx = cx + midU * cosF - midV * sinF;
  const finalCy = cy + midU * sinF + midV * cosF;

  return {
    cx: finalCx,
    cy: finalCy,
    w: Math.max(16, Math.min(180, maxU - minU)),
    d: Math.max(16, Math.min(180, maxV - minV)),
    angle: bestAngle,
  };
}

class SpatialBucketIndex<T> {
  private cellSize: number;
  private buckets = new Map<string, T[]>();

  constructor(cellSize = 180) {
    this.cellSize = cellSize;
  }

  insertPoint(x: number, y: number, item: T): void {
    const key = `${Math.floor(x / this.cellSize)},${Math.floor(y / this.cellSize)}`;
    let list = this.buckets.get(key);
    if (!list) {
      list = [];
      this.buckets.set(key, list);
    }
    list.push(item);
  }

  insertBox(minX: number, minY: number, maxX: number, maxY: number, item: T): void {
    const c0 = Math.floor(minX / this.cellSize);
    const c1 = Math.floor(maxX / this.cellSize);
    const r0 = Math.floor(minY / this.cellSize);
    const r1 = Math.floor(maxY / this.cellSize);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const key = `${c},${r}`;
        let list = this.buckets.get(key);
        if (!list) {
          list = [];
          this.buckets.set(key, list);
        }
        list.push(item);
      }
    }
  }

  queryRadius(x: number, y: number, radius: number): T[] {
    const c0 = Math.floor((x - radius) / this.cellSize);
    const c1 = Math.floor((x + radius) / this.cellSize);
    const r0 = Math.floor((y - radius) / this.cellSize);
    const r1 = Math.floor((y + radius) / this.cellSize);
    const out: T[] = [];
    const seen = new Set<T>();
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const list = this.buckets.get(`${c},${r}`);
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
}

/**
 * Generates and distributes buildings, vegetation, urban objects, and interactive access points
 * directly from Frederico Westphalen GeoJSON/OSM data or generic tile-grid maps.
 */
export class ProceduralWorldDistribution {
  extractBairros(map: CityMapData): Array<{ name: string; x: number; y: number }> {
    const out: Array<{ name: string; x: number; y: number }> = [];
    const seen = new Set<string>();
    if (map.osmVectorBase?.pois) {
      for (const p of map.osmVectorBase.pois.pois) {
        if (p.category === 'neighborhood' && p.name && !seen.has(p.name)) {
          seen.add(p.name);
          out.push({ name: p.name, x: p.x, y: p.y });
        }
      }
    }
    if (out.length === 0) {
      out.push(
        { name: 'Centro', x: map.width * 0.5, y: map.height * 0.5 },
        { name: 'Zona Residencial', x: map.width * 0.25, y: map.height * 0.25 },
        { name: 'Distrito Comercial', x: map.width * 0.75, y: map.height * 0.35 }
      );
    }
    return out;
  }

  generateWorld(
    map: CityMapData,
    partialOptions?: Partial<ProceduralWorldGenerationOptions>,
    existingData?: ProceduralWorldData
  ): ProceduralWorldData {
    const opts: ProceduralWorldGenerationOptions = {
      ...DEFAULT_PROCEDURAL_OPTIONS,
      ...partialOptions,
    };
    const rng = createSeededRng(opts.seed);
    const palette = COLOR_PRESET_PALETTES[opts.colorPreset] ?? COLOR_PRESET_PALETTES.brasileira_padrao;
    const regionSize = map.regionSize || 800;
    const bairros = this.extractBairros(map);

    const resolveBairro = (x: number, y: number): string => {
      let best = bairros[0]?.name ?? 'Centro';
      let bestD = Infinity;
      for (const b of bairros) {
        const d = (b.x - x) * (b.x - x) + (b.y - y) * (b.y - y);
        if (d < bestD) {
          bestD = d;
          best = b.name;
        }
      }
      return best;
    };

    const isInScope = (x: number, y: number, bairro?: string): boolean => {
      if (opts.targetScope === 'full_map') return true;
      if (opts.targetScope === 'region') {
        const rx = Math.floor(x / regionSize);
        const ry = Math.floor(y / regionSize);
        return rx === (opts.targetRegionX ?? 0) && ry === (opts.targetRegionY ?? 0);
      }
      if (opts.targetScope === 'bairro') {
        const bName = bairro ?? resolveBairro(x, y);
        return bName === opts.targetBairro;
      }
      return true;
    };

    // 1. Preserve out-of-scope, locked, or manual placements from existingData
    const buildings: ProceduralBuildingPlacement[] = [];
    const vegetation: ProceduralVegetationPlacement[] = [];
    const urbanObjects: ProceduralUrbanObjectPlacement[] = [];

    const preservedBuildingBoxes = new SpatialBucketIndex<BBox>(180);
    const registerBldBox = (x: number, y: number, w: number, d: number) => {
      const r = Math.max(w, d) * 0.48;
      preservedBuildingBoxes.insertBox(x - r, y - r, x + r, y + r, {
        minX: x - r,
        minY: y - r,
        maxX: x + r,
        maxY: y + r,
      });
    };

    if (existingData) {
      for (const b of existingData.buildings) {
        const inScope = isInScope(b.x, b.y, b.bairro);
        const keep =
          !inScope ||
          !opts.enableBuildings ||
          (opts.preserveLocked && b.locked) ||
          (opts.preserveManual && b.manual);
        if (keep) {
          buildings.push(b);
          registerBldBox(b.x, b.y, b.w, b.d);
        }
      }
      for (const v of existingData.vegetation) {
        const inScope = isInScope(v.x, v.y, v.bairro);
        const keep =
          !inScope ||
          !opts.enableVegetation ||
          (opts.preserveLocked && v.locked) ||
          (opts.preserveManual && v.manual);
        if (keep) {
          vegetation.push(v);
        }
      }
      for (const u of existingData.urbanObjects) {
        const inScope = isInScope(u.x, u.y, u.bairro);
        const keep =
          !inScope ||
          !opts.enableUrbanObjects ||
          (opts.preserveLocked && u.locked) ||
          (opts.preserveManual && u.manual);
        if (keep) {
          urbanObjects.push(u);
        }
      }
    }

    // 2. Index Roads, Water, Parks, and POIs for O(1) spatial queries
    const roadSegGrid = new SpatialBucketIndex<RoadSeg>(180);
    const roadSegs: RoadSeg[] = [];
    const pushRoadSeg = (ax: number, ay: number, bx: number, by: number, hw: number, category: string, name: string | null) => {
      const seg: RoadSeg = { ax, ay, bx, by, halfWidth: hw, category, name };
      roadSegs.push(seg);
      roadSegGrid.insertBox(
        Math.min(ax, bx) - hw,
        Math.min(ay, by) - hw,
        Math.max(ax, bx) + hw,
        Math.max(ay, by) + hw,
        seg
      );
    };

    if (map.osmVectorBase) {
      for (const r of map.osmVectorBase.roads.roads) {
        const hw = Math.max(10, r.widthPixels * 0.5);
        for (const line of r.lines) {
          for (let i = 0; i < line.length - 1; i++) {
            pushRoadSeg(line[i][0], line[i][1], line[i + 1][0], line[i + 1][1], hw, r.category, r.name);
          }
        }
      }
    } else if (map.roadEdges && map.roadNodes.length > 0) {
      const nodeMap = new Map(map.roadNodes.map((n) => [n.id, n]));
      for (const e of map.roadEdges) {
        const a = nodeMap.get(e.fromNodeId);
        const b = nodeMap.get(e.toNodeId);
        if (a && b) {
          pushRoadSeg(a.x, a.y, b.x, b.y, map.roadWidth * 0.55, e.roadType, null);
        }
      }
    } else if (map.roadCenters.length > 0) {
      const hw = map.roadWidth * 0.52;
      for (const rc of map.roadCenters) {
        pushRoadSeg(0, rc, map.width, rc, hw, 'arterial', null);
        pushRoadSeg(rc, 0, rc, map.height, hw, 'arterial', null);
      }
    }

    const isOnRoad = (x: number, y: number, extraPad = 4): boolean => {
      // Check terrain grid road tiles if present
      if (map.terrainGrid && map.gridCols && map.gridRows && map.tileSize) {
        const c = Math.floor(x / map.tileSize);
        const r = Math.floor(y / map.tileSize);
        if (c >= 0 && c < map.gridCols && r >= 0 && r < map.gridRows) {
          const t = map.terrainGrid[r * map.gridCols + c];
          if (t === 'road' || t === 'avenue' || t === 'crosswalk' || t === 'water') {
            return true;
          }
        }
      }
      const candidates = roadSegGrid.queryRadius(x, y, 96 + extraPad);
      for (const seg of candidates) {
        const rad = seg.halfWidth + extraPad;
        if (distToSegSq(x, y, seg.ax, seg.ay, seg.bx, seg.by) <= rad * rad) {
          return true;
        }
      }
      return false;
    };

    const waterPolys: Array<{ bounds: BBox; poly: CityPolygonGeometry }> = [];
    if (map.osmVectorBase) {
      for (const area of map.osmVectorBase.areas.areas) {
        if (area.category === 'water' || area.category === 'lake' || area.category === 'river') {
          for (const poly of area.polygons) {
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const [px, py] of poly.outer) {
              if (px < minX) minX = px;
              if (py < minY) minY = py;
              if (px > maxX) maxX = px;
              if (py > maxY) maxY = py;
            }
            waterPolys.push({ bounds: { minX, minY, maxX, maxY }, poly });
          }
        }
      }
    }

    const isOnWater = (x: number, y: number): boolean => {
      for (const w of waterPolys) {
        if (x >= w.bounds.minX && x <= w.bounds.maxX && y >= w.bounds.minY && y <= w.bounds.maxY) {
          if (pointInPolygon(x, y, w.poly)) return true;
        }
      }
      return false;
    };

    const isInsideBuilding = (x: number, y: number, pad = 4): boolean => {
      const candidates = preservedBuildingBoxes.queryRadius(x, y, 40 + pad);
      for (const box of candidates) {
        if (
          x >= box.minX - pad &&
          x <= box.maxX + pad &&
          y >= box.minY - pad &&
          y <= box.maxY + pad
        ) {
          return true;
        }
      }
      return false;
    };

    // Index POIs spatially
    const poiIndex = new SpatialBucketIndex<CityPoiFeature>(140);
    if (map.osmVectorBase?.pois) {
      for (const p of map.osmVectorBase.pois.pois) {
        poiIndex.insertPoint(p.x, p.y, p);
      }
    }

    // 3. Generate Procedural Buildings
    let uidCounter = 1;
    const categoryAllowed = (cat: BuildingCategory): boolean => {
      if (cat === 'residential') return opts.includeResidential;
      if (cat === 'commercial') return opts.includeCommercial;
      if (cat === 'public') return opts.includePublic;
      if (cat === 'highrise') return opts.includeHighrise;
      return true;
    };

    const addBuildingIfFree = (bld: ProceduralBuildingPlacement): boolean => {
      if (!categoryAllowed(bld.category)) return false;
      if (bld.x < 16 || bld.y < 16 || bld.x > map.width - 16 || bld.y > map.height - 16) return false;
      if (isOnWater(bld.x, bld.y)) return false;
      if (isInsideBuilding(bld.x, bld.y, -4)) return false;
      buildings.push(bld);
      registerBldBox(bld.x, bld.y, bld.w, bld.d);
      return true;
    };

    if (opts.enableBuildings) {
      // 3a. From OSM Buildings (Frederico Westphalen real footprints!)
      if (map.osmVectorBase) {
        for (const osmB of map.osmVectorBase.buildings.buildings) {
          const poly = osmB.polygons[0];
          if (!poly) continue;
          const obb = computeOrientedDimsAndAngle(poly);
          const bairro = resolveBairro(obb.cx, obb.cy);
          if (!isInScope(obb.cx, obb.cy, bairro)) continue;

          const nearbyPois = poiIndex.queryRadius(obb.cx, obb.cy, Math.max(obb.w, obb.d) * 0.65 + 28);
          const { category, archetype } = this.classifyOsmBuilding(osmB, nearbyPois, obb.w, obb.d, rng);
          // Boost compact OSM footprints so houses/buildings have commanding 3D proportions vs vehicles
          const minW = category === 'highrise' ? 56 : category === 'public' ? 54 : category === 'commercial' ? 46 : 42;
          const minD = category === 'highrise' ? 42 : category === 'public' ? 40 : category === 'commercial' ? 36 : 34;
          let scaledW = Math.min(180, Math.max(minW, obb.w * 1.28));
          let scaledD = Math.min(180, Math.max(minD, obb.d * 1.28));
          if (isOnRoad(obb.cx, obb.cy, Math.min(scaledW, scaledD) * 0.42)) {
            scaledW = Math.max(24, obb.w);
            scaledD = Math.max(22, obb.d);
          }
          const bSeed = Math.floor(rng() * 100000);
          const built = this.createBuildingPlacement(
            `pb_osm_${osmB.id}_${uidCounter++}`,
            osmB.id,
            category,
            archetype,
            obb.cx,
            obb.cy,
            scaledW,
            scaledD,
            obb.angle,
            osmB.levels,
            osmB.name ?? nearbyPois[0]?.name ?? undefined,
            bairro,
            regionSize,
            bSeed,
            palette,
            rng
          );
          addBuildingIfFree(built);
        }

        // Ensure critical POIs (gas stations, hospitals, police, supermarkets) without footprints still get buildings
        if (map.osmVectorBase.pois) {
          for (const poi of map.osmVectorBase.pois.pois) {
            if (poi.category === 'neighborhood' || poi.category === 'address' || poi.category === 'traffic_infra') {
              continue;
            }
            const bairro = resolveBairro(poi.x, poi.y);
            if (!isInScope(poi.x, poi.y, bairro)) continue;

            const mapped = this.mapPoiToArchetype(poi);
            if (!mapped) continue;

            let px = poi.x;
            let py = poi.y;
            let pAngle = 0;
            const nearSegs = roadSegGrid.queryRadius(px, py, 85);
            if (nearSegs.length > 0) {
              let bestSeg = nearSegs[0];
              let bestD = Infinity;
              for (const seg of nearSegs) {
                const d2 = distToSegSq(px, py, seg.ax, seg.ay, seg.bx, seg.by);
                if (d2 < bestD) {
                  bestD = d2;
                  bestSeg = seg;
                }
              }
              let ang = Math.atan2(bestSeg.by - bestSeg.ay, bestSeg.bx - bestSeg.ax);
              while (ang > Math.PI * 0.5) ang -= Math.PI;
              while (ang < -Math.PI * 0.5) ang += Math.PI;
              pAngle = ang;

              if (isOnRoad(px, py, 6)) {
                const nx = -Math.sin(ang);
                const ny = Math.cos(ang);
                for (const dist of [28, -28, 44, -44, 62, -62]) {
                  if (!isOnRoad(px + nx * dist, py + ny * dist, 6)) {
                    px += nx * dist;
                    py += ny * dist;
                    break;
                  }
                }
              }
            }

            if (isInsideBuilding(px, py, 6) || isOnRoad(px, py, 2)) continue;

            const bSeed = Math.floor(rng() * 100000);
            const built = this.createBuildingPlacement(
              `pb_poi_${poi.id}_${uidCounter++}`,
              poi.id,
              mapped.category,
              mapped.archetype,
              px,
              py,
              mapped.defaultW,
              mapped.defaultD,
              pAngle,
              mapped.defaultFloors,
              poi.name ?? undefined,
              bairro,
              regionSize,
              bSeed,
              palette,
              rng
            );
            addBuildingIfFree(built);
          }
        }
      }

      // 3b. From Generic/Custom Map Buildings (editor-placed or starter cities)
      for (const b of map.buildings) {
        if (b.kind === 'park' || b.kind === 'parking' || b.kind === 'plaza' || b.kind === 'containers') {
          continue;
        }
        const cx = b.x + b.w * 0.5;
        const cy = b.y + b.h * 0.5;
        const bairro = resolveBairro(cx, cy);
        if (!isInScope(cx, cy, bairro)) continue;
        if (isInsideBuilding(cx, cy, -6)) continue;

        const mapped = this.mapFootprintToArchetype(b, rng);
        const bSeed = Math.floor(rng() * 100000);
        const built = this.createBuildingPlacement(
          `pb_map_${b.id}_${uidCounter++}`,
          b.id,
          mapped.category,
          mapped.archetype,
          cx,
          cy,
          b.w,
          b.h,
          0,
          b.heightLevel === 3 ? 5 : b.heightLevel === 2 ? 2 : 1,
          b.label,
          bairro,
          regionSize,
          bSeed,
          palette,
          rng,
          b.roofColor
        );
        addBuildingIfFree(built);
      }

      // 3c. Procedural Street-Frontage Infill Lots (populates real streets where OSM has sparse building footprints)
      if (map.osmVectorBase) {
        const parkAndGreenPolys: Array<{ bounds: BBox; poly: CityPolygonGeometry }> = [];
        for (const area of map.osmVectorBase.areas.areas) {
          if (
            area.category === 'park' ||
            area.category === 'forest' ||
            area.category === 'greenery' ||
            area.category === 'grass' ||
            area.category === 'plaza'
          ) {
            for (const poly of area.polygons) {
              let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
              for (const [px, py] of poly.outer) {
                if (px < minX) minX = px;
                if (py < minY) minY = py;
                if (px > maxX) maxX = px;
                if (py > maxY) maxY = py;
              }
              parkAndGreenPolys.push({ bounds: { minX, minY, maxX, maxY }, poly });
            }
          }
        }
        const isInParkOrPlaza = (x: number, y: number): boolean => {
          for (const pg of parkAndGreenPolys) {
            if (x >= pg.bounds.minX && x <= pg.bounds.maxX && y >= pg.bounds.minY && y <= pg.bounds.maxY) {
              if (pointInPolygon(x, y, pg.poly)) return true;
            }
          }
          return false;
        };

        const centerX = map.width * 0.5;
        const centerY = map.height * 0.5;
        const urbanCoreRadius = Math.min(map.width, map.height) * 0.24;

        for (const seg of roadSegs) {
          if (seg.category === 'pedestrian' || seg.category === 'service') continue;
          const segLen = Math.hypot(seg.bx - seg.ax, seg.by - seg.ay);
          if (segLen < 48) continue;

          const dirAngle = Math.atan2(seg.by - seg.ay, seg.bx - seg.ax);
          const dx = Math.cos(dirAngle);
          const dy = Math.sin(dirAngle);
          const nx = -dy;
          const ny = dx;

          let normAngle = dirAngle;
          while (normAngle > Math.PI * 0.5) normAngle -= Math.PI;
          while (normAngle < -Math.PI * 0.5) normAngle += Math.PI;

          for (let along = 36; along < segLen - 36; along += 86 + rng() * 22) {
            for (const side of [-1, 1] as const) {
              if (rng() < 0.14) continue; // natural corner gardens & driveways
              const probeX = seg.ax + dx * along + nx * (seg.halfWidth + 38) * side;
              const probeY = seg.ay + dy * along + ny * (seg.halfWidth + 38) * side;
              const bairro = resolveBairro(probeX, probeY);
              if (!isInScope(probeX, probeY, bairro)) continue;

              const distCenter = Math.hypot(probeX - centerX, probeY - centerY);
              const isDowntown = distCenter < urbanCoreRadius || seg.category === 'arterial' || seg.category === 'highway';
              const roll = rng();

              let category: BuildingCategory = 'residential';
              let archetype: BuildingArchetype = 'house_medium';
              let w = 54;
              let d = 42;
              let levels = 1;

              if (isDowntown && roll < 0.36) {
                category = 'highrise';
                const hrRoll = rng();
                if (hrRoll < 0.35) {
                  archetype = 'apartment_block';
                  w = 66 + rng() * 26;
                  d = 48 + rng() * 16;
                  levels = 4 + Math.floor(rng() * 12); // 4 to 15 floors
                } else if (hrRoll < 0.65) {
                  archetype = 'commercial_tower';
                  w = 64 + rng() * 24;
                  d = 46 + rng() * 16;
                  levels = 5 + Math.floor(rng() * 10); // 5 to 14 floors
                } else if (hrRoll < 0.85) {
                  archetype = 'office_building';
                  w = 62 + rng() * 22;
                  d = 44 + rng() * 14;
                  levels = 4 + Math.floor(rng() * 9); // 4 to 12 floors
                } else {
                  archetype = 'mixed_midrise';
                  w = 58 + rng() * 18;
                  d = 42 + rng() * 12;
                  levels = 3 + Math.floor(rng() * 3); // 3 to 5 floors
                }
              } else if ((isDowntown && roll < 0.74) || (!isDowntown && roll < 0.16)) {
                category = 'commercial';
                const cRoll = rng();
                if (cRoll < 0.28) {
                  archetype = 'shop';
                  w = 48 + rng() * 14;
                  d = 38 + rng() * 8;
                } else if (cRoll < 0.44) {
                  archetype = 'restaurant';
                  w = 54 + rng() * 14;
                  d = 40 + rng() * 8;
                } else if (cRoll < 0.58) {
                  archetype = 'pharmacy';
                  w = 48 + rng() * 10;
                  d = 38 + rng() * 8;
                } else if (cRoll < 0.72) {
                  archetype = 'market';
                  w = 68 + rng() * 18;
                  d = 46 + rng() * 12;
                } else if (cRoll < 0.84) {
                  archetype = 'workshop';
                  w = 58 + rng() * 14;
                  d = 42 + rng() * 10;
                } else if (cRoll < 0.92) {
                  archetype = 'dealership';
                  w = 66 + rng() * 16;
                  d = 44 + rng() * 10;
                  levels = 2;
                } else {
                  archetype = 'warehouse';
                  w = 70 + rng() * 20;
                  d = 48 + rng() * 12;
                }
              } else {
                category = 'residential';
                const rRoll = rng();
                if (rRoll < 0.16) {
                  archetype = 'house_small';
                  w = 42 + rng() * 8;
                  d = 34 + rng() * 6;
                } else if (rRoll < 0.34) {
                  archetype = 'house_medium';
                  w = 50 + rng() * 12;
                  d = 40 + rng() * 8;
                } else if (rRoll < 0.48) {
                  archetype = 'house_large';
                  w = 62 + rng() * 16;
                  d = 48 + rng() * 8;
                } else if (rRoll < 0.64) {
                  archetype = 'house_sobrado';
                  w = 56 + rng() * 12;
                  d = 44 + rng() * 8;
                  levels = 2;
                } else if (rRoll < 0.78) {
                  archetype = 'house_garage';
                  w = 58 + rng() * 12;
                  d = 42 + rng() * 8;
                } else if (rRoll < 0.9) {
                  archetype = 'house_walled';
                  w = 58 + rng() * 16;
                  d = 46 + rng() * 10;
                } else {
                  archetype = 'house_yard';
                  w = 62 + rng() * 14;
                  d = 48 + rng() * 10;
                }
              }

              if (!categoryAllowed(category)) continue;

              const cx = seg.ax + dx * along + nx * (seg.halfWidth + 22 + d * 0.52) * side;
              const cy = seg.ay + dy * along + ny * (seg.halfWidth + 22 + d * 0.52) * side;

              if (cx < 40 || cy < 40 || cx > map.width - 40 || cy > map.height - 40) continue;
              const checkRad = Math.max(w, d) * 0.52;
              if (isOnWater(cx, cy) || isInParkOrPlaza(cx, cy)) continue;
              if (isOnRoad(cx, cy, checkRad + 6)) continue;
              if (isInsideBuilding(cx, cy, checkRad + 6)) continue;

              const bSeed = Math.floor(rng() * 100000);
              const built = this.createBuildingPlacement(
                `pb_lot_${uidCounter++}`,
                undefined,
                category,
                archetype,
                cx,
                cy,
                w,
                d,
                normAngle,
                levels,
                undefined,
                bairro,
                regionSize,
                bSeed,
                palette,
                rng
              );
              addBuildingIfFree(built);
            }
          }
        }
      }
    }

    // 4. Generate Procedural Vegetation (Trees, Bushes, Hedges, Grass Tufts, Flowers, Planters)
    if (opts.enableVegetation && opts.vegetationDensity > 0) {
      const vegMult = Math.max(0.1, Math.min(2.0, opts.vegetationDensity));

      // Spatial index of building entrances so sidewalk trees never block doors
      const entranceZones = new SpatialBucketIndex<{ x: number; y: number }>(120);
      for (const b of buildings) {
        const doorDist = b.d * 0.5 + 10;
        const ex = b.x - Math.sin(b.rotation) * doorDist;
        const ey = b.y + Math.cos(b.rotation) * doorDist;
        entranceZones.insertPoint(ex, ey, { x: ex, y: ey });
      }
      const isNearBuildingEntrance = (px: number, py: number, minDist = 18): boolean => {
        const near = entranceZones.queryRadius(px, py, minDist + 4);
        for (const e of near) {
          if (Math.hypot(e.x - px, e.y - py) < minDist) return true;
        }
        return false;
      };

      const tryAddVeg = (v: ProceduralVegetationPlacement): boolean => {
        if (v.x < 12 || v.y < 12 || v.x > map.width - 12 || v.y > map.height - 12) return false;
        if (isOnWater(v.x, v.y)) return false;
        if (isOnRoad(v.x, v.y, v.kind === 'tree' ? 7 : 3)) return false;
        if (isInsideBuilding(v.x, v.y, v.kind === 'tree' ? 7 : 2)) return false;
        if (v.kind === 'tree' && isNearBuildingEntrance(v.x, v.y, 18)) return false;
        vegetation.push(v);
        return true;
      };

      // 4a. Parks, Forests, Greenery areas from OSM
      if (map.osmVectorBase) {
        for (const area of map.osmVectorBase.areas.areas) {
          if (
            area.category !== 'park' &&
            area.category !== 'forest' &&
            area.category !== 'greenery' &&
            area.category !== 'grass'
          ) {
            continue;
          }
          const isForest = area.category === 'forest';
          for (const poly of area.polygons) {
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const [px, py] of poly.outer) {
              if (px < minX) minX = px;
              if (py < minY) minY = py;
              if (px > maxX) maxX = px;
              if (py > maxY) maxY = py;
            }
            const areaPx = Math.max(100, (maxX - minX) * (maxY - minY));
            const targetCount = Math.min(
              isForest ? 160 : 75,
              Math.max(4, Math.round((areaPx / (isForest ? 3200 : 5200)) * vegMult))
            );
            for (let i = 0; i < targetCount; i++) {
              const vx = minX + rng() * (maxX - minX);
              const vy = minY + rng() * (maxY - minY);
              const bairro = resolveBairro(vx, vy);
              if (!isInScope(vx, vy, bairro)) continue;
              if (!pointInPolygon(vx, vy, poly)) continue;

              const roll = rng();
              const rx = Math.floor(vx / regionSize);
              const ry = Math.floor(vy / regionSize);
              if (roll < (isForest ? 0.58 : 0.36)) {
                const species = this.pickTreeSpecies(isForest, rng);
                tryAddVeg({
                  id: `veg_t_${uidCounter++}`,
                  kind: 'tree',
                  species,
                  x: vx,
                  y: vy,
                  scale: 0.78 + rng() * 0.58,
                  heightScale: 0.85 + rng() * 0.4,
                  rotation: rng() * Math.PI * 2,
                  tintColor: this.pickCanopyTint(species, rng),
                  densityWeight: 1,
                  bairro,
                  regionX: rx,
                  regionY: ry,
                  seed: Math.floor(rng() * 100000),
                  solid: true,
                });
              } else if (roll < 0.72) {
                tryAddVeg({
                  id: `veg_b_${uidCounter++}`,
                  kind: 'bush',
                  x: vx,
                  y: vy,
                  scale: 0.7 + rng() * 0.65,
                  heightScale: 0.85 + rng() * 0.3,
                  rotation: rng() * Math.PI * 2,
                  tintColor: rng() < 0.5 ? 0x2f855a : 0x3f8f29,
                  densityWeight: 0.6,
                  bairro,
                  regionX: rx,
                  regionY: ry,
                  seed: Math.floor(rng() * 100000),
                  solid: false,
                });
              } else if (roll < 0.9) {
                tryAddVeg({
                  id: `veg_g_${uidCounter++}`,
                  kind: 'grass_tuft',
                  x: vx,
                  y: vy,
                  scale: 0.8 + rng() * 0.6,
                  heightScale: 0.8 + rng() * 0.5,
                  rotation: rng() * Math.PI * 2,
                  tintColor: rng() < 0.5 ? 0x4d9b42 : 0x65a30d,
                  densityWeight: 0.3,
                  bairro,
                  regionX: rx,
                  regionY: ry,
                  seed: Math.floor(rng() * 100000),
                  solid: false,
                });
              } else {
                tryAddVeg({
                  id: `veg_f_${uidCounter++}`,
                  kind: 'flower_bed',
                  x: vx,
                  y: vy,
                  scale: 0.85 + rng() * 0.45,
                  heightScale: 1,
                  rotation: rng() * Math.PI * 2,
                  tintColor: [0xf43f5e, 0xfacc15, 0xa855f7, 0xf97316][Math.floor(rng() * 4)],
                  densityWeight: 0.4,
                  bairro,
                  regionX: rx,
                  regionY: ry,
                  seed: Math.floor(rng() * 100000),
                  solid: false,
                });
              }
            }
          }
        }
      }

      // 4b. Sidewalk trees & ornamental planters along roads (arborização urbana)
      const treeSpacing = Math.max(82, Math.round(138 / vegMult));
      let segAcc = 0;
      for (const seg of roadSegs) {
        if (seg.category === 'service' || seg.category === 'pedestrian') continue;
        const len = Math.hypot(seg.bx - seg.ax, seg.by - seg.ay);
        if (len < 36) continue;
        const dx = (seg.bx - seg.ax) / len;
        const dy = (seg.by - seg.ay) / len;
        const nx = -dy;
        const ny = dx;

        const isAvenue = seg.category === 'highway' || seg.category === 'arterial';
        for (let d = 28; d < len - 24; d += treeSpacing) {
          segAcc++;
          const side = segAcc % 2 === 0 ? 1 : -1;
          const offset = seg.halfWidth + 13;
          const px = seg.ax + dx * d + nx * offset * side;
          const py = seg.ay + dy * d + ny * offset * side;
          const bairro = resolveBairro(px, py);
          if (!isInScope(px, py, bairro)) continue;

          const species = isAvenue && rng() < 0.52 ? 'palmeira' : this.pickTreeSpecies(false, rng);
          const rx = Math.floor(px / regionSize);
          const ry = Math.floor(py / regionSize);
          if (rng() < 0.82) {
            tryAddVeg({
              id: `veg_st_${uidCounter++}`,
              kind: 'tree',
              species,
              x: px,
              y: py,
              scale: 0.78 + rng() * 0.36,
              heightScale: 0.88 + rng() * 0.3,
              rotation: rng() * Math.PI * 2,
              tintColor: this.pickCanopyTint(species, rng),
              densityWeight: 1,
              bairro,
              regionX: rx,
              regionY: ry,
              seed: Math.floor(rng() * 100000),
              solid: true,
            });
          } else {
            tryAddVeg({
              id: `veg_pot_${uidCounter++}`,
              kind: 'ornamental_pot',
              x: px,
              y: py,
              scale: 0.95 + rng() * 0.25,
              heightScale: 1,
              rotation: Math.atan2(dy, dx),
              tintColor: 0x16a34a,
              densityWeight: 0.5,
              bairro,
              regionX: rx,
              regionY: ry,
              seed: Math.floor(rng() * 100000),
              solid: false,
            });
          }
        }
      }

      // 4c. Coherent inner-block pocket groves, landscaped clearings & natural groundcover
      // Eliminates large empty green voids while preserving walkable pockets & zero road overlaps
      const step = Math.max(76, Math.round(112 / vegMult));
      const scopeBounds = this.getScopeScanBounds(map, opts, regionSize);
      for (let y = scopeBounds.minY + 40; y < scopeBounds.maxY - 40; y += step) {
        for (let x = scopeBounds.minX + 40; x < scopeBounds.maxX - 40; x += step) {
          const jx = x + (rng() - 0.5) * step * 0.58;
          const jy = y + (rng() - 0.5) * step * 0.58;
          const bairro = resolveBairro(jx, jy);
          if (!isInScope(jx, jy, bairro)) continue;
          if (isOnWater(jx, jy) || isOnRoad(jx, jy, 14) || isInsideBuilding(jx, jy, 10)) continue;

          const rx = Math.floor(jx / regionSize);
          const ry = Math.floor(jy / regionSize);
          const roll = rng();

          if (roll < 0.44) {
            // Layered urban pocket grove: anchor canopy tree + 2..3 understory bushes/tufts/flowers
            const species = this.pickTreeSpecies(rng() < 0.25, rng);
            const treeOk = tryAddVeg({
              id: `veg_lot_${uidCounter++}`,
              kind: 'tree',
              species,
              x: jx,
              y: jy,
              scale: 0.85 + rng() * 0.52,
              heightScale: 0.88 + rng() * 0.36,
              rotation: rng() * Math.PI * 2,
              tintColor: this.pickCanopyTint(species, rng),
              densityWeight: 1,
              bairro,
              regionX: rx,
              regionY: ry,
              seed: Math.floor(rng() * 100000),
              solid: true,
            });
            if (treeOk) {
              const underCount = 2 + Math.floor(rng() * 2);
              for (let k = 0; k < underCount; k++) {
                const ang = rng() * Math.PI * 2;
                const rad = 11 + rng() * 18;
                const ux = jx + Math.cos(ang) * rad;
                const uy = jy + Math.sin(ang) * rad;
                const uRoll = rng();
                tryAddVeg({
                  id: `veg_u_${uidCounter++}`,
                  kind: uRoll < 0.45 ? 'bush' : uRoll < 0.82 ? 'grass_tuft' : 'flower_bed',
                  x: ux,
                  y: uy,
                  scale: 0.78 + rng() * 0.52,
                  heightScale: 0.85 + rng() * 0.35,
                  rotation: rng() * Math.PI * 2,
                  tintColor:
                    uRoll < 0.82
                      ? rng() < 0.5
                        ? 0x2f855a
                        : 0x3f8f29
                      : [0xf43f5e, 0xfacc15, 0xa855f7, 0xf97316][Math.floor(rng() * 4)],
                  densityWeight: 0.4,
                  bairro,
                  regionX: rx,
                  regionY: ry,
                  seed: Math.floor(rng() * 100000),
                  solid: false,
                });
              }
            }
          } else if (roll < 0.74) {
            tryAddVeg({
              id: `veg_lg_${uidCounter++}`,
              kind: 'grass_tuft',
              x: jx,
              y: jy,
              scale: 0.9 + rng() * 0.55,
              heightScale: 0.85 + rng() * 0.4,
              rotation: rng() * Math.PI * 2,
              tintColor: rng() < 0.5 ? 0x4d9b42 : 0x3f8f29,
              densityWeight: 0.35,
              bairro,
              regionX: rx,
              regionY: ry,
              seed: Math.floor(rng() * 100000),
              solid: false,
            });
          } else if (roll < 0.92) {
            tryAddVeg({
              id: `veg_lb_${uidCounter++}`,
              kind: 'bush',
              x: jx,
              y: jy,
              scale: 0.8 + rng() * 0.55,
              heightScale: 0.92,
              rotation: rng() * Math.PI * 2,
              tintColor: rng() < 0.5 ? 0x2f855a : 0x228b22,
              densityWeight: 0.55,
              bairro,
              regionX: rx,
              regionY: ry,
              seed: Math.floor(rng() * 100000),
              solid: false,
            });
          } else {
            tryAddVeg({
              id: `veg_lf_${uidCounter++}`,
              kind: 'flower_bed',
              x: jx,
              y: jy,
              scale: 0.9 + rng() * 0.4,
              heightScale: 1,
              rotation: rng() * Math.PI * 2,
              tintColor: [0xf43f5e, 0xfacc15, 0xa855f7, 0xf97316][Math.floor(rng() * 4)],
              densityWeight: 0.45,
              bairro,
              regionX: rx,
              regionY: ry,
              seed: Math.floor(rng() * 100000),
              solid: false,
            });
          }
        }
      }

      // 4d. Residential lot gardens (hedges, bushes, flower beds, and backyard/corner shade trees)
      for (const b of buildings) {
        if (b.category !== 'residential' || !isInScope(b.x, b.y, b.bairro)) continue;
        if (!b.hasYard && !b.hasWalls && rng() > 0.55) continue;

        const sin = Math.sin(b.rotation);
        const cos = Math.cos(b.rotation);
        const rightX = cos;
        const rightY = sin;
        const frontX = -sin;
        const frontY = cos;
        const rx = b.regionX;
        const ry = b.regionY;

        // Front ornamental hedge or flower bed inside property line
        if (rng() < 0.8) {
          const sideSign = rng() < 0.5 ? 1 : -1;
          const fx = b.x + rightX * (b.w * 0.34 * sideSign) + frontX * (b.d * 0.5 + 6);
          const fy = b.y + rightY * (b.w * 0.34 * sideSign) + frontY * (b.d * 0.5 + 6);
          tryAddVeg({
            id: `veg_h_${uidCounter++}`,
            kind: rng() < 0.55 ? 'hedge' : 'flower_bed',
            x: fx,
            y: fy,
            scale: 0.78 + rng() * 0.32,
            heightScale: 0.95,
            rotation: b.rotation,
            tintColor: rng() < 0.5 ? 0x166534 : 0x15803d,
            densityWeight: 0.45,
            bairro: b.bairro,
            regionX: rx,
            regionY: ry,
            seed: Math.floor(rng() * 100000),
            solid: false,
          });
        }

        // Corner shade/palm tree inside residential yard
        if ((b.hasYard || b.hasWalls) && rng() < 0.65) {
          const cornerSign = rng() < 0.5 ? 1 : -1;
          const backSign = rng() < 0.68 ? -1 : 1;
          const tx = b.x + rightX * (b.w * 0.62 * cornerSign) + frontX * (b.d * 0.46 * backSign);
          const ty = b.y + rightY * (b.w * 0.62 * cornerSign) + frontY * (b.d * 0.46 * backSign);
          if (!isOnRoad(tx, ty, 14) && !isInsideBuilding(tx, ty, 8)) {
            const species = rng() < 0.35 ? 'palmeira' : this.pickTreeSpecies(false, rng);
            tryAddVeg({
              id: `veg_yt_${uidCounter++}`,
              kind: 'tree',
              species,
              x: tx,
              y: ty,
              scale: 0.72 + rng() * 0.3,
              heightScale: 0.85 + rng() * 0.28,
              rotation: rng() * Math.PI * 2,
              tintColor: this.pickCanopyTint(species, rng),
              densityWeight: 0.9,
              bairro: b.bairro,
              regionX: rx,
              regionY: ry,
              seed: Math.floor(rng() * 100000),
              solid: true,
            });
          }
        }
      }
    }

    // 5. Generate Urban Objects (Streetlights, Traffic Signals, Signs, Hydrants, Bins, Benches, Shelters, Manholes, Speed Bumps)
    if (opts.enableUrbanObjects && opts.urbanObjectDensity > 0) {
      const objMult = Math.max(0.1, Math.min(2.0, opts.urbanObjectDensity));

      const pushUrban = (u: ProceduralUrbanObjectPlacement) => {
        if (u.x < 8 || u.y < 8 || u.x > map.width - 8 || u.y > map.height - 8) return;
        if (isOnWater(u.x, u.y)) return;
        if (u.kind !== 'speed_bump' && u.kind !== 'crosswalk' && u.kind !== 'manhole') {
          if (isInsideBuilding(u.x, u.y, 1)) return;
        }
        urbanObjects.push(u);
      };

      // 5a. Functional Traffic Signals linked 1:1 to map.trafficSignals (or roadNodes on grid maps)
      const signalAnchors: Array<{ id: string; nodeId: string; x: number; y: number }> =
        map.trafficSignals && map.trafficSignals.length > 0
          ? map.trafficSignals.map((s) => ({ id: s.id, nodeId: s.nodeId, x: s.x, y: s.y }))
          : map.roadNodes.map((n) => ({ id: `grid_sig_${n.id}`, nodeId: n.id, x: n.x, y: n.y }));

      const pedNodeGrid = new SpatialBucketIndex<{ x: number; y: number }>(120);
      if (map.pedNodes) {
        for (const pn of map.pedNodes) {
          pedNodeGrid.insertPoint(pn.x, pn.y, pn);
        }
      }

      const defaultHalfRw = (map.roadWidth || 52) * 0.5;
      const defaultCornerOffset = defaultHalfRw + (map.sidewalkWidth || 28) * 0.5;

      const isNearPedWaitingNode = (px: number, py: number): boolean => {
        if (map.pedNodes && map.pedNodes.length > 0) {
          const nearbyPeds = pedNodeGrid.queryRadius(px, py, 16);
          for (const pn of nearbyPeds) {
            if (Math.hypot(pn.x - px, pn.y - py) < 11) return true;
          }
        }
        return false;
      };

      const findSafeSignalCorner = (
        cx: number,
        cy: number,
        dirX: number,
        dirY: number,
        baseDist: number
      ): { x: number; y: number; solid: boolean } => {
        const radii = [baseDist, baseDist + 6, baseDist + 12, baseDist + 18];
        const tangentialShifts: Array<[number, number]> = [
          [0, 0],
          [dirX * 6, 0],
          [0, dirY * 6],
          [-dirX * 5, dirY * 5],
          [dirX * 5, -dirY * 5],
        ];
        for (const r of radii) {
          for (const [tx, ty] of tangentialShifts) {
            const px = cx + dirX * r + tx;
            const py = cy + dirY * r + ty;
            if (
              !isOnRoad(px, py, 6) &&
              !isInsideBuilding(px, py, 2) &&
              !isNearPedWaitingNode(px, py)
            ) {
              return { x: px, y: py, solid: true };
            }
          }
        }
        // Fallback: clear of road even if slightly near ped node, or non-solid if tight street
        for (const r of radii) {
          const px = cx + dirX * r;
          const py = cy + dirY * r;
          if (!isOnRoad(px, py, 4) && !isInsideBuilding(px, py, 1.5)) {
            return { x: px, y: py, solid: !isNearPedWaitingNode(px, py) };
          }
        }
        return { x: cx + dirX * baseDist, y: cy + dirY * baseDist, solid: false };
      };

      for (const sig of signalAnchors) {
        const bairro = resolveBairro(sig.x, sig.y);
        if (!isInScope(sig.x, sig.y, bairro)) continue;
        const rx = Math.floor(sig.x / regionSize);
        const ry = Math.floor(sig.y / regionSize);

        // Compute local road half-width from intersecting road segments so wide avenues never get poles inside lanes
        let localHalfW = defaultHalfRw;
        const nearSegs = roadSegGrid.queryRadius(sig.x, sig.y, 75);
        for (const seg of nearSegs) {
          if (distToSegSq(sig.x, sig.y, seg.ax, seg.ay, seg.bx, seg.by) < 55 * 55) {
            if (seg.halfWidth > localHalfW) localHalfW = seg.halfWidth;
          }
        }
        // Step past asphalt and past grid pedestrian corner nodes (~roadWidth*0.5 + sidewalkWidth*0.5)
        const baseDist = Math.max(localHalfW + 11, defaultCornerOffset + 4);

        // EW pole: SW corner (-, +), boom extends North (-PI/2) over EW roadway, signal heads face East/West
        const ewPos = findSafeSignalCorner(sig.x, sig.y, -1, 1, baseDist);
        pushUrban({
          id: `uo_sig_ew1_${sig.id}`,
          kind: 'traffic_signal',
          x: ewPos.x,
          y: ewPos.y,
          rotation: -Math.PI / 2,
          scale: 1,
          signalNodeId: sig.nodeId,
          signalAxis: 'ew',
          bairro,
          regionX: rx,
          regionY: ry,
          seed: Math.floor(rng() * 10000),
          solid: ewPos.solid,
        });

        // NS pole: NW corner (-, -), boom extends East (0) over NS roadway, signal heads face North/South
        const nsPos = findSafeSignalCorner(sig.x, sig.y, -1, -1, baseDist);
        pushUrban({
          id: `uo_sig_ns1_${sig.id}`,
          kind: 'traffic_signal',
          x: nsPos.x,
          y: nsPos.y,
          rotation: 0,
          scale: 1,
          signalNodeId: sig.nodeId,
          signalAxis: 'ns',
          bairro,
          regionX: rx,
          regionY: ry,
          seed: Math.floor(rng() * 10000),
          solid: nsPos.solid,
        });
      }

      // 5b. Road corridor furniture (streetlights, hydrants, trash bins, street signs, manholes, speed bumps, bus shelters)
      const lightSpacing = Math.max(85, Math.round(145 / objMult));
      let roadIdx = 0;
      for (const seg of roadSegs) {
        if (seg.category === 'service') continue;
        const len = Math.hypot(seg.bx - seg.ax, seg.by - seg.ay);
        if (len < 30) continue;
        const dirAngle = Math.atan2(seg.by - seg.ay, seg.bx - seg.ax);
        const dx = Math.cos(dirAngle);
        const dy = Math.sin(dirAngle);
        const nx = -dy;
        const ny = dx;
        roadIdx++;

        for (let d = 24; d < len - 18; d += lightSpacing) {
          const side = (roadIdx + Math.floor(d / lightSpacing)) % 2 === 0 ? 1 : -1;
          const curbx = seg.ax + dx * d + nx * (seg.halfWidth + 10) * side;
          const curby = seg.ay + dy * d + ny * (seg.halfWidth + 10) * side;
          const bairro = resolveBairro(curbx, curby);
          if (!isInScope(curbx, curby, bairro)) continue;
          const rx = Math.floor(curbx / regionSize);
          const ry = Math.floor(curby / regionSize);

          if (!isOnRoad(curbx, curby, 1)) {
            // Streetlight facing into the road
            pushUrban({
              id: `uo_sl_${uidCounter++}`,
              kind: 'streetlight',
              x: curbx,
              y: curby,
              rotation: dirAngle + (side > 0 ? Math.PI / 2 : -Math.PI / 2),
              scale: 1,
              bairro,
              regionX: rx,
              regionY: ry,
              seed: uidCounter,
              solid: true,
            });

            // Trash bin, bench, hydrant, power box, or bus shelter along sidewalk
            const roll = rng();
            const propX = curbx + dx * 12;
            const propY = curby + dy * 12;
            if (!isOnRoad(propX, propY, 1)) {
              if (roll < 0.3) {
                pushUrban({
                  id: `uo_bin_${uidCounter++}`,
                  kind: 'trash_bin',
                  x: propX,
                  y: propY,
                  rotation: dirAngle,
                  scale: 1,
                  bairro,
                  regionX: rx,
                  regionY: ry,
                  seed: uidCounter,
                  solid: false,
                });
              } else if (roll < 0.44) {
                pushUrban({
                  id: `uo_hyd_${uidCounter++}`,
                  kind: 'hydrant',
                  x: propX,
                  y: propY,
                  rotation: dirAngle,
                  scale: 1,
                  bairro,
                  regionX: rx,
                  regionY: ry,
                  seed: uidCounter,
                  solid: true,
                });
              } else if (roll < 0.56) {
                pushUrban({
                  id: `uo_sbench_${uidCounter++}`,
                  kind: 'bench',
                  x: propX,
                  y: propY,
                  rotation: dirAngle + (side > 0 ? Math.PI : 0),
                  scale: 1,
                  bairro,
                  regionX: rx,
                  regionY: ry,
                  seed: uidCounter,
                  solid: true,
                });
              } else if (roll < 0.64) {
                pushUrban({
                  id: `uo_pwr_${uidCounter++}`,
                  kind: 'power_box',
                  x: propX,
                  y: propY,
                  rotation: dirAngle,
                  scale: 1,
                  bairro,
                  regionX: rx,
                  regionY: ry,
                  seed: uidCounter,
                  solid: true,
                });
              } else if (roll < 0.71 && (seg.category === 'arterial' || seg.category === 'highway')) {
                pushUrban({
                  id: `uo_bus_${uidCounter++}`,
                  kind: 'bus_shelter',
                  x: propX,
                  y: propY,
                  rotation: dirAngle + (side > 0 ? Math.PI : 0),
                  scale: 1,
                  bairro,
                  regionX: rx,
                  regionY: ry,
                  seed: uidCounter,
                  solid: true,
                });
              }
            }
          }

          // Storm drain manhole at curb edge
          if (rng() < 0.35) {
            const mx = seg.ax + dx * (d + 8) + nx * (seg.halfWidth - 4) * side;
            const my = seg.ay + dy * (d + 8) + ny * (seg.halfWidth - 4) * side;
            pushUrban({
              id: `uo_mh_${uidCounter++}`,
              kind: 'manhole',
              x: mx,
              y: my,
              rotation: dirAngle,
              scale: 1,
              bairro,
              regionX: rx,
              regionY: ry,
              seed: uidCounter,
              solid: false,
            });
          }
        }

        // Street sign & traffic sign at road segment start
        if (roadIdx % 3 === 0 && len > 60) {
          const sx = seg.ax + dx * 18 + nx * (seg.halfWidth + 8);
          const sy = seg.ay + dy * 18 + ny * (seg.halfWidth + 8);
          const bairro = resolveBairro(sx, sy);
          if (isInScope(sx, sy, bairro) && !isOnRoad(sx, sy, 1)) {
            const rx = Math.floor(sx / regionSize);
            const ry = Math.floor(sy / regionSize);
            pushUrban({
              id: `uo_sign_${uidCounter++}`,
              kind: roadIdx % 6 === 0 ? 'street_sign' : 'traffic_sign',
              variant: roadIdx % 6 === 0 ? (seg.name ?? 'Rua Central') : 'PARE',
              x: sx,
              y: sy,
              rotation: dirAngle,
              scale: 1,
              bairro,
              regionX: rx,
              regionY: ry,
              seed: uidCounter,
              solid: true,
            });
          }
        }

        // Occasional speed bump on local streets
        if (seg.category === 'local' && len > 160 && roadIdx % 7 === 0) {
          const bx = (seg.ax + seg.bx) * 0.5;
          const by = (seg.ay + seg.by) * 0.5;
          const bairro = resolveBairro(bx, by);
          if (isInScope(bx, by, bairro)) {
            pushUrban({
              id: `uo_bump_${uidCounter++}`,
              kind: 'speed_bump',
              x: bx,
              y: by,
              rotation: dirAngle + Math.PI / 2,
              scale: 1,
              bairro,
              regionX: Math.floor(bx / regionSize),
              regionY: Math.floor(by / regionSize),
              seed: uidCounter,
              solid: false,
            });
          }
        }
      }

      // 5c. Park Benches in park/plaza areas
      if (map.osmVectorBase) {
        for (const area of map.osmVectorBase.areas.areas) {
          if (area.category !== 'park' && area.category !== 'plaza') continue;
          const poly = area.polygons[0];
          if (!poly || poly.outer.length < 3) continue;
          const obb = computeOrientedDimsAndAngle(poly);
          const bairro = resolveBairro(obb.cx, obb.cy);
          if (!isInScope(obb.cx, obb.cy, bairro)) continue;
          const benchCount = Math.min(8, Math.max(2, Math.round(4 * objMult)));
          for (let i = 0; i < benchCount; i++) {
            const bx = obb.cx + (rng() - 0.5) * obb.w * 0.55;
            const by = obb.cy + (rng() - 0.5) * obb.d * 0.55;
            if (!isOnRoad(bx, by, 2) && !isInsideBuilding(bx, by, 2)) {
              pushUrban({
                id: `uo_bench_${uidCounter++}`,
                kind: 'bench',
                x: bx,
                y: by,
                rotation: rng() * Math.PI * 2,
                scale: 1,
                bairro,
                regionX: Math.floor(bx / regionSize),
                regionY: Math.floor(by / regionSize),
                seed: uidCounter,
                solid: true,
              });
            }
          }
        }
      }
    }

    // 6. Compute Interactive Access Points (entrances for Hospital, Police, Shop, Market, Gas Station, etc.)
    const accessPoints = this.buildInteractiveAccessPoints(buildings);

    return {
      version: 1,
      seed: opts.seed,
      generatedAt: new Date().toISOString(),
      options: opts,
      buildings,
      vegetation,
      urbanObjects,
      accessPoints,
      bairros,
    };
  }

  buildInteractiveAccessPoints(buildings: ProceduralBuildingPlacement[]): InteractiveAccessPoint[] {
    const out: InteractiveAccessPoint[] = [];
    for (const b of buildings) {
      let actionKind: InteractiveAccessPoint['actionKind'] | null = null;
      let defaultLabel = b.label ?? '';

      switch (b.archetype) {
        case 'hospital':
        case 'health_clinic':
          actionKind = 'heal';
          if (!defaultLabel) defaultLabel = 'Hospital / Atendimento Médico';
          break;
        case 'police_station':
          actionKind = 'police_service';
          if (!defaultLabel) defaultLabel = 'Delegacia de Polícia';
          break;
        case 'market':
        case 'pharmacy':
        case 'shop':
        case 'dealership':
          actionKind = 'shop';
          if (!defaultLabel) defaultLabel = b.archetype === 'market' ? 'Supermercado' : b.archetype === 'pharmacy' ? 'Farmácia' : 'Comércio';
          break;
        case 'gas_station':
          actionKind = 'refuel';
          if (!defaultLabel) defaultLabel = 'Posto de Combustível';
          break;
        case 'workshop':
          actionKind = 'repair';
          if (!defaultLabel) defaultLabel = 'Oficina Mecânica';
          break;
        case 'restaurant':
          actionKind = 'food';
          if (!defaultLabel) defaultLabel = 'Restaurante';
          break;
        case 'city_hall':
        case 'school':
        case 'fire_station':
          actionKind = 'civic';
          if (!defaultLabel) defaultLabel = b.archetype === 'city_hall' ? 'Prefeitura' : b.archetype === 'school' ? 'Escola' : 'Bombeiros';
          break;
        default:
          break;
      }

      if (!actionKind) continue;

      // Front door offset along rotated +Z (south face)
      const doorDist = b.d * 0.5 + 14;
      const sin = Math.sin(b.rotation);
      const cos = Math.cos(b.rotation);
      const ex = b.x - sin * doorDist;
      const ey = b.y + cos * doorDist;

      out.push({
        id: `ap_${b.id}`,
        buildingId: b.id,
        archetype: b.archetype,
        label: defaultLabel,
        x: Math.round(ex),
        y: Math.round(ey),
        radius: 36,
        actionKind,
        regionX: b.regionX,
        regionY: b.regionY,
      });
    }
    return out;
  }

  private getScopeScanBounds(
    map: CityMapData,
    opts: ProceduralWorldGenerationOptions,
    regionSize: number
  ): BBox {
    if (opts.targetScope === 'region') {
      const rx = opts.targetRegionX ?? 0;
      const ry = opts.targetRegionY ?? 0;
      return {
        minX: rx * regionSize,
        minY: ry * regionSize,
        maxX: Math.min(map.width, (rx + 1) * regionSize),
        maxY: Math.min(map.height, (ry + 1) * regionSize),
      };
    }
    return { minX: 0, minY: 0, maxX: map.width, maxY: map.height };
  }

  private classifyOsmBuilding(
    osmB: CityBuildingFeature,
    pois: CityPoiFeature[],
    w: number,
    d: number,
    rng: () => number
  ): { category: BuildingCategory; archetype: BuildingArchetype } {
    for (const poi of pois) {
      const mapped = this.mapPoiToArchetype(poi);
      if (mapped) return { category: mapped.category, archetype: mapped.archetype };
    }

    const bt = (osmB.buildingType || '').toLowerCase();
    const cat = osmB.category;
    const area = w * d;

    if (cat === 'health' || bt === 'hospital') return { category: 'public', archetype: 'hospital' };
    if (cat === 'education' || bt === 'school' || bt === 'university') return { category: 'public', archetype: 'school' };
    if (cat === 'civic' || bt === 'civic' || bt === 'public' || bt === 'government') {
      return { category: 'public', archetype: 'city_hall' };
    }
    if (cat === 'industrial' || bt === 'warehouse' || bt === 'industrial') {
      return { category: 'commercial', archetype: 'warehouse' };
    }
    if (cat === 'commercial' || bt === 'commercial' || bt === 'retail') {
      if (osmB.levels >= 3 || area > 2600) return { category: 'highrise', archetype: 'commercial_tower' };
      return { category: 'commercial', archetype: rng() < 0.65 ? 'shop' : 'market' };
    }
    if (bt === 'apartments' || osmB.levels >= 3) {
      return {
        category: 'highrise',
        archetype: osmB.levels >= 5 ? 'apartment_block' : 'mixed_midrise',
      };
    }
    if (bt === 'garages' || bt === 'garage') {
      return { category: 'residential', archetype: 'house_garage' };
    }

    // Residential distribution across rich Brazilian house styles
    const roll = rng();
    if (area > 2400 && roll < 0.35) {
      return { category: 'highrise', archetype: 'apartment_block' };
    }
    if (area < 550) return { category: 'residential', archetype: 'house_small' };
    if (roll < 0.2) return { category: 'residential', archetype: 'house_sobrado' };
    if (roll < 0.4) return { category: 'residential', archetype: 'house_garage' };
    if (roll < 0.6) return { category: 'residential', archetype: 'house_walled' };
    if (roll < 0.78) return { category: 'residential', archetype: 'house_yard' };
    return {
      category: 'residential',
      archetype: area > 1100 ? 'house_large' : 'house_medium',
    };
  }

  private mapPoiToArchetype(poi: CityPoiFeature): {
    category: BuildingCategory;
    archetype: BuildingArchetype;
    defaultW: number;
    defaultD: number;
    defaultFloors: number;
  } | null {
    switch (poi.category) {
      case 'hospital':
        return { category: 'public', archetype: 'hospital', defaultW: 68, defaultD: 54, defaultFloors: 3 };
      case 'pharmacy':
        return { category: 'commercial', archetype: 'pharmacy', defaultW: 32, defaultD: 26, defaultFloors: 1 };
      case 'police':
        return {
          category: 'public',
          archetype: (poi.name || '').toLowerCase().includes('bombeiro') ? 'fire_station' : 'police_station',
          defaultW: 54,
          defaultD: 42,
          defaultFloors: 2,
        };
      case 'public_service':
        return { category: 'public', archetype: 'city_hall', defaultW: 58, defaultD: 46, defaultFloors: 2 };
      case 'school':
        return { category: 'public', archetype: 'school', defaultW: 66, defaultD: 52, defaultFloors: 2 };
      case 'gas_station':
        return { category: 'commercial', archetype: 'gas_station', defaultW: 58, defaultD: 48, defaultFloors: 1 };
      case 'supermarket':
        return { category: 'commercial', archetype: 'market', defaultW: 58, defaultD: 44, defaultFloors: 1 };
      case 'shop':
        return { category: 'commercial', archetype: 'shop', defaultW: 34, defaultD: 28, defaultFloors: 1 };
      case 'restaurant':
        return { category: 'commercial', archetype: 'restaurant', defaultW: 38, defaultD: 30, defaultFloors: 1 };
      case 'workshop':
        return { category: 'commercial', archetype: 'workshop', defaultW: 44, defaultD: 34, defaultFloors: 1 };
      case 'bank':
        return { category: 'highrise', archetype: 'office_building', defaultW: 44, defaultD: 36, defaultFloors: 3 };
      case 'hotel':
        return { category: 'highrise', archetype: 'commercial_tower', defaultW: 48, defaultD: 38, defaultFloors: 5 };
      default:
        return null;
    }
  }

  private mapFootprintToArchetype(
    b: BuildingFootprint,
    rng: () => number
  ): { category: BuildingCategory; archetype: BuildingArchetype } {
    if (b.kind === 'gas_station') return { category: 'commercial', archetype: 'gas_station' };
    if (b.kind === 'warehouse') return { category: 'commercial', archetype: 'warehouse' };
    if (b.kind === 'shop') {
      const opts: BuildingArchetype[] = ['shop', 'market', 'pharmacy', 'restaurant'];
      return { category: 'commercial', archetype: opts[Math.floor(rng() * opts.length)] };
    }
    if (b.kind === 'house') {
      const opts: BuildingArchetype[] = ['house_medium', 'house_sobrado', 'house_garage', 'house_walled', 'house_yard'];
      return { category: 'residential', archetype: opts[Math.floor(rng() * opts.length)] };
    }
    if (b.label?.toUpperCase().includes('HOSPITAL')) return { category: 'public', archetype: 'hospital' };
    if (b.label?.toUpperCase().includes('DP')) return { category: 'public', archetype: 'police_station' };
    if (b.heightLevel >= 3) {
      return { category: 'highrise', archetype: rng() < 0.5 ? 'apartment_block' : 'office_building' };
    }
    return { category: 'highrise', archetype: 'mixed_midrise' };
  }

  private createBuildingPlacement(
    id: string,
    sourceBuildingId: string | undefined,
    category: BuildingCategory,
    archetype: BuildingArchetype,
    x: number,
    y: number,
    w: number,
    d: number,
    rotation: number,
    rawLevels: number,
    label: string | undefined,
    bairro: string,
    regionSize: number,
    seed: number,
    palette: (typeof COLOR_PRESET_PALETTES)['brasileira_padrao'],
    rng: () => number,
    overrideRoofColor?: number
  ): ProceduralBuildingPlacement {
    const isTower = category === 'highrise';
    const wallPool = isTower ? palette.towerWallColors : palette.wallColors;
    const wallColor = wallPool[Math.floor(rng() * wallPool.length)];
    const roofColor = overrideRoofColor ?? palette.roofColors[Math.floor(rng() * palette.roofColors.length)];
    const accentColor = palette.accentColors[Math.floor(rng() * palette.accentColors.length)];

    let floors = Math.max(1, rawLevels || 1);
    if (archetype === 'house_sobrado') floors = Math.max(2, floors);
    if (category === 'highrise') {
      floors = Math.max(3, Math.min(15, floors < 3 ? 3 + Math.floor(rng() * 10) : floors));
    }
    if (archetype === 'hospital') floors = Math.max(3, Math.min(6, floors));

    const roofStyles: RoofStyle[] =
      category === 'residential'
        ? ['gable', 'hip', 'flat_slab', 'shed']
        : category === 'highrise'
          ? ['flat_slab']
          : ['flat_slab', 'gable'];
    const roofStyle = roofStyles[Math.floor(rng() * roofStyles.length)];

    const wallMaterials: ProceduralMaterialKind[] =
      category === 'residential'
        ? rng() < 0.24
          ? ['brick']
          : ['wall']
        : category === 'highrise'
          ? ['concrete', 'facade']
          : ['wall', 'concrete'];

    const heightPx =
      category === 'highrise'
        ? 44 + (floors - 1) * 33 + 12
        : category === 'commercial'
          ? 43 + (floors - 1) * 33 + 9
          : category === 'public'
            ? floors * 35 + 12
            : floors * 35 + (roofStyle === 'flat_slab' ? 7 : 18);

    return {
      id,
      sourceBuildingId,
      category,
      archetype,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      w: Math.round(w * 10) / 10,
      d: Math.round(d * 10) / 10,
      floors,
      heightPx: Math.round(heightPx),
      rotation,
      roofStyle,
      wallColor,
      roofColor,
      accentColor,
      wallMaterial: wallMaterials[0],
      roofMaterial: roofStyle === 'flat_slab' ? 'concrete' : 'roof',
      hasGarage: archetype === 'house_garage' || (archetype === 'house_large' && rng() < 0.6),
      hasYard: archetype === 'house_yard' || archetype === 'house_walled' || (category === 'residential' && rng() < 0.45),
      hasWalls: archetype === 'house_walled' || (category === 'residential' && rng() < 0.5),
      hasBalcony: archetype === 'house_sobrado' || archetype === 'apartment_block' || archetype === 'mixed_midrise',
      hasShutter: category === 'residential' && archetype !== 'house_small' && rng() < 0.72,
      hasGutter: rng() < 0.85,
      variantStyle: Math.floor(rng() * 3),
      label,
      bairro,
      regionX: Math.floor(x / regionSize),
      regionY: Math.floor(y / regionSize),
      seed,
      solid: true,
    };
  }

  private pickTreeSpecies(isForest: boolean, rng: () => number): TreeSpecies {
    const r = rng();
    if (isForest) {
      if (r < 0.28) return 'araucaria';
      if (r < 0.52) return 'figueira';
      if (r < 0.72) return 'pinheiro';
      if (r < 0.86) return 'urbana_copa';
      return rng() < 0.5 ? 'ipe_amarelo' : 'ipe_roxo';
    }
    if (r < 0.36) return 'urbana_copa';
    if (r < 0.52) return 'ipe_amarelo';
    if (r < 0.66) return 'ipe_roxo';
    if (r < 0.78) return 'palmeira';
    if (r < 0.87) return 'pinheiro';
    if (r < 0.94) return 'araucaria';
    return 'figueira';
  }

  private pickCanopyTint(species: TreeSpecies, rng: () => number): number {
    if (species === 'ipe_amarelo') return rng() < 0.5 ? 0xfacc15 : 0xeab308;
    if (species === 'ipe_roxo') return rng() < 0.5 ? 0xc084fc : 0xa855f7;
    if (species === 'araucaria') return rng() < 0.5 ? 0x1e5631 : 0x14532d;
    if (species === 'pinheiro') return rng() < 0.5 ? 0x1b4d3e : 0x164e3b;
    if (species === 'palmeira') return rng() < 0.5 ? 0x3f8f29 : 0x4d7c0f;
    return [0x2d8a4e, 0x228b22, 0x15803d, 0x3a7d44][Math.floor(rng() * 4)];
  }
}

export const proceduralWorldDistribution = new ProceduralWorldDistribution();
