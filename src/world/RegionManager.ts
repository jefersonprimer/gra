import Phaser from 'phaser';
import { SpatialGrid } from '../engine/physics/SpatialGrid';
import { renderOsmBundleToCanvas } from '../systems/city/OsmCanvasRenderer';
import { proceduralRoadGenerator } from '../systems/roads/ProceduralRoadGenerator';
import { roadMaterialManager } from '../systems/roads/RoadMaterialManager';
import type { BuildingFootprint, CityMapData, TileTerrainType } from './districts/DistrictTypes';

interface RegionChunk {
  rx: number;
  ry: number;
  key: string;
  image: Phaser.GameObjects.Image | null;
  active: boolean;
}

let nextRegionInstanceId = 1;

const TERRAIN_COLORS: Record<TileTerrainType, string> = {
  empty: '#457a38',
  grass: '#48823c',
  sidewalk: '#beb8af',
  road: '#2d3036',
  avenue: '#272a30',
  crosswalk: '#2b2e34',
  plaza: '#a49d92',
  parking: '#3a3f47',
  water: '#206f96',
};

/**
 * Streams and renders 800x800 city regions dynamically around the camera.
 * Supports both Liberty Bay's road-center cities and Editor tile-grid cities up to 256x256 blocks,
 * including custom collision boxes, props, houses, shops, buildings, roads, avenues, and sidewalks.
 */
export class RegionManager {
  private scene: Phaser.Scene;
  private map: CityMapData;
  private instancePrefix: string;
  private chunks: RegionChunk[][] = [];
  private buildingGrid = new SpatialGrid<BuildingFootprint & { cx: number; cy: number }>(260);
  private activeRegionSet = new Set<string>();
  private lastCenterRx = -999;
  private lastCenterRy = -999;

  constructor(scene: Phaser.Scene, map: CityMapData) {
    this.scene = scene;
    this.map = map;
    this.instancePrefix = `reg_${nextRegionInstanceId++}`;

    for (let ry = 0; ry < map.regionsRows; ry++) {
      this.chunks[ry] = [];
      for (let rx = 0; rx < map.regionsCols; rx++) {
        this.chunks[ry][rx] = {
          rx,
          ry,
          key: `${this.instancePrefix}_${rx}_${ry}`,
          image: null,
          active: false,
        };
      }
    }

    // 1. Index solid buildings
    for (const b of map.buildings) {
      if (b.solid) {
        this.buildingGrid.insert({
          ...b,
          cx: b.x + b.w * 0.5,
          cy: b.y + b.h * 0.5,
        });
      }
    }

    // 2. Index custom editor collision boxes
    if (map.collisions) {
      for (const col of map.collisions) {
        this.buildingGrid.insert({
          id: col.id,
          x: col.x,
          y: col.y,
          w: col.w,
          h: col.h,
          kind: 'building',
          roofColor: 0,
          accentColor: 0,
          heightLevel: 1,
          solid: true,
          regionX: Math.floor(col.x / map.regionSize),
          regionY: Math.floor(col.y / map.regionSize),
          cx: col.x + col.w * 0.5,
          cy: col.y + col.h * 0.5,
        });
      }
    }

    // 3. Index solid props (trees, hydrants, crates, barriers)
    if (map.props) {
      for (const prop of map.props) {
        if (!prop.solid) continue;
        const size = prop.kind === 'tree' ? 20 : prop.kind === 'barrier' ? 28 : 16;
        this.buildingGrid.insert({
          id: prop.id,
          x: prop.x - size * 0.5,
          y: prop.y - size * 0.5,
          w: size,
          h: size,
          kind: 'building',
          roofColor: 0,
          accentColor: 0,
          heightLevel: 1,
          solid: true,
          regionX: Math.floor(prop.x / map.regionSize),
          regionY: Math.floor(prop.y / map.regionSize),
          cx: prop.x,
          cy: prop.y,
        });
      }
    }

    // 3b. Index solid custom objects
    if (map.customObjects) {
      for (const obj of map.customObjects) {
        if (!obj.solid) continue;
        this.buildingGrid.insert({
          id: obj.id,
          x: obj.x - obj.w * 0.5,
          y: obj.y - obj.h * 0.5,
          w: obj.w,
          h: obj.h,
          kind: 'building',
          roofColor: 0,
          accentColor: 0,
          heightLevel: 1,
          solid: true,
          regionX: Math.floor(obj.x / map.regionSize),
          regionY: Math.floor(obj.y / map.regionSize),
          cx: obj.x,
          cy: obj.y,
        });
      }
    }

    // 4. Index solid water tiles when terrainGrid exists
    if (map.terrainGrid && map.gridCols && map.gridRows && map.tileSize) {
      const ts = map.tileSize;
      for (let r = 0; r < map.gridRows; r++) {
        let runStart = -1;
        for (let c = 0; c <= map.gridCols; c++) {
          const isWater = c < map.gridCols && map.terrainGrid[r * map.gridCols + c] === 'water';
          if (isWater && runStart === -1) {
            runStart = c;
          } else if (!isWater && runStart !== -1) {
            const x = runStart * ts;
            const y = r * ts;
            const w = (c - runStart) * ts;
            this.buildingGrid.insert({
              id: `water_${r}_${runStart}`,
              x,
              y,
              w,
              h: ts,
              kind: 'building',
              roofColor: 0,
              accentColor: 0,
              heightLevel: 1,
              solid: true,
              regionX: Math.floor(x / map.regionSize),
              regionY: Math.floor(y / map.regionSize),
              cx: x + w * 0.5,
              cy: y + ts * 0.5,
            });
            runStart = -1;
          }
        }
      }
    }
  }

