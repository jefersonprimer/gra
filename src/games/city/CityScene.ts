import Phaser from 'phaser';
import { eventBus } from '../../engine/core/EventBus';
import {
  OSM_LAYER_DEFINITIONS,
  type CityMetadataJson,
  type ImportedCityBundle,
  type OsmLayerId,
} from '../../systems/city/CityTypes';
import { renderOsmBundleToCanvas } from '../../systems/city/OsmCanvasRenderer';
import { fetchImportedCityBundle } from '../../systems/city/OsmToPlayableMap';

export interface CityViewerSnapshot {
  status: 'idle' | 'loading' | 'ready' | 'missing' | 'error';
  errorMessage: string | null;
  metadata: CityMetadataJson | null;
  zoom: number;
  cursorX: number;
  cursorY: number;
  hoveredFeature: string | null;
  loadedLayers: OsmLayerId[];
  layerVisibility: Partial<Record<OsmLayerId, boolean>>;
  layerCounts: Partial<Record<OsmLayerId, number>>;
}

function buildDefaultLayerVisibility(): Partial<Record<OsmLayerId, boolean>> {
  const vis: Partial<Record<OsmLayerId, boolean>> = {};
  for (const def of OSM_LAYER_DEFINITIONS) {
    vis[def.id] = def.defaultVisible;
  }
  return vis;
}

export class CityScene extends Phaser.Scene {
  private chunkImages: Phaser.GameObjects.Image[] = [];
  private chunkPrefix = 'cityview_1';
  private bundle: ImportedCityBundle | null = null;
  private status: CityViewerSnapshot['status'] = 'idle';
  private errorMessage: string | null = null;
  private cursorX = 0;
  private cursorY = 0;
  private hoveredFeature: string | null = null;
  private layerVisibility: Partial<Record<OsmLayerId, boolean>> = buildDefaultLayerVisibility();
  private layerCounts: Partial<Record<OsmLayerId, number>> = {};

  private isDragging = false;
  private dragLastX = 0;
  private dragLastY = 0;
  private keyState = new Set<string>();

  private pointerDownHandler: ((e: PointerEvent) => void) | null = null;
  private pointerMoveHandler: ((e: PointerEvent) => void) | null = null;
  private pointerUpHandler: (() => void) | null = null;
  private wheelHandler: ((e: WheelEvent) => void) | null = null;
  private keyDownHandler: ((e: KeyboardEvent) => void) | null = null;
  private keyUpHandler: ((e: KeyboardEvent) => void) | null = null;

  constructor() {
    super({ key: 'CityScene' });
  }

  create(): void {
    this.cameras.main.setBackgroundColor('#161b22');
    this.attachListeners();
    this.emitViewerState();
  }

  shutdown(): void {
    this.detachListeners();
    this.clearChunks();
  }

  onWake(): void {
    this.attachListeners();
    this.emitViewerState();
  }

  onSleep(): void {
    this.detachListeners();
    this.isDragging = false;
    this.keyState.clear();
  }

  async loadFromPublicFolder(basePath = '/maps/frederico'): Promise<void> {
    this.status = 'loading';
    this.errorMessage = null;
    this.emitViewerState();

    try {
      const bundle = await fetchImportedCityBundle(basePath);
      this.renderBundle(bundle);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao carregar arquivos do mapa.';
      this.status = msg.includes('não encontrados') ? 'missing' : 'error';
      this.errorMessage = msg;
      this.bundle = null;
      this.clearChunks();
      this.emitViewerState();
    }
  }

  getCurrentBundle(): ImportedCityBundle | null {
    return this.bundle;
  }

  renderBundle(bundle: ImportedCityBundle): void {
    this.bundle = bundle;
    this.status = 'ready';
    this.errorMessage = null;
    this.layerCounts = this.computeLayerCounts(bundle);
    this.rebuildMapTextures();
    this.fitMapInView();
    this.emitViewerState();
  }

