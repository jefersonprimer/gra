import Phaser from 'phaser';
import { eventBus } from '../engine/core/EventBus';
import type {
  BuildingFootprint,
  CityMapData,
  EditorLayerId,
  MapCollisionBox,
  MapCustomObject,
  MapNpcSpawn,
  MapPedEdge,
  MapPedNode,
  MapPropObject,
  MapRoadEdge,
  MapTrafficSignal,
  NpcSpawnBehavior,
  NpcSpawnKind,
  RoadNode,
  TileTerrainType,
  ZoneKind,
} from '../world/districts/DistrictTypes';
import {
  assetLibraryStorage,
  findAssetItemById,
  type AssetCatalogItem,
} from './AssetCatalog';
import {
  EDITOR_OBJECT_PRESETS,
  type EditorLayerState,
  type EditorSelection,
  type EditorSnapshot,
  type EditorToolId,
  type TerrainBrushMode,
} from './EditorTypes';
import { cloneMapData } from './MapSerializer';
import { OSM_LAYER_DEFINITIONS, type OsmLayerId } from '../systems/city/CityTypes';
import { renderOsmBundleToCanvas } from '../systems/city/OsmCanvasRenderer';
import { convertImportedCityToPlayableMap } from '../systems/city/OsmToPlayableMap';
import { proceduralRoadGenerator } from '../systems/roads/ProceduralRoadGenerator';
import {
  DEFAULT_ROAD_CONFIG,
  resolveRoadConfig,
  type PreparedRoad,
  type RoadGenerationConfig,
  type RoadProceduralOverride,
} from '../systems/roads/RoadConfig';
import { roadMaterialManager } from '../systems/roads/RoadMaterialManager';
import { customAssetTextureKey, registerCustomMapTextures } from '../world/TextureAtlasBuilder';
import {
  autoGenerateNavigationFromTiles,
  createEmptyGridMap,
  createStarterCityMap,
} from './MapTemplates';
import { proceduralWorldGenerator } from '../systems/ProceduralWorldGenerator/ProceduralWorldGenerator';
import { proceduralWorldDistribution } from '../systems/ProceduralWorldGenerator/WorldDistribution';
import {
  COLOR_PRESET_PALETTES,
  type BuildingArchetype,
  type BuildingCategory,
  type ProceduralBuildingPlacement,
  type ProceduralWorldGenerationOptions,
  type ProceduralWorldPreview,
  type TreeSpecies,
  type UrbanObjectKind,
  type VegetationKind,
} from '../systems/ProceduralWorldGenerator/ProceduralWorldTypes';

const TERRAIN_COLORS: Record<TileTerrainType, string> = {
  empty: '#181c23',
  grass: '#365334',
  sidewalk: '#747b84',
  road: '#262a31',
  avenue: '#1f232a',
  crosswalk: '#242830',
  plaza: '#8a8478',
  parking: '#2d3138',
  water: '#1e4e79',
};

const BUILDING_DEFAULTS: Record<
  ZoneKind,
  { wTiles: number; hTiles: number; roofColor: number; accentColor: number; heightLevel: 1 | 2 | 3; solid: boolean; label: string }
> = {
  house: { wTiles: 2, hTiles: 2, roofColor: 0x7c4a3a, accentColor: 0xf59e0b, heightLevel: 1, solid: true, label: 'CASA' },
  shop: { wTiles: 3, hTiles: 2, roofColor: 0x475569, accentColor: 0xf59e0b, heightLevel: 1, solid: true, label: 'LOJA' },
  building: { wTiles: 4, hTiles: 4, roofColor: 0x334155, accentColor: 0x38bdf8, heightLevel: 3, solid: true, label: 'PRÉDIO' },
  warehouse: { wTiles: 4, hTiles: 3, roofColor: 0x3f3f46, accentColor: 0xf97316, heightLevel: 2, solid: true, label: 'GALPÃO' },
  park: { wTiles: 4, hTiles: 4, roofColor: 0x2f6b3c, accentColor: 0x1e4d2b, heightLevel: 1, solid: false, label: 'PARQUE' },
  parking: { wTiles: 4, hTiles: 3, roofColor: 0x2d3138, accentColor: 0xeab308, heightLevel: 1, solid: false, label: 'ESTAC.' },
  gas_station: { wTiles: 4, hTiles: 3, roofColor: 0x333842, accentColor: 0xef4444, heightLevel: 1, solid: false, label: 'POSTO' },
  containers: { wTiles: 3, hTiles: 3, roofColor: 0x262b33, accentColor: 0x64748b, heightLevel: 1, solid: false, label: 'PÁTIO' },
  plaza: { wTiles: 3, hTiles: 3, roofColor: 0x8a8478, accentColor: 0xcbd5e1, heightLevel: 1, solid: false, label: 'PRAÇA' },
};

function pointToSegmentDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 0.001) return Math.hypot(px - ax, py - ay);
  const t = Phaser.Math.Clamp(((px - ax) * vx + (py - ay) * vy) / lenSq, 0, 1);
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

export class MapEditorScene extends Phaser.Scene {
  private map: CityMapData = createStarterCityMap();
  private chunkImages = new Map<string, Phaser.GameObjects.Image>();
  private dirtyChunks = new Set<string>();
  private chunkPrefix = 'edchunk_1';

  private overlayGfx!: Phaser.GameObjects.Graphics;
  private labelPool: Phaser.GameObjects.Text[] = [];
  private customSpritePool = new Map<string, Phaser.GameObjects.Image>();

  private activeTool: EditorToolId = 'paint_terrain';
  private activeTerrain: TileTerrainType = 'road';
  private brushSize: 1 | 2 | 3 = 1;
  private brushMode: TerrainBrushMode = 'cell';
  private activeBuildingKind: ZoneKind = 'building';
  private activeObjectPresetIndex = 0;
  private activeAssetId: string | null = null;
  private draggingAsset: AssetCatalogItem | null = null;
  private dragGhostWorld: { x: number; y: number } | null = null;
  private edgeBidirectional = true;
  private edgeLanes: 1 | 2 = 1;
  private edgeRoadType: 'street' | 'avenue' = 'street';
  private pedEdgeKind: 'sidewalk' | 'crosswalk' = 'sidewalk';
  private activeLayer: EditorLayerId = 'terrain';

  private layers: EditorLayerState[] = [
    { id: 'terrain', label: 'Terreno & Vias', visible: true, locked: false },
    { id: 'buildings', label: 'Prédios & Lotes', visible: true, locked: false },
    { id: 'objects', label: 'Objetos & Itens', visible: true, locked: false },
    { id: 'collisions', label: 'Colisões', visible: true, locked: false },
    { id: 'traffic_nav', label: 'Navegação Viária', visible: true, locked: false },
    { id: 'pedestrian_nav', label: 'Caminhos Pedestres', visible: true, locked: false },
  ];

  private showGrid = true;
  private snapToGrid = true;

  private undoStack: string[] = [];
  private redoStack: string[] = [];

  private cursorWorldX = 0;
  private cursorWorldY = 0;
  private cursorCol = 0;
  private cursorRow = 0;

  private isPanning = false;
  private panLastX = 0;
  private panLastY = 0;
  private isPaintingDrag = false;
  private dragStartWorld: { x: number; y: number } | null = null;
  private dragSelectionOffset: { dx: number; dy: number } | null = null;
  private pendingConnectNodeId: string | null = null;
  private selection: EditorSelection | null = null;
  private selectedOsmRoad: PreparedRoad | null = null;
  private pendingOsmRoadCandidate: {
    road: PreparedRoad;
    startClientX: number;
    startClientY: number;
  } | null = null;

  private keyState = new Set<string>();
  private nextUid = 1000;
  private wheelHandler: ((e: WheelEvent) => void) | null = null;
  private keyDownHandler: ((e: KeyboardEvent) => void) | null = null;
  private keyUpHandler: ((e: KeyboardEvent) => void) | null = null;
  private contextMenuHandler: ((e: MouseEvent) => void) | null = null;
  private dragOverHandler: ((e: DragEvent) => void) | null = null;
  private dragLeaveHandler: ((e: DragEvent) => void) | null = null;
  private dropHandler: ((e: DragEvent) => void) | null = null;

  // Procedural World 3D Editor state
  private proceduralViewEnabled = true;
  private proceduralPitchDeg = 70;
  private proceduralYawDeg = 0;
  private proceduralActiveRegion: { rx: number; ry: number } = { rx: 0, ry: 0 };
  private proceduralPreview: ProceduralWorldPreview | null = null;
  private proceduralPlacePreset: {
    category: 'building' | 'vegetation' | 'urban';
    kindId: string;
    label: string;
  } | null = null;

  constructor() {
    super({ key: 'MapEditorScene' });
  }

  create(): void {
    this.overlayGfx = this.add.graphics().setDepth(20);
    this.cameras.main.setBackgroundColor('#0f131a');
    this.cameras.main.setZoom(0.75);
    this.cameras.main.centerOn(this.map.width * 0.5, this.map.height * 0.5);

    registerCustomMapTextures(this, assetLibraryStorage.listCustomAssets());
    registerCustomMapTextures(this, this.map.customAssets);
    proceduralWorldGenerator.setAtmosphereEnabled(false);
    proceduralWorldGenerator.syncMapToViewport(this.map);
    this.markAllChunksDirty();
    this.attachInputListeners();
    this.emitSnapshot();
  }

  shutdown(): void {
    this.detachInputListeners();
    this.clearChunkCache();
    this.customSpritePool.forEach((sp) => sp.destroy());
    this.customSpritePool.clear();
    if (this.game?.canvas) this.game.canvas.style.cursor = '';
  }

  onWake(): void {
    this.attachInputListeners();
    registerCustomMapTextures(this, assetLibraryStorage.listCustomAssets());
    registerCustomMapTextures(this, this.map.customAssets);
    proceduralWorldGenerator.setAtmosphereEnabled(false);
    proceduralWorldGenerator.syncMapToViewport(this.map);
    this.markAllChunksDirty();
    this.updateCanvasCursor();
    this.emitSnapshot();
  }

  onSleep(): void {
    proceduralWorldGenerator.setAtmosphereEnabled(true);
    this.detachInputListeners();
    this.keyState.clear();
    this.isPanning = false;
    this.isPaintingDrag = false;
    this.draggingAsset = null;
    this.dragGhostWorld = null;
    if (this.game?.canvas) this.game.canvas.style.cursor = '';
  }

  private clearChunkCache(): void {
    this.chunkImages.forEach((img, key) => {
      img.destroy();
      if (this.textures?.exists(key)) this.textures.remove(key);
    });
    this.chunkImages.clear();
    this.dirtyChunks.clear();
  }

  private markAllChunksDirty(): void {
    this.clearChunkCache();
    this.chunkPrefix = `edchunk_${Date.now()}`;
    const cols = Math.max(1, Math.ceil(this.map.width / this.map.regionSize));
    const rows = Math.max(1, Math.ceil(this.map.height / this.map.regionSize));
    for (let ry = 0; ry < rows; ry++) {
      for (let rx = 0; rx < cols; rx++) {
        this.dirtyChunks.add(`${rx}_${ry}`);
      }
    }
  }

  private markWorldRectDirty(x: number, y: number, w: number, h: number): void {
    const rs = this.map.regionSize;
    const minRx = Math.max(0, Math.floor((x - 4) / rs));
    const maxRx = Math.min(this.map.regionsCols - 1, Math.floor((x + w + 4) / rs));
    const minRy = Math.max(0, Math.floor((y - 4) / rs));
    const maxRy = Math.min(this.map.regionsRows - 1, Math.floor((y + h + 4) / rs));
    for (let ry = minRy; ry <= maxRy; ry++) {
      for (let rx = minRx; rx <= maxRx; rx++) {
        this.dirtyChunks.add(`${rx}_${ry}`);
      }
    }
  }

  // ===== Public Editor API =====

  getMapData(): CityMapData {
    return cloneMapData(this.map);
  }

  loadMap(nextMap: CityMapData): void {
    this.undoStack = [];
    this.redoStack = [];
    this.selection = null;
    this.selectedOsmRoad = null;
    this.pendingOsmRoadCandidate = null;
    this.pendingConnectNodeId = null;
    this.map = cloneMapData(nextMap);
    if (!this.map.collisions) this.map.collisions = [];
    if (!this.map.props) this.map.props = [];
    if (!this.map.npcs) this.map.npcs = [];
    if (!this.map.customAssets) this.map.customAssets = [];
    if (!this.map.customObjects) this.map.customObjects = [];
    if (!this.map.osmLayerVisibility) this.map.osmLayerVisibility = {};
    if (!this.map.roadEdges) this.map.roadEdges = [];
    if (!this.map.trafficSignals) this.map.trafficSignals = [];
    if (!this.map.pedNodes) this.map.pedNodes = [];
    if (!this.map.pedEdges) this.map.pedEdges = [];
    this.proceduralPreview = null;
    registerCustomMapTextures(this, assetLibraryStorage.listCustomAssets());
    registerCustomMapTextures(this, this.map.customAssets);
    proceduralWorldGenerator.syncMapToViewport(this.map);
    this.markAllChunksDirty();
    this.fitMapInView();
    this.emitSnapshot();
  }

  createNewMap(cols: number, rows: number, name: string): void {
    const empty = createEmptyGridMap(cols, rows, name, 52);
    this.loadMap(empty);
  }

  resizeGrid(newCols: number, newRows: number): void {
    const safeCols = Math.max(8, Math.min(256, Math.round(newCols)));
    const safeRows = Math.max(8, Math.min(256, Math.round(newRows)));
    const ts = this.map.tileSize ?? 52;
    this.pushUndo();

    const oldCols = this.map.gridCols ?? Math.round(this.map.width / ts);
    const oldRows = this.map.gridRows ?? Math.round(this.map.height / ts);
    const oldGrid = this.map.terrainGrid;
    const nextGrid = new Array<TileTerrainType>(safeCols * safeRows).fill('grass');

    if (oldGrid) {
      const copyC = Math.min(oldCols, safeCols);
      const copyR = Math.min(oldRows, safeRows);
      for (let r = 0; r < copyR; r++) {
        for (let c = 0; c < copyC; c++) {
          nextGrid[r * safeCols + c] = oldGrid[r * oldCols + c];
        }
      }
    }

    this.map.gridCols = safeCols;
    this.map.gridRows = safeRows;
    this.map.tileSize = ts;
    this.map.terrainGrid = nextGrid;
    this.map.width = safeCols * ts;
    this.map.height = safeRows * ts;
    this.map.regionsCols = Math.max(1, Math.ceil(this.map.width / this.map.regionSize));
    this.map.regionsRows = Math.max(1, Math.ceil(this.map.height / this.map.regionSize));
    this.markAllChunksDirty();
    this.emitSnapshot();
  }

  setMapName(name: string): void {
    this.map.name = name;
    this.emitSnapshot();
  }

  setTool(tool: EditorToolId): void {
    this.activeTool = tool;
    this.pendingConnectNodeId = null;
    if (tool === 'paint_terrain') this.activeLayer = 'terrain';
    else if (tool === 'place_building') this.activeLayer = 'buildings';
    else if (tool === 'place_object') this.activeLayer = 'objects';
    else if (tool === 'place_asset') {
      const item = this.activeAssetId
        ? findAssetItemById(this.activeAssetId, this.map.customAssets)
        : undefined;
      this.activeLayer = this.layerForAssetItem(item);
    } else if (tool === 'place_collision') this.activeLayer = 'collisions';
    else if (tool === 'traffic_node' || tool === 'traffic_edge' || tool === 'traffic_signal') {
      this.activeLayer = 'traffic_nav';
    } else if (tool === 'ped_node' || tool === 'ped_edge') {
      this.activeLayer = 'pedestrian_nav';
    }
    this.updateCanvasCursor();
    this.emitSnapshot();
  }

  setActiveAsset(assetId: string): void {
    const item = findAssetItemById(assetId, this.map.customAssets);
    if (!item) return;
    this.activeAssetId = item.id;
    this.activeTool = 'place_asset';
    this.pendingConnectNodeId = null;
    this.activeLayer = this.layerForAssetItem(item);
    registerCustomMapTextures(this, assetLibraryStorage.listCustomAssets());
    this.emitSnapshot();
  }

  beginAssetDrag(assetId: string): void {
    const item = findAssetItemById(assetId, this.map.customAssets);
    this.draggingAsset = item ?? null;
    if (item?.payload.kind === 'custom') {
      registerCustomMapTextures(this, [item.payload.asset]);
    }
  }

  endAssetDrag(): void {
    this.draggingAsset = null;
    this.dragGhostWorld = null;
  }

  refreshCustomAssets(): void {
    registerCustomMapTextures(this, assetLibraryStorage.listCustomAssets());
    registerCustomMapTextures(this, this.map.customAssets);
  }