  updateAround(worldX: number, worldY: number): number {
    const crx = Phaser.Math.Clamp(
      Math.floor(worldX / this.map.regionSize),
      0,
      this.map.regionsCols - 1
    );
    const cry = Phaser.Math.Clamp(
      Math.floor(worldY / this.map.regionSize),
      0,
      this.map.regionsRows - 1
    );

    if (crx === this.lastCenterRx && cry === this.lastCenterRy) {
      return this.activeRegionSet.size;
    }
    this.lastCenterRx = crx;
    this.lastCenterRy = cry;

    const nextActive = new Set<string>();
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const rx = crx + dx;
        const ry = cry + dy;
        if (rx >= 0 && rx < this.map.regionsCols && ry >= 0 && ry < this.map.regionsRows) {
          nextActive.add(`${rx},${ry}`);
        }
      }
    }

    for (let ry = 0; ry < this.map.regionsRows; ry++) {
      for (let rx = 0; rx < this.map.regionsCols; rx++) {
        const chunk = this.chunks[ry][rx];
        const k = `${rx},${ry}`;
        const shouldBeActive = nextActive.has(k);
        if (shouldBeActive && !chunk.active) {
          this.activateChunk(chunk);
        } else if (!shouldBeActive && chunk.active) {
          this.deactivateChunk(chunk);
        }
      }
    }

    this.activeRegionSet = nextActive;
    return this.activeRegionSet.size;
  }

  isRegionActive(rx: number, ry: number): boolean {
    return this.activeRegionSet.has(`${rx},${ry}`);
  }

  queryNearbySolidBuildings(x: number, y: number, radius: number): BuildingFootprint[] {
    return this.buildingGrid.queryRadius(x, y, radius + 180);
  }

  destroy(): void {
    for (let ry = 0; ry < this.chunks.length; ry++) {
      for (let rx = 0; rx < this.chunks[ry].length; rx++) {
        const ch = this.chunks[ry][rx];
        ch.image?.destroy();
        ch.image = null;
        if (this.scene.textures?.exists(ch.key)) {
          this.scene.textures.remove(ch.key);
        }
      }
    }
  }

  private activateChunk(chunk: RegionChunk): void {
    chunk.active = true;
    if (!this.scene.textures.exists(chunk.key)) {
      this.bakeChunkTexture(chunk);
    }
    if (!chunk.image) {
      const worldX = chunk.rx * this.map.regionSize;
      const worldY = chunk.ry * this.map.regionSize;
      chunk.image = this.scene.add
        .image(worldX, worldY, chunk.key)
        .setOrigin(0, 0)
        .setDepth(0);
    }
    chunk.image.setVisible(true);
  }

  private deactivateChunk(chunk: RegionChunk): void {
    chunk.active = false;
    if (chunk.image) {
      chunk.image.setVisible(false);
    }
  }

  private bakeChunkTexture(chunk: RegionChunk): void {
    const size = this.map.regionSize;
    const tex = this.scene.textures.createCanvas(chunk.key, size, size);
    if (!tex) return;
    const ctx = tex.getContext();

    const ox = chunk.rx * size;
    const oy = chunk.ry * size;

    const hasOsm = Boolean(this.map.osmVectorBase);

    const has3DWorld = Boolean(this.map.proceduralWorld);

    // 1. Base sidewalk/urban concrete, OSM vector city, or terrainGrid tiles
    if (this.map.terrainGrid && this.map.gridCols && this.map.gridRows && this.map.tileSize) {
      const ts = this.map.tileSize;
      const cols = this.map.gridCols;
      const rows = this.map.gridRows;
      const minC = Math.max(0, Math.floor(ox / ts));
      const maxC = Math.min(cols - 1, Math.floor((ox + size) / ts));
      const minR = Math.max(0, Math.floor(oy / ts));
      const maxR = Math.min(rows - 1, Math.floor((oy + size) / ts));

      if (hasOsm && this.map.osmVectorBase) {
        renderOsmBundleToCanvas(ctx, this.map.osmVectorBase, ox, oy, size, size, {
          drawBackground: true,
          drawMetricGrid: false,
          drawBuildings: !has3DWorld,
          drawLabels: !has3DWorld,
          drawPois: !has3DWorld,
          curbPaddingPx: 6,
          layerVisibility: this.map.osmLayerVisibility,
          roadLod: 'high',
          roadConfig: this.map.proceduralRoadConfig,
          roadOverrides: this.map.roadOverrides,
        });
      } else {
        ctx.fillStyle = '#457a38';
        ctx.fillRect(0, 0, size, size);
      }

      const roadCfg = this.map.proceduralRoadConfig;
      const sidewalkFill = roadMaterialManager.getSidewalkFill(ctx, roadCfg);
      const localAsphaltFill = roadMaterialManager.getSurfaceFill(ctx, 'aged_asphalt', roadCfg);
      const avenueAsphaltFill = roadMaterialManager.getSurfaceFill(ctx, 'asphalt', roadCfg);
      const isRoadTile = (k: TileTerrainType) => k === 'road' || k === 'avenue' || k === 'crosswalk';

      for (let r = minR; r <= maxR; r++) {
        for (let c = minC; c <= maxC; c++) {
          const t = this.map.terrainGrid[r * cols + c] ?? 'empty';
          if (hasOsm && t === 'empty') continue;
          const px = c * ts - ox;
          const py = r * ts - oy;
          if (t === 'sidewalk') {
            ctx.fillStyle = sidewalkFill;
          } else if (t === 'road' || t === 'crosswalk' || t === 'parking') {
            ctx.fillStyle = localAsphaltFill;
          } else if (t === 'avenue') {
            ctx.fillStyle = avenueAsphaltFill;
          } else {
            ctx.fillStyle = TERRAIN_COLORS[t] ?? TERRAIN_COLORS.empty;
          }
          ctx.fillRect(px, py, ts + 0.5, ts + 0.5);

          if (t === 'sidewalk') {
            const up = r > 0 ? this.map.terrainGrid[(r - 1) * cols + c] : 'empty';
            const down = r < rows - 1 ? this.map.terrainGrid[(r + 1) * cols + c] : 'empty';
            const left = c > 0 ? this.map.terrainGrid[r * cols + (c - 1)] : 'empty';
            const right = c < cols - 1 ? this.map.terrainGrid[r * cols + (c + 1)] : 'empty';
            ctx.fillStyle = '#9aa2ad';
            if (isRoadTile(up)) ctx.fillRect(px, py, ts, 3.5);
            if (isRoadTile(down)) ctx.fillRect(px, py + ts - 3.5, ts, 3.5);
            if (isRoadTile(left)) ctx.fillRect(px, py, 3.5, ts);
            if (isRoadTile(right)) ctx.fillRect(px + ts - 3.5, py, 3.5, ts);
          } else if (t === 'road') {
            const up = r > 0 ? this.map.terrainGrid[(r - 1) * cols + c] : 'empty';
            const down = r < rows - 1 ? this.map.terrainGrid[(r + 1) * cols + c] : 'empty';
            const left = c > 0 ? this.map.terrainGrid[r * cols + (c - 1)] : 'empty';
            const right = c < cols - 1 ? this.map.terrainGrid[r * cols + (c + 1)] : 'empty';
            ctx.strokeStyle = '#eab308';
            ctx.lineWidth = 1.6;
            ctx.setLineDash([8, 8]);
            if ((isRoadTile(left) || isRoadTile(right)) && !(isRoadTile(up) && isRoadTile(down))) {
              ctx.beginPath();
              ctx.moveTo(px, py + ts * 0.5);
              ctx.lineTo(px + ts, py + ts * 0.5);
              ctx.stroke();
            } else if ((isRoadTile(up) || isRoadTile(down)) && !(isRoadTile(left) && isRoadTile(right))) {
              ctx.beginPath();
              ctx.moveTo(px + ts * 0.5, py);
              ctx.lineTo(px + ts * 0.5, py + ts);
              ctx.stroke();
            }
            ctx.setLineDash([]);
          } else if (t === 'avenue') {
            ctx.strokeStyle = '#facc15';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(px + ts * 0.5 - 2, py + 4);
            ctx.lineTo(px + ts * 0.5 - 2, py + ts - 4);
            ctx.moveTo(px + ts * 0.5 + 2, py + 4);
            ctx.lineTo(px + ts * 0.5 + 2, py + ts - 4);
            ctx.stroke();
          } else if (t === 'crosswalk') {
            ctx.fillStyle = 'rgba(241,245,249,0.78)';
            for (let s = 5; s < ts - 6; s += 11) {
              ctx.fillRect(px + s, py + 6, 6, ts - 12);
            }
          } else if (t === 'water') {
            ctx.fillStyle = 'rgba(147,197,253,0.16)';
            ctx.fillRect(px + 6, py + 12, ts * 0.45, 2);
            ctx.fillRect(px + ts * 0.35, py + ts * 0.65, ts * 0.4, 2);
          } else if (t === 'parking') {
            ctx.strokeStyle = 'rgba(234,179,8,0.6)';
            ctx.lineWidth = 1.2;
            ctx.strokeRect(px + 4, py + 4, ts - 8, ts - 8);
          }
        }
      }
    } else if (hasOsm && this.map.osmVectorBase) {
      renderOsmBundleToCanvas(ctx, this.map.osmVectorBase, ox, oy, size, size, {
        drawBackground: true,
        drawMetricGrid: false,
        drawBuildings: !has3DWorld,
        drawLabels: !has3DWorld,
        drawPois: !has3DWorld,
        curbPaddingPx: 6,
        layerVisibility: this.map.osmLayerVisibility,
        roadLod: 'high',
        roadConfig: this.map.proceduralRoadConfig,
        roadOverrides: this.map.roadOverrides,
      });
    } else if (this.map.roadCenters.length > 0) {
      proceduralRoadGenerator.renderProceduralLibertyBayRoads(
        ctx,
        this.map,
        ox,
        oy,
        size,
        this.map.proceduralRoadConfig
      );
    } else {
      ctx.fillStyle = roadMaterialManager.getSidewalkFill(ctx, this.map.proceduralRoadConfig);
      ctx.fillRect(0, 0, size, size);
    }

    // 3. Buildings, Houses, Shops, Parks, Parking Lots, Gas Stations overlapping this chunk
    for (const b of this.map.buildings) {
      if (b.x + b.w < ox || b.x > ox + size || b.y + b.h < oy || b.y > oy + size) {
        continue;
      }
      const bx = b.x - ox;
      const by = b.y - oy;

      if (b.kind === 'park') {
        ctx.fillStyle = `#${b.roofColor.toString(16).padStart(6, '0')}`;
        ctx.fillRect(bx, by, b.w, b.h);
        ctx.fillStyle = '#8b8579';
        ctx.fillRect(bx + b.w * 0.45, by, b.w * 0.1, b.h);
        ctx.fillRect(bx, by + b.h * 0.45, b.w, b.h * 0.1);
        ctx.fillStyle = `#${b.accentColor.toString(16).padStart(6, '0')}`;
        const corners = [
          [bx + 22, by + 22],
          [bx + b.w - 22, by + 22],
          [bx + 22, by + b.h - 22],
          [bx + b.w - 22, by + b.h - 22],
        ];
        for (const [tx, ty] of corners) {
          ctx.beginPath();
          ctx.arc(tx, ty, 12, 0, Math.PI * 2);
          ctx.fill();
        }
        continue;
      }

      if (b.kind === 'parking') {
        ctx.fillStyle = '#2d3138';
        ctx.fillRect(bx, by, b.w, b.h);
        ctx.strokeStyle = '#eab308';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(bx + 4, by + 4, b.w - 8, b.h - 8);
        for (let s = 32; s < b.w - 30; s += 66) {
          ctx.beginPath();
          ctx.moveTo(bx + s, by + 24);
          ctx.lineTo(bx + s, by + Math.min(b.h - 24, 104));
          ctx.stroke();
        }
        continue;
      }

      if (b.kind === 'gas_station') {
        ctx.fillStyle = '#333842';
        ctx.fillRect(bx, by, b.w, b.h);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 3;
        ctx.strokeRect(bx + 6, by + 6, b.w - 12, b.h - 12);
        ctx.fillStyle = 'rgba(239, 68, 68, 0.2)';
        ctx.fillRect(bx + b.w * 0.35, by + b.h * 0.35, b.w * 0.3, b.h * 0.3);
        continue;
      }

      if (b.kind === 'containers') {
        ctx.fillStyle = '#262b33';
        ctx.fillRect(bx, by, b.w, b.h);
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 2;
        ctx.strokeRect(bx + 4, by + 4, b.w - 8, b.h - 8);
        continue;
      }

      if (has3DWorld) {
        continue;
      }

      const shadowOffset = b.heightLevel * 5;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.fillRect(bx + shadowOffset, by + shadowOffset, b.w, b.h);

      const roofHex = `#${b.roofColor.toString(16).padStart(6, '0')}`;
      const accentHex = `#${b.accentColor.toString(16).padStart(6, '0')}`;

      ctx.fillStyle = roofHex;
      ctx.fillRect(bx, by, b.w, b.h);

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 3;
      ctx.strokeRect(bx + 2, by + 2, b.w - 4, b.h - 4);

      if (b.kind === 'house') {
        // Pitched ridge roof line & small chimney
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(bx + 6, by + b.h * 0.5);
        ctx.lineTo(bx + b.w - 6, by + b.h * 0.5);
        ctx.stroke();
        ctx.fillStyle = '#475569';
        ctx.fillRect(bx + b.w * 0.7, by + b.h * 0.2, 10, 10);
      } else if (b.kind === 'shop') {
        // Storefront awning stripes along south edge
        ctx.fillStyle = accentHex;
        ctx.fillRect(bx + 4, by + b.h - 10, b.w - 8, 8);
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        for (let sx = bx + 8; sx < bx + b.w - 10; sx += 14) {
          ctx.fillRect(sx, by + b.h - 10, 6, 8);
        }
      } else if (b.kind === 'warehouse') {
        ctx.strokeStyle = 'rgba(0,0,0,0.22)';
        ctx.lineWidth = 2;
        for (let lineY = by + 12; lineY < by + b.h - 8; lineY += 12) {
          ctx.beginPath();
          ctx.moveTo(bx + 6, lineY);
          ctx.lineTo(bx + b.w - 6, lineY);
          ctx.stroke();
        }
      } else if (b.w > 90 && b.h > 80) {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.28)';
        ctx.fillRect(bx + 12, by + 12, b.w - 24, b.h - 24);
        ctx.fillStyle = '#64748b';
        ctx.fillRect(bx + 18, by + 18, 18, 14);
        ctx.fillRect(bx + 40, by + 18, 12, 14);

        if (b.label === 'DP CENTRAL') {
          ctx.strokeStyle = '#3b82f6';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(bx + b.w / 2, by + b.h / 2, 34, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = '#f8fafc';
          ctx.font = 'bold 26px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('H', bx + b.w / 2, by + b.h / 2);
        } else if (b.heightLevel >= 2) {
          ctx.fillStyle = accentHex;
          ctx.fillRect(bx + b.w - 26, by + 18, 8, Math.min(36, b.h - 36));
        }
      }

      if (b.label) {
        ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(b.label, bx + b.w / 2, by + b.h - 14);
      }
    }

    // 4. Editor Props overlapping this chunk
    if (this.map.props) {
      for (const prop of this.map.props) {
        if (prop.x < ox - 24 || prop.x > ox + size + 24 || prop.y < oy - 24 || prop.y > oy + size + 24) {
          continue;
        }
        const px = prop.x - ox;
        const py = prop.y - oy;
        if (prop.kind === 'tree') {
          ctx.fillStyle = 'rgba(0,0,0,0.32)';
          ctx.beginPath();
          ctx.arc(px + 4, py + 4, 15, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#15803d';
          ctx.beginPath();
          ctx.arc(px, py, 15, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#22c55e';
          ctx.beginPath();
          ctx.arc(px - 3, py - 3, 8, 0, Math.PI * 2);
          ctx.fill();
        } else if (prop.kind === 'streetlight') {
          ctx.fillStyle = '#94a3b8';
          ctx.fillRect(px - 2, py - 2, 4, 4);
          ctx.fillStyle = 'rgba(253, 224, 71, 0.35)';
          ctx.beginPath();
          ctx.arc(px, py, 9, 0, Math.PI * 2);
          ctx.fill();
        } else if (prop.kind === 'hydrant') {
          ctx.fillStyle = '#ef4444';
          ctx.beginPath();
          ctx.arc(px, py, 6, 0, Math.PI * 2);
          ctx.fill();
        } else if (prop.kind === 'bench') {
          ctx.fillStyle = '#92400e';
          ctx.fillRect(px - 10, py - 4, 20, 8);
        } else if (prop.kind === 'crate') {
          ctx.fillStyle = '#b45309';
          ctx.fillRect(px - 9, py - 9, 18, 18);
          ctx.strokeStyle = '#78350f';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(px - 9, py - 9, 18, 18);
        } else if (prop.kind === 'barrier') {
          ctx.fillStyle = '#f97316';
          ctx.fillRect(px - 14, py - 5, 28, 10);
          ctx.fillStyle = '#f8fafc';
          ctx.fillRect(px - 6, py - 5, 6, 10);
        }
      }
    }

    tex.refresh();
  }
}