  setLayerVisibility(layerId: OsmLayerId, visible: boolean): void {
    this.layerVisibility = { ...this.layerVisibility, [layerId]: visible };
    if (this.bundle) {
      this.rebuildMapTextures();
    }
    this.emitViewerState();
  }

  setAllPoiLayersVisible(visible: boolean): void {
    const next = { ...this.layerVisibility };
    for (const def of OSM_LAYER_DEFINITIONS) {
      if (def.group === 'services' || def.group === 'commerce' || def.id === 'neighborhoods' || def.id === 'transport' || def.id === 'traffic-infrastructure') {
        next[def.id] = visible;
      }
    }
    this.layerVisibility = next;
    if (this.bundle) {
      this.rebuildMapTextures();
    }
    this.emitViewerState();
  }

  zoomBy(factor: number): void {
    const cam = this.cameras.main;
    cam.setZoom(Phaser.Math.Clamp(cam.zoom * factor, 0.22, 4.0));
    this.emitViewerState();
  }

  resetZoom(): void {
    this.cameras.main.setZoom(1);
    this.emitViewerState();
  }

  fitMapInView(): void {
    if (!this.bundle) return;
    const cam = this.cameras.main;
    const w = this.bundle.metadata.dimensionsPixels.width;
    const h = this.bundle.metadata.dimensionsPixels.height;
    const zX = (cam.width - 64) / Math.max(200, w);
    const zY = (cam.height - 120) / Math.max(200, h);
    cam.setZoom(Phaser.Math.Clamp(Math.min(zX, zY), 0.25, 1.5));
    cam.centerOn(w * 0.5, h * 0.5);
    this.emitViewerState();
  }

