import Phaser from 'phaser';
import type { EditorToolId, TerrainBrushMode } from '../../editor/EditorTypes';
import { MapEditorScene } from '../../editor/MapEditorScene';
import { CityScene } from '../../games/city/CityScene';
import { Gta1Scene } from '../../games/gta1/Gta1Scene';
import type { ImportedCityBundle, OsmLayerId } from '../../systems/city/CityTypes';
import type { EmergencyHudSnapshot } from '../../systems/emergency/EmergencyTypes';
import type { SpontaneousIncidentKind } from '../../systems/emergency/SpontaneousIncidentSystem';
import type { GpsHudSnapshot } from '../../systems/gps/GpsTypes';
import type { RoadGenerationConfig, RoadProceduralOverride } from '../../systems/roads/RoadConfig';
import { proceduralWorldGenerator } from '../../systems/ProceduralWorldGenerator/ProceduralWorldGenerator';
import type {
  ProceduralBuildingPlacement,
  ProceduralWorldGenerationOptions,
  ProceduralWorldPreview,
} from '../../systems/ProceduralWorldGenerator/ProceduralWorldTypes';
import type { CityMapData, EditorLayerId, TileTerrainType, ZoneKind } from '../../world/districts/DistrictTypes';
import { eventBus } from './EventBus';
import type { AppMode } from './Types';

class GameBridgeService {
  private game: Phaser.Game | null = null;
  private gameScene: Gta1Scene | null = null;
  private editorScene: MapEditorScene | null = null;
  private cityScene: CityScene | null = null;
  private appMode: AppMode = 'GAME';
  private threeCanvas: HTMLCanvasElement | null = null;
  private resizeObserver: ResizeObserver | null = null;