  setOsmLayerVisible(layerId: OsmLayerId, visible: boolean): void {
    this.map.osmLayerVisibility = this.map.osmLayerVisibility ?? {};
    this.map.osmLayerVisibility[layerId] = visible;
    this.markAllChunksDirty();
    this.emitSnapshot();
  }

  updateProceduralRoadConfig(patch: Partial<RoadGenerationConfig>): void {
    const nextCfg = resolveRoadConfig({
      ...(this.map.proceduralRoadConfig ?? {}),
      ...patch,
    });
    this.map.proceduralRoadConfig = nextCfg;
    proceduralRoadGenerator.invalidateCache();
    this.refreshSelectedOsmRoadFromNetwork();
    this.markAllChunksDirty();
    this.emitSnapshot();
  }

  regenerateAllRoadTextures(): void {
    const current = resolveRoadConfig(this.map.proceduralRoadConfig);
    this.map.proceduralRoadConfig = {
      ...current,
      seed: ((current.seed + 7919) >>> 0) || 1,
    };
    proceduralRoadGenerator.invalidateCache();
    this.refreshSelectedOsmRoadFromNetwork();
    this.markAllChunksDirty();
    this.emitSnapshot();
    eventBus.emit('toast_message', {
      text: 'Texturas procedurais das ruas, calçadas e desgastes regeneradas.',
      tone: 'success',
    });
  }

  updateSelectedOsmRoad(
    patch: Partial<RoadProceduralOverride> | { resetOverride: true }
  ): void {
    if (this.selection?.kind !== 'osm_road' || !this.map.osmVectorBase) return;
    const roadId = this.selection.roadId;
    this.pushUndo();
    this.map.roadOverrides = this.map.roadOverrides ?? {};

    if ('resetOverride' in patch && patch.resetOverride) {
      delete this.map.roadOverrides[roadId];
    } else {
      const cleanPatch = { ...patch } as Partial<RoadProceduralOverride>;
      this.map.roadOverrides[roadId] = {
        ...(this.map.roadOverrides[roadId] ?? {}),
        ...cleanPatch,
      };
    }

    const net = proceduralRoadGenerator.getOrCreateNetwork(
      this.map.osmVectorBase,
      this.map.proceduralRoadConfig,
      this.map.roadOverrides
    );
    const updatedRoad = net.roadById.get(roadId);
    if (updatedRoad) {
      this.selectOsmRoad(updatedRoad);
      this.markWorldRectDirty(
        updatedRoad.minX - 96,
        updatedRoad.minY - 96,
        updatedRoad.maxX - updatedRoad.minX + 192,
        updatedRoad.maxY - updatedRoad.minY + 192
      );
    } else {
      this.markAllChunksDirty();
    }
    this.emitSnapshot();
  }

  regenerateSelectedOsmRoadTexture(): void {
    if (this.selection?.kind !== 'osm_road' || !this.map.osmVectorBase) return;
    const roadId = this.selection.roadId;
    const curSeed = this.map.roadOverrides?.[roadId]?.seedOffset ?? 0;
    this.updateSelectedOsmRoad({ seedOffset: (curSeed + 104729) >>> 0 });
  }

  // ===== Procedural World Generator Editor API =====

  listBairros(): string[] {
    return proceduralWorldDistribution.extractBairros(this.map).map((b) => b.name);
  }

  setProceduralViewSettings(enabled: boolean, pitchDeg?: number, yawDeg?: number): void {
    this.proceduralViewEnabled = enabled;
    if (typeof pitchDeg === 'number') this.proceduralPitchDeg = pitchDeg;
    if (typeof yawDeg === 'number') this.proceduralYawDeg = yawDeg;
    this.emitSnapshot();
  }

  setProceduralPlacePreset(
    preset: { category: 'building' | 'vegetation' | 'urban'; kindId: string; label: string } | null
  ): void {
    this.proceduralPlacePreset = preset;
    if (preset) {
      this.activeTool = 'place_procedural';
      this.activeLayer = preset.category === 'building' ? 'buildings' : 'objects';
      this.updateCanvasCursor();
    }
    this.emitSnapshot();
  }

  previewProceduralWorld(
    opts: Partial<ProceduralWorldGenerationOptions>
  ): ProceduralWorldPreview {
    const merged: Partial<ProceduralWorldGenerationOptions> = {
      ...opts,
      targetRegionX: opts.targetRegionX ?? this.proceduralActiveRegion.rx,
      targetRegionY: opts.targetRegionY ?? this.proceduralActiveRegion.ry,
    };
    const preview = proceduralWorldGenerator.previewGeneration(this.map, merged);
    this.proceduralPreview = preview;
    this.emitSnapshot();
    return preview;
  }

  commitProceduralPreview(): void {
    if (!this.proceduralPreview) return;
    this.pushUndo();
    proceduralWorldGenerator.commitPreview(this.map, this.proceduralPreview);
    const label = this.proceduralPreview.scopeLabel;
    this.proceduralPreview = null;
    this.markAllChunksDirty();
    this.emitSnapshot();
    eventBus.emit('toast_message', {
      text: `Mundo procedural gerado em "${label}".`,
      tone: 'success',
    });
  }

  cancelProceduralPreview(): void {
    this.proceduralPreview = null;
    this.emitSnapshot();
  }

  generateProceduralWorld(opts: Partial<ProceduralWorldGenerationOptions>): void {
    this.pushUndo();
    const merged: Partial<ProceduralWorldGenerationOptions> = {
      ...opts,
      targetRegionX: opts.targetRegionX ?? this.proceduralActiveRegion.rx,
      targetRegionY: opts.targetRegionY ?? this.proceduralActiveRegion.ry,
    };
    proceduralWorldGenerator.generateForMap(this.map, merged);
    this.proceduralPreview = null;
    this.markAllChunksDirty();
    this.emitSnapshot();
    eventBus.emit('toast_message', {
      text: 'Geração procedural 3D concluída (itens travados preservados).',
      tone: 'success',
    });
  }

  updateProceduralBuilding(
    id: string,
    patch: Partial<ProceduralBuildingPlacement>
  ): void {
    this.pushUndo();
    const updated = proceduralWorldGenerator.updateBuilding(this.map, id, patch);
    if (updated) {
      this.selectEntity('procedural_building', updated.id);
      this.emitSnapshot();
    }
  }

  toggleProceduralPlacementLock(id: string): void {
    if (!this.map.proceduralWorld) return;
    this.pushUndo();
    const b = this.map.proceduralWorld.buildings.find((x) => x.id === id);
    if (b) {
      b.locked = !b.locked;
      this.selectEntity('procedural_building', b.id);
      this.emitSnapshot();
      return;
    }
    const v = this.map.proceduralWorld.vegetation.find((x) => x.id === id);
    if (v) {
      v.locked = !v.locked;
      this.selectEntity('procedural_vegetation', v.id);
      this.emitSnapshot();
      return;
    }
    const u = this.map.proceduralWorld.urbanObjects.find((x) => x.id === id);
    if (u) {
      u.locked = !u.locked;
      this.selectEntity('procedural_urban', u.id);
      this.emitSnapshot();
    }
  }

  deleteProceduralPlacement(id: string): void {
    this.pushUndo();
    if (proceduralWorldGenerator.removePlacement(this.map, id)) {
      this.selection = null;
      this.emitSnapshot();
    }
  }

  private refreshSelectedOsmRoadFromNetwork(): void {
    if (this.selection?.kind !== 'osm_road' || !this.map.osmVectorBase) return;
    const net = proceduralRoadGenerator.getOrCreateNetwork(
      this.map.osmVectorBase,
      this.map.proceduralRoadConfig,
      this.map.roadOverrides
    );
    const updated = net.roadById.get(this.selection.roadId);
    if (updated) {
      this.selectOsmRoad(updated);
    }
  }

  private selectOsmRoad(road: PreparedRoad): void {
    this.selectedOsmRoad = road;
    this.selection = {
      kind: 'osm_road',
      roadId: road.id,
      name: road.name,
      highway: road.highway,
      category: road.category,
      surfaceStyle: road.surfaceStyle,
      widthPixels: Math.round(road.widthPixels * 10) / 10,
      hasSidewalk: road.hasSidewalk,
      lanes: road.lanes,
      oneway: road.oneway,
      showMarkings: road.showMarkings,
      showCrosswalks: road.showCrosswalks,
      showArrows: road.showArrows,
      showParking: road.showParking,
      speedBumpCount: road.speedBumpCount,
      hasOverride: Boolean(this.map.roadOverrides?.[road.id]),
    };
  }

  private layerForAssetItem(item?: AssetCatalogItem): EditorLayerId {
    if (!item) return 'objects';
    if (item.payload.kind === 'building') return 'buildings';
    if (item.payload.kind === 'collision_box') return 'collisions';
    return 'objects';
  }

  setTerrain(terrain: TileTerrainType): void {
    this.activeTerrain = terrain;
    this.setTool('paint_terrain');
  }

  setBrushSize(size: 1 | 2 | 3): void {
    this.brushSize = size;
    this.emitSnapshot();
  }

  setBrushMode(mode: TerrainBrushMode): void {
    this.brushMode = mode;
    this.emitSnapshot();
  }

  setBuildingKind(kind: ZoneKind): void {
    this.activeBuildingKind = kind;
    this.setTool('place_building');
  }

  setObjectPreset(index: number): void {
    this.activeObjectPresetIndex = Math.max(0, Math.min(EDITOR_OBJECT_PRESETS.length - 1, index));
    this.setTool('place_object');
  }

  setEdgeConfig(cfg: Partial<{ bidirectional: boolean; lanes: 1 | 2; roadType: 'street' | 'avenue' }>): void {
    if (cfg.bidirectional !== undefined) this.edgeBidirectional = cfg.bidirectional;
    if (cfg.lanes !== undefined) this.edgeLanes = cfg.lanes;
    if (cfg.roadType !== undefined) this.edgeRoadType = cfg.roadType;
    this.emitSnapshot();
  }

  setPedEdgeKind(kind: 'sidewalk' | 'crosswalk'): void {
    this.pedEdgeKind = kind;
    this.emitSnapshot();
  }

  setActiveLayer(id: EditorLayerId): void {
    this.activeLayer = id;
    this.emitSnapshot();
  }

  toggleLayerVisible(id: EditorLayerId): void {
    const l = this.layers.find((x) => x.id === id);
    if (!l) return;
    l.visible = !l.visible;
    if (id === 'terrain') {
      this.chunkImages.forEach((img) => img.setVisible(l.visible));
    }
    this.emitSnapshot();
  }

  toggleLayerLocked(id: EditorLayerId): void {
    const l = this.layers.find((x) => x.id === id);
    if (!l) return;
    l.locked = !l.locked;
    this.emitSnapshot();
  }

  toggleGrid(): void {
    this.showGrid = !this.showGrid;
    this.emitSnapshot();
  }

  toggleSnap(): void {
    this.snapToGrid = !this.snapToGrid;
    this.emitSnapshot();
  }

  zoomBy(factor: number, clientX?: number, clientY?: number): void {
    const cam = this.cameras.main;
    let anchorBefore: { x: number; y: number } | null = null;
    if (clientX !== undefined && clientY !== undefined) {
      anchorBefore = this.getPointerWorld(clientX, clientY);
    }
    cam.setZoom(Phaser.Math.Clamp(cam.zoom * factor, 0.16, 2.5));
    if (anchorBefore && clientX !== undefined && clientY !== undefined) {
      const anchorAfter = this.getPointerWorld(clientX, clientY);
      cam.scrollX += anchorBefore.x - anchorAfter.x;
      cam.scrollY += anchorBefore.y - anchorAfter.y;
    }
    this.emitSnapshot();
  }

  resetZoom(): void {
    this.cameras.main.setZoom(1);
    this.emitSnapshot();
  }

  fitMapInView(): void {
    const cam = this.cameras.main;
    const zX = (cam.width - 540) / Math.max(400, this.map.width);
    const zY = (cam.height - 140) / Math.max(400, this.map.height);
    const zoom = Phaser.Math.Clamp(Math.min(zX, zY) * 0.92, 0.18, 1.2);
    cam.setZoom(zoom);
    cam.centerOn(this.map.width * 0.5, this.map.height * 0.5);
    this.emitSnapshot();
  }

  runAutoNavigation(): void {
    this.pushUndo();
    if (this.map.osmVectorBase) {
      const rebuilt = convertImportedCityToPlayableMap(this.map.osmVectorBase, {
        worldScale: 1.0,
        tileSize: this.map.tileSize ?? 50,
      });
      this.map.roadNodes = rebuilt.roadNodes;
      this.map.roadEdges = rebuilt.roadEdges;
      this.map.trafficSignals = rebuilt.trafficSignals;
      this.map.pedNodes = rebuilt.pedNodes;
      this.map.pedEdges = rebuilt.pedEdges;
    } else {
      autoGenerateNavigationFromTiles(this.map);
    }
    this.emitSnapshot();
    eventBus.emit('toast_message', {
      text: `Malha gerada: ${this.map.roadNodes.length} nós viários, ${this.map.trafficSignals?.length ?? 0} semáforos e ${this.map.pedNodes?.length ?? 0} nós de pedestres.`,
      tone: 'success',
    });
  }

  undo(): void {
    const snap = this.undoStack.pop();
    if (!snap) return;
    this.redoStack.push(JSON.stringify(this.map));
    this.map = JSON.parse(snap) as CityMapData;
    registerCustomMapTextures(this, this.map.customAssets);
    proceduralRoadGenerator.invalidateCache();
    proceduralWorldGenerator.syncMapToViewport(this.map);
    this.selection = null;
    this.selectedOsmRoad = null;
    this.pendingConnectNodeId = null;
    this.markAllChunksDirty();
    this.emitSnapshot();
  }

  redo(): void {
    const snap = this.redoStack.pop();
    if (!snap) return;
    this.undoStack.push(JSON.stringify(this.map));
    this.map = JSON.parse(snap) as CityMapData;
    registerCustomMapTextures(this, this.map.customAssets);
    proceduralRoadGenerator.invalidateCache();
    proceduralWorldGenerator.syncMapToViewport(this.map);
    this.selection = null;
    this.selectedOsmRoad = null;
    this.pendingConnectNodeId = null;
    this.markAllChunksDirty();
    this.emitSnapshot();
  }

  duplicateSelected(): void {
    const sel = this.selection;
    if (!sel) return;
    const ts = this.map.tileSize ?? 52;
    this.pushUndo();

    if (sel.kind === 'building') {
      const src = this.map.buildings.find((b) => b.id === sel.id);
      if (src) {
        const copy: BuildingFootprint = {
          ...src,
          id: `bld_${this.nextUid++}`,
          x: src.x + ts,
          y: src.y + ts,
        };
        this.map.buildings.push(copy);
        this.selectEntity('building', copy.id);
      }
    } else if (sel.kind === 'collision') {
      const src = this.map.collisions?.find((c) => c.id === sel.id);
      if (src) {
        const copy: MapCollisionBox = {
          ...src,
          id: `col_${this.nextUid++}`,
          x: src.x + ts,
          y: src.y + ts,
        };
        this.map.collisions?.push(copy);
        this.selectEntity('collision', copy.id);
      }
    } else if (sel.kind === 'prop') {
      const src = this.map.props?.find((p) => p.id === sel.id);
      if (src) {
        const copy: MapPropObject = {
          ...src,
          id: `prop_${this.nextUid++}`,
          x: src.x + 36,
          y: src.y + 36,
        };
        this.map.props?.push(copy);
        this.selectEntity('prop', copy.id);
      }
    } else if (sel.kind === 'pickup') {
      const src = this.map.pickups.find((p) => p.id === sel.id);
      if (src) {
        const copy = {
          ...src,
          id: `pk_${this.nextUid++}`,
          x: src.x + 36,
          y: src.y + 36,
        };
        this.map.pickups.push(copy);
        this.selectEntity('pickup', copy.id);
      }
    } else if (sel.kind === 'parked_car') {
      const src = this.map.parkedSpots[sel.index];
      if (src) {
        this.map.parkedSpots.push({ ...src, x: src.x + 48, y: src.y + 48 });
        this.selectEntity('parked_car', String(this.map.parkedSpots.length - 1));
      }
    } else if (sel.kind === 'npc') {
      const src = this.map.npcs?.find((n) => n.id === sel.id);
      if (src) {
        const copy: MapNpcSpawn = {
          ...src,
          id: `npc_${this.nextUid++}`,
          x: src.x + 26,
          y: src.y + 26,
        };
        this.map.npcs?.push(copy);
        this.selectEntity('npc', copy.id);
      }
    } else if (sel.kind === 'custom_object') {
      const src = this.map.customObjects?.find((o) => o.id === sel.id);
      if (src) {
        const copy: MapCustomObject = {
          ...src,
          id: `cobj_${this.nextUid++}`,
          x: src.x + 36,
          y: src.y + 36,
        };
        this.map.customObjects?.push(copy);
        this.selectEntity('custom_object', copy.id);
      }
    }
    this.emitSnapshot();
  }