  update(_time: number, deltaMs: number): void {
    const dt = Math.min(0.05, deltaMs / 1000);
    const cam = this.cameras.main;
    const tag = document.activeElement?.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
      const speed = (680 / cam.zoom) * dt;
      if (this.keyState.has('KeyA') || this.keyState.has('ArrowLeft')) cam.scrollX -= speed;
      if (this.keyState.has('KeyD') || this.keyState.has('ArrowRight')) cam.scrollX += speed;
      if (this.keyState.has('KeyW') || this.keyState.has('ArrowUp')) cam.scrollY -= speed;
      if (this.keyState.has('KeyS') || this.keyState.has('ArrowDown')) cam.scrollY += speed;
    }
  }

  private computeLayerCounts(bundle: ImportedCityBundle): Partial<Record<OsmLayerId, number>> {
    const counts: Partial<Record<OsmLayerId, number>> = {};
    const inc = (id: OsmLayerId) => {
      counts[id] = (counts[id] ?? 0) + 1;
    };
    for (const r of bundle.roads.roads) inc(r.layerId ?? 'roads');
    for (const b of bundle.buildings.buildings) inc(b.layerId ?? 'buildings');
    for (const a of bundle.areas.areas) {
      const fallback: OsmLayerId =
        a.category === 'water' || a.category === 'lake' || a.category === 'river'
          ? 'water'
          : a.category === 'forest' || a.category === 'greenery' || a.category === 'grass'
            ? 'vegetation'
            : 'parks';
      inc(a.layerId ?? fallback);
    }
    for (const p of bundle.pois?.pois ?? []) {
      inc(p.layerId);
    }
    return counts;
  }

  private isLayerShown(id?: OsmLayerId): boolean {
    if (!id) return true;
    return this.layerVisibility[id] !== false;
  }

  private clearChunks(): void {
    for (const img of this.chunkImages) {
      const key = img.texture.key;
      img.destroy();
      if (this.textures?.exists(key)) this.textures.remove(key);
    }
    this.chunkImages = [];
  }

  private rebuildMapTextures(): void {
    if (!this.bundle) return;
    this.clearChunks();
    this.chunkPrefix = `city_${Date.now()}`;

    const totalW = Math.max(200, Math.ceil(this.bundle.metadata.dimensionsPixels.width));
    const totalH = Math.max(200, Math.ceil(this.bundle.metadata.dimensionsPixels.height));
    const chunkSize = 1000;
    const cols = Math.ceil(totalW / chunkSize);
    const rows = Math.ceil(totalH / chunkSize);

    for (let ry = 0; ry < rows; ry++) {
      for (let rx = 0; rx < cols; rx++) {
        const ox = rx * chunkSize;
        const oy = ry * chunkSize;
        const cw = Math.min(chunkSize, totalW - ox);
        const ch = Math.min(chunkSize, totalH - oy);
        const key = `${this.chunkPrefix}_${rx}_${ry}`;

        const canvasTex = this.textures.createCanvas(key, cw, ch);
        if (!canvasTex) continue;
        const ctx = canvasTex.getContext();

        renderOsmBundleToCanvas(ctx, this.bundle, ox, oy, cw, ch, {
          drawBackground: true,
          drawMetricGrid: true,
          drawBuildings: true,
          drawLabels: true,
          drawPois: true,
          drawRegionBorder: true,
          curbPaddingPx: 5,
          layerVisibility: this.layerVisibility,
          roadLod: 'high',
        });

        canvasTex.refresh();
        const img = this.add.image(ox, oy, key).setOrigin(0, 0).setDepth(1);
        this.chunkImages.push(img);
      }
    }
  }

  private findFeatureNear(wx: number, wy: number): string | null {
    if (!this.bundle) return null;

    if (this.bundle.pois?.pois) {
      const poiHitRadius = Math.max(12, 16 / Math.max(0.4, this.cameras.main.zoom));
      for (let i = this.bundle.pois.pois.length - 1; i >= 0; i--) {
        const p = this.bundle.pois.pois[i];
        if (!this.isLayerShown(p.layerId)) continue;
        if (Math.hypot(p.x - wx, p.y - wy) <= poiHitRadius) {
          return p.name ? `${p.name} [${p.sourceTag}]` : `POI (${p.sourceTag})`;
        }
      }
    }

    for (let i = this.bundle.buildings.buildings.length - 1; i >= 0; i--) {
      const b = this.bundle.buildings.buildings[i];
      if (!this.isLayerShown(b.layerId ?? 'buildings')) continue;
      if (
        wx >= b.bounds.minX &&
        wx <= b.bounds.maxX &&
        wy >= b.bounds.minY &&
        wy <= b.bounds.maxY
      ) {
        return b.name
          ? `${b.name} (${b.buildingType}, ${b.levels} pav.)`
          : `Edifício (${b.buildingType}, ~${b.heightMeters}m)`;
      }
    }

    if (this.isLayerShown('roads')) {
      for (const r of this.bundle.roads.roads) {
        if (!this.isLayerShown(r.layerId ?? 'roads')) continue;
        const hitDist = Math.max(6, r.widthPixels * 0.6);
        for (const line of r.lines) {
          for (let i = 0; i < line.length - 1; i++) {
            const [ax, ay] = line[i];
            const [bx, by] = line[i + 1];
            const vx = bx - ax;
            const vy = by - ay;
            const lenSq = vx * vx + vy * vy;
            const t = lenSq > 0.01 ? Phaser.Math.Clamp(((wx - ax) * vx + (wy - ay) * vy) / lenSq, 0, 1) : 0;
            const d = Math.hypot(wx - (ax + t * vx), wy - (ay + t * vy));
            if (d <= hitDist) {
              return r.name
                ? `${r.name} (${r.highway} · ${r.widthMeters}m)`
                : `Via ${r.highway} (${r.widthMeters}m)`;
            }
          }
        }
      }
    }
    return null;
  }

  private attachListeners(): void {
    const canvas = this.game?.canvas;
    if (!canvas || this.pointerDownHandler) return;

    this.pointerDownHandler = (e: PointerEvent) => {
      if (e.target !== canvas) return;
      this.isDragging = true;
      this.dragLastX = e.clientX;
      this.dragLastY = e.clientY;
    };

    this.pointerMoveHandler = (e: PointerEvent) => {
      const cam = this.cameras.main;
      if (this.isDragging) {
        const dx = (e.clientX - this.dragLastX) / cam.zoom;
        const dy = (e.clientY - this.dragLastY) / cam.zoom;
        cam.scrollX -= dx;
        cam.scrollY -= dy;
        this.dragLastX = e.clientX;
        this.dragLastY = e.clientY;
      }
      if (e.target === canvas) {
        const rect = canvas.getBoundingClientRect();
        const wp = cam.getWorldPoint(e.clientX - rect.left, e.clientY - rect.top);
        this.cursorX = Math.round(wp.x);
        this.cursorY = Math.round(wp.y);
        this.hoveredFeature = this.findFeatureNear(wp.x, wp.y);
        this.emitViewerState();
      }
    };

    this.pointerUpHandler = () => {
      this.isDragging = false;
    };

    this.wheelHandler = (e: WheelEvent) => {
      if (e.target !== canvas) return;
      e.preventDefault();
      const cam = this.cameras.main;
      const rect = canvas.getBoundingClientRect();
      const before = cam.getWorldPoint(e.clientX - rect.left, e.clientY - rect.top);
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      cam.setZoom(Phaser.Math.Clamp(cam.zoom * factor, 0.22, 4.0));
      const after = cam.getWorldPoint(e.clientX - rect.left, e.clientY - rect.top);
      cam.scrollX += before.x - after.x;
      cam.scrollY += before.y - after.y;
      this.emitViewerState();
    };

    this.keyDownHandler = (e: KeyboardEvent) => this.keyState.add(e.code);
    this.keyUpHandler = (e: KeyboardEvent) => this.keyState.delete(e.code);

    canvas.addEventListener('pointerdown', this.pointerDownHandler);
    window.addEventListener('pointermove', this.pointerMoveHandler);
    window.addEventListener('pointerup', this.pointerUpHandler);
    canvas.addEventListener('wheel', this.wheelHandler, { passive: false });
    window.addEventListener('keydown', this.keyDownHandler);
    window.addEventListener('keyup', this.keyUpHandler);
  }

  private detachListeners(): void {
    const canvas = this.game?.canvas;
    if (canvas && this.pointerDownHandler) {
      canvas.removeEventListener('pointerdown', this.pointerDownHandler);
    }
    if (this.pointerMoveHandler) window.removeEventListener('pointermove', this.pointerMoveHandler);
    if (this.pointerUpHandler) window.removeEventListener('pointerup', this.pointerUpHandler);
    if (canvas && this.wheelHandler) canvas.removeEventListener('wheel', this.wheelHandler);
    if (this.keyDownHandler) window.removeEventListener('keydown', this.keyDownHandler);
    if (this.keyUpHandler) window.removeEventListener('keyup', this.keyUpHandler);

    this.pointerDownHandler = null;
    this.pointerMoveHandler = null;
    this.pointerUpHandler = null;
    this.wheelHandler = null;
    this.keyDownHandler = null;
    this.keyUpHandler = null;
  }

  private emitViewerState(): void {
    eventBus.emit('city_viewer_state_changed', {
      status: this.status,
      errorMessage: this.errorMessage,
      metadata: this.bundle?.metadata ?? null,
      zoom: this.cameras?.main ? this.cameras.main.zoom : 1,
      cursorX: this.cursorX,
      cursorY: this.cursorY,
      hoveredFeature: this.hoveredFeature,
      loadedLayers: this.bundle?.metadata.loadedLayers ?? [],
      layerVisibility: { ...this.layerVisibility },
      layerCounts: { ...this.layerCounts },
    });
  }
}