  mount(container: HTMLElement): void {
    if (this.game) return;
    container.style.position = 'relative';

    const gameScene = new Gta1Scene();
    const editorScene = new MapEditorScene();
    const cityScene = new CityScene();
    this.gameScene = gameScene;
    this.editorScene = editorScene;
    this.cityScene = cityScene;

    this.game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: container,
      width: container.clientWidth || window.innerWidth,
      height: container.clientHeight || window.innerHeight,
      backgroundColor: '#11151d',
      scale: {
        mode: Phaser.Scale.RESIZE,
        autoCenter: Phaser.Scale.CENTER_BOTH,
      },
      render: {
        antialias: true,
        pixelArt: false,
      },
      scene: [gameScene, editorScene, cityScene],
    });

    // Mount synchronized 2.5D Three.js WebGL overlay canvas
    const threeCanvas = document.createElement('canvas');
    threeCanvas.style.position = 'absolute';
    threeCanvas.style.inset = '0';
    threeCanvas.style.width = '100%';
    threeCanvas.style.height = '100%';
    threeCanvas.style.pointerEvents = 'none';
    threeCanvas.style.zIndex = '2';
    container.appendChild(threeCanvas);
    this.threeCanvas = threeCanvas;

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    proceduralWorldGenerator.mountViewport(threeCanvas, w, h);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const cw = Math.max(1, Math.round(entry.contentRect.width));
          const ch = Math.max(1, Math.round(entry.contentRect.height));
          proceduralWorldGenerator.resizeViewport(cw, ch);
        }
      });
      this.resizeObserver.observe(container);
    }
  }

  destroy(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    proceduralWorldGenerator.disposeSharedResources();
    if (this.threeCanvas) {
      this.threeCanvas.remove();
      this.threeCanvas = null;
    }
    if (this.game) {
      this.game.destroy(true);
      this.game = null;
      this.gameScene = null;
      this.editorScene = null;
      this.cityScene = null;
    }
  }

  setProceduralViewportVisible(visible: boolean): void {
    if (this.threeCanvas) {
      this.threeCanvas.style.display = visible ? 'block' : 'none';
    }
  }

  getAppMode(): AppMode {
    return this.appMode;
  }

  // ===== Mode Switching (GAME <-> EDITOR <-> PLAYTEST) =====

  openEditor(initialMap?: CityMapData): void {
    if (!this.game || !this.gameScene || !this.editorScene) return;
    this.gameScene.onSleep();
    this.game.scene.sleep('Gta1Scene');

    if (!this.game.scene.isActive('MapEditorScene') && !this.game.scene.isSleeping('MapEditorScene')) {
      this.game.scene.start('MapEditorScene');
    } else {
      this.game.scene.wake('MapEditorScene');
      this.editorScene.onWake();
    }

    if (initialMap) {
      // Wait 1 tick if create() just queued
      setTimeout(() => this.editorScene?.loadMap(initialMap), 20);
    }

    this.appMode = 'EDITOR';
    eventBus.emit('app_mode_changed', 'EDITOR');
    eventBus.emit('game_state_changed', 'EDITOR');
  }

  closeEditorToTitle(): void {
    if (!this.game || !this.gameScene || !this.editorScene) return;
    this.editorScene.onSleep();
    this.game.scene.sleep('MapEditorScene');
    this.game.scene.wake('Gta1Scene');
    this.gameScene.onWake();
    this.gameScene.returnToTitle();

    this.appMode = 'GAME';
    eventBus.emit('app_mode_changed', 'GAME');
  }

  testEditorMapInGameplay(): void {
    if (!this.game || !this.gameScene || !this.editorScene) return;
    const mapSnapshot = this.editorScene.getMapData();

    this.editorScene.onSleep();
    this.game.scene.sleep('MapEditorScene');
    this.game.scene.wake('Gta1Scene');
    this.gameScene.onWake();
    this.gameScene.loadWorldAndPlaytest(mapSnapshot);

    this.appMode = 'PLAYTEST';
    eventBus.emit('app_mode_changed', 'PLAYTEST');
  }

  returnToEditorFromPlaytest(): void {
    if (!this.game || !this.gameScene || !this.editorScene) return;
    this.gameScene.returnToTitle();
    this.gameScene.onSleep();
    this.game.scene.sleep('Gta1Scene');
    this.game.scene.wake('MapEditorScene');
    this.editorScene.onWake();

    this.appMode = 'EDITOR';
    eventBus.emit('app_mode_changed', 'EDITOR');
    eventBus.emit('game_state_changed', 'EDITOR');
  }

  // ===== City GeoJSON Viewer (CityScene) =====

  openCityViewer(basePath = '/maps/frederico'): void {
    if (!this.game || !this.gameScene || !this.cityScene) return;
    this.gameScene.onSleep();
    this.game.scene.sleep('Gta1Scene');
    if (this.game.scene.isActive('MapEditorScene')) {
      this.editorScene?.onSleep();
      this.game.scene.sleep('MapEditorScene');
    }

    if (!this.game.scene.isActive('CityScene') && !this.game.scene.isSleeping('CityScene')) {
      this.game.scene.start('CityScene');
    } else {
      this.game.scene.wake('CityScene');
      this.cityScene.onWake();
    }

    this.setProceduralViewportVisible(false);
    this.appMode = 'CITY_VIEWER';
    eventBus.emit('app_mode_changed', 'CITY_VIEWER');
    eventBus.emit('game_state_changed', 'CITY_VIEWER');

    setTimeout(() => {
      void this.cityScene?.loadFromPublicFolder(basePath);
    }, 30);
  }

  closeCityViewerToTitle(): void {
    if (!this.game || !this.gameScene || !this.cityScene) return;
    this.cityScene.onSleep();
    this.game.scene.sleep('CityScene');
    this.game.scene.wake('Gta1Scene');
    this.gameScene.onWake();
    this.gameScene.returnToTitle();

    this.setProceduralViewportVisible(true);
    this.appMode = 'GAME';
    eventBus.emit('app_mode_changed', 'GAME');
  }

  cityViewerLoadBundle(bundle: ImportedCityBundle): void {
    this.cityScene?.renderBundle(bundle);
  }

  cityViewerReloadPublic(basePath = '/maps/frederico'): void {
    void this.cityScene?.loadFromPublicFolder(basePath);
  }

  cityViewerGetBundle(): ImportedCityBundle | null {
    return this.cityScene?.getCurrentBundle() ?? null;
  }

  openEditorFromCityViewer(map: CityMapData): void {
    if (!this.game || !this.cityScene || !this.editorScene) return;
    this.cityScene.onSleep();
    this.game.scene.sleep('CityScene');

    if (!this.game.scene.isActive('MapEditorScene') && !this.game.scene.isSleeping('MapEditorScene')) {
      this.game.scene.start('MapEditorScene');
    } else {
      this.game.scene.wake('MapEditorScene');
      this.editorScene.onWake();
    }

    setTimeout(() => this.editorScene?.loadMap(map), 20);

    this.appMode = 'EDITOR';
    eventBus.emit('app_mode_changed', 'EDITOR');
    eventBus.emit('game_state_changed', 'EDITOR');
  }

  playMapFromExternalScene(map: CityMapData): void {
    if (!this.game || !this.gameScene) return;
    if (this.game.scene.isActive('CityScene') || this.game.scene.isSleeping('CityScene')) {
      this.cityScene?.onSleep();
      this.game.scene.sleep('CityScene');
    }
    if (this.game.scene.isActive('MapEditorScene') || this.game.scene.isSleeping('MapEditorScene')) {
      this.editorScene?.onSleep();
      this.game.scene.sleep('MapEditorScene');
    }

    this.game.scene.wake('Gta1Scene');
    this.gameScene.onWake();

    this.appMode = 'GAME';
    eventBus.emit('app_mode_changed', 'GAME');
    this.gameScene.startNewGame(map);
  }

  cityViewerZoomBy(factor: number): void {
    this.cityScene?.zoomBy(factor);
  }

  cityViewerResetZoom(): void {
    this.cityScene?.resetZoom();
  }

  cityViewerFitMap(): void {
    this.cityScene?.fitMapInView();
  }

  cityViewerSetLayerVisible(layerId: OsmLayerId, visible: boolean): void {
    this.cityScene?.setLayerVisibility(layerId, visible);
  }

  cityViewerSetAllPoiLayersVisible(visible: boolean): void {
    this.cityScene?.setAllPoiLayersVisible(visible);
  }

  // ===== Gameplay Commands =====

  startNewGame(customMap?: CityMapData): void {
    this.appMode = 'GAME';
    eventBus.emit('app_mode_changed', 'GAME');
    this.gameScene?.startNewGame(customMap);
  }

  continueSavedGame(customMap?: CityMapData): void {
    this.appMode = 'GAME';
    eventBus.emit('app_mode_changed', 'GAME');
    this.gameScene?.continueSavedGame(customMap);
  }

  resumeGame(): void {
    this.gameScene?.resumeGame();
  }

  pauseGame(): void {
    this.gameScene?.pauseGame();
  }

  saveGame(): void {
    this.gameScene?.saveCurrentProgress();
  }

  returnToTitle(): void {
    if (this.appMode === 'PLAYTEST') {
      this.returnToEditorFromPlaytest();
      return;
    }
    this.gameScene?.returnToTitle();
  }

  startMission(id: string): void {
    this.gameScene?.startMissionFromMenu(id);
  }

  abortMission(): void {
    this.gameScene?.abortActiveMission();
  }

  recoverFromGameOver(): void {
    this.gameScene?.recoverFromGameOver();
  }

  continueAfterMissionModal(): void {
    this.gameScene?.continueAfterMissionModal();
  }

  // ===== GPS & World Map Commands =====

  getActivePlayMap(): CityMapData | null {
    return this.gameScene?.getMapData() ?? null;
  }

  openWorldMap(): void {
    this.gameScene?.openWorldMap();
  }

  closeWorldMap(): void {
    this.gameScene?.closeWorldMap();
  }

  toggleWorldMap(): void {
    this.gameScene?.toggleWorldMap();
  }

  setGpsWaypoint(worldX: number, worldY: number, label?: string | null): GpsHudSnapshot | null {
    return this.gameScene?.setGpsWaypoint(worldX, worldY, label) ?? null;
  }

  clearGpsWaypoint(): GpsHudSnapshot | null {
    return this.gameScene?.clearGpsWaypoint() ?? null;
  }

  lookupStreetAt(worldX: number, worldY: number): { streetName: string | null; distPx: number } {
    return this.gameScene?.lookupStreetAt(worldX, worldY) ?? { streetName: null, distPx: 9999 };
  }

  // ===== Editor Commands =====

  editorGetMap(): CityMapData | null {
    return this.editorScene?.getMapData() ?? null;
  }

  editorLoadMap(map: CityMapData): void {
    this.editorScene?.loadMap(map);
  }

  editorCreateNewMap(cols: number, rows: number, name: string): void {
    this.editorScene?.createNewMap(cols, rows, name);
  }

  editorResizeGrid(cols: number, rows: number): void {
    this.editorScene?.resizeGrid(cols, rows);
  }

  editorSetMapName(name: string): void {
    this.editorScene?.setMapName(name);
  }

  editorSetTool(tool: EditorToolId): void {
    this.editorScene?.setTool(tool);
  }

  editorSetTerrain(t: TileTerrainType): void {
    this.editorScene?.setTerrain(t);
  }

  editorSetBrushSize(s: 1 | 2 | 3): void {
    this.editorScene?.setBrushSize(s);
  }

  editorSetBrushMode(m: TerrainBrushMode): void {
    this.editorScene?.setBrushMode(m);
  }

  editorSetBuildingKind(k: ZoneKind): void {
    this.editorScene?.setBuildingKind(k);
  }

  editorSetObjectPreset(idx: number): void {
    this.editorScene?.setObjectPreset(idx);
  }

  editorSetEdgeConfig(cfg: Partial<{ bidirectional: boolean; lanes: 1 | 2; roadType: 'street' | 'avenue' }>): void {
    this.editorScene?.setEdgeConfig(cfg);
  }

  editorSetPedEdgeKind(kind: 'sidewalk' | 'crosswalk'): void {
    this.editorScene?.setPedEdgeKind(kind);
  }

  editorSetActiveLayer(id: EditorLayerId): void {
    this.editorScene?.setActiveLayer(id);
  }

  editorToggleLayerVisible(id: EditorLayerId): void {
    this.editorScene?.toggleLayerVisible(id);
  }

  editorToggleLayerLocked(id: EditorLayerId): void {
    this.editorScene?.toggleLayerLocked(id);
  }

  editorUpdateSelected(patch: Record<string, unknown>): void {
    this.editorScene?.updateSelectedProperty(patch);
  }

  editorDuplicateSelected(): void {
    this.editorScene?.duplicateSelected();
  }

  editorDeleteSelected(): void {
    this.editorScene?.deleteSelected();
  }

  editorUndo(): void {
    this.editorScene?.undo();
  }

  editorRedo(): void {
    this.editorScene?.redo();
  }

  editorZoomBy(factor: number): void {
    this.editorScene?.zoomBy(factor);
  }

  editorResetZoom(): void {
    this.editorScene?.resetZoom();
  }

  editorFitMap(): void {
    this.editorScene?.fitMapInView();
  }

  editorToggleGrid(): void {
    this.editorScene?.toggleGrid();
  }

  editorToggleSnap(): void {
    this.editorScene?.toggleSnap();
  }

  editorRunAutoNavigation(): void {
    this.editorScene?.runAutoNavigation();
  }

  editorSetActiveAsset(assetId: string): void {
    this.editorScene?.setActiveAsset(assetId);
  }

  editorBeginAssetDrag(assetId: string): void {
    this.editorScene?.beginAssetDrag(assetId);
  }

  editorEndAssetDrag(): void {
    this.editorScene?.endAssetDrag();
  }

  editorRefreshCustomAssets(): void {
    this.editorScene?.refreshCustomAssets();
  }

  editorSetOsmLayerVisible(layerId: OsmLayerId, visible: boolean): void {
    this.editorScene?.setOsmLayerVisible(layerId, visible);
  }

  editorUpdateRoadConfig(patch: Partial<RoadGenerationConfig>): void {
    this.editorScene?.updateProceduralRoadConfig(patch);
  }

  editorRegenerateAllRoads(): void {
    this.editorScene?.regenerateAllRoadTextures();
  }

  editorUpdateSelectedOsmRoad(patch: Partial<RoadProceduralOverride> | { resetOverride: true }): void {
    this.editorScene?.updateSelectedOsmRoad(patch);
  }

  editorRegenerateSelectedOsmRoad(): void {
    this.editorScene?.regenerateSelectedOsmRoadTexture();
  }

  // ===== Procedural World Generator Editor Bridge =====

  editorPreviewProceduralWorld(
    opts: Partial<ProceduralWorldGenerationOptions>
  ): ProceduralWorldPreview | null {
    return this.editorScene?.previewProceduralWorld(opts) ?? null;
  }

  editorCommitProceduralPreview(): void {
    this.editorScene?.commitProceduralPreview();
  }

  editorCancelProceduralPreview(): void {
    this.editorScene?.cancelProceduralPreview();
  }

  editorGenerateProceduralWorld(opts: Partial<ProceduralWorldGenerationOptions>): void {
    this.editorScene?.generateProceduralWorld(opts);
  }

  editorUpdateProceduralBuilding(
    id: string,
    patch: Partial<ProceduralBuildingPlacement>
  ): void {
    this.editorScene?.updateProceduralBuilding(id, patch);
  }

  editorToggleProceduralLock(id: string): void {
    this.editorScene?.toggleProceduralPlacementLock(id);
  }

  editorDeleteProceduralPlacement(id: string): void {
    this.editorScene?.deleteProceduralPlacement(id);
  }

  editorSetProceduralView(enabled: boolean, pitchDeg?: number, yawDeg?: number): void {
    this.editorScene?.setProceduralViewSettings(enabled, pitchDeg, yawDeg);
    this.setProceduralViewportVisible(enabled);
  }

  editorSetProceduralPlacePreset(preset: {
    category: 'building' | 'vegetation' | 'urban';
    kindId: string;
    label: string;
  } | null): void {
    this.editorScene?.setProceduralPlacePreset(preset);
  }

  editorListBairros(): string[] {
    return this.editorScene?.listBairros() ?? [];
  }

  // ===== Emergency Dispatch Bridge =====

  getEmergencySnapshot(): EmergencyHudSnapshot | undefined {
    return this.gameScene?.getEmergencySnapshot();
  }

  triggerSpontaneousEmergency(kind: SpontaneousIncidentKind): boolean {
    return this.gameScene?.triggerSpontaneousEmergency(kind) ?? false;
  }

  setSpontaneousEmergenciesEnabled(enabled: boolean): void {
    this.gameScene?.setSpontaneousEmergenciesEnabled(enabled);
  }

  skipEmergencyHospitalWait(): void {
    this.gameScene?.skipEmergencyHospitalWait();
  }
}

export const gameBridge = new GameBridgeService();