  deleteSelected(): void {
    if (!this.selection) return;
    this.pushUndo();
    const sel = this.selection;
    if (sel.kind === 'building') {
      this.map.buildings = this.map.buildings.filter((b) => b.id !== sel.id);
    } else if (sel.kind === 'collision') {
      this.map.collisions = (this.map.collisions ?? []).filter((c) => c.id !== sel.id);
    } else if (sel.kind === 'prop') {
      this.map.props = (this.map.props ?? []).filter((p) => p.id !== sel.id);
    } else if (sel.kind === 'pickup') {
      this.map.pickups = this.map.pickups.filter((p) => p.id !== sel.id);
    } else if (sel.kind === 'gas_pump') {
      this.map.gasPumps = this.map.gasPumps.filter((g) => g.id !== sel.id);
    } else if (sel.kind === 'parked_car') {
      this.map.parkedSpots.splice(sel.index, 1);
    } else if (sel.kind === 'npc') {
      this.map.npcs = (this.map.npcs ?? []).filter((n) => n.id !== sel.id);
    } else if (sel.kind === 'custom_object') {
      this.map.customObjects = (this.map.customObjects ?? []).filter((o) => o.id !== sel.id);
    } else if (sel.kind === 'road_node') {
      this.map.roadNodes = this.map.roadNodes.filter((n) => n.id !== sel.id);
      this.map.roadEdges = (this.map.roadEdges ?? []).filter(
        (e) => e.fromNodeId !== sel.id && e.toNodeId !== sel.id
      );
      this.map.trafficSignals = (this.map.trafficSignals ?? []).filter(
        (s) => s.nodeId !== sel.id
      );
    } else if (sel.kind === 'road_edge') {
      this.map.roadEdges = (this.map.roadEdges ?? []).filter((e) => e.id !== sel.id);
    } else if (sel.kind === 'traffic_signal') {
      this.map.trafficSignals = (this.map.trafficSignals ?? []).filter((s) => s.id !== sel.id);
    } else if (sel.kind === 'ped_node') {
      this.map.pedNodes = (this.map.pedNodes ?? []).filter((n) => n.id !== sel.id);
      this.map.pedEdges = (this.map.pedEdges ?? []).filter(
        (e) => e.fromId !== sel.id && e.toId !== sel.id
      );
    } else if (sel.kind === 'ped_edge') {
      this.map.pedEdges = (this.map.pedEdges ?? []).filter((e) => e.id !== sel.id);
    } else if (
      sel.kind === 'procedural_building' ||
      sel.kind === 'procedural_vegetation' ||
      sel.kind === 'procedural_urban'
    ) {
      proceduralWorldGenerator.removePlacement(this.map, sel.id);
    }
    this.selection = null;
    this.emitSnapshot();
  }

  updateSelectedProperty(patch: Record<string, unknown>): void {
    if (!this.selection) return;
    this.pushUndo();
    const sel = this.selection;

    if (sel.kind === 'building') {
      const b = this.map.buildings.find((x) => x.id === sel.id);
      if (b) {
        if (typeof patch.label === 'string') b.label = patch.label;
        if (typeof patch.kind === 'string') b.kind = patch.kind as ZoneKind;
        if (typeof patch.solid === 'boolean') b.solid = patch.solid;
        if (typeof patch.heightLevel === 'number') b.heightLevel = patch.heightLevel as 1 | 2 | 3;
        if (typeof patch.roofColor === 'number') b.roofColor = patch.roofColor;
        if (typeof patch.w === 'number') b.w = Math.max(24, patch.w);
        if (typeof patch.h === 'number') b.h = Math.max(24, patch.h);
        this.selectEntity('building', b.id);
      }
    } else if (sel.kind === 'collision') {
      const c = this.map.collisions?.find((x) => x.id === sel.id);
      if (c) {
        if (typeof patch.label === 'string') c.label = patch.label;
        if (typeof patch.w === 'number') c.w = Math.max(16, patch.w);
        if (typeof patch.h === 'number') c.h = Math.max(16, patch.h);
        this.selectEntity('collision', c.id);
      }
    } else if (sel.kind === 'road_edge') {
      const e = this.map.roadEdges?.find((x) => x.id === sel.id);
      if (e) {
        if (typeof patch.bidirectional === 'boolean') e.bidirectional = patch.bidirectional;
        if (typeof patch.lanes === 'number') e.lanes = patch.lanes as 1 | 2;
        if (typeof patch.roadType === 'string') e.roadType = patch.roadType as 'street' | 'avenue';
        if (patch.reverseDirection === true) {
          const tmp = e.fromNodeId;
          e.fromNodeId = e.toNodeId;
          e.toNodeId = tmp;
        }
        this.selectEntity('road_edge', e.id);
      }
    } else if (sel.kind === 'traffic_signal') {
      const s = this.map.trafficSignals?.find((x) => x.id === sel.id);
      if (s) {
        if (typeof patch.phaseOffsetSec === 'number') s.phaseOffsetSec = patch.phaseOffsetSec;
        this.selectEntity('traffic_signal', s.id);
      }
    } else if (sel.kind === 'ped_edge') {
      const pe = this.map.pedEdges?.find((x) => x.id === sel.id);
      if (pe) {
        if (patch.kind === 'sidewalk' || patch.kind === 'crosswalk') {
          pe.kind = patch.kind;
        }
        this.selectEntity('ped_edge', pe.id);
      }
    } else if (sel.kind === 'prop') {
      const p = this.map.props?.find((x) => x.id === sel.id);
      if (p) {
        if (typeof patch.solid === 'boolean') p.solid = patch.solid;
        this.selectEntity('prop', p.id);
      }
    } else if (sel.kind === 'pickup') {
      const pk = this.map.pickups.find((x) => x.id === sel.id);
      if (pk) {
        if (typeof patch.amount === 'number') pk.amount = Math.max(1, patch.amount);
        this.selectEntity('pickup', pk.id);
      }
    } else if (sel.kind === 'parked_car') {
      const spot = this.map.parkedSpots[sel.index];
      if (spot) {
        if (typeof patch.angle === 'number') spot.angle = patch.angle;
        if (typeof patch.specId === 'string') spot.preferredTypes = [patch.specId];
        this.selectEntity('parked_car', String(sel.index));
      }
    } else if (sel.kind === 'npc') {
      const npc = this.map.npcs?.find((x) => x.id === sel.id);
      if (npc) {
        if (typeof patch.kind === 'string') npc.kind = patch.kind as NpcSpawnKind;
        if (typeof patch.behavior === 'string') npc.behavior = patch.behavior as NpcSpawnBehavior;
        if (typeof patch.angle === 'number') npc.angle = patch.angle;
        if (typeof patch.label === 'string') npc.label = patch.label;
        this.selectEntity('npc', npc.id);
      }
    } else if (sel.kind === 'custom_object') {
      const obj = this.map.customObjects?.find((x) => x.id === sel.id);
      if (obj) {
        if (typeof patch.label === 'string') obj.label = patch.label;
        if (typeof patch.w === 'number') obj.w = Math.max(12, Math.min(512, patch.w));
        if (typeof patch.h === 'number') obj.h = Math.max(12, Math.min(512, patch.h));
        if (typeof patch.solid === 'boolean') obj.solid = patch.solid;
        if (typeof patch.rotation === 'number') obj.rotation = patch.rotation;
        this.selectEntity('custom_object', obj.id);
      }
    } else if (sel.kind === 'procedural_building') {
      const pb = this.map.proceduralWorld?.buildings.find((x) => x.id === sel.id);
      if (pb) {
        proceduralWorldGenerator.updateBuilding(this.map, pb.id, patch as Partial<ProceduralBuildingPlacement>);
        this.selectEntity('procedural_building', pb.id);
      }
    } else if (sel.kind === 'procedural_vegetation') {
      const pv = this.map.proceduralWorld?.vegetation.find((x) => x.id === sel.id);
      if (pv) {
        if (typeof patch.scale === 'number') pv.scale = Math.max(0.4, Math.min(2.5, patch.scale));
        if (typeof patch.rotation === 'number') pv.rotation = patch.rotation;
        if (typeof patch.locked === 'boolean') pv.locked = patch.locked;
        proceduralWorldGenerator.syncMapToViewport(this.map);
        this.selectEntity('procedural_vegetation', pv.id);
      }
    } else if (sel.kind === 'procedural_urban') {
      const pu = this.map.proceduralWorld?.urbanObjects.find((x) => x.id === sel.id);
      if (pu) {
        if (typeof patch.rotation === 'number') pu.rotation = patch.rotation;
        if (typeof patch.scale === 'number') pu.scale = Math.max(0.5, Math.min(2.2, patch.scale));
        if (typeof patch.locked === 'boolean') pu.locked = patch.locked;
        proceduralWorldGenerator.syncMapToViewport(this.map);
        this.selectEntity('procedural_urban', pu.id);
      }
    }
    this.emitSnapshot();
  }

  // ===== Internal Loop & Input =====

  update(_time: number, deltaMs: number): void {
    const dt = Math.min(0.05, deltaMs / 1000);
    const cam = this.cameras.main;

    // Keyboard camera pan (only when not typing inside input/textarea)
    const activeTag = document.activeElement?.tagName;
    if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA' && activeTag !== 'SELECT') {
      const panSpeed = (640 / cam.zoom) * dt;
      if (this.keyState.has('KeyA') || this.keyState.has('ArrowLeft')) cam.scrollX -= panSpeed;
      if (this.keyState.has('KeyD') || this.keyState.has('ArrowRight')) cam.scrollX += panSpeed;
      if (this.keyState.has('KeyW') || this.keyState.has('ArrowUp')) cam.scrollY -= panSpeed;
      if (this.keyState.has('KeyS') || this.keyState.has('ArrowDown')) cam.scrollY += panSpeed;
    }

    this.updateVisibleChunks();
    this.renderEditorOverlays();

    if (this.proceduralViewEnabled) {
      proceduralWorldGenerator.renderFrame({
        centerX: cam.scrollX + cam.width * 0.5,
        centerY: cam.scrollY + cam.height * 0.5,
        viewWidth: cam.width,
        viewHeight: cam.height,
        zoom: cam.zoom,
        pitchDeg: this.proceduralPitchDeg,
        yawDeg: this.proceduralYawDeg,
      });
    }
  }

  private isLayerVisible(id: EditorLayerId): boolean {
    return this.layers.find((l) => l.id === id)?.visible ?? true;
  }

  private isLayerLocked(id: EditorLayerId): boolean {
    return this.layers.find((l) => l.id === id)?.locked ?? false;
  }

  private pushUndo(): void {
    this.undoStack.push(JSON.stringify(this.map));
    if (this.undoStack.length > 25) this.undoStack.shift();
    this.redoStack = [];
  }

  private snapValue(v: number, step?: number): number {
    if (!this.snapToGrid) return Math.round(v);
    const s = step ?? (this.map.tileSize ?? 52) * 0.5;
    return Math.round(v / s) * s;
  }

  private getPointerWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.game.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const pt = this.cameras.main.getWorldPoint(sx, sy);
    return { x: pt.x, y: pt.y };
  }

  private isPointerOverCanvas(target: EventTarget | null): boolean {
    return target === this.game.canvas;
  }

  private updateCanvasCursor(): void {
    const canvas = this.game?.canvas;
    if (!canvas) return;
    if (this.isPanning) {
      canvas.style.cursor = 'grabbing';
    } else if (this.activeTool === 'pan' || this.keyState.has('Space')) {
      canvas.style.cursor = 'grab';
    } else if (this.activeTool === 'select') {
      canvas.style.cursor = 'default';
    } else {
      canvas.style.cursor = 'crosshair';
    }
  }

  private pointerDownHandler = (e: PointerEvent) => {
    if (!this.isPointerOverCanvas(e.target)) return;

    const pt = this.getPointerWorld(e.clientX, e.clientY);
    this.updateCursorCoords(pt.x, pt.y);

    // Pan tool, Right/Middle mouse button, or Space+Left -> Pan
    if (
      e.button === 1 ||
      e.button === 2 ||
      (e.button === 0 && (this.activeTool === 'pan' || this.keyState.has('Space')))
    ) {
      this.isPanning = true;
      this.panLastX = e.clientX;
      this.panLastY = e.clientY;
      this.updateCanvasCursor();
      return;
    }

    if (e.button !== 0) return;

    if (this.activeTool === 'select') {
      this.pendingOsmRoadCandidate = null;
      this.handleSelectDown(pt.x, pt.y);
      // Clicking & dragging empty ground (or OSM road before release) smoothly pans the map
      if (!this.selection) {
        if (this.map.osmVectorBase && this.isLayerVisible('terrain')) {
          const hitRoad = proceduralRoadGenerator.hitTestRoad(
            this.map.osmVectorBase,
            pt.x,
            pt.y,
            this.map.proceduralRoadConfig,
            this.map.roadOverrides
          );
          if (hitRoad) {
            this.pendingOsmRoadCandidate = {
              road: hitRoad,
              startClientX: e.clientX,
              startClientY: e.clientY,
            };
          }
        }
        this.isPanning = true;
        this.panLastX = e.clientX;
        this.panLastY = e.clientY;
        this.updateCanvasCursor();
      }
      return;
    }

    if (this.activeTool === 'erase') {
      this.pushUndo();
      this.isPaintingDrag = true;
      this.handleEraseAt(pt.x, pt.y, true);
      return;
    }

    if (this.activeTool === 'paint_terrain') {
      if (this.isLayerLocked('terrain')) return;
      this.pushUndo();
      if (this.brushMode === 'cell') {
        this.isPaintingDrag = true;
        this.paintTerrainBrush(this.cursorCol, this.cursorRow);
      } else {
        this.dragStartWorld = { x: this.cursorCol, y: this.cursorRow };
      }
      return;
    }

    if (this.activeTool === 'place_building') {
      if (this.isLayerLocked('buildings')) return;
      const ts = this.map.tileSize ?? 52;
      this.dragStartWorld = {
        x: this.snapToGrid ? Math.floor(pt.x / ts) * ts : pt.x,
        y: this.snapToGrid ? Math.floor(pt.y / ts) * ts : pt.y,
      };
      return;
    }

    if (this.activeTool === 'place_collision') {
      if (this.isLayerLocked('collisions')) return;
      const sx = this.snapValue(pt.x);
      const sy = this.snapValue(pt.y);
      this.dragStartWorld = { x: sx, y: sy };
      return;
    }

    if (this.activeTool === 'place_object') {
      if (this.isLayerLocked('objects')) return;
      this.pushUndo();
      this.placeObjectPresetAt(this.snapValue(pt.x, 26), this.snapValue(pt.y, 26));
      this.emitSnapshot();
      return;
    }

    if (this.activeTool === 'pick_procedural_region') {
      const rs = this.map.regionSize || 800;
      const maxRx = Math.max(0, (this.map.regionsCols || Math.ceil(this.map.width / rs)) - 1);
      const maxRy = Math.max(0, (this.map.regionsRows || Math.ceil(this.map.height / rs)) - 1);
      const rx = Phaser.Math.Clamp(Math.floor(pt.x / rs), 0, maxRx);
      const ry = Phaser.Math.Clamp(Math.floor(pt.y / rs), 0, maxRy);
      this.proceduralActiveRegion = { rx, ry };
      this.emitSnapshot();
      eventBus.emit('toast_message', {
        text: `Região procedural selecionada: (${rx}, ${ry}).`,
        tone: 'info',
      });
      return;
    }

    if (this.activeTool === 'place_procedural' && this.proceduralPlacePreset) {
      const layer = this.proceduralPlacePreset.category === 'building' ? 'buildings' : 'objects';
      if (this.isLayerLocked(layer)) return;
      this.pushUndo();
      this.placeProceduralPresetAt(this.snapValue(pt.x, 12), this.snapValue(pt.y, 12));
      this.emitSnapshot();
      return;
    }

    if (this.activeTool === 'place_asset' && this.activeAssetId) {
      const item = findAssetItemById(this.activeAssetId, this.map.customAssets);
      if (item) {
        const layer = this.layerForAssetItem(item);
        if (this.isLayerLocked(layer)) return;
        this.placeAssetAt(item, pt.x, pt.y);
      }
      return;
    }

    if (this.activeTool === 'traffic_node') {
      if (this.isLayerLocked('traffic_nav')) return;
      this.pushUndo();
      const ts = this.map.tileSize ?? 52;
      const nx = this.snapToGrid ? Math.round(pt.x / ts) * ts : Math.round(pt.x);
      const ny = this.snapToGrid ? Math.round(pt.y / ts) * ts : Math.round(pt.y);
      const node: RoadNode = {
        id: `rn_${this.nextUid++}`,
        x: nx,
        y: ny,
        col: Math.round(nx / ts),
        row: Math.round(ny / ts),
      };
      this.map.roadNodes.push(node);
      this.selectEntity('road_node', node.id);
      this.emitSnapshot();
      return;
    }

    if (this.activeTool === 'traffic_edge') {
      if (this.isLayerLocked('traffic_nav')) return;
      const hitNode = this.findNearestRoadNode(pt.x, pt.y, 38);
      if (!hitNode) {
        this.pendingConnectNodeId = null;
        this.emitSnapshot();
        return;
      }
      if (!this.pendingConnectNodeId) {
        this.pendingConnectNodeId = hitNode.id;
        this.emitSnapshot();
      } else if (this.pendingConnectNodeId !== hitNode.id) {
        this.pushUndo();
        this.map.roadEdges = this.map.roadEdges ?? [];
        const exists = this.map.roadEdges.some(
          (e) =>
            (e.fromNodeId === this.pendingConnectNodeId && e.toNodeId === hitNode.id) ||
            (e.bidirectional && e.fromNodeId === hitNode.id && e.toNodeId === this.pendingConnectNodeId)
        );
        if (!exists) {
          const edge: MapRoadEdge = {
            id: `re_${this.nextUid++}`,
            fromNodeId: this.pendingConnectNodeId,
            toNodeId: hitNode.id,
            bidirectional: this.edgeBidirectional,
            lanes: this.edgeLanes,
            roadType: this.edgeRoadType,
          };
          this.map.roadEdges.push(edge);
          this.selectEntity('road_edge', edge.id);
        }
        // Chain-connect continuously for quick road layout!
        this.pendingConnectNodeId = hitNode.id;
        this.emitSnapshot();
      }
      return;
    }

    if (this.activeTool === 'traffic_signal') {
      if (this.isLayerLocked('traffic_nav')) return;
      this.pushUndo();
      const hitNode = this.findNearestRoadNode(pt.x, pt.y, 48);
      if (!hitNode) {
        eventBus.emit('toast_message', {
          text: 'Clique próximo a um Nó Viário para posicionar o semáforo.',
          tone: 'warning',
        });
        return;
      }
      this.map.trafficSignals = this.map.trafficSignals ?? [];
      const existingIdx = this.map.trafficSignals.findIndex((s) => s.nodeId === hitNode.id);
      if (existingIdx >= 0) {
        this.map.trafficSignals.splice(existingIdx, 1);
      } else {
        const sig: MapTrafficSignal = {
          id: `sig_${this.nextUid++}`,
          nodeId: hitNode.id,
          x: hitNode.x,
          y: hitNode.y,
          phaseOffsetSec: 0,
        };
        this.map.trafficSignals.push(sig);
        this.selectEntity('traffic_signal', sig.id);
      }
      this.emitSnapshot();
      return;
    }

    if (this.activeTool === 'ped_node') {
      if (this.isLayerLocked('pedestrian_nav')) return;
      this.pushUndo();
      const nx = this.snapValue(pt.x, 26);
      const ny = this.snapValue(pt.y, 26);
      const nearRoad = this.findNearestRoadNode(nx, ny, 140);
      this.map.pedNodes = this.map.pedNodes ?? [];
      const pn: MapPedNode = {
        id: `pn_${this.nextUid++}`,
        x: nx,
        y: ny,
        intersectionId: nearRoad?.id,
      };
      this.map.pedNodes.push(pn);
      this.selectEntity('ped_node', pn.id);
      this.emitSnapshot();
      return;
    }

    if (this.activeTool === 'ped_edge') {
      if (this.isLayerLocked('pedestrian_nav')) return;
      const hit = this.findNearestPedNode(pt.x, pt.y, 34);
      if (!hit) {
        this.pendingConnectNodeId = null;
        this.emitSnapshot();
        return;
      }
      if (!this.pendingConnectNodeId) {
        this.pendingConnectNodeId = hit.id;
        this.emitSnapshot();
      } else if (this.pendingConnectNodeId !== hit.id) {
        this.pushUndo();
        this.map.pedEdges = this.map.pedEdges ?? [];
        const fromN = this.map.pedNodes?.find((n) => n.id === this.pendingConnectNodeId);
        const edge: MapPedEdge = {
          id: `pe_${this.nextUid++}`,
          fromId: this.pendingConnectNodeId,
          toId: hit.id,
          kind: this.pedEdgeKind,
          intersectionId: hit.intersectionId ?? fromN?.intersectionId,
          crossingAxis:
            fromN && Math.abs(hit.x - fromN.x) >= Math.abs(hit.y - fromN.y)
              ? 'vertical_road'
              : 'horizontal_road',
        };
        this.map.pedEdges.push(edge);
        this.selectEntity('ped_edge', edge.id);
        this.pendingConnectNodeId = hit.id;
        this.emitSnapshot();
      }
    }
  };

  private pointerMoveHandler = (e: PointerEvent) => {
    if (this.isPanning) {
      if (this.pendingOsmRoadCandidate) {
        const movedPx = Math.hypot(
          e.clientX - this.pendingOsmRoadCandidate.startClientX,
          e.clientY - this.pendingOsmRoadCandidate.startClientY
        );
        if (movedPx > 5) {
          this.pendingOsmRoadCandidate = null;
        }
      }
      const cam = this.cameras.main;
      const dx = (e.clientX - this.panLastX) / cam.zoom;
      const dy = (e.clientY - this.panLastY) / cam.zoom;
      cam.scrollX -= dx;
      cam.scrollY -= dy;
      this.panLastX = e.clientX;
      this.panLastY = e.clientY;
      return;
    }

    const pt = this.getPointerWorld(e.clientX, e.clientY);
    this.updateCursorCoords(pt.x, pt.y);

    if (this.activeTool === 'select' && this.dragSelectionOffset && this.selection) {
      this.moveSelectionTo(pt.x - this.dragSelectionOffset.dx, pt.y - this.dragSelectionOffset.dy);
      return;
    }

    if (this.isPaintingDrag && this.activeTool === 'paint_terrain' && this.brushMode === 'cell') {
      this.paintTerrainBrush(this.cursorCol, this.cursorRow);
    } else if (this.isPaintingDrag && this.activeTool === 'erase') {
      this.handleEraseAt(pt.x, pt.y, false);
    }
  };

  private pointerUpHandler = (e: PointerEvent) => {
    if (this.isPanning) {
      this.isPanning = false;
      this.updateCanvasCursor();
      if (this.pendingOsmRoadCandidate) {
        this.selectOsmRoad(this.pendingOsmRoadCandidate.road);
        this.pendingOsmRoadCandidate = null;
        this.emitSnapshot();
      }
      return;
    }

    const pt = this.getPointerWorld(e.clientX, e.clientY);
    this.updateCursorCoords(pt.x, pt.y);

    if (this.dragSelectionOffset) {
      this.dragSelectionOffset = null;
      if (
        this.selection &&
        (this.selection.kind === 'procedural_building' ||
          this.selection.kind === 'procedural_vegetation' ||
          this.selection.kind === 'procedural_urban')
      ) {
        proceduralWorldGenerator.syncMapToViewport(this.map);
      }
      this.emitSnapshot();
      return;
    }

    if (this.isPaintingDrag) {
      this.isPaintingDrag = false;
      this.emitSnapshot();
      return;
    }

    if (this.dragStartWorld && this.activeTool === 'paint_terrain') {
      const c0 = Math.round(this.dragStartWorld.x);
      const r0 = Math.round(this.dragStartWorld.y);
      const c1 = this.cursorCol;
      const r1 = this.cursorRow;
      this.dragStartWorld = null;

      if (this.brushMode === 'rect') {
        const minC = Math.min(c0, c1);
        const maxC = Math.max(c0, c1);
        const minR = Math.min(r0, r1);
        const maxR = Math.max(r0, r1);
        for (let r = minR; r <= maxR; r++) {
          for (let c = minC; c <= maxC; c++) {
            this.setTerrainCell(c, r, this.activeTerrain);
          }
        }
      } else if (this.brushMode === 'road_auto') {
        this.paintAutoRoadStrip(c0, r0, c1, r1);
      }
      this.emitSnapshot();
      return;
    }

    if (this.dragStartWorld && this.activeTool === 'place_building') {
      const ts = this.map.tileSize ?? 52;
      const def = BUILDING_DEFAULTS[this.activeBuildingKind];
      const sx = this.dragStartWorld.x;
      const sy = this.dragStartWorld.y;
      const ex = this.snapToGrid ? Math.ceil((pt.x + 1) / ts) * ts : pt.x;
      const ey = this.snapToGrid ? Math.ceil((pt.y + 1) / ts) * ts : pt.y;
      this.dragStartWorld = null;

      let x = Math.min(sx, ex);
      let y = Math.min(sy, ey);
      let w = Math.abs(ex - sx);
      let h = Math.abs(ey - sy);

      // Single click places default preset size cleanly
      if (w < ts * 0.8 || h < ts * 0.8) {
        x = sx;
        y = sy;
        w = def.wTiles * ts;
        h = def.hTiles * ts;
      }

      this.pushUndo();
      const bld: BuildingFootprint = {
        id: `bld_${this.nextUid++}`,
        x,
        y,
        w,
        h,
        kind: this.activeBuildingKind,
        roofColor: def.roofColor,
        accentColor: def.accentColor,
        heightLevel: def.heightLevel,
        label: def.label,
        solid: def.solid,
        regionX: Math.floor(x / this.map.regionSize),
        regionY: Math.floor(y / this.map.regionSize),
      };
      this.map.buildings.push(bld);
      this.selectEntity('building', bld.id);
      this.emitSnapshot();
      return;
    }

    if (this.dragStartWorld && this.activeTool === 'place_collision') {
      const sx = this.dragStartWorld.x;
      const sy = this.dragStartWorld.y;
      const ex = this.snapValue(pt.x);
      const ey = this.snapValue(pt.y);
      this.dragStartWorld = null;
      const ts = this.map.tileSize ?? 52;

      const x = Math.min(sx, ex);
      const y = Math.min(sy, ey);
      const w = Math.max(ts, Math.abs(ex - sx));
      const h = Math.max(ts, Math.abs(ey - sy));

      this.pushUndo();
      this.map.collisions = this.map.collisions ?? [];
      const col: MapCollisionBox = {
        id: `col_${this.nextUid++}`,
        x,
        y,
        w,
        h,
        label: 'Barreira',
      };
      this.map.collisions.push(col);
      this.selectEntity('collision', col.id);
      this.emitSnapshot();
    }
  };

  private updateCursorCoords(wx: number, wy: number): void {
    const ts = this.map.tileSize ?? 52;
    const cols = this.map.gridCols ?? Math.round(this.map.width / ts);
    const rows = this.map.gridRows ?? Math.round(this.map.height / ts);
    const nextCol = Phaser.Math.Clamp(Math.floor(wx / ts), 0, cols - 1);
    const nextRow = Phaser.Math.Clamp(Math.floor(wy / ts), 0, rows - 1);
    const changed = nextCol !== this.cursorCol || nextRow !== this.cursorRow;
    this.cursorWorldX = Math.round(wx);
    this.cursorWorldY = Math.round(wy);
    this.cursorCol = nextCol;
    this.cursorRow = nextRow;
    if (changed) {
      this.emitSnapshot();
    }
  }

  private setTerrainCell(c: number, r: number, t: TileTerrainType): void {
    if (!this.map.terrainGrid) {
      const ts = this.map.tileSize ?? 52;
      const cols = Math.round(this.map.width / ts);
      const rows = Math.round(this.map.height / ts);
      this.map.gridCols = cols;
      this.map.gridRows = rows;
      this.map.tileSize = ts;
      this.map.terrainGrid = new Array<TileTerrainType>(cols * rows).fill('grass');
    }
    const cols = this.map.gridCols!;
    const rows = this.map.gridRows!;
    const ts = this.map.tileSize!;
    if (c < 0 || c >= cols || r < 0 || r >= rows) return;
    const idx = r * cols + c;
    if (this.map.terrainGrid[idx] === t) return;
    this.map.terrainGrid[idx] = t;
    this.markWorldRectDirty(c * ts, r * ts, ts, ts);
  }

  private paintTerrainBrush(centerC: number, centerR: number): void {
    const half = Math.floor(this.brushSize / 2);
    for (let dr = 0; dr < this.brushSize; dr++) {
      for (let dc = 0; dc < this.brushSize; dc++) {
        this.setTerrainCell(centerC + dc - half, centerR + dr - half, this.activeTerrain);
      }
    }
  }

  private paintAutoRoadStrip(c0: number, r0: number, c1: number, r1: number): void {
    const roadType: TileTerrainType = this.activeTerrain === 'avenue' ? 'avenue' : 'road';
    if (Math.abs(c1 - c0) >= Math.abs(r1 - r0)) {
      // Horizontal 2-tile road with top/bottom sidewalks
      const minC = Math.min(c0, c1);
      const maxC = Math.max(c0, c1);
      for (let c = minC; c <= maxC; c++) {
        this.setTerrainCell(c, r0 - 1, 'sidewalk');
        this.setTerrainCell(c, r0, roadType);
        this.setTerrainCell(c, r0 + 1, roadType);
        this.setTerrainCell(c, r0 + 2, 'sidewalk');
      }
    } else {
      // Vertical 2-tile road with left/right sidewalks
      const minR = Math.min(r0, r1);
      const maxR = Math.max(r0, r1);
      for (let r = minR; r <= maxR; r++) {
        this.setTerrainCell(c0 - 1, r, 'sidewalk');
        this.setTerrainCell(c0, r, roadType);
        this.setTerrainCell(c0 + 1, r, roadType);
        this.setTerrainCell(c0 + 2, r, 'sidewalk');
      }
    }
  }

  private placeObjectPresetAt(x: number, y: number): void {
    const preset = EDITOR_OBJECT_PRESETS[this.activeObjectPresetIndex];
    if (!preset) return;
    const rx = Math.floor(x / this.map.regionSize);
    const ry = Math.floor(y / this.map.regionSize);

    if (preset.group === 'prop') {
      this.map.props = this.map.props ?? [];
      const prop: MapPropObject = {
        id: `prop_${this.nextUid++}`,
        kind: preset.propKind,
        x,
        y,
        solid: preset.solid,
      };
      this.map.props.push(prop);
      this.selectEntity('prop', prop.id);
    } else if (preset.group === 'gas_pump') {
      const pump = {
        id: `pump_${this.nextUid++}`,
        x,
        y,
        destroyed: false,
        regionX: rx,
        regionY: ry,
      };
      this.map.gasPumps.push(pump);
      this.selectEntity('gas_pump', pump.id);
    } else if (preset.group === 'pickup') {
      const pk = {
        id: `pk_${this.nextUid++}`,
        x,
        y,
        kind: preset.kind,
        weaponId: preset.weaponId,
        amount: preset.amount,
        respawnTimer: 0,
        regionX: rx,
        regionY: ry,
      };
      this.map.pickups.push(pk);
      this.selectEntity('pickup', pk.id);
    } else if (preset.group === 'parked_car') {
      this.map.parkedSpots.push({
        x,
        y,
        angle: 0,
        preferredTypes: [preset.specId],
        regionX: rx,
        regionY: ry,
      });
      this.selectEntity('parked_car', String(this.map.parkedSpots.length - 1));
    } else if (preset.group === 'marker') {
      if (preset.markerKind === 'player_start') this.map.playerStartPos = { x, y };
      else if (preset.markerKind === 'hospital') this.map.hospitalPos = { x, y };
      else if (preset.markerKind === 'fire_station') this.map.fireStationPos = { x, y };
      else this.map.policeStationPos = { x, y };
    }
  }

  private placeAssetAt(asset: AssetCatalogItem, rawX: number, rawY: number): void {
    const ts = this.map.tileSize ?? 52;
    const p = asset.payload;
    const clampedX = Phaser.Math.Clamp(rawX, 16, Math.max(32, this.map.width - 16));
    const clampedY = Phaser.Math.Clamp(rawY, 16, Math.max(32, this.map.height - 16));
    const rx = Math.floor(clampedX / this.map.regionSize);
    const ry = Math.floor(clampedY / this.map.regionSize);

    this.pushUndo();

    if (p.kind === 'building') {
      const w = p.wTiles * ts;
      const h = p.hTiles * ts;
      const x = this.snapToGrid
        ? Math.round((clampedX - w * 0.5) / ts) * ts
        : Math.round(clampedX - w * 0.5);
      const y = this.snapToGrid
        ? Math.round((clampedY - h * 0.5) / ts) * ts
        : Math.round(clampedY - h * 0.5);
      const bld: BuildingFootprint = {
        id: `bld_${this.nextUid++}`,
        x,
        y,
        w,
        h,
        kind: p.zoneKind,
        roofColor: p.roofColor,
        accentColor: p.accentColor,
        heightLevel: p.heightLevel,
        label: p.label,
        solid: p.solid,
        regionX: Math.floor(x / this.map.regionSize),
        regionY: Math.floor(y / this.map.regionSize),
      };
      this.map.buildings.push(bld);
      this.selectEntity('building', bld.id);
    } else if (p.kind === 'vehicle') {
      const x = this.snapValue(clampedX, 26);
      const y = this.snapValue(clampedY, 26);
      this.map.parkedSpots.push({
        x,
        y,
        angle: 0,
        preferredTypes: [p.specId],
        regionX: rx,
        regionY: ry,
      });
      this.selectEntity('parked_car', String(this.map.parkedSpots.length - 1));
    } else if (p.kind === 'npc') {
      const x = this.snapValue(clampedX, 26);
      const y = this.snapValue(clampedY, 26);
      this.map.npcs = this.map.npcs ?? [];
      const npc: MapNpcSpawn = {
        id: `npc_${this.nextUid++}`,
        kind: p.npcKind,
        behavior: p.behavior,
        x,
        y,
        angle: 0,
        label: p.label,
      };
      this.map.npcs.push(npc);
      this.selectEntity('npc', npc.id);
    } else if (p.kind === 'prop') {
      const x = this.snapValue(clampedX, 26);
      const y = this.snapValue(clampedY, 26);
      this.map.props = this.map.props ?? [];
      const prop: MapPropObject = {
        id: `prop_${this.nextUid++}`,
        kind: p.propKind,
        x,
        y,
        solid: p.solid,
      };
      this.map.props.push(prop);
      this.selectEntity('prop', prop.id);
    } else if (p.kind === 'gas_pump') {
      const x = this.snapValue(clampedX, 26);
      const y = this.snapValue(clampedY, 26);
      const pump = {
        id: `pump_${this.nextUid++}`,
        x,
        y,
        destroyed: false,
        regionX: rx,
        regionY: ry,
      };
      this.map.gasPumps.push(pump);
      this.selectEntity('gas_pump', pump.id);
    } else if (p.kind === 'collision_box') {
      const x = this.snapValue(clampedX - p.w * 0.5);
      const y = this.snapValue(clampedY - p.h * 0.5);
      this.map.collisions = this.map.collisions ?? [];
      const col: MapCollisionBox = {
        id: `col_${this.nextUid++}`,
        x,
        y,
        w: p.w,
        h: p.h,
        label: p.label,
      };
      this.map.collisions.push(col);
      this.selectEntity('collision', col.id);
    } else if (p.kind === 'pickup') {
      const x = this.snapValue(clampedX, 26);
      const y = this.snapValue(clampedY, 26);
      const pk = {
        id: `pk_${this.nextUid++}`,
        x,
        y,
        kind: p.pickupKind,
        weaponId: p.weaponId,
        amount: p.amount,
        respawnTimer: 0,
        regionX: rx,
        regionY: ry,
      };
      this.map.pickups.push(pk);
      this.selectEntity('pickup', pk.id);
    } else if (p.kind === 'marker') {
      const x = this.snapValue(clampedX, 26);
      const y = this.snapValue(clampedY, 26);
      if (p.markerKind === 'player_start') this.map.playerStartPos = { x, y };
      else if (p.markerKind === 'hospital') this.map.hospitalPos = { x, y };
      else if (p.markerKind === 'fire_station') this.map.fireStationPos = { x, y };
      else this.map.policeStationPos = { x, y };
    } else if (p.kind === 'custom') {
      const x = this.snapValue(clampedX, 26);
      const y = this.snapValue(clampedY, 26);
      this.map.customAssets = this.map.customAssets ?? [];
      if (!this.map.customAssets.some((a) => a.id === p.asset.id)) {
        this.map.customAssets.push({ ...p.asset });
        registerCustomMapTextures(this, [p.asset]);
      }
      this.map.customObjects = this.map.customObjects ?? [];
      const obj: MapCustomObject = {
        id: `cobj_${this.nextUid++}`,
        assetId: p.asset.id,
        label: p.asset.name,
        x,
        y,
        w: p.asset.width,
        h: p.asset.height,
        solid: p.asset.solid,
        rotation: 0,
      };
      this.map.customObjects.push(obj);
      this.selectEntity('custom_object', obj.id);
    }

    this.emitSnapshot();
  }

  private placeProceduralPresetAt(wx: number, wy: number): void {
    const preset = this.proceduralPlacePreset;
    if (!preset) return;
    const rs = this.map.regionSize || 800;
    const rx = Math.max(0, Math.floor(wx / rs));
    const ry = Math.max(0, Math.floor(wy / rs));
    const seed = (Math.floor(wx) * 73856093) ^ (Math.floor(wy) * 19349663) ^ this.nextUid;
    const palette = COLOR_PRESET_PALETTES[this.map.proceduralWorld?.options.colorPreset ?? 'brasileira_padrao'];

    if (preset.category === 'building') {
      const arch = preset.kindId as BuildingArchetype;
      let category: BuildingCategory = 'residential';
      let w = 28;
      let d = 24;
      let floors = 1;
      let roofStyle: ProceduralBuildingPlacement['roofStyle'] = 'gable';
      let wallColor = palette.wallColors[this.nextUid % palette.wallColors.length];
      let roofColor = palette.roofColors[this.nextUid % palette.roofColors.length];
      let accentColor = palette.accentColors[this.nextUid % palette.accentColors.length];
      let hasGarage = false;
      let hasYard = false;
      let hasWalls = false;
      let hasBalcony = false;

      if (
        arch === 'market' ||
        arch === 'pharmacy' ||
        arch === 'shop' ||
        arch === 'restaurant' ||
        arch === 'gas_station' ||
        arch === 'workshop' ||
        arch === 'dealership' ||
        arch === 'warehouse'
      ) {
        category = 'commercial';
        roofStyle = arch === 'gas_station' ? 'canopy' : arch === 'warehouse' ? 'sawtooth' : 'flat_slab';
        w = arch === 'market' || arch === 'warehouse' || arch === 'dealership' ? 58 : arch === 'gas_station' ? 54 : 38;
        d = arch === 'market' || arch === 'warehouse' ? 42 : 30;
        floors = arch === 'dealership' ? 2 : 1;
      } else if (
        arch === 'hospital' ||
        arch === 'school' ||
        arch === 'city_hall' ||
        arch === 'health_clinic' ||
        arch === 'fire_station' ||
        arch === 'police_station' ||
        arch === 'prison'
      ) {
        category = 'public';
        roofStyle = 'flat_slab';
        w = arch === 'hospital' || arch === 'school' || arch === 'prison' ? 68 : 48;
        d = arch === 'hospital' || arch === 'school' || arch === 'prison' ? 50 : 38;
        floors = arch === 'hospital' ? 4 : arch === 'city_hall' || arch === 'police_station' ? 2 : 1;
        if (arch === 'hospital') { wallColor = 0xf8fafc; accentColor = 0xef4444; }
        if (arch === 'police_station') { wallColor = 0xe2e8f0; accentColor = 0x1d4ed8; }
        if (arch === 'fire_station') { wallColor = 0xf8fafc; accentColor = 0xdc2626; }
      } else if (
        arch === 'apartment_block' ||
        arch === 'commercial_tower' ||
        arch === 'office_building' ||
        arch === 'mixed_midrise'
      ) {
        category = 'highrise';
        roofStyle = 'flat_slab';
        w = 46;
        d = 38;
        floors = arch === 'commercial_tower' ? 9 : arch === 'office_building' ? 7 : 6;
        wallColor = palette.towerWallColors[this.nextUid % palette.towerWallColors.length];
        hasBalcony = arch === 'apartment_block' || arch === 'mixed_midrise';
      } else {
        category = 'residential';
        w = arch === 'house_small' ? 28 : arch === 'house_large' ? 44 : 34;
        d = arch === 'house_small' ? 24 : arch === 'house_large' ? 32 : 26;
        floors = arch === 'house_sobrado' ? 2 : 1;
        roofStyle = arch === 'house_sobrado' ? 'hip' : 'gable';
        hasGarage = arch === 'house_garage' || arch === 'house_large';
        hasYard = arch === 'house_yard' || arch === 'house_large';
        hasWalls = arch === 'house_walled' || arch === 'house_sobrado';
        hasBalcony = arch === 'house_sobrado';
      }

      const heightPx =
        category === 'highrise'
          ? 38 + Math.max(0, floors - 1) * 28 + 12
          : category === 'commercial'
            ? 36 + Math.max(0, floors - 1) * 28 + 9
            : category === 'public'
              ? floors * 29 + 12
              : floors * 28.5 + (roofStyle === 'flat_slab' ? 7 : 18);

      const id = `pb_man_${this.nextUid++}`;
      const placement: ProceduralBuildingPlacement = {
        id,
        category,
        archetype: arch,
        x: wx,
        y: wy,
        w,
        d,
        floors,
        heightPx: Math.round(heightPx),
        rotation: 0,
        roofStyle,
        wallColor,
        roofColor,
        accentColor,
        wallMaterial: category === 'highrise' ? 'facade' : 'wall',
        roofMaterial: roofStyle === 'flat_slab' ? 'concrete' : 'roof',
        hasGarage,
        hasYard,
        hasWalls,
        hasBalcony,
        hasShutter: category === 'residential' && arch !== 'house_small',
        hasGutter: true,
        label: preset.label,
        regionX: rx,
        regionY: ry,
        seed,
        solid: arch !== 'gas_station',
        locked: true,
        manual: true,
      };
      proceduralWorldGenerator.addManualBuilding(this.map, placement);
      this.selectEntity('procedural_building', id);
      return;
    }

    if (preset.category === 'vegetation') {
      const id = `pv_man_${this.nextUid++}`;
      const isTree = preset.kindId.startsWith('tree:');
      const kind: VegetationKind = isTree ? 'tree' : (preset.kindId as VegetationKind);
      const species: TreeSpecies | undefined = isTree
        ? (preset.kindId.slice(5) as TreeSpecies)
        : undefined;
      proceduralWorldGenerator.addManualVegetation(this.map, {
        id,
        kind,
        species,
        x: wx,
        y: wy,
        scale: 1,
        heightScale: 1,
        rotation: 0,
        tintColor: 0xffffff,
        densityWeight: 1,
        regionX: rx,
        regionY: ry,
        seed,
        solid: kind === 'tree' || kind === 'ornamental_pot',
        locked: true,
        manual: true,
      });
      this.selectEntity('procedural_vegetation', id);
      return;
    }

    const urbanKind = preset.kindId as UrbanObjectKind;
    const id = `pu_man_${this.nextUid++}`;
    const solidSet = new Set<UrbanObjectKind>([
      'streetlight',
      'traffic_signal',
      'traffic_sign',
      'hydrant',
      'trash_bin',
      'bench',
      'wall',
      'fence',
      'gate',
      'bus_shelter',
      'power_box',
    ]);
    proceduralWorldGenerator.addManualUrbanObject(this.map, {
      id,
      kind: urbanKind,
      x: wx,
      y: wy,
      rotation: 0,
      scale: 1,
      length:
        urbanKind === 'wall' || urbanKind === 'fence' || urbanKind === 'gate'
          ? 28
          : urbanKind === 'crosswalk' || urbanKind === 'speed_bump'
            ? 24
            : undefined,
      variant: urbanKind === 'traffic_sign' ? 'PARE' : undefined,
      regionX: rx,
      regionY: ry,
      seed,
      solid: solidSet.has(urbanKind),
      locked: true,
      manual: true,
    });
    this.selectEntity('procedural_urban', id);
  }

  private handleSelectDown(wx: number, wy: number): void {
    this.selection = null;
    this.selectedOsmRoad = null;
    this.dragSelectionOffset = null;

    // Priority order matches visual top-down depth
    if (this.isLayerVisible('traffic_nav') && !this.isLayerLocked('traffic_nav')) {
      const sig = this.map.trafficSignals?.find((s) => Math.hypot(s.x - wx, s.y - wy) < 18);
      if (sig) {
        this.selectEntity('traffic_signal', sig.id);
        this.emitSnapshot();
        return;
      }
      const rn = this.findNearestRoadNode(wx, wy, 20);
      if (rn) {
        this.pushUndo();
        this.selectEntity('road_node', rn.id);
        this.dragSelectionOffset = { dx: wx - rn.x, dy: wy - rn.y };
        this.emitSnapshot();
        return;
      }
      const re = this.findNearestRoadEdge(wx, wy, 14);
      if (re) {
        this.selectEntity('road_edge', re.id);
        this.emitSnapshot();
        return;
      }
    }

    if (this.isLayerVisible('pedestrian_nav') && !this.isLayerLocked('pedestrian_nav')) {
      const pn = this.findNearestPedNode(wx, wy, 18);
      if (pn) {
        this.pushUndo();
        this.selectEntity('ped_node', pn.id);
        this.dragSelectionOffset = { dx: wx - pn.x, dy: wy - pn.y };
        this.emitSnapshot();
        return;
      }
      const pe = this.findNearestPedEdge(wx, wy, 12);
      if (pe) {
        this.selectEntity('ped_edge', pe.id);
        this.emitSnapshot();
        return;
      }
    }

    if (this.isLayerVisible('objects') && !this.isLayerLocked('objects')) {
      const npc = [...(this.map.npcs ?? [])]
        .reverse()
        .find((n) => Math.hypot(n.x - wx, n.y - wy) < 18);
      if (npc) {
        this.pushUndo();
        this.selectEntity('npc', npc.id);
        this.dragSelectionOffset = { dx: wx - npc.x, dy: wy - npc.y };
        this.emitSnapshot();
        return;
      }
      const pk = this.map.pickups.find((p) => Math.hypot(p.x - wx, p.y - wy) < 18);
      if (pk) {
        this.pushUndo();
        this.selectEntity('pickup', pk.id);
        this.dragSelectionOffset = { dx: wx - pk.x, dy: wy - pk.y };
        this.emitSnapshot();
        return;
      }
      const pump = this.map.gasPumps.find((g) => Math.hypot(g.x - wx, g.y - wy) < 18);
      if (pump) {
        this.pushUndo();
        this.selectEntity('gas_pump', pump.id);
        this.dragSelectionOffset = { dx: wx - pump.x, dy: wy - pump.y };
        this.emitSnapshot();
        return;
      }
      const prop = this.map.props?.find((p) => Math.hypot(p.x - wx, p.y - wy) < 18);
      if (prop) {
        this.pushUndo();
        this.selectEntity('prop', prop.id);
        this.dragSelectionOffset = { dx: wx - prop.x, dy: wy - prop.y };
        this.emitSnapshot();
        return;
      }
      const cobj = [...(this.map.customObjects ?? [])].reverse().find((o) => {
        const hw = Math.max(16, o.w * 0.5);
        const hh = Math.max(16, o.h * 0.5);
        return wx >= o.x - hw && wx <= o.x + hw && wy >= o.y - hh && wy <= o.y + hh;
      });
      if (cobj) {
        this.pushUndo();
        this.selectEntity('custom_object', cobj.id);
        this.dragSelectionOffset = { dx: wx - cobj.x, dy: wy - cobj.y };
        this.emitSnapshot();
        return;
      }
      const spotIdx = this.map.parkedSpots.findIndex((s) => Math.hypot(s.x - wx, s.y - wy) < 26);
      if (spotIdx >= 0) {
        const s = this.map.parkedSpots[spotIdx];
        this.pushUndo();
        this.selectEntity('parked_car', String(spotIdx));
        this.dragSelectionOffset = { dx: wx - s.x, dy: wy - s.y };
        this.emitSnapshot();
        return;
      }
      const pUrban = [...(this.map.proceduralWorld?.urbanObjects ?? [])]
        .reverse()
        .find((u) => {
          const halfLen = Math.max(15, (u.length ?? 20) * 0.5);
          const dx = wx - u.x;
          const dy = wy - u.y;
          const cos = Math.cos(-u.rotation);
          const sin = Math.sin(-u.rotation);
          const lx = dx * cos - dy * sin;
          const ly = dx * sin + dy * cos;
          return Math.abs(lx) <= halfLen && Math.abs(ly) <= 15;
        });
      if (pUrban) {
        this.pushUndo();
        this.selectEntity('procedural_urban', pUrban.id);
        this.dragSelectionOffset = { dx: wx - pUrban.x, dy: wy - pUrban.y };
        this.emitSnapshot();
        return;
      }
      const pVeg = [...(this.map.proceduralWorld?.vegetation ?? [])]
        .reverse()
        .find((v) => Math.hypot(v.x - wx, v.y - wy) < (v.kind === 'tree' ? 22 : 14));
      if (pVeg) {
        this.pushUndo();
        this.selectEntity('procedural_vegetation', pVeg.id);
        this.dragSelectionOffset = { dx: wx - pVeg.x, dy: wy - pVeg.y };
        this.emitSnapshot();
        return;
      }
    }

    if (this.isLayerVisible('collisions') && !this.isLayerLocked('collisions')) {
      const col = [...(this.map.collisions ?? [])]
        .reverse()
        .find((c) => wx >= c.x && wx <= c.x + c.w && wy >= c.y && wy <= c.y + c.h);
      if (col) {
        this.pushUndo();
        this.selectEntity('collision', col.id);
        this.dragSelectionOffset = { dx: wx - col.x, dy: wy - col.y };
        this.emitSnapshot();
        return;
      }
    }

    if (this.isLayerVisible('buildings') && !this.isLayerLocked('buildings')) {
      const pBld = [...(this.map.proceduralWorld?.buildings ?? [])]
        .reverse()
        .find((b) => {
          const dx = wx - b.x;
          const dy = wy - b.y;
          const cos = Math.cos(-b.rotation);
          const sin = Math.sin(-b.rotation);
          const lx = dx * cos - dy * sin;
          const ly = dx * sin + dy * cos;
          return Math.abs(lx) <= b.w * 0.5 && Math.abs(ly) <= b.d * 0.5;
        });
      if (pBld) {
        this.pushUndo();
        this.selectEntity('procedural_building', pBld.id);
        this.dragSelectionOffset = { dx: wx - pBld.x, dy: wy - pBld.y };
        this.emitSnapshot();
        return;
      }
      const bld = [...this.map.buildings]
        .reverse()
        .find((b) => wx >= b.x && wx <= b.x + b.w && wy >= b.y && wy <= b.y + b.h);
      if (bld) {
        this.pushUndo();
        this.selectEntity('building', bld.id);
        this.dragSelectionOffset = { dx: wx - bld.x, dy: wy - bld.y };
        this.emitSnapshot();
        return;
      }
    }

    this.emitSnapshot();
  }

  private moveSelectionTo(nx: number, ny: number): void {
    if (!this.selection) return;
    const x = this.snapValue(nx, 26);
    const y = this.snapValue(ny, 26);
    const sel = this.selection;

    if (sel.kind === 'building') {
      const b = this.map.buildings.find((v) => v.id === sel.id);
      if (b) {
        b.x = x;
        b.y = y;
        b.regionX = Math.floor(x / this.map.regionSize);
        b.regionY = Math.floor(y / this.map.regionSize);
        sel.x = x;
        sel.y = y;
      }
    } else if (sel.kind === 'collision') {
      const c = this.map.collisions?.find((v) => v.id === sel.id);
      if (c) {
        c.x = x;
        c.y = y;
        sel.x = x;
        sel.y = y;
      }
    } else if (sel.kind === 'prop') {
      const p = this.map.props?.find((v) => v.id === sel.id);
      if (p) {
        p.x = x;
        p.y = y;
        sel.x = x;
        sel.y = y;
      }
    } else if (sel.kind === 'pickup') {
      const pk = this.map.pickups.find((v) => v.id === sel.id);
      if (pk) {
        pk.x = x;
        pk.y = y;
        sel.x = x;
        sel.y = y;
      }
    } else if (sel.kind === 'gas_pump') {
      const gp = this.map.gasPumps.find((v) => v.id === sel.id);
      if (gp) {
        gp.x = x;
        gp.y = y;
        sel.x = x;
        sel.y = y;
      }
    } else if (sel.kind === 'parked_car') {
      const sp = this.map.parkedSpots[sel.index];
      if (sp) {
        sp.x = x;
        sp.y = y;
        sel.x = x;
        sel.y = y;
      }
    } else if (sel.kind === 'npc') {
      const npc = this.map.npcs?.find((v) => v.id === sel.id);
      if (npc) {
        npc.x = x;
        npc.y = y;
        sel.x = x;
        sel.y = y;
      }
    } else if (sel.kind === 'custom_object') {
      const obj = this.map.customObjects?.find((v) => v.id === sel.id);
      if (obj) {
        obj.x = x;
        obj.y = y;
        sel.x = x;
        sel.y = y;
      }
    } else if (sel.kind === 'road_node') {
      const ts = this.map.tileSize ?? 52;
      const sx = this.snapValue(nx, ts);
      const sy = this.snapValue(ny, ts);
      const rn = this.map.roadNodes.find((v) => v.id === sel.id);
      if (rn) {
        rn.x = sx;
        rn.y = sy;
        rn.col = Math.round(sx / ts);
        rn.row = Math.round(sy / ts);
        sel.x = sx;
        sel.y = sy;
        const sig = this.map.trafficSignals?.find((s) => s.nodeId === rn.id);
        if (sig) {
          sig.x = sx;
          sig.y = sy;
        }
      }
    } else if (sel.kind === 'ped_node') {
      const pn = this.map.pedNodes?.find((v) => v.id === sel.id);
      if (pn) {
        pn.x = x;
        pn.y = y;
        sel.x = x;
        sel.y = y;
      }
    } else if (sel.kind === 'procedural_building') {
      const pb = this.map.proceduralWorld?.buildings.find((v) => v.id === sel.id);
      if (pb) {
        const px = this.snapValue(nx, 12);
        const py = this.snapValue(ny, 12);
        const rs = this.map.regionSize || 800;
        pb.x = px;
        pb.y = py;
        pb.regionX = Math.floor(px / rs);
        pb.regionY = Math.floor(py / rs);
        sel.x = px;
        sel.y = py;
      }
    } else if (sel.kind === 'procedural_vegetation') {
      const pv = this.map.proceduralWorld?.vegetation.find((v) => v.id === sel.id);
      if (pv) {
        const px = this.snapValue(nx, 12);
        const py = this.snapValue(ny, 12);
        const rs = this.map.regionSize || 800;
        pv.x = px;
        pv.y = py;
        pv.regionX = Math.floor(px / rs);
        pv.regionY = Math.floor(py / rs);
        sel.x = px;
        sel.y = py;
      }
    } else if (sel.kind === 'procedural_urban') {
      const pu = this.map.proceduralWorld?.urbanObjects.find((v) => v.id === sel.id);
      if (pu) {
        const px = this.snapValue(nx, 12);
        const py = this.snapValue(ny, 12);
        const rs = this.map.regionSize || 800;
        pu.x = px;
        pu.y = py;
        pu.regionX = Math.floor(px / rs);
        pu.regionY = Math.floor(py / rs);
        sel.x = px;
        sel.y = py;
      }
    }
  }

  private handleEraseAt(wx: number, wy: number, eraseEntities: boolean): void {
    if (eraseEntities) {
      this.handleSelectDown(wx, wy);
      if (this.selection) {
        this.deleteSelected();
        return;
      }
    }
    if (!this.isLayerLocked('terrain')) {
      this.setTerrainCell(
        this.cursorCol,
        this.cursorRow,
        this.map.osmVectorBase ? 'empty' : 'grass'
      );
    }
  }

  private selectEntity(kind: EditorSelection['kind'], idOrIndex: string): void {
    if (kind === 'building') {
      const b = this.map.buildings.find((x) => x.id === idOrIndex);
      if (b) {
        this.selection = {
          kind: 'building',
          id: b.id,
          label: b.label,
          zoneKind: b.kind,
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
          heightLevel: b.heightLevel,
          solid: b.solid,
          roofColor: b.roofColor,
        };
      }
    } else if (kind === 'collision') {
      const c = this.map.collisions?.find((x) => x.id === idOrIndex);
      if (c) this.selection = { kind: 'collision', id: c.id, label: c.label, x: c.x, y: c.y, w: c.w, h: c.h };
    } else if (kind === 'prop') {
      const p = this.map.props?.find((x) => x.id === idOrIndex);
      if (p) this.selection = { kind: 'prop', id: p.id, propKind: p.kind, x: p.x, y: p.y, solid: p.solid };
    } else if (kind === 'pickup') {
      const pk = this.map.pickups.find((x) => x.id === idOrIndex);
      if (pk) {
        this.selection = {
          kind: 'pickup',
          id: pk.id,
          pickupKind: pk.kind,
          amount: pk.amount,
          weaponId: pk.weaponId,
          x: pk.x,
          y: pk.y,
        };
      }
    } else if (kind === 'gas_pump') {
      const gp = this.map.gasPumps.find((x) => x.id === idOrIndex);
      if (gp) this.selection = { kind: 'gas_pump', id: gp.id, x: gp.x, y: gp.y };
    } else if (kind === 'parked_car') {
      const idx = Number(idOrIndex);
      const sp = this.map.parkedSpots[idx];
      if (sp) {
        this.selection = {
          kind: 'parked_car',
          index: idx,
          specId: sp.preferredTypes[0] ?? 'vw_gol',
          x: sp.x,
          y: sp.y,
          angle: sp.angle,
        };
      }
    } else if (kind === 'npc') {
      const npc = this.map.npcs?.find((x) => x.id === idOrIndex);
      if (npc) {
        this.selection = {
          kind: 'npc',
          id: npc.id,
          npcKind: npc.kind,
          behavior: npc.behavior,
          x: npc.x,
          y: npc.y,
          angle: npc.angle,
          label: npc.label,
        };
      }
    } else if (kind === 'custom_object') {
      const obj = this.map.customObjects?.find((x) => x.id === idOrIndex);
      if (obj) {
        this.selection = {
          kind: 'custom_object',
          id: obj.id,
          assetId: obj.assetId,
          label: obj.label,
          x: obj.x,
          y: obj.y,
          w: obj.w,
          h: obj.h,
          solid: obj.solid,
          rotation: obj.rotation ?? 0,
        };
      }
    } else if (kind === 'road_node') {
      const rn = this.map.roadNodes.find((x) => x.id === idOrIndex);
      if (rn) this.selection = { kind: 'road_node', id: rn.id, x: rn.x, y: rn.y };
    } else if (kind === 'road_edge') {
      const re = this.map.roadEdges?.find((x) => x.id === idOrIndex);
      if (re) {
        this.selection = {
          kind: 'road_edge',
          id: re.id,
          fromNodeId: re.fromNodeId,
          toNodeId: re.toNodeId,
          bidirectional: re.bidirectional,
          lanes: re.lanes,
          roadType: re.roadType,
        };
      }
    } else if (kind === 'traffic_signal') {
      const ts = this.map.trafficSignals?.find((x) => x.id === idOrIndex);
      if (ts) {
        this.selection = {
          kind: 'traffic_signal',
          id: ts.id,
          nodeId: ts.nodeId,
          x: ts.x,
          y: ts.y,
          phaseOffsetSec: ts.phaseOffsetSec,
        };
      }
    } else if (kind === 'ped_node') {
      const pn = this.map.pedNodes?.find((x) => x.id === idOrIndex);
      if (pn) this.selection = { kind: 'ped_node', id: pn.id, x: pn.x, y: pn.y };
    } else if (kind === 'ped_edge') {
      const pe = this.map.pedEdges?.find((x) => x.id === idOrIndex);
      if (pe) {
        this.selection = {
          kind: 'ped_edge',
          id: pe.id,
          fromId: pe.fromId,
          toId: pe.toId,
          edgeKind: pe.kind,
        };
      }
    } else if (kind === 'procedural_building') {
      const pb = this.map.proceduralWorld?.buildings.find((x) => x.id === idOrIndex);
      if (pb) {
        this.selection = {
          kind: 'procedural_building',
          id: pb.id,
          archetype: pb.archetype,
          category: pb.category,
          x: pb.x,
          y: pb.y,
          w: pb.w,
          d: pb.d,
          floors: pb.floors,
          rotation: pb.rotation,
          roofStyle: pb.roofStyle,
          wallColor: pb.wallColor,
          roofColor: pb.roofColor,
          accentColor: pb.accentColor,
          label: pb.label,
          bairro: pb.bairro,
          locked: Boolean(pb.locked),
          manual: Boolean(pb.manual),
        };
      }
    } else if (kind === 'procedural_vegetation') {
      const pv = this.map.proceduralWorld?.vegetation.find((x) => x.id === idOrIndex);
      if (pv) {
        this.selection = {
          kind: 'procedural_vegetation',
          id: pv.id,
          vegKind: pv.kind,
          species: pv.species,
          x: pv.x,
          y: pv.y,
          scale: pv.scale,
          rotation: pv.rotation,
          tintColor: pv.tintColor,
          locked: Boolean(pv.locked),
          manual: Boolean(pv.manual),
        };
      }
    } else if (kind === 'procedural_urban') {
      const pu = this.map.proceduralWorld?.urbanObjects.find((x) => x.id === idOrIndex);
      if (pu) {
        this.selection = {
          kind: 'procedural_urban',
          id: pu.id,
          urbanKind: pu.kind,
          x: pu.x,
          y: pu.y,
          rotation: pu.rotation,
          scale: pu.scale,
          variant: pu.variant,
          locked: Boolean(pu.locked),
          manual: Boolean(pu.manual),
        };
      }
    }
  }

  private findNearestRoadNode(x: number, y: number, maxDist: number): RoadNode | null {
    let best: RoadNode | null = null;
    let bestD = maxDist;
    for (const n of this.map.roadNodes) {
      const d = Math.hypot(n.x - x, n.y - y);
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  private findNearestRoadEdge(x: number, y: number, maxDist: number): MapRoadEdge | null {
    let best: MapRoadEdge | null = null;
    let bestD = maxDist;
    for (const e of this.map.roadEdges ?? []) {
      const a = this.map.roadNodes.find((n) => n.id === e.fromNodeId);
      const b = this.map.roadNodes.find((n) => n.id === e.toNodeId);
      if (!a || !b) continue;
      const d = pointToSegmentDist(x, y, a.x, a.y, b.x, b.y);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  private findNearestPedNode(x: number, y: number, maxDist: number): MapPedNode | null {
    let best: MapPedNode | null = null;
    let bestD = maxDist;
    for (const n of this.map.pedNodes ?? []) {
      const d = Math.hypot(n.x - x, n.y - y);
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  private findNearestPedEdge(x: number, y: number, maxDist: number): MapPedEdge | null {
    let best: MapPedEdge | null = null;
    let bestD = maxDist;
    const nodes = this.map.pedNodes ?? [];
    for (const e of this.map.pedEdges ?? []) {
      const a = nodes.find((n) => n.id === e.fromId);
      const b = nodes.find((n) => n.id === e.toId);
      if (!a || !b) continue;
      const d = pointToSegmentDist(x, y, a.x, a.y, b.x, b.y);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  // ===== Chunk Terrain Renderer + Vector Layer Overlays =====

  private updateVisibleChunks(): void {
    const view = this.cameras.main.worldView;
    const rs = this.map.regionSize;
    const minRx = Math.max(0, Math.floor((view.x - 100) / rs));
    const maxRx = Math.min(this.map.regionsCols - 1, Math.floor((view.right + 100) / rs));
    const minRy = Math.max(0, Math.floor((view.y - 100) / rs));
    const maxRy = Math.min(this.map.regionsRows - 1, Math.floor((view.bottom + 100) / rs));

    const terrainVisible = this.isLayerVisible('terrain');

    for (let ry = minRy; ry <= maxRy; ry++) {
      for (let rx = minRx; rx <= maxRx; rx++) {
        const keyId = `${rx}_${ry}`;
        const texKey = `${this.chunkPrefix}_${keyId}`;
        if (this.dirtyChunks.has(keyId) || !this.chunkImages.has(texKey)) {
          this.bakeTerrainChunk(rx, ry, texKey);
          this.dirtyChunks.delete(keyId);
        }
        const img = this.chunkImages.get(texKey);
        if (img) img.setVisible(terrainVisible);
      }
    }
  }

  private bakeTerrainChunk(rx: number, ry: number, texKey: string): void {
    const size = this.map.regionSize;
    if (this.textures.exists(texKey)) {
      this.textures.remove(texKey);
    }
    const tex = this.textures.createCanvas(texKey, size, size);
    if (!tex) return;
    const ctx = tex.getContext();
    const ox = rx * size;
    const oy = ry * size;

    const hasOsm = Boolean(this.map.osmVectorBase);
    if (hasOsm && this.map.osmVectorBase) {
      renderOsmBundleToCanvas(ctx, this.map.osmVectorBase, ox, oy, size, size, {
        drawBackground: true,
        drawMetricGrid: false,
        drawBuildings: true,
        drawLabels: true,
        drawPois: true,
        curbPaddingPx: 6,
        layerVisibility: this.map.osmLayerVisibility,
        roadLod: 'high',
        roadConfig: this.map.proceduralRoadConfig,
        roadOverrides: this.map.roadOverrides,
      });
    } else {
      ctx.fillStyle = '#181c23';
      ctx.fillRect(0, 0, size, size);
    }

    if (this.map.terrainGrid && this.map.gridCols && this.map.gridRows && this.map.tileSize) {
      const ts = this.map.tileSize;
      const cols = this.map.gridCols;
      const rows = this.map.gridRows;
      const minC = Math.max(0, Math.floor(ox / ts));
      const maxC = Math.min(cols - 1, Math.floor((ox + size) / ts));
      const minR = Math.max(0, Math.floor(oy / ts));
      const maxR = Math.min(rows - 1, Math.floor((oy + size) / ts));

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
            ctx.fillStyle = 'rgba(234, 179, 8, 0.35)';
            ctx.fillRect(px + ts * 0.45, py + ts * 0.45, 5, 5);
          } else if (t === 'avenue') {
            ctx.fillStyle = 'rgba(250, 204, 21, 0.55)';
            ctx.fillRect(px + ts * 0.5 - 2, py + 4, 4, ts - 8);
          } else if (t === 'crosswalk') {
            ctx.fillStyle = 'rgba(241,245,249,0.78)';
            for (let s = 5; s < ts - 6; s += 11) {
              ctx.fillRect(px + s, py + 6, 6, ts - 12);
            }
          }
        }
      }
    } else if (!hasOsm && this.map.roadCenters.length > 0) {
      proceduralRoadGenerator.renderProceduralLibertyBayRoads(
        ctx,
        this.map,
        ox,
        oy,
        size,
        this.map.proceduralRoadConfig
      );
    }

    tex.refresh();

    let img = this.chunkImages.get(texKey);
    if (!img) {
      img = this.add.image(ox, oy, texKey).setOrigin(0, 0).setDepth(0);
      this.chunkImages.set(texKey, img);
    } else {
      img.setTexture(texKey);
    }
  }

  private renderEditorOverlays(): void {
    const g = this.overlayGfx;
    g.clear();

    // Hide pooled labels each frame and reassign visible ones
    for (const lbl of this.labelPool) lbl.setVisible(false);
    let labelIdx = 0;
    const drawLabel = (x: number, y: number, txt: string, color = '#f8fafc') => {
      let lbl = this.labelPool[labelIdx];
      if (!lbl) {
        lbl = this.add
          .text(0, 0, '', {
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: '11px',
            color: '#f8fafc',
            backgroundColor: 'rgba(11,14,20,0.65)',
            padding: { x: 3, y: 1 },
          })
          .setOrigin(0.5, 0.5)
          .setDepth(22);
        this.labelPool.push(lbl);
      }
      lbl.setPosition(x, y).setText(txt).setColor(color).setVisible(true);
      labelIdx++;
    };

    const view = this.cameras.main.worldView;
    const cam = this.cameras.main;
    const ts = this.map.tileSize ?? 52;

    // 1. World boundary & Configurable Grid lines
    g.lineStyle(2, 0xf59e0b, 0.55);
    g.strokeRect(0, 0, this.map.width, this.map.height);

    if (this.showGrid && cam.zoom >= 0.25) {
      const step = cam.zoom < 0.45 ? ts * 4 : ts;
      g.lineStyle(1, 0x94a3b8, cam.zoom < 0.45 ? 0.14 : 0.12);
      const startX = Math.max(0, Math.floor(view.x / step) * step);
      const endX = Math.min(this.map.width, view.right);
      const startY = Math.max(0, Math.floor(view.y / step) * step);
      const endY = Math.min(this.map.height, view.bottom);
      g.beginPath();
      for (let x = startX; x <= endX; x += step) {
        g.moveTo(x, startY);
        g.lineTo(x, endY);
      }
      for (let y = startY; y <= endY; y += step) {
        g.moveTo(startX, y);
        g.lineTo(endX, y);
      }
      g.strokePath();
    }

    // 2. Buildings Layer
    if (this.isLayerVisible('buildings')) {
      for (const b of this.map.buildings) {
        if (b.x + b.w < view.x || b.x > view.right || b.y + b.h < view.y || b.y > view.bottom) {
          continue;
        }
        g.fillStyle(b.roofColor, 0.92);
        g.fillRect(b.x, b.y, b.w, b.h);
        g.lineStyle(2, b.accentColor, 0.9);
        g.strokeRect(b.x, b.y, b.w, b.h);
        if (b.solid) {
          g.lineStyle(1, 0xffffff, 0.2);
          g.strokeRect(b.x + 4, b.y + 4, Math.max(4, b.w - 8), Math.max(4, b.h - 8));
        }
        if (b.label && cam.zoom >= 0.4) {
          drawLabel(b.x + b.w * 0.5, b.y + b.h * 0.5, b.label);
        }
      }
    }

    // 3. Objects & Pickups & Markers Layer
    if (this.isLayerVisible('objects')) {
      for (const p of this.map.props ?? []) {
        const col =
          p.kind === 'tree'
            ? 0x22c55e
            : p.kind === 'streetlight'
              ? 0xfacc15
              : p.kind === 'hydrant'
                ? 0xef4444
                : p.kind === 'barrier'
                  ? 0xf97316
                  : 0xb45309;
        g.fillStyle(col, 0.95);
        g.fillCircle(p.x, p.y, p.kind === 'tree' ? 14 : 7);
        g.lineStyle(1.5, 0x0f172a, 0.9);
        g.strokeCircle(p.x, p.y, p.kind === 'tree' ? 14 : 7);
      }

      for (const pump of this.map.gasPumps) {
        g.fillStyle(0xef4444, 0.95);
        g.fillRect(pump.x - 10, pump.y - 10, 20, 20);
        g.lineStyle(2, 0xffffff, 0.9);
        g.strokeRect(pump.x - 10, pump.y - 10, 20, 20);
      }

      for (const pk of this.map.pickups) {
        const col =
          pk.kind === 'health'
            ? 0x22c55e
            : pk.kind === 'armor'
              ? 0x38bdf8
              : pk.kind === 'cash'
                ? 0x10b981
                : 0xf59e0b;
        g.fillStyle(col, 0.95);
        g.fillCircle(pk.x, pk.y, 9);
        g.lineStyle(1.5, 0xffffff, 0.9);
        g.strokeCircle(pk.x, pk.y, 9);
      }

      for (const sp of this.map.parkedSpots) {
        g.save();
        g.fillStyle(0xa855f7, 0.85);
        g.fillRect(sp.x - 18, sp.y - 10, 36, 20);
        g.lineStyle(1.5, 0xffffff, 0.85);
        g.strokeRect(sp.x - 18, sp.y - 10, 36, 20);
        g.restore();
      }

      for (const npc of this.map.npcs ?? []) {
        const npcColor =
          npc.kind === 'police' ? 0x3b82f6 : npc.kind === 'gang' ? 0xef4444 : 0x2dd4bf;
        g.fillStyle(npcColor, 0.95);
        g.fillCircle(npc.x, npc.y, 9);
        g.lineStyle(2, 0xffffff, 0.95);
        g.strokeCircle(npc.x, npc.y, 9);
        const dirX = npc.x + Math.cos(npc.angle) * 14;
        const dirY = npc.y + Math.sin(npc.angle) * 14;
        g.lineStyle(2, 0xfacc15, 0.95);
        g.beginPath();
        g.moveTo(npc.x, npc.y);
        g.lineTo(dirX, dirY);
        g.strokePath();
        if (cam.zoom >= 0.45 && npc.label) {
          drawLabel(npc.x, npc.y - 16, npc.label, '#e2e8f0');
        }
      }

      // Sync placed custom sprite objects
      const activeCustomIds = new Set<string>();
      for (const obj of this.map.customObjects ?? []) {
        activeCustomIds.add(obj.id);
        const texKey = customAssetTextureKey(obj.assetId);
        let sprite = this.customSpritePool.get(obj.id);
        if (!sprite) {
          sprite = this.add
            .image(obj.x, obj.y, this.textures.exists(texKey) ? texKey : '__DEFAULT')
            .setDepth(12);
          this.customSpritePool.set(obj.id, sprite);
        } else if (this.textures.exists(texKey) && sprite.texture.key !== texKey) {
          sprite.setTexture(texKey);
        }
        sprite
          .setPosition(obj.x, obj.y)
          .setDisplaySize(obj.w, obj.h)
          .setRotation(obj.rotation ?? 0)
          .setVisible(this.textures.exists(texKey));

        g.lineStyle(1, obj.solid ? 0xf59e0b : 0x38bdf8, 0.5);
        g.strokeRect(obj.x - obj.w * 0.5, obj.y - obj.h * 0.5, obj.w, obj.h);
        if (cam.zoom >= 0.5 && obj.label) {
          drawLabel(obj.x, obj.y - obj.h * 0.5 - 12, obj.label, '#fde68a');
        }
      }
      for (const [id, sp] of this.customSpritePool.entries()) {
        if (!activeCustomIds.has(id)) {
          sp.destroy();
          this.customSpritePool.delete(id);
        }
      }

      // Key City Spawns (Player Start, Hospital, Police)
      const drawMarker = (x: number, y: number, color: number, text: string) => {
        g.fillStyle(color, 0.9);
        g.fillCircle(x, y, 13);
        g.lineStyle(2, 0xffffff, 1);
        g.strokeCircle(x, y, 13);
        if (cam.zoom >= 0.35) drawLabel(x, y - 20, text, '#fde68a');
      };
      drawMarker(this.map.playerStartPos.x, this.map.playerStartPos.y, 0xf59e0b, 'SPAWN');
      drawMarker(this.map.hospitalPos.x, this.map.hospitalPos.y, 0xef4444, 'HOSPITAL');
      drawMarker(this.map.policeStationPos.x, this.map.policeStationPos.y, 0x3b82f6, 'DELEGACIA');
      if (this.map.fireStationPos) {
        drawMarker(this.map.fireStationPos.x, this.map.fireStationPos.y, 0xf97316, 'BOMBEIROS');
      }
    } else {
      for (const sp of this.customSpritePool.values()) {
        sp.setVisible(false);
      }
    }

    // 4. Collisions Layer
    if (this.isLayerVisible('collisions')) {
      for (const c of this.map.collisions ?? []) {
        g.fillStyle(0xef4444, 0.28);
        g.fillRect(c.x, c.y, c.w, c.h);
        g.lineStyle(2, 0xef4444, 0.95);
        g.strokeRect(c.x, c.y, c.w, c.h);
        g.beginPath();
        g.moveTo(c.x, c.y);
        g.lineTo(c.x + c.w, c.y + c.h);
        g.moveTo(c.x + c.w, c.y);
        g.lineTo(c.x, c.y + c.h);
        g.strokePath();
      }
    }

    // 5. Traffic Navigation Layer (Nodes, Directional Lanes/Edges, Traffic Signals)
    if (this.isLayerVisible('traffic_nav')) {
      const nodeMap = new Map(this.map.roadNodes.map((n) => [n.id, n]));
      for (const e of this.map.roadEdges ?? []) {
        const a = nodeMap.get(e.fromNodeId);
        const b = nodeMap.get(e.toNodeId);
        if (!a || !b) continue;
        const color = e.roadType === 'avenue' ? 0xfacc15 : 0x38bdf8;
        g.lineStyle(e.lanes === 2 ? 4 : 2.5, color, 0.85);
        g.beginPath();
        g.moveTo(a.x, a.y);
        g.lineTo(b.x, b.y);
        g.strokePath();

        // Directional Arrowhead(s)
        const angle = Math.atan2(b.y - a.y, b.x - a.x);
        const drawArrow = (px: number, py: number, ang: number) => {
          g.fillStyle(color, 1);
          g.beginPath();
          g.moveTo(px + Math.cos(ang) * 9, py + Math.sin(ang) * 9);
          g.lineTo(px + Math.cos(ang + 2.5) * 8, py + Math.sin(ang + 2.5) * 8);
          g.lineTo(px + Math.cos(ang - 2.5) * 8, py + Math.sin(ang - 2.5) * 8);
          g.closePath();
          g.fillPath();
        };
        drawArrow((a.x + b.x) * 0.5 + Math.cos(angle) * 14, (a.y + b.y) * 0.5 + Math.sin(angle) * 14, angle);
        if (e.bidirectional) {
          drawArrow((a.x + b.x) * 0.5 - Math.cos(angle) * 14, (a.y + b.y) * 0.5 - Math.sin(angle) * 14, angle + Math.PI);
        }
      }

      for (const n of this.map.roadNodes) {
        const isPending = this.pendingConnectNodeId === n.id && this.activeTool === 'traffic_edge';
        g.fillStyle(isPending ? 0xfacc15 : 0x0ea5e9, 0.95);
        g.fillCircle(n.x, n.y, isPending ? 11 : 8);
        g.lineStyle(2, 0xffffff, 0.95);
        g.strokeCircle(n.x, n.y, isPending ? 11 : 8);
      }

      for (const sig of this.map.trafficSignals ?? []) {
        g.fillStyle(0x0f172a, 0.95);
        g.fillRect(sig.x + 10, sig.y - 16, 10, 22);
        g.lineStyle(1, 0x94a3b8, 0.9);
        g.strokeRect(sig.x + 10, sig.y - 16, 10, 22);
        g.fillStyle(0xef4444, 1);
        g.fillCircle(sig.x + 15, sig.y - 11, 2.5);
        g.fillStyle(0xfacc15, 1);
        g.fillCircle(sig.x + 15, sig.y - 5, 2.5);
        g.fillStyle(0x22c55e, 1);
        g.fillCircle(sig.x + 15, sig.y + 1, 2.5);
      }
    }

    // 6. Pedestrian Navigation Layer
    if (this.isLayerVisible('pedestrian_nav')) {
      const pMap = new Map((this.map.pedNodes ?? []).map((n) => [n.id, n]));
      for (const pe of this.map.pedEdges ?? []) {
        const a = pMap.get(pe.fromId);
        const b = pMap.get(pe.toId);
        if (!a || !b) continue;
        g.lineStyle(pe.kind === 'crosswalk' ? 3 : 2, pe.kind === 'crosswalk' ? 0xf59e0b : 0x2dd4bf, 0.85);
        g.beginPath();
        g.moveTo(a.x, a.y);
        g.lineTo(b.x, b.y);
        g.strokePath();
      }
      for (const pn of this.map.pedNodes ?? []) {
        const isPending = this.pendingConnectNodeId === pn.id && this.activeTool === 'ped_edge';
        g.fillStyle(isPending ? 0xf59e0b : 0x14b8a6, 0.95);
        g.fillCircle(pn.x, pn.y, isPending ? 8 : 5.5);
      }
    }

    // 6.5 Procedural Region & Preview Overlay
    if (this.activeTool === 'pick_procedural_region' || this.proceduralPreview) {
      const rs = this.map.regionSize || 800;
      const rx = this.proceduralActiveRegion.rx;
      const ry = this.proceduralActiveRegion.ry;
      const boxX = rx * rs;
      const boxY = ry * rs;
      const boxW = Math.min(rs, this.map.width - boxX);
      const boxH = Math.min(rs, this.map.height - boxY);
      g.lineStyle(2.5, 0x22d3ee, 0.9);
      g.fillStyle(0x22d3ee, 0.08);
      g.fillRect(boxX, boxY, boxW, boxH);
      g.strokeRect(boxX, boxY, boxW, boxH);
      drawLabel(boxX + 64, boxY + 18, `REGIÃO (${rx}, ${ry})`, '#67e8f9');
    }

    if (this.proceduralPreview) {
      const rb = this.proceduralPreview.regionBounds;
      g.lineStyle(2.5, 0x10b981, 0.95);
      g.fillStyle(0x10b981, 0.07);
      g.fillRect(rb.minX, rb.minY, rb.maxX - rb.minX, rb.maxY - rb.minY);
      g.strokeRect(rb.minX, rb.minY, rb.maxX - rb.minX, rb.maxY - rb.minY);
      for (const pb of this.proceduralPreview.sampleBuildings) {
        if (pb.x + pb.w < view.x || pb.x - pb.w > view.right || pb.y + pb.d < view.y || pb.y - pb.d > view.bottom) {
          continue;
        }
        const cos = Math.cos(pb.rotation);
        const sin = Math.sin(pb.rotation);
        const hw = pb.w * 0.5;
        const hd = pb.d * 0.5;
        const corners = [
          [-hw, -hd],
          [hw, -hd],
          [hw, hd],
          [-hw, hd],
        ].map(([lx, ly]) => [pb.x + lx * cos - ly * sin, pb.y + lx * sin + ly * cos]);
        g.fillStyle(0x10b981, 0.25);
        g.lineStyle(1.5, 0x34d399, 0.9);
        g.beginPath();
        g.moveTo(corners[0][0], corners[0][1]);
        for (let i = 1; i < corners.length; i++) g.lineTo(corners[i][0], corners[i][1]);
        g.closePath();
        g.fillPath();
        g.strokePath();
      }
    }

    // 7. Selection Highlight
    if (this.selection) {
      g.lineStyle(2.5, 0xfacc15, 1);
      const sel = this.selection;
      if (sel.kind === 'osm_road' && this.selectedOsmRoad) {
        g.lineStyle(this.selectedOsmRoad.widthPixels + 6, 0x22d3ee, 0.32);
        for (const poly of this.selectedOsmRoad.polylines) {
          if (poly.points.length < 2) continue;
          g.beginPath();
          g.moveTo(poly.points[0][0], poly.points[0][1]);
          for (let i = 1; i < poly.points.length; i++) {
            g.lineTo(poly.points[i][0], poly.points[i][1]);
          }
          g.strokePath();
        }
        g.lineStyle(2, 0xfacc15, 0.92);
        for (const poly of this.selectedOsmRoad.polylines) {
          if (poly.points.length < 2) continue;
          g.beginPath();
          g.moveTo(poly.points[0][0], poly.points[0][1]);
          for (let i = 1; i < poly.points.length; i++) {
            g.lineTo(poly.points[i][0], poly.points[i][1]);
          }
          g.strokePath();
        }
      } else if (sel.kind === 'procedural_building') {
        const cos = Math.cos(sel.rotation);
        const sin = Math.sin(sel.rotation);
        const hw = sel.w * 0.5 + 3;
        const hd = sel.d * 0.5 + 3;
        const corners = [
          [-hw, -hd],
          [hw, -hd],
          [hw, hd],
          [-hw, hd],
        ].map(([lx, ly]) => [sel.x + lx * cos - ly * sin, sel.y + lx * sin + ly * cos]);
        g.lineStyle(2.5, sel.locked ? 0x34d399 : 0xfacc15, 1);
        g.beginPath();
        g.moveTo(corners[0][0], corners[0][1]);
        for (let i = 1; i < corners.length; i++) g.lineTo(corners[i][0], corners[i][1]);
        g.closePath();
        g.strokePath();
        drawLabel(sel.x, sel.y - hd - 12, `${sel.locked ? '[TRAVADO] ' : ''}${sel.label ?? sel.archetype}`, '#fde68a');
      } else if (sel.kind === 'procedural_vegetation' || sel.kind === 'procedural_urban') {
        g.lineStyle(2.5, sel.locked ? 0x34d399 : 0xfacc15, 1);
        g.strokeCircle(sel.x, sel.y, sel.kind === 'procedural_vegetation' ? 20 : 16);
      } else if (sel.kind === 'building' || sel.kind === 'collision') {
        g.strokeRect(sel.x - 3, sel.y - 3, sel.w + 6, sel.h + 6);
      } else if (sel.kind === 'custom_object') {
        g.strokeRect(sel.x - sel.w * 0.5 - 3, sel.y - sel.h * 0.5 - 3, sel.w + 6, sel.h + 6);
      } else if ('x' in sel && 'y' in sel) {
        g.strokeCircle(sel.x, sel.y, 18);
      }
    }

    // 8. Interactive Tool Previews (Brush / Drag Box / Node Rubber-band / Asset Ghost)
    const ghostItem =
      this.draggingAsset ??
      (this.activeTool === 'place_asset' && this.activeAssetId
        ? findAssetItemById(this.activeAssetId, this.map.customAssets) ?? null
        : null);

    if (ghostItem) {
      const gxRaw = this.dragGhostWorld?.x ?? this.cursorWorldX;
      const gyRaw = this.dragGhostWorld?.y ?? this.cursorWorldY;
      const p = ghostItem.payload;
      let gw = ghostItem.footprintW;
      let gh = ghostItem.footprintH;
      let gx = this.snapValue(gxRaw, 26);
      let gy = this.snapValue(gyRaw, 26);
      let topLeft = false;

      if (p.kind === 'building') {
        gw = p.wTiles * ts;
        gh = p.hTiles * ts;
        gx = this.snapToGrid ? Math.round((gxRaw - gw * 0.5) / ts) * ts : Math.round(gxRaw - gw * 0.5);
        gy = this.snapToGrid ? Math.round((gyRaw - gh * 0.5) / ts) * ts : Math.round(gyRaw - gh * 0.5);
        topLeft = true;
      } else if (p.kind === 'collision_box') {
        gx = this.snapValue(gxRaw - gw * 0.5);
        gy = this.snapValue(gyRaw - gh * 0.5);
        topLeft = true;
      }

      const rx = topLeft ? gx : gx - gw * 0.5;
      const ry = topLeft ? gy : gy - gh * 0.5;
      g.fillStyle(0xfacc15, 0.2);
      g.fillRect(rx, ry, gw, gh);
      g.lineStyle(2, 0xfacc15, 0.95);
      g.strokeRect(rx, ry, gw, gh);
      drawLabel(rx + gw * 0.5, ry - 14, ghostItem.name, '#fde68a');
    } else if (this.activeTool === 'paint_terrain') {
      if (this.dragStartWorld && (this.brushMode === 'rect' || this.brushMode === 'road_auto')) {
        const c0 = Math.round(this.dragStartWorld.x);
        const r0 = Math.round(this.dragStartWorld.y);
        const minC = Math.min(c0, this.cursorCol);
        const maxC = Math.max(c0, this.cursorCol);
        const minR = Math.min(r0, this.cursorRow);
        const maxR = Math.max(r0, this.cursorRow);
        g.lineStyle(2, 0xf59e0b, 0.95);
        g.fillStyle(0xf59e0b, 0.16);
        g.fillRect(minC * ts, minR * ts, (maxC - minC + 1) * ts, (maxR - minR + 1) * ts);
        g.strokeRect(minC * ts, minR * ts, (maxC - minC + 1) * ts, (maxR - minR + 1) * ts);
      } else {
        const half = Math.floor(this.brushSize / 2);
        const x = (this.cursorCol - half) * ts;
        const y = (this.cursorRow - half) * ts;
        const sz = this.brushSize * ts;
        g.lineStyle(2, 0xf59e0b, 0.9);
        g.strokeRect(x, y, sz, sz);
      }
    } else if (
      this.dragStartWorld &&
      (this.activeTool === 'place_building' || this.activeTool === 'place_collision')
    ) {
      const sx = this.dragStartWorld.x;
      const sy = this.dragStartWorld.y;
      const ex = this.snapValue(this.cursorWorldX);
      const ey = this.snapValue(this.cursorWorldY);
      const x = Math.min(sx, ex);
      const y = Math.min(sy, ey);
      const w = Math.max(ts, Math.abs(ex - sx));
      const h = Math.max(ts, Math.abs(ey - sy));
      const col = this.activeTool === 'place_collision' ? 0xef4444 : 0x38bdf8;
      g.fillStyle(col, 0.22);
      g.fillRect(x, y, w, h);
      g.lineStyle(2, col, 1);
      g.strokeRect(x, y, w, h);
    } else if (
      this.pendingConnectNodeId &&
      (this.activeTool === 'traffic_edge' || this.activeTool === 'ped_edge')
    ) {
      const origin =
        this.activeTool === 'traffic_edge'
          ? this.map.roadNodes.find((n) => n.id === this.pendingConnectNodeId)
          : this.map.pedNodes?.find((n) => n.id === this.pendingConnectNodeId);
      if (origin) {
        g.lineStyle(2, 0xfacc15, 0.8);
        g.beginPath();
        g.moveTo(origin.x, origin.y);
        g.lineTo(this.cursorWorldX, this.cursorWorldY);
        g.strokePath();
      }
    }
  }

  private emitSnapshot(): void {
    const ts = this.map.tileSize ?? 52;
    const cols = this.map.gridCols ?? Math.round(this.map.width / ts);
    const rows = this.map.gridRows ?? Math.round(this.map.height / ts);

    const osmLayerCounts: Partial<Record<OsmLayerId, number>> = {};
    if (this.map.osmVectorBase) {
      const base = this.map.osmVectorBase;
      osmLayerCounts.roads = base.roads.roads.length;
      osmLayerCounts.buildings = base.buildings.buildings.length;
      for (const def of OSM_LAYER_DEFINITIONS) {
        if (def.id === 'roads' || def.id === 'buildings') continue;
        const areaCount = base.areas.areas.filter((a) => a.category === def.id).length;
        const poiCount = (base.pois?.pois ?? []).filter((p) => p.category === def.id).length;
        const total = areaCount + poiCount;
        if (total > 0) osmLayerCounts[def.id] = total;
      }
    }

    const pw = this.map.proceduralWorld;
    const lockedCount =
      (pw?.buildings.filter((b) => b.locked).length ?? 0) +
      (pw?.vegetation.filter((v) => v.locked).length ?? 0) +
      (pw?.urbanObjects.filter((u) => u.locked).length ?? 0);

    const payload: EditorSnapshot = {
      mapId: this.map.id ?? 'custom_map',
      mapName: this.map.name ?? 'Nova Cidade',
      gridCols: cols,
      gridRows: rows,
      tileSize: ts,
      worldWidth: this.map.width,
      worldHeight: this.map.height,
      activeTool: this.activeTool,
      activeTerrain: this.activeTerrain,
      brushSize: this.brushSize,
      brushMode: this.brushMode,
      activeBuildingKind: this.activeBuildingKind,
      activeObjectPresetIndex: this.activeObjectPresetIndex,
      activeAssetId: this.activeAssetId,
      edgeBidirectional: this.edgeBidirectional,
      edgeLanes: this.edgeLanes,
      edgeRoadType: this.edgeRoadType,
      pedEdgeKind: this.pedEdgeKind,
      activeLayer: this.activeLayer,
      layers: this.layers.map((l) => ({ ...l })),
      hasOsmBase: Boolean(this.map.osmVectorBase),
      osmLayerVisibility: { ...(this.map.osmLayerVisibility ?? {}) },
      osmLayerCounts,
      proceduralRoadConfig: resolveRoadConfig(this.map.proceduralRoadConfig ?? DEFAULT_ROAD_CONFIG),
      showGrid: this.showGrid,
      snapToGrid: this.snapToGrid,
      zoom: Number(this.cameras.main.zoom.toFixed(2)),
      cursorWorldX: this.cursorWorldX,
      cursorWorldY: this.cursorWorldY,
      cursorCol: this.cursorCol,
      cursorRow: this.cursorRow,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      pendingConnectNodeId: this.pendingConnectNodeId,
      selection: this.selection ? { ...this.selection } : null,
      counts: {
        buildings: this.map.buildings.length,
        props: this.map.props?.length ?? 0,
        collisions: this.map.collisions?.length ?? 0,
        npcs: this.map.npcs?.length ?? 0,
        customObjects: this.map.customObjects?.length ?? 0,
        roadNodes: this.map.roadNodes.length,
        roadEdges: this.map.roadEdges?.length ?? 0,
        signals: this.map.trafficSignals?.length ?? 0,
        pedNodes: this.map.pedNodes?.length ?? 0,
        pedEdges: this.map.pedEdges?.length ?? 0,
      },
      proceduralViewEnabled: this.proceduralViewEnabled,
      proceduralPitchDeg: this.proceduralPitchDeg,
      proceduralYawDeg: this.proceduralYawDeg,
      proceduralActiveRegion: { ...this.proceduralActiveRegion },
      proceduralBairros: this.listBairros(),
      proceduralPreview: this.proceduralPreview
        ? {
            scopeLabel: this.proceduralPreview.scopeLabel,
            buildingsToReplace: this.proceduralPreview.buildingsToReplace,
            buildingsToAdd: this.proceduralPreview.buildingsToAdd,
            buildingsPreserved: this.proceduralPreview.buildingsPreserved,
            vegetationToAdd: this.proceduralPreview.vegetationToAdd,
            urbanObjectsToAdd: this.proceduralPreview.urbanObjectsToAdd,
          }
        : null,
      proceduralPlacePreset: this.proceduralPlacePreset ? { ...this.proceduralPlacePreset } : null,
      proceduralCounts: {
        buildings: pw?.buildings.length ?? 0,
        vegetation: pw?.vegetation.length ?? 0,
        urbanObjects: pw?.urbanObjects.length ?? 0,
        locked: lockedCount,
      },
    };
    eventBus.emit('editor_state_changed', payload);
  }

  private attachInputListeners(): void {
    this.detachInputListeners();
    const canvas = this.game.canvas;

    this.wheelHandler = (e: WheelEvent) => {
      if (!this.isPointerOverCanvas(e.target)) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      this.zoomBy(factor, e.clientX, e.clientY);
    };

    this.contextMenuHandler = (e: MouseEvent) => {
      if (this.isPointerOverCanvas(e.target)) {
        e.preventDefault();
        if (this.pendingConnectNodeId) {
          this.pendingConnectNodeId = null;
          this.emitSnapshot();
        }
      }
    };

    this.keyDownHandler = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      this.keyState.add(e.code);
      if (e.code === 'Space') {
        e.preventDefault();
        this.updateCanvasCursor();
      } else if (e.code === 'KeyH' && !e.ctrlKey && !e.metaKey) {
        this.setTool('pan');
      } else if (e.code === 'KeyV' && !e.ctrlKey && !e.metaKey) {
        this.setTool('select');
      }

      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !e.shiftKey) {
        e.preventDefault();
        this.undo();
      } else if ((e.ctrlKey || e.metaKey) && (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey))) {
        e.preventDefault();
        this.redo();
      } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyD') {
        e.preventDefault();
        this.duplicateSelected();
      } else if (e.code === 'Delete' || e.code === 'Backspace') {
        e.preventDefault();
        this.deleteSelected();
      } else if (e.code === 'Escape') {
        this.pendingConnectNodeId = null;
        this.selection = null;
        this.selectedOsmRoad = null;
        this.emitSnapshot();
      }
    };

    this.keyUpHandler = (e: KeyboardEvent) => {
      this.keyState.delete(e.code);
      if (e.code === 'Space') {
        this.updateCanvasCursor();
      }
    };

    this.dragOverHandler = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      const pt = this.getPointerWorld(e.clientX, e.clientY);
      this.dragGhostWorld = pt;
      this.updateCursorCoords(pt.x, pt.y);
    };

    this.dragLeaveHandler = () => {
      this.dragGhostWorld = null;
    };

    this.dropHandler = (e: DragEvent) => {
      e.preventDefault();
      const pt = this.getPointerWorld(e.clientX, e.clientY);
      const assetId =
        e.dataTransfer?.getData('text/plain') || this.draggingAsset?.id || this.activeAssetId;
      this.draggingAsset = null;
      this.dragGhostWorld = null;
      if (!assetId) return;
      const item = findAssetItemById(assetId, this.map.customAssets);
      if (!item) return;
      const layer = this.layerForAssetItem(item);
      if (this.isLayerLocked(layer)) {
        eventBus.emit('toast_message', {
          text: `Camada "${layer}" está bloqueada.`,
          tone: 'warning',
        });
        return;
      }
      this.activeAssetId = item.id;
      this.activeTool = 'place_asset';
      this.activeLayer = layer;
      this.placeAssetAt(item, pt.x, pt.y);
    };

    canvas.addEventListener('pointerdown', this.pointerDownHandler);
    window.addEventListener('pointermove', this.pointerMoveHandler);
    window.addEventListener('pointerup', this.pointerUpHandler);
    canvas.addEventListener('wheel', this.wheelHandler, { passive: false });
    canvas.addEventListener('contextmenu', this.contextMenuHandler);
    canvas.addEventListener('dragover', this.dragOverHandler);
    canvas.addEventListener('dragleave', this.dragLeaveHandler);
    canvas.addEventListener('drop', this.dropHandler);
    window.addEventListener('keydown', this.keyDownHandler);
    window.addEventListener('keyup', this.keyUpHandler);
  }

  private detachInputListeners(): void {
    const canvas = this.game?.canvas;
    if (canvas) {
      canvas.removeEventListener('pointerdown', this.pointerDownHandler);
      if (this.wheelHandler) canvas.removeEventListener('wheel', this.wheelHandler);
      if (this.contextMenuHandler) canvas.removeEventListener('contextmenu', this.contextMenuHandler);
      if (this.dragOverHandler) canvas.removeEventListener('dragover', this.dragOverHandler);
      if (this.dragLeaveHandler) canvas.removeEventListener('dragleave', this.dragLeaveHandler);
      if (this.dropHandler) canvas.removeEventListener('drop', this.dropHandler);
    }
    window.removeEventListener('pointermove', this.pointerMoveHandler);
    window.removeEventListener('pointerup', this.pointerUpHandler);
    if (this.keyDownHandler) window.removeEventListener('keydown', this.keyDownHandler);
    if (this.keyUpHandler) window.removeEventListener('keyup', this.keyUpHandler);
  }
}
