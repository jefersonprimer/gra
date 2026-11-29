import Phaser from 'phaser';
import { audioSynth } from '../../engine/audio/AudioSynth';
import { CameraController } from '../../engine/camera/CameraController';
import { EngineLoop } from '../../engine/core/EngineLoop';
import { eventBus } from '../../engine/core/EventBus';
import type {
  GameState,
  MinimapEntityDot,
  PlayerStats,
  SaveData,
} from '../../engine/core/Types';
import { InputManager } from '../../engine/input/InputManager';
import { resolveCircleVsRects } from '../../engine/physics/CollisionResolver';
import { saveManager } from '../../engine/save/SaveManager';
import { PlayerEntity } from '../../entities/player/PlayerEntity';
import type { VehicleEntity } from '../../entities/vehicle/VehicleEntity';
import { MissionSystem, type MissionRuntimeContext } from '../../systems/missions/MissionSystem';
import { GPSManager } from '../../systems/gps/GPSManager';
import type { GpsHudSnapshot } from '../../systems/gps/GpsTypes';
import { RouteRenderer } from '../../systems/gps/RouteRenderer';
import { PedestrianSystem } from '../../systems/pedestrians/PedestrianSystem';
import type { CrimeType } from '../../systems/police/CrimeTypes';
import { PoliceSystem, type PoliceBustedInfo } from '../../systems/police/PoliceSystem';
import { RoadGraph } from '../../systems/traffic/RoadGraph';
import { TrafficLightSystem } from '../../systems/traffic/TrafficLightSystem';
import { TrafficSystem } from '../../systems/traffic/TrafficSystem';
import { EmergencyDispatchSystem } from '../../systems/emergency/EmergencyDispatchSystem';
import { isPoliceVehicleId } from '../../systems/vehicles/VehicleCatalog';
import { WEAPON_DEFS, WeaponSystem } from '../../systems/weapons/WeaponSystem';
import { createStarterCityMap } from '../../editor/MapTemplates';
import { BUILTIN_FREDERICO_MAP_ID, loadFredericoPlayableMap } from '../../systems/city/OsmToPlayableMap';
import type { CityMapData, GasStationPump, PickupSpawn } from '../../world/districts/DistrictTypes';
import { getDistrictAt } from '../../world/maps/CityGenerator';
import { RegionManager } from '../../world/RegionManager';
import {
  buildGameTextures,
  customAssetTextureKey,
  registerCustomMapTextures,
} from '../../world/TextureAtlasBuilder';
import { proceduralCollisionManager } from '../../systems/ProceduralWorldGenerator/ProceduralCollisionManager';
import { proceduralWorldGenerator } from '../../systems/ProceduralWorldGenerator/ProceduralWorldGenerator';
import { worldEnvironment } from '../../systems/WorldEnvironment/WorldEnvironmentManager';

export class Gta1Scene extends Phaser.Scene {
  private gameState: GameState = 'LOADING';
  private loop = new EngineLoop();
  private inputMgr = new InputManager();
  private map!: CityMapData;
  private regionMgr!: RegionManager;
  private cameraCtrl!: CameraController;

  private player!: PlayerEntity;
  private weaponSys!: WeaponSystem;
  private roadGraph!: RoadGraph;
  private trafficLights!: TrafficLightSystem;
  private pedSys!: PedestrianSystem;
  private trafficSys!: TrafficSystem;
  private policeSys!: PoliceSystem;
  private emergencySys!: EmergencyDispatchSystem;
  private missionSys!: MissionSystem;
  private gpsMgr!: GPSManager;
  private routeRenderer!: RouteRenderer;

  private pumpSprites = new Map<string, Phaser.GameObjects.Image>();
  private pickupSprites = new Map<string, Phaser.GameObjects.Image>();
  private customObjectSprites: Phaser.GameObjects.Image[] = [];
  private dynamicCashDrops: Array<{ x: number; y: number; amount: number; sprite: Phaser.GameObjects.Image }> = [];

  private stats: PlayerStats = {
    vehiclesStolen: 0,
    missionsCompleted: 0,
    crimesCommitted: 0,
    policeEvaded: 0,
    totalEarned: 500,
  };

  private currentDistrictId = 'residential';
  private currentDistrictKey = 'residential';
  private hudEmitAccum = 0;
  private activeRegionsCount = 0;
  private isPlaytest = false;
  private worldMapOpen = false;
  private lastGameOverCause: 'wasted' | 'busted' = 'wasted';
  private cachedMapRoadLines: Array<Array<[number, number]>> | undefined = undefined;

  constructor() {
    super({ key: 'Gta1Scene' });
  }

  create(): void {
    eventBus.emit('loading_progress', {
      progress: 15,
      label: 'Sintetizando sprites de veículos e personagens...',
    });
    buildGameTextures(this);
    this.inputMgr.attach();
    void this.bootstrapInitialCity();
  }

  private async bootstrapInitialCity(): Promise<void> {
    eventBus.emit('loading_progress', {
      progress: 40,
      label: 'Carregando mapa real de Frederico Westphalen...',
    });
    let initialMap: CityMapData;
    try {
      initialMap = await loadFredericoPlayableMap();
    } catch {
      initialMap = createStarterCityMap('Frederico Westphalen');
    }

    eventBus.emit('loading_progress', {
      progress: 75,
      label: 'Inicializando regiões, trânsito e polícia...',
    });
    this.map = initialMap;
    this.player = new PlayerEntity(this, this.map.playerStartPos.x, this.map.playerStartPos.y);
    this.player.sprite.setVisible(false);

    this.initSystemsForMap(this.map, false);

    // Pre-stream initial center regions for live Title Screen pan
    this.activeRegionsCount = this.regionMgr.updateAround(
      this.map.playerStartPos.x,
      this.map.playerStartPos.y
    );

    eventBus.emit('loading_progress', { progress: 100, label: 'Pronto!' });
    this.setGameState('TITLE_MENU');
  }

  shutdown(): void {
    this.inputMgr.detach();
    this.routeRenderer?.destroy();
    worldEnvironment.detachScene();
  }

  onWake(): void {
    this.inputMgr.clearAll();
    this.inputMgr.attach();
    proceduralWorldGenerator.setAtmosphereEnabled(true);
    if (this.map) {
      proceduralWorldGenerator.syncMapToViewport(this.map);
      worldEnvironment.attachScene(this, this.map);
    }
  }

  onSleep(): void {
    this.setWorldMapOpen(false);
    this.inputMgr.clearAll();
    this.inputMgr.detach();
    worldEnvironment.detachScene();
  }

  private initSystemsForMap(mapData: CityMapData, playtest: boolean): void {
    worldEnvironment.detachScene();
    this.weaponSys?.clearAll();
    this.pedSys?.clearAll();
    this.trafficSys?.clearAll();
    this.policeSys?.clearAll();
    this.emergencySys?.clearAll();
    this.missionSys?.clearAll();
    this.trafficLights?.destroyAll();
    this.routeRenderer?.destroy();
    this.regionMgr?.destroy();

    this.pumpSprites.forEach((sp) => sp.destroy());
    this.pumpSprites.clear();
    this.pickupSprites.forEach((sp) => sp.destroy());
    this.pickupSprites.clear();
    for (const sp of this.customObjectSprites) sp.destroy();
    this.customObjectSprites = [];
    for (const drop of this.dynamicCashDrops) drop.sprite.destroy();
    this.dynamicCashDrops = [];

    this.map = mapData;
    this.isPlaytest = playtest;
    registerCustomMapTextures(this, this.map.customAssets);
    proceduralWorldGenerator.setAtmosphereEnabled(true);
    proceduralWorldGenerator.syncMapToViewport(this.map);
    worldEnvironment.attachScene(this, this.map);

    this.regionMgr = new RegionManager(this, this.map);
    this.cameraCtrl = new CameraController(this.cameras.main, this.map.width, this.map.height);
    this.weaponSys = new WeaponSystem(this);
    this.roadGraph = new RoadGraph(this.map);
    this.trafficLights = new TrafficLightSystem(this, this.map);
    this.pedSys = new PedestrianSystem(this, this.map, this.regionMgr, this.trafficLights);
    this.trafficSys = new TrafficSystem(
      this,
      this.map,
      this.regionMgr,
      this.roadGraph,
      this.trafficLights
    );
    this.policeSys = new PoliceSystem(
      this,
      this.map,
      this.roadGraph,
      this.trafficLights,
      this.regionMgr,
      (x, y) => this.lookupStreetAt(x, y).streetName
    );
    this.emergencySys = new EmergencyDispatchSystem(
      this,
      this.map,
      this.roadGraph,
      this.trafficLights
    );

    this.missionSys = new MissionSystem(this, []);

    this.routeRenderer = new RouteRenderer(this);
    this.gpsMgr = new GPSManager(this.map, (wp) => {
      audioSynth.playPickup();
      const targetName = wp.label ?? wp.streetName;
      eventBus.emit('toast_message', {
        text: targetName ? `Destino alcançado: ${targetName}` : 'Destino do GPS alcançado!',
        tone: 'success',
      });
    });
    this.setWorldMapOpen(false);

    if (this.map.osmVectorBase) {
      this.cachedMapRoadLines = this.map.osmVectorBase.roads.roads
        .filter((r) => r.category === 'highway' || r.category === 'arterial' || r.category === 'local')
        .flatMap((r) => r.lines);
    } else if (
      this.map.roadCenters.length === 0 &&
      this.map.roadEdges &&
      this.map.roadEdges.length > 0
    ) {
      const nodeMap = new Map(this.map.roadNodes.map((n) => [n.id, n]));
      this.cachedMapRoadLines = [];
      for (const e of this.map.roadEdges) {
        const a = nodeMap.get(e.fromNodeId);
        const b = nodeMap.get(e.toNodeId);
        if (a && b) {
          this.cachedMapRoadLines.push([
            [a.x, a.y],
            [b.x, b.y],
          ]);
        }
      }
    } else {
      this.cachedMapRoadLines = undefined;
    }

    this.buildWorldProps();
  }

  // ===== External Commands invoked via GameBridge =====

  loadWorldAndPlaytest(mapData: CityMapData): void {
    audioSynth.unlock();
    worldEnvironment.unlockAudio();
    this.initSystemsForMap(mapData, true);
    const fresh = saveManager.createDefault(
      this.map.playerStartPos.x,
      this.map.playerStartPos.y,
      'residential'
    );
    this.applySaveData(fresh);
    this.resetWorldEntities(this.map.playerStartPos.x, this.map.playerStartPos.y);
    this.cameras.main.centerOn(this.map.playerStartPos.x, this.map.playerStartPos.y);
    this.setGameState('PLAYING');
    eventBus.emit('toast_message', {
      text: `Testando mapa "${this.map.name ?? 'Customizado'}" no gameplay!`,
      tone: 'info',
    });
  }

  startNewGame(customMap?: CityMapData): void {
    if (!this.player) return;
    audioSynth.unlock();
    worldEnvironment.unlockAudio();
    const targetMap =
      customMap ??
      (this.map?.id === BUILTIN_FREDERICO_MAP_ID
        ? this.map
        : createStarterCityMap('Frederico Westphalen'));
    this.initSystemsForMap(targetMap, false);
    const fresh = saveManager.createDefault(
      this.map.playerStartPos.x,
      this.map.playerStartPos.y,
      'residential'
    );
    this.applySaveData(fresh);
    this.resetWorldEntities(fresh.lastPosition.x, fresh.lastPosition.y);
    this.cameras.main.centerOn(this.map.playerStartPos.x, this.map.playerStartPos.y);
    this.setGameState('PLAYING');
    eventBus.emit('toast_message', {
      text: `Bem-vindo a ${this.map.name ?? 'Frederico Westphalen'}!`,
      tone: 'info',
    });
  }

  continueSavedGame(customMap?: CityMapData): void {
    if (!this.player) return;
    audioSynth.unlock();
    worldEnvironment.unlockAudio();
    if (customMap && this.map?.id !== customMap.id) {
      this.initSystemsForMap(customMap, false);
    }
    const loaded = saveManager.load();
    if (!loaded) {
      this.startNewGame(customMap);
      return;
    }
    this.applySaveData(loaded);
    const safeX =
      loaded.lastPosition.x >= 40 && loaded.lastPosition.x <= this.map.width - 40
        ? loaded.lastPosition.x
        : this.map.playerStartPos.x;
    const safeY =
      loaded.lastPosition.y >= 40 && loaded.lastPosition.y <= this.map.height - 40
        ? loaded.lastPosition.y
        : this.map.playerStartPos.y;
    this.resetWorldEntities(safeX, safeY);
    this.setGameState('PLAYING');
    eventBus.emit('toast_message', {
      text: `Progresso carregado — $${loaded.money.toLocaleString('pt-BR')}`,
      tone: 'success',
    });
  }

  resumeGame(): void {
    if (this.gameState === 'PAUSED') {
      this.inputMgr.clearAll();
      this.setGameState('PLAYING');
    }
  }

  pauseGame(): void {
    if (this.gameState === 'PLAYING') {
      this.setWorldMapOpen(false);
      this.inputMgr.clearAll();
      this.setGameState('PAUSED');
    }
  }

  returnToTitle(): void {
    this.setWorldMapOpen(false);
    this.inputMgr.clearAll();
    this.isPlaytest = false;
    this.gpsMgr?.clearDestination();
    this.routeRenderer?.sync(-1, this.gpsMgr.getSnapshot());
    this.missionSys.abortMission();
    this.policeSys.clearWanted();
    this.player.currentVehicle = null;
    this.player.sprite.setVisible(false);
    this.setGameState('TITLE_MENU');
  }

  saveCurrentProgress(): void {
    const data: SaveData = {
      version: 1,
      money: Math.round(this.player.money),
      health: Math.round(this.player.health),
      armor: Math.round(this.player.armor),
      completedMissions: this.missionSys.getCompletedIds(),
      weapons: this.player.weapons.map((w) => ({ ...w })),
      activeWeapon: this.player.activeWeapon.id,
      lastDistrictId: this.currentDistrictId,
      lastPosition: { x: Math.round(this.player.x), y: Math.round(this.player.y) },
      stats: { ...this.stats },
      savedAt: new Date().toISOString(),
    };
    saveManager.save(data);
    eventBus.emit('toast_message', { text: 'Jogo salvo com sucesso!', tone: 'success' });
  }

  startMissionFromMenu(missionId: string): void {
    if (this.missionSys.isActive()) {
      this.missionSys.abortMission();
    }
    const ok = this.missionSys.startMissionById(missionId, this.buildMissionContext());
    if (ok) {
      this.setGameState('PLAYING');
    }
  }

  abortActiveMission(): void {
    if (this.missionSys.isActive()) {
      this.missionSys.abortMission();
      eventBus.emit('toast_message', { text: 'Missão cancelada.', tone: 'warning' });
    }
  }

  recoverFromGameOver(): void {
    this.player.health = this.player.maxHealth;
    this.player.armor = 0;
    this.player.currentVehicle = null;
    const anchor =
      this.lastGameOverCause === 'busted' ? this.map.policeStationPos : this.map.hospitalPos;
    this.player.x = anchor.x;
    this.player.y = Math.min(this.map.height - 32, anchor.y + 72);
    this.player.vx = 0;
    this.player.vy = 0;
    this.player.sprite.setPosition(this.player.x, this.player.y).setVisible(true).clearTint();
    this.policeSys.clearWanted();
    this.missionSys.abortMission();
    this.setGameState('PLAYING');
    this.emitHudSnapshot();
  }

  continueAfterMissionModal(): void {
    if (this.gameState === 'MISSION_RESULT') {
      this.inputMgr.clearAll();
      this.setGameState('PLAYING');
    }
  }

  // ===== GPS & World Map Commands =====

  getMapData(): CityMapData {
    return this.map;
  }

  isWorldMapOpen(): boolean {
    return this.worldMapOpen;
  }

  openWorldMap(): void {
    if (this.gameState === 'PAUSED') {
      this.setGameState('PLAYING');
    }
    if (this.gameState !== 'PLAYING') return;
    this.setWorldMapOpen(true);
    this.emitHudSnapshot();
  }

  closeWorldMap(): void {
    if (!this.worldMapOpen) return;
    this.setWorldMapOpen(false);
    this.emitHudSnapshot();
  }

  toggleWorldMap(): void {
    if (this.worldMapOpen) {
      this.closeWorldMap();
    } else {
      this.openWorldMap();
    }
  }

  setGpsWaypoint(worldX: number, worldY: number, label?: string | null): GpsHudSnapshot | null {
    if (!this.gpsMgr) return null;
    const snapshot = this.gpsMgr.setDestination(
      worldX,
      worldY,
      { x: this.player.x, y: this.player.y },
      this.player.currentVehicle !== null,
      label
    );
    this.routeRenderer?.sync(this.gpsMgr.getRouteVersion(), snapshot, this.time.now);
    eventBus.emit('gps_state_changed', snapshot);
    this.emitHudSnapshot();
    if (!snapshot.reachable) {
      eventBus.emit('toast_message', {
        text: 'Destino marcado, mas não há acesso viário direto.',
        tone: 'warning',
      });
    }
    return snapshot;
  }

  clearGpsWaypoint(): GpsHudSnapshot | null {
    if (!this.gpsMgr) return null;
    const snapshot = this.gpsMgr.clearDestination();
    this.routeRenderer?.sync(this.gpsMgr.getRouteVersion(), snapshot, this.time.now);
    eventBus.emit('gps_state_changed', snapshot);
    this.emitHudSnapshot();
    return snapshot;
  }

  lookupStreetAt(worldX: number, worldY: number): { streetName: string | null; distPx: number } {
    if (!this.gpsMgr) return { streetName: null, distPx: 9999 };
    const proj = this.gpsMgr.graph.projectPointToNearestEdge(worldX, worldY, false);
    if (!proj) return { streetName: null, distPx: 9999 };
    return { streetName: proj.streetName, distPx: Math.round(proj.dist) };
  }

  private setWorldMapOpen(open: boolean): void {
    if (this.worldMapOpen === open) return;
    this.worldMapOpen = open;
    this.inputMgr.clearAll();
    eventBus.emit('world_map_open_changed', open);
    if (open && this.gpsMgr) {
      eventBus.emit('gps_state_changed', this.gpsMgr.getSnapshot());
    }
  }

  // ===== Internal Setup =====

  private setGameState(next: GameState): void {
    if (next !== 'PLAYING') {
      this.setWorldMapOpen(false);
    }
    this.gameState = next;
    eventBus.emit('game_state_changed', next);
  }

  private applySaveData(data: SaveData): void {
    this.player.money = data.money;
    this.player.health = Math.max(40, data.health);
    this.player.armor = data.armor;
    this.player.weapons = data.weapons.length
      ? data.weapons.map((w) => ({ ...w }))
      : [
          { id: 'fists', ammo: -1 },
          { id: 'pistol', ammo: 48 },
        ];
    const idx = this.player.weapons.findIndex((w) => w.id === data.activeWeapon);
    this.player.activeWeaponIndex = idx >= 0 ? idx : 1;
    this.stats = { ...data.stats };
    this.missionSys.setCompletedIds(data.completedMissions);
  }

  private resetWorldEntities(startX: number, startY: number): void {
    this.loop.reset();
    this.weaponSys.clearAll();
    this.pedSys.clearAll();
    this.pedSys.spawnPlacedNpcs();
    this.trafficSys.clearAll();
    this.policeSys.clearAll();
    this.emergencySys.clearAll();
    this.missionSys.clearAll();

    for (const drop of this.dynamicCashDrops) drop.sprite.destroy();
    this.dynamicCashDrops = [];

    for (const pump of this.map.gasPumps) {
      pump.destroyed = false;
      const sp = this.pumpSprites.get(pump.id);
      sp?.setVisible(true).clearTint();
    }

    this.player.currentVehicle = null;
    this.player.x = startX;
    this.player.y = startY;
    this.player.vx = 0;
    this.player.vy = 0;
    this.player.sprite.setPosition(startX, startY).setVisible(true).clearTint();

    // Spawn starter rides safely off buildings & intersections
    if (this.map.roadCenters.length > 0) {
      this.trafficSys.spawnVehicle('chevrolet_onix', startX + 85, startY + 56, 0, 'none');
      this.trafficSys.spawnVehicle('fiat_toro', startX + 85, startY - 56, Math.PI, 'none');
      this.trafficSys.spawnVehicle('honda_cg_160_titan', startX - 75, startY + 56, 0, 'none');
    } else {
      this.spawnSafeStarterVehiclesNear(startX, startY);
    }

    this.activeRegionsCount = this.regionMgr.updateAround(startX, startY);
    const startDistrict = getDistrictAt(startX, startY, this.map);
    this.currentDistrictId = startDistrict.id;
    this.currentDistrictKey = `${startDistrict.id}:${startDistrict.name}`;
    this.emitHudSnapshot();
  }

  private spawnSafeStarterVehiclesNear(startX: number, startY: number): void {
    const specs = ['chevrolet_onix', 'fiat_toro', 'honda_cg_160_titan'] as const;
    const candidates: Array<{ x: number; y: number; angle: number }> = [];

    const startNode = this.roadGraph.nodeList.length > 0
      ? this.roadGraph.findNearestNode(startX, startY)
      : null;

    if (startNode) {
      for (const edge of startNode.neighbors) {
        const nb = this.roadGraph.getNode(edge.nodeId);
        if (!nb) continue;
        const dx = nb.x - startNode.x;
        const dy = nb.y - startNode.y;
        const len = Math.hypot(dx, dy);
        if (len < 60) continue;
        const angle = Math.atan2(dy, dx);
        const t = Math.min(0.45, 78 / len);
        const rx = -Math.sin(angle);
        const ry = Math.cos(angle);
        const laneOff = this.roadGraph.getLaneOffsetForEdge(edge);
        candidates.push({
          x: startNode.x + dx * t + rx * laneOff,
          y: startNode.y + dy * t + ry * laneOff,
          angle,
        });
      }
    }

    candidates.push(
      { x: startX + 76, y: startY + 34, angle: 0 },
      { x: startX - 76, y: startY - 34, angle: Math.PI },
      { x: startX, y: startY + 76, angle: Math.PI / 2 }
    );

    const placed: Array<{ x: number; y: number }> = [];
    for (const specId of specs) {
      for (const c of candidates) {
        if (Math.hypot(c.x - startX, c.y - startY) < 42) continue;
        if (placed.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < 75)) continue;
        const walls = this.regionMgr.queryNearbySolidBuildings(c.x, c.y, 32);
        const res = resolveCircleVsRects(c.x, c.y, 24, walls);
        if (!res.collided) {
          this.trafficSys.spawnVehicle(specId, c.x, c.y, c.angle, 'none');
          placed.push({ x: c.x, y: c.y });
          break;
        }
      }
    }
  }

  private buildWorldProps(): void {
    for (const pump of this.map.gasPumps) {
      const sp = this.add.image(pump.x, pump.y, 'prop_gas_pump').setDepth(11);
      this.pumpSprites.set(pump.id, sp);
    }

    for (const pk of this.map.pickups) {
      const texKey =
        pk.kind === 'health'
          ? 'pickup_health'
          : pk.kind === 'armor'
            ? 'pickup_armor'
            : pk.kind === 'cash'
              ? 'pickup_cash'
              : 'pickup_weapon';
      const sp = this.add.image(pk.x, pk.y, texKey).setDepth(10);
      this.tweens.add({
        targets: sp,
        scale: 1.14,
        duration: 750,
        yoyo: true,
        repeat: -1,
      });
      this.pickupSprites.set(pk.id, sp);
    }

    for (const obj of this.map.customObjects ?? []) {
      const texKey = customAssetTextureKey(obj.assetId);
      const safeKey = this.textures.exists(texKey) ? texKey : 'prop_crate';
      const depth = obj.solid ? (Math.max(obj.w, obj.h) >= 80 ? 15 : 12) : 4;
      const sp = this.add
        .image(obj.x, obj.y, safeKey)
        .setDisplaySize(obj.w, obj.h)
        .setRotation(obj.rotation ?? 0)
        .setDepth(depth);
      this.customObjectSprites.push(sp);
    }
  }

  // ===== Main 60fps Update Loop =====

  update(time: number, rawDeltaMs: number): void {
    const dt = this.loop.clampDelta(rawDeltaMs);

    if (this.gameState === 'LOADING' || !this.map || !this.player) return;

    // Live atmospheric city background on Title Screen
    if (this.gameState === 'TITLE_MENU') {
      this.cameraCtrl.updateTitlePan(
        dt,
        this.map.playerStartPos.x,
        this.map.playerStartPos.y
      );
      const camCenterX = this.cameras.main.scrollX + this.cameras.main.width * 0.5;
      const camCenterY = this.cameras.main.scrollY + this.cameras.main.height * 0.5;
      this.activeRegionsCount = this.regionMgr.updateAround(camCenterX, camCenterY);
      this.trafficLights.update(dt, camCenterX, camCenterY);
      this.pedSys.update(
        dt,
        camCenterX,
        camCenterY,
        -9999,
        -9999,
        this.trafficSys.getVehicles(),
        this.policeSys.getCruisers()
      );
      this.trafficSys.update(
        dt,
        camCenterX,
        camCenterY,
        -9999,
        -9999,
        this.pedSys.getAll(),
        this.policeSys.getCruisers()
      );
      worldEnvironment.update(dt, {
        scene: this,
        vehicles: this.getAllVehicles(),
        pedestrians: this.pedSys.getAll(),
        applyVisuals: true,
      });
      this.renderProcedural3DFrame();
      return;
    }

    const input = this.inputMgr.poll();

    if (this.worldMapOpen) {
      if (input.mapJustPressed || input.pauseJustPressed) {
        this.closeWorldMap();
        return;
      }
      if (this.gpsMgr && this.routeRenderer) {
        this.routeRenderer.sync(this.gpsMgr.getRouteVersion(), this.gpsMgr.getSnapshot(), time);
      }
      return;
    }

    if (input.mapJustPressed && this.gameState === 'PLAYING') {
      this.openWorldMap();
      return;
    }

    if (input.pauseJustPressed) {
      if (this.gameState === 'PLAYING') {
        this.pauseGame();
        return;
      } else if (this.gameState === 'PAUSED') {
        this.resumeGame();
        return;
      }
    }

    if (this.gameState !== 'PLAYING') {
      return;
    }

    if (this.loop.stepHitstop(dt)) {
      return;
    }

    this.weaponSys.tickCooldown(dt);

    // 1. Handle Enter / Exit Vehicle (`E`)
    if (input.enterExitJustPressed) {
      this.handleEnterOrExitVehicle();
    }

    // 2. Player Update (On Foot vs Driving)
    if (this.player.currentVehicle) {
      const veh = this.player.currentVehicle;
      if (veh.destroyed) {
        this.exitCurrentVehicle();
      } else {
        if (input.toggleHeadlightsJustPressed) {
          const autoFactor = worldEnvironment.getState().lights.vehicleHeadlightFactor;
          const nowOn = veh.toggleHeadlights(autoFactor);
          eventBus.emit('toast_message', {
            text: nowOn ? 'Faróis ligados' : 'Faróis desligados',
            tone: 'info',
          });
        }
        if (input.toggleSirenJustPressed && veh.spec.hasLightbar) {
          veh.sirenActive = !veh.sirenActive;
          audioSynth.playRadioChirp();
          eventBus.emit('toast_message', {
            text: veh.sirenActive ? 'Sirene e giroflex ligados' : 'Sirene desligada',
            tone: 'info',
          });
        }

        const throttle = (input.accelerate ? 1 : 0) - (input.brake ? 1 : 0);
        const steer = (input.steerRight ? 1 : 0) - (input.steerLeft ? 1 : 0);
        veh.updatePhysics(
          dt,
          { throttle, steer, handbrake: input.handbrake },
          this.map.width,
          this.map.height,
          (sx, sy, fire) => this.spawnSmokeParticle(sx, sy, fire)
        );

        // Auto-refuel gently when stopped next to an intact gas pump
        if (veh.speed < 25 && veh.fuelLiters < veh.spec.fuelTankLiters * 0.98) {
          for (const pump of this.map.gasPumps) {
            if (!pump.destroyed && Math.hypot(veh.x - pump.x, veh.y - pump.y) < 58) {
              veh.fuelLiters = Math.min(veh.spec.fuelTankLiters, veh.fuelLiters + veh.spec.fuelTankLiters * 0.35 * dt);
              break;
            }
          }
        }

        if (input.hornHeld) audioSynth.playHorn();
        this.player.syncInVehicle();
      }
    } else {
      if (input.weaponNextJustPressed) this.player.cycleWeapon(1);
      if (input.weaponPrevJustPressed) this.player.cycleWeapon(-1);

      const worldPt = this.cameras.main.getWorldPoint(input.mouseScreenX, input.mouseScreenY);
      const isMoving = this.player.updateOnFoot(
        dt,
        input.moveX,
        input.moveY,
        worldPt.x,
        worldPt.y,
        this.map.width,
        this.map.height
      );
      if (isMoving) audioSynth.tickFootstep();

      // Resolve player vs solid buildings
      const walls = this.regionMgr.queryNearbySolidBuildings(this.player.x, this.player.y, 40);
      const res = resolveCircleVsRects(this.player.x, this.player.y, this.player.radius, walls);
      if (res.collided) {
        this.player.x += res.pushX;
        this.player.y += res.pushY;
        this.player.sprite.setPosition(this.player.x, this.player.y);
      }

      // Establishment Robbery interaction (`F`)
      if (input.robInteractJustPressed) {
        const rob = this.policeSys.attemptEstablishmentRobbery(
          this.player.x,
          this.player.y,
          this.pedSys.getAll()
        );
        if (rob) {
          this.player.money += rob.cashGain;
          this.stats.totalEarned += rob.cashGain;
          this.stats.crimesCommitted++;
          audioSynth.playPickup();
          this.pedSys.scareNear(this.player.x, this.player.y, 320);
          eventBus.emit('toast_message', {
            text: `Assalto em ${rob.target.name}: +$${rob.cashGain}!`,
            tone: 'warning',
          });
          this.handleCrimeFeedback(rob.evaluation.starDelta, rob.evaluation.pendingWitnessCount);
        }
      }

      // Weapon Firing
      const slot = this.player.activeWeapon;
      if (
        this.weaponSys.canPlayerFire(slot.id, input.fireJustPressed, input.fireHeld) &&
        (slot.ammo === -1 || slot.ammo > 0)
      ) {
        if (slot.ammo > 0) slot.ammo--;
        const def = this.weaponSys.firePlayerWeapon(
          slot.id,
          this.player.x,
          this.player.y,
          this.player.angle
        );
        audioSynth.playShot(slot.id);
        this.pedSys.scareNear(this.player.x, this.player.y, slot.id === 'fists' ? 120 : 380);

        if (slot.id === 'fists') {
          this.handleMeleeStrike(def.damage, def.range);
        } else {
          this.cameraCtrl.addShake(slot.id === 'shotgun' ? 5 : 2.2);
          // Armed shot inside/near an establishment also counts as attempted robbery if unrobbed
          const rob = this.policeSys.attemptEstablishmentRobbery(
            this.player.x,
            this.player.y,
            this.pedSys.getAll()
          );
          if (rob) {
            this.player.money += rob.cashGain;
            this.stats.totalEarned += rob.cashGain;
            this.stats.crimesCommitted++;
            eventBus.emit('toast_message', {
              text: `Assalto armado em ${rob.target.name}: +$${rob.cashGain}!`,
              tone: 'warning',
            });
            this.handleCrimeFeedback(rob.evaluation.starDelta, rob.evaluation.pendingWitnessCount);
          } else {
            this.reportPlayerCrime('weapon_discharge', this.player.x, this.player.y);
          }
        }

        if (slot.ammo === 0) {
          this.player.activeWeaponIndex = 0; // Fallback to fists if empty
        }
      }
    }

    // 3. Stream regions around player
    this.activeRegionsCount = this.regionMgr.updateAround(this.player.x, this.player.y);
    const district = getDistrictAt(this.player.x, this.player.y, this.map);
    const districtKey = `${district.id}:${district.name}`;
    if (districtKey !== this.currentDistrictKey) {
      this.currentDistrictKey = districtKey;
      this.currentDistrictId = district.id;
      eventBus.emit('district_entered', { id: district.id, name: district.name });
      eventBus.emit('toast_message', { text: `${district.name} · ${district.subtitle}`, tone: 'info' });
    }

    // 4. Update Traffic Lights, Pedestrians, Traffic, Police, Missions
    this.trafficLights.update(dt, this.player.x, this.player.y);
    this.pedSys.update(
      dt,
      this.player.x,
      this.player.y,
      this.player.x,
      this.player.y,
      this.trafficSys.getVehicles(),
      this.policeSys.getCruisers()
    );
    this.trafficSys.update(
      dt,
      this.player.x,
      this.player.y,
      this.player.x,
      this.player.y,
      this.pedSys.getAll(),
      this.policeSys.getCruisers(),
      () => audioSynth.playHorn()
    );

    const policeRes = this.policeSys.update(
      dt,
      this.player.x,
      this.player.y,
      this.player.currentVehicle !== null,
      this.getAllVehicles(),
      (fx, fy, angle) => this.weaponSys.fireEnemyBullet(fx, fy, angle, 9),
      {
        pedestrians: this.pedSys.getAll(),
        playerVehicle: this.player.currentVehicle,
        playerVelocity: { x: this.player.vx, y: this.player.vy },
        surrenderPressed: input.surrenderJustPressed,
      }
    );
    const emgRes = this.emergencySys.update(
      dt,
      this.player.x,
      this.player.y,
      this.getAllVehicles()
    );
    const playerSirenDist =
      this.player.currentVehicle && this.player.currentVehicle.sirenActive
        ? 0
        : Infinity;
    const minEmgSirenDist = Math.min(emgRes.nearestEmergencySirenDist, playerSirenDist);
    audioSynth.tickSiren(this.policeSys.wantedLevel, policeRes.nearestPoliceDist, minEmgSirenDist);
    if (policeRes.newReports.length > 0 || policeRes.enteredSearch || policeRes.regainedVisual) {
      audioSynth.playRadioChirp();
    }
    if (policeRes.enteredSearch) {
      eventBus.emit('toast_message', {
        text: 'Contato visual perdido — polícia em busca na região!',
        tone: 'warning',
      });
    } else if (policeRes.regainedVisual) {
      eventBus.emit('toast_message', {
        text: 'Polícia localizou você novamente!',
        tone: 'danger',
      });
    }
    if (policeRes.fullyEvaded) {
      this.stats.policeEvaded++;
      eventBus.emit('toast_message', { text: 'Você despistou a polícia!', tone: 'success' });
    }
    if (policeRes.busted) {
      this.handlePlayerBusted(policeRes.busted);
      return;
    }

    this.missionSys.update(
      dt,
      this.buildMissionContext(),
      this.map.width,
      this.map.height
    );

    // 5. Vehicle Collisions (Buildings, Vehicle-vs-Vehicle, Vehicle-vs-Pedestrians/Officers)
    this.resolveAllVehicleCollisions();

    // 6. Bullet Physics & Hits
    this.weaponSys.updateBullets(dt, this.map.width, this.map.height);
    this.resolveBulletHits();

    // 7. Pickups & Cash Drops
    this.updatePickups(dt);

    // 8. GPS Navigation Update & World Route Render
    if (this.gpsMgr && this.routeRenderer) {
      const gpsUpdated = this.gpsMgr.update(
        dt,
        this.player.x,
        this.player.y,
        this.player.currentVehicle !== null
      );
      const gpsSnap = this.gpsMgr.getSnapshot();
      this.routeRenderer.sync(this.gpsMgr.getRouteVersion(), gpsSnap, time);
      if (gpsUpdated) {
        eventBus.emit('gps_state_changed', gpsSnap);
      }
    }

    // 9. Camera Follow
    const speed = this.player.currentVehicle
      ? this.player.currentVehicle.speed
      : Math.hypot(this.player.vx, this.player.vy);
    this.cameraCtrl.updateFollow(
      dt,
      this.player.x,
      this.player.y,
      this.player.vx,
      this.player.vy,
      this.player.currentVehicle !== null,
      speed
    );
    worldEnvironment.update(dt, {
      scene: this,
      vehicles: this.getAllVehicles(),
      pedestrians: this.pedSys.getAll(),
      applyVisuals: true,
    });
    this.renderProcedural3DFrame();

    // 10. Throttled HUD Snapshot (~18 Hz)
    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.055) {
      this.hudEmitAccum = 0;
      this.emitHudSnapshot();
    }
  }

  private renderProcedural3DFrame(): void {
    const cam = this.cameras.main;
    if (!cam) return;
    if (cam.useBounds) {
      cam.scrollX = cam.clampX(cam.scrollX);
      cam.scrollY = cam.clampY(cam.scrollY);
    }
    const cx = cam.scrollX + cam.width * 0.5;
    const cy = cam.scrollY + cam.height * 0.5;
    const headlightFactor = worldEnvironment.getState().lights.vehicleHeadlightFactor;
    const renderVehicles = this.getAllVehicles().map((v) => v.toRenderState(headlightFactor));
    proceduralWorldGenerator.renderFrame(
      {
        centerX: cx,
        centerY: cy,
        viewWidth: cam.width,
        viewHeight: cam.height,
        zoom: cam.zoom,
        pitchDeg: 70,
        yawDeg: 0,
      },
      (nodeId, axis) => this.trafficLights.getSignalAxisState(nodeId, axis),
      renderVehicles
    );
  }

  // ===== Gameplay Mechanics Helpers =====

  private getAllVehicles(): VehicleEntity[] {
    const traffic = this.trafficSys.getVehicles();
    const cruisers = this.policeSys.getCruisers();
    const emergency = this.emergencySys ? this.emergencySys.getVehicles() : [];
    return [...traffic, ...cruisers, ...emergency];
  }

  private handleEnterOrExitVehicle(): void {
    if (this.player.currentVehicle) {
      this.exitCurrentVehicle();
      return;
    }

    const all = this.getAllVehicles();
    let best: VehicleEntity | null = null;
    let bestDist = 66;

    for (const v of all) {
      if (v.destroyed) continue;
      const d = Math.hypot(v.x - this.player.x, v.y - this.player.y);
      if (d < bestDist) {
        bestDist = d;
        best = v;
      }
    }

    if (!best) {
      this.handleAccessPointInteract();
      return;
    }

    const wasOccupied =
      best.occupant === 'civilian' ||
      best.occupant === 'police' ||
      best.occupant === 'firefighter' ||
      best.occupant === 'paramedic';
    const isPoliceCruiser = isPoliceVehicleId(best.spec.id);
    if (wasOccupied || isPoliceCruiser) {
      this.trafficSys.releaseDriver(best.id);
      this.reportPlayerCrime(
        isPoliceCruiser ? 'attack_police' : 'vehicle_theft',
        best.x,
        best.y,
        best
      );
      this.stats.vehiclesStolen++;
      this.pedSys.scareNear(best.x, best.y, 260);
    }

    best.occupant = 'player';
    best.sirenActive = false;
    this.player.currentVehicle = best;
    this.player.syncInVehicle();
    audioSynth.playDoorOpen();
    eventBus.emit('vehicle_entered', { name: best.spec.name });
    eventBus.emit('toast_message', { text: `${best.spec.name}`, tone: 'info' });
  }

  private exitCurrentVehicle(): void {
    const veh = this.player.currentVehicle;
    if (!veh) return;
    veh.occupant = 'none';
    const sideAngle = veh.angle - Math.PI / 2;
    this.player.x = Phaser.Math.Clamp(
      veh.x + Math.cos(sideAngle) * (veh.spec.width * 0.8 + 12),
      20,
      this.map.width - 20
    );
    this.player.y = Phaser.Math.Clamp(
      veh.y + Math.sin(sideAngle) * (veh.spec.width * 0.8 + 12),
      20,
      this.map.height - 20
    );
    this.player.currentVehicle = null;
    this.player.sprite.setPosition(this.player.x, this.player.y).setVisible(true);
    audioSynth.playDoorOpen();
  }

  private handleAccessPointInteract(): void {
    const ap = proceduralCollisionManager.findNearestAccessPoint(this.player.x, this.player.y, 44);
    if (!ap) return;
    audioSynth.playDoorOpen();
    if (ap.actionKind === 'heal') {
      const healAmt = Math.min(this.player.maxHealth - this.player.health, 45);
      if (healAmt > 0) {
        this.player.health += healAmt;
        eventBus.emit('toast_message', {
          text: `${ap.label}: Atendimento realizado (+${Math.round(healAmt)} Saúde).`,
          tone: 'success',
        });
      } else {
        eventBus.emit('toast_message', {
          text: `${ap.label}: Saúde já está completa.`,
          tone: 'info',
        });
      }
    } else if (ap.actionKind === 'food' || ap.actionKind === 'shop') {
      if (this.player.money >= 20 && this.player.health < this.player.maxHealth) {
        this.player.money -= 20;
        this.player.health = Math.min(this.player.maxHealth, this.player.health + 20);
        eventBus.emit('toast_message', {
          text: `${ap.label}: Suprimentos adquiridos (-$20, +20 Saúde).`,
          tone: 'success',
        });
      } else {
        eventBus.emit('toast_message', {
          text: `Entrada de ${ap.label} pronta para interiores.`,
          tone: 'info',
        });
      }
    } else if (ap.actionKind === 'police_service') {
      eventBus.emit('toast_message', {
        text: `${ap.label}: Delegacia ativa (acesso preparado).`,
        tone: 'info',
      });
    } else {
      eventBus.emit('toast_message', {
        text: `${ap.label}: Ponto de acesso disponível.`,
        tone: 'info',
      });
    }
  }

  private handleMeleeStrike(damage: number, range: number): void {
    const hitX = this.player.x + Math.cos(this.player.angle) * (range * 0.7);
    const hitY = this.player.y + Math.sin(this.player.angle) * (range * 0.7);

    for (const p of this.pedSys.getAll()) {
      if (!p.alive) continue;
      if (Math.hypot(p.x - hitX, p.y - hitY) < 26) {
        const killed = p.damage(damage);
        this.reportPlayerCrime(killed ? 'murder_npc' : 'assault_npc', p.x, p.y);
        if (killed) this.spawnCashDrop(p.x, p.y, 25 + Math.floor(Math.random() * 45));
      }
    }

    const targets = [...this.policeSys.getOfficers(), ...this.missionSys.getMissionEnemies()];
    for (const t of targets) {
      if (!t.alive) continue;
      if (Math.hypot(t.x - hitX, t.y - hitY) < 28) {
        const killed = t.damage(damage);
        if (t.role === 'police') this.reportPlayerCrime('attack_police', t.x, t.y);
        if (killed) this.spawnCashDrop(t.x, t.y, 50);
      }
    }
  }

  private resolveAllVehicleCollisions(): void {
    const all = this.getAllVehicles();
    const circlesByVeh = all.map((v) => v.getCollisionCircles());

    // 1. Vehicle vs Solid Buildings & Gas Pumps
    for (let vi = 0; vi < all.length; vi++) {
      const v = all[vi];
      const circles = circlesByVeh[vi];
      const queryR = Math.max(v.collisionRadius, v.spec.length * 0.55) + 18;
      const walls = this.regionMgr.queryNearbySolidBuildings(v.x, v.y, queryR);
      let hitWall = false;
      for (const c of circles) {
        const res = resolveCircleVsRects(c.x, c.y, c.r, walls);
        if (res.collided) {
          v.x += res.pushX;
          v.y += res.pushY;
          hitWall = true;
        }
      }
      if (hitWall) {
        const speedBefore = v.speed;
        v.vx *= -0.22;
        v.vy *= -0.22;
        v.syncVisuals(0);

        if (speedBefore > 130 && !v.destroyed) {
          const dmg = (speedBefore - 110) * 0.09;
          const exploded = v.applyDamage(dmg);
          if (v.occupant === 'player') {
            audioSynth.playCrash(speedBefore / 450);
            this.cameraCtrl.addShake(Math.min(10, speedBefore / 50));
          }
          if (exploded) {
            this.triggerExplosion(v.x, v.y, v.occupant === 'player');
          }
        }
      }

      // Check collision against explosive Gas Pumps!
      if (v.speed > 75) {
        for (const pump of this.map.gasPumps) {
          if (pump.destroyed) continue;
          if (circles.some((c) => Math.hypot(c.x - pump.x, c.y - pump.y) < c.r + 12)) {
            this.detonateGasPump(pump);
          }
        }
      }
    }

    // 2. Vehicle vs Vehicle collisions (multi-circle accurate for trucks, buses & carretas)
    for (let i = 0; i < all.length; i++) {
      const a = all[i];
      const circlesA = circlesByVeh[i];
      for (let j = i + 1; j < all.length; j++) {
        const b = all[j];
        if (
          Math.abs(a.x - b.x) > (a.spec.length + b.spec.length) * 0.65 ||
          Math.abs(a.y - b.y) > (a.spec.length + b.spec.length) * 0.65
        ) {
          continue;
        }
        const circlesB = circlesByVeh[j];

        let maxOverlap = 0;
        let hitNx = 0;
        let hitNy = 0;
        for (let caIdx = 0; caIdx < circlesA.length; caIdx++) {
          const ca = circlesA[caIdx];
          for (let cbIdx = 0; cbIdx < circlesB.length; cbIdx++) {
            const cb = circlesB[cbIdx];
            const dx = cb.x - ca.x;
            const dy = cb.y - ca.y;
            const minDist = ca.r + cb.r;
            const distSq = dx * dx + dy * dy;
            if (distSq < minDist * minDist && distSq > 0.001) {
              const dist = Math.sqrt(distSq);
              const overlap = minDist - dist;
              if (overlap > maxOverlap) {
                maxOverlap = overlap;
                hitNx = dx / dist;
                hitNy = dy / dist;
              }
            }
          }
        }

        if (maxOverlap > 0) {
          const totalMass = a.spec.mass + b.spec.mass;
          a.x -= hitNx * maxOverlap * (b.spec.mass / totalMass);
          a.y -= hitNy * maxOverlap * (b.spec.mass / totalMass);
          b.x += hitNx * maxOverlap * (a.spec.mass / totalMass);
          b.y += hitNy * maxOverlap * (a.spec.mass / totalMass);

          const relVx = a.vx - b.vx;
          const relVy = a.vy - b.vy;
          const impactSpeed = Math.abs(relVx * hitNx + relVy * hitNy);

          const impulse = impactSpeed * 0.65;
          a.vx -= hitNx * impulse * (b.spec.mass / totalMass);
          a.vy -= hitNy * impulse * (b.spec.mass / totalMass);
          b.vx += hitNx * impulse * (a.spec.mass / totalMass);
          b.vy += hitNy * impulse * (a.spec.mass / totalMass);

          if (impactSpeed > 110) {
            this.trafficSys.notifyCollision(a.id);
            this.trafficSys.notifyCollision(b.id);
            this.pedSys.notifyAccidentNear((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, 240);
            if (a.occupant === 'player' || b.occupant === 'player') {
              audioSynth.playCrash(impactSpeed / 400);
              this.cameraCtrl.addShake(Math.min(9, impactSpeed / 48));
              this.spawnSparks((a.x + b.x) * 0.5, (a.y + b.y) * 0.5);
              if (a.occupant === 'police' || b.occupant === 'police') {
                this.reportPlayerCrime('attack_police', (a.x + b.x) * 0.5, (a.y + b.y) * 0.5);
              }
            }
            const dmgA = (impactSpeed - 95) * 0.08 * (b.spec.mass / a.spec.mass);
            const dmgB = (impactSpeed - 95) * 0.08 * (a.spec.mass / b.spec.mass);
            if (a.applyDamage(dmgA)) this.triggerExplosion(a.x, a.y, a.occupant === 'player');
            if (b.applyDamage(dmgB)) this.triggerExplosion(b.x, b.y, b.occupant === 'player');
          }
        }
      }
    }

    // 3. Player Vehicle vs Pedestrians & Officers
    const pVeh = this.player.currentVehicle;
    if (pVeh && pVeh.speed > 75) {
      const pCircles = pVeh.getCollisionCircles();
      for (const ped of this.pedSys.getAll()) {
        if (!ped.alive) continue;
        if (pCircles.some((c) => Math.hypot(ped.x - c.x, ped.y - c.y) < c.r + ped.radius)) {
          const killed = ped.damage(100);
          audioSynth.playCrash(0.45);
          this.reportPlayerCrime('hit_and_run', ped.x, ped.y);
          this.pedSys.scareNear(ped.x, ped.y, 280);
          this.emergencySys.reportMedicalIncident(ped.x, ped.y, all);
          if (killed) this.spawnCashDrop(ped.x, ped.y, 35);
        }
      }

      const hostiles = [...this.policeSys.getOfficers(), ...this.missionSys.getMissionEnemies()];
      for (const h of hostiles) {
        if (!h.alive) continue;
        if (pCircles.some((c) => Math.hypot(h.x - c.x, h.y - c.y) < c.r + h.radius)) {
          h.damage(100);
          audioSynth.playCrash(0.5);
          if (h.role === 'police') this.reportPlayerCrime('attack_police', h.x, h.y);
        }
      }
    }
  }

  private resolveBulletHits(): void {
    const bullets = this.weaponSys.getActiveBullets();
    const vehicles = this.getAllVehicles();
    const peds = this.pedSys.getAll();
    const hostiles = [...this.policeSys.getOfficers(), ...this.missionSys.getMissionEnemies()];

    for (let i = 0; i < bullets.length; i++) {
      const b = bullets[i];
      if (!b.active) continue;

      // 1. Solid buildings
      const walls = this.regionMgr.queryNearbySolidBuildings(b.x, b.y, 20);
      let hitWall = false;
      for (const w of walls) {
        if (b.x >= w.x && b.x <= w.x + w.w && b.y >= w.y && b.y <= w.y + w.h) {
          hitWall = true;
          break;
        }
      }
      if (hitWall) {
        this.spawnSparks(b.x, b.y);
        this.weaponSys.deactivateBullet(b);
        continue;
      }

      // 2. Gas pumps
      let hitPump = false;
      for (const pump of this.map.gasPumps) {
        if (pump.destroyed) continue;
        if (Math.hypot(b.x - pump.x, b.y - pump.y) < 16) {
          this.detonateGasPump(pump);
          this.weaponSys.deactivateBullet(b);
          hitPump = true;
          break;
        }
      }
      if (hitPump) continue;

      if (b.owner === 'player') {
        // Check enemies & police
        let consumed = false;
        for (const h of hostiles) {
          if (!h.alive) continue;
          if (Math.hypot(b.x - h.x, b.y - h.y) < 15) {
            const killed = h.damage(b.damage);
            if (h.role === 'police') this.reportPlayerCrime('attack_police', h.x, h.y);
            if (killed) this.spawnCashDrop(h.x, h.y, 45);
            this.weaponSys.deactivateBullet(b);
            consumed = true;
            break;
          }
        }
        if (consumed) continue;

        // Check pedestrians
        for (const p of peds) {
          if (!p.alive) continue;
          if (Math.hypot(b.x - p.x, b.y - p.y) < 14) {
            const killed = p.damage(b.damage);
            this.reportPlayerCrime(killed ? 'murder_npc' : 'assault_npc', p.x, p.y);
            this.pedSys.scareNear(p.x, p.y, 300);
            this.emergencySys.reportMedicalIncident(p.x, p.y, vehicles);
            if (killed) this.spawnCashDrop(p.x, p.y, 30);
            this.weaponSys.deactivateBullet(b);
            consumed = true;
            break;
          }
        }
        if (consumed) continue;

        // Check vehicles
        for (const v of vehicles) {
          if (v.occupant === 'player') continue;
          if (Math.hypot(b.x - v.x, b.y - v.y) < v.collisionRadius) {
            this.spawnSparks(b.x, b.y);
            if (!v.destroyed) {
              this.trafficSys.notifyCollision(v.id);
              const exploded = v.applyDamage(b.damage * 0.7);
              if (v.occupant === 'police') this.reportPlayerCrime('attack_police', v.x, v.y);
              if (exploded) {
                this.triggerExplosion(v.x, v.y, false);
                this.reportPlayerCrime('vehicle_destruction', v.x, v.y);
              }
            }
            this.weaponSys.deactivateBullet(b);
            break;
          }
        }
      } else {
        // Enemy bullet vs player (or player's car)
        if (this.player.currentVehicle) {
          const pv = this.player.currentVehicle;
          if (Math.hypot(b.x - pv.x, b.y - pv.y) < pv.collisionRadius) {
            this.spawnSparks(b.x, b.y);
            const exploded = pv.applyDamage(b.damage * 0.55);
            if (exploded) {
              this.triggerExplosion(pv.x, pv.y, true);
            }
            this.weaponSys.deactivateBullet(b);
          }
        } else if (Math.hypot(b.x - this.player.x, b.y - this.player.y) < 15) {
          this.weaponSys.deactivateBullet(b);
          this.damagePlayer(b.damage);
        }
      }
    }
  }

  private damagePlayer(amount: number): void {
    if (this.gameState !== 'PLAYING') return;
    const dead = this.player.applyDamage(amount);
    this.cameraCtrl.addShake(5);
    if (dead) {
      this.handlePlayerWasted();
    }
  }

  private handlePlayerWasted(): void {
    this.lastGameOverCause = 'wasted';
    const hospitalFee = Math.min(250, Math.floor(this.player.money * 0.15));
    this.player.money = Math.max(0, this.player.money - hospitalFee);
    this.setGameState('GAME_OVER');
    eventBus.emit('game_over', {
      cause: 'wasted',
      hospitalFee,
      lostCash: hospitalFee,
    });
  }

  private handlePlayerBusted(info: PoliceBustedInfo): void {
    this.lastGameOverCause = 'busted';
    audioSynth.playBusted();
    const fine = Math.min(this.player.money, info.fine);
    this.player.money = Math.max(0, this.player.money - fine);

    // Impound player vehicle if arrested inside it
    if (info.impoundedVehicle) {
      const veh = info.impoundedVehicle;
      this.player.currentVehicle = null;
      const list = this.trafficSys.getVehicles();
      const idx = list.indexOf(veh);
      if (idx >= 0) {
        list.splice(idx, 1);
      }
      veh.destroy();
    }

    const stationName = this.map.osmVectorBase ? 'Delegacia de Polícia Civil' : 'DP Central';
    this.setGameState('GAME_OVER');
    eventBus.emit('game_over', {
      cause: 'busted',
      hospitalFee: 0,
      lostCash: fine,
      fine,
      impoundedVehicleName: info.impoundedVehicleName,
      stationName,
    });
  }

  private detonateGasPump(pump: GasStationPump): void {
    if (pump.destroyed) return;
    pump.destroyed = true;
    this.pumpSprites.get(pump.id)?.setVisible(false);
    this.triggerExplosion(pump.x, pump.y, true);
    this.reportPlayerCrime('vehicle_destruction', pump.x, pump.y);
  }

  private triggerExplosion(x: number, y: number, shakeHeavy: boolean): void {
    audioSynth.playExplosion();
    this.loop.triggerHitstop(0.045);
    this.cameraCtrl.addShake(shakeHeavy ? 15 : 10);
    this.pedSys.scareNear(x, y, 480);

    // Expanding shockwave visuals
    const ring = this.add.circle(x, y, 16, 0xf97316, 0.75).setDepth(30);
    this.tweens.add({
      targets: ring,
      radius: 95,
      alpha: 0,
      duration: 380,
      onComplete: () => ring.destroy(),
    });
    for (let i = 0; i < 12; i++) {
      this.spawnSmokeParticle(
        x + (Math.random() - 0.5) * 32,
        y + (Math.random() - 0.5) * 32,
        true
      );
    }

    // Blast damage in 115px radius
    const blastRadius = 115;
    if (!this.player.currentVehicle && Math.hypot(this.player.x - x, this.player.y - y) < blastRadius) {
      this.damagePlayer(55);
    } else if (
      this.player.currentVehicle &&
      Math.hypot(this.player.currentVehicle.x - x, this.player.currentVehicle.y - y) < blastRadius
    ) {
      this.damagePlayer(35);
    }

    for (const p of this.pedSys.getAll()) {
      if (p.alive && Math.hypot(p.x - x, p.y - y) < blastRadius) p.damage(100);
    }
    for (const h of [...this.policeSys.getOfficers(), ...this.missionSys.getMissionEnemies()]) {
      if (h.alive && Math.hypot(h.x - x, h.y - y) < blastRadius) h.damage(100);
    }

    this.emergencySys?.reportFireIncident(x, y, this.getAllVehicles());
  }

  private spawnSmokeParticle(x: number, y: number, isFire: boolean): void {
    const p = this.add.image(x, y, 'fx_smoke').setDepth(24);
    if (isFire) p.setTint(0xf97316);
    else p.setTint(0x64748b);
    this.tweens.add({
      targets: p,
      x: x + (Math.random() - 0.5) * 20,
      y: y - 16 - Math.random() * 14,
      scale: 1.9,
      alpha: 0,
      duration: isFire ? 420 : 650,
      onComplete: () => p.destroy(),
    });
  }

  private spawnSparks(x: number, y: number): void {
    for (let i = 0; i < 4; i++) {
      const s = this.add.image(x, y, 'fx_spark').setDepth(24);
      const a = Math.random() * Math.PI * 2;
      const d = 14 + Math.random() * 20;
      this.tweens.add({
        targets: s,
        x: x + Math.cos(a) * d,
        y: y + Math.sin(a) * d,
        alpha: 0,
        duration: 180,
        onComplete: () => s.destroy(),
      });
    }
  }

  private spawnCashDrop(x: number, y: number, amount: number): void {
    const sprite = this.add.image(x, y, 'pickup_cash').setDepth(10).setScale(0.85);
    this.dynamicCashDrops.push({ x, y, amount, sprite });
  }

  private updatePickups(dt: number): void {
    for (const pk of this.map.pickups) {
      const sp = this.pickupSprites.get(pk.id);
      if (pk.respawnTimer > 0) {
        pk.respawnTimer -= dt;
        if (pk.respawnTimer <= 0) sp?.setVisible(true);
        continue;
      }

      if (Math.hypot(this.player.x - pk.x, this.player.y - pk.y) < 30) {
        this.collectMapPickup(pk);
        pk.respawnTimer = 35;
        sp?.setVisible(false);
      }
    }

    for (let i = this.dynamicCashDrops.length - 1; i >= 0; i--) {
      const drop = this.dynamicCashDrops[i];
      if (Math.hypot(this.player.x - drop.x, this.player.y - drop.y) < 28) {
        this.player.money += drop.amount;
        this.stats.totalEarned += drop.amount;
        audioSynth.playPickup();
        drop.sprite.destroy();
        this.dynamicCashDrops.splice(i, 1);
      }
    }
  }

  private collectMapPickup(pk: PickupSpawn): void {
    audioSynth.playPickup();
    if (pk.kind === 'health') {
      this.player.health = Math.min(this.player.maxHealth, this.player.health + pk.amount);
      eventBus.emit('toast_message', { text: `+${pk.amount} Saúde`, tone: 'success' });
    } else if (pk.kind === 'armor') {
      this.player.armor = Math.min(100, this.player.armor + pk.amount);
      eventBus.emit('toast_message', { text: `+${pk.amount} Colete`, tone: 'info' });
    } else if (pk.kind === 'cash') {
      this.player.money += pk.amount;
      this.stats.totalEarned += pk.amount;
      eventBus.emit('toast_message', { text: `+$${pk.amount}`, tone: 'success' });
    } else if (pk.kind === 'weapon' && pk.weaponId) {
      this.player.giveWeapon(pk.weaponId, pk.amount);
      const name = WEAPON_DEFS[pk.weaponId].name;
      eventBus.emit('toast_message', { text: `Arma obtida: ${name}`, tone: 'success' });
    }
  }

  private reportPlayerCrime(
    type: CrimeType,
    x: number,
    y: number,
    overrideVehicle?: VehicleEntity | null
  ): void {
    this.stats.crimesCommitted++;
    const veh = overrideVehicle !== undefined ? overrideVehicle : this.player.currentVehicle;
    const res = this.policeSys.reportCrime(type, x, y, veh, this.pedSys.getAll());
    this.handleCrimeFeedback(res.starDelta, res.pendingWitnessCount);
  }

  private handleCrimeFeedback(starDelta: number, pendingWitnesses: number): void {
    if (starDelta > 0) {
      audioSynth.playRadioChirp();
      eventBus.emit('toast_message', {
        text: `Procurado: ${this.policeSys.wantedLevel} ★`,
        tone: 'danger',
      });
    } else if (pendingWitnesses > 0 && this.policeSys.wantedLevel === 0) {
      eventBus.emit('toast_message', {
        text: 'Testemunha acionando a polícia (190)...',
        tone: 'warning',
      });
    }
  }

  private buildMissionContext(): MissionRuntimeContext {
    return {
      playerX: this.player.x,
      playerY: this.player.y,
      playerInVehicle: this.player.currentVehicle !== null,
      playerVehicle: this.player.currentVehicle,
      spawnVehicle: (specId, x, y, angle) =>
        this.trafficSys.spawnVehicle(specId, x, y, angle, 'none'),
      setMinimumWanted: (stars) =>
        this.policeSys.setMinimumWanted(stars, { x: this.player.x, y: this.player.y }),
      onEnemyFire: (x, y, angle) => this.weaponSys.fireEnemyBullet(x, y, angle, 8),
      onToast: (text, tone) => eventBus.emit('toast_message', { text, tone }),
      onMissionComplete: (mission) => {
        this.player.money += mission.reward;
        this.stats.totalEarned += mission.reward;
        this.stats.missionsCompleted++;
        audioSynth.playMissionComplete();
        this.saveCurrentProgress();
        this.setGameState('MISSION_RESULT');
        eventBus.emit('mission_result', {
          status: 'completed',
          missionId: mission.id,
          title: mission.title,
          reason: 'Objetivo cumprido com sucesso!',
          reward: mission.reward,
        });
      },
      onMissionFailed: (mission, reason) => {
        audioSynth.playMissionFail();
        this.setGameState('MISSION_RESULT');
        eventBus.emit('mission_result', {
          status: 'failed',
          missionId: mission.id,
          title: mission.title,
          reason,
          reward: 0,
        });
      },
    };
  }

  private emitHudSnapshot(): void {
    const slot = this.player.activeWeapon;
    const weaponDef = WEAPON_DEFS[slot.id];
    const veh = this.player.currentVehicle;
    const mission = this.missionSys.getActiveInfo();
    const district = getDistrictAt(this.player.x, this.player.y, this.map);
    const policeSnap = this.policeSys.getHudSnapshot(
      this.player.x,
      this.player.y,
      veh !== null
    );

    // Nearby vehicle or establishment prompt when on foot
    let nearbyInteractPrompt: string | null = null;
    if (!veh) {
      const all = this.getAllVehicles();
      for (const v of all) {
        if (v.destroyed) continue;
        if (Math.hypot(v.x - this.player.x, v.y - this.player.y) < 58) {
          nearbyInteractPrompt = `Pressione E para entrar (${v.spec.name})`;
          break;
        }
      }
      if (!nearbyInteractPrompt && policeSnap.nearbyRobberyPrompt) {
        nearbyInteractPrompt = policeSnap.nearbyRobberyPrompt;
      }
      if (!nearbyInteractPrompt) {
        const ap = proceduralCollisionManager.findNearestAccessPoint(this.player.x, this.player.y, 44);
        if (ap) {
          nearbyInteractPrompt = `Pressione E · ${ap.label}`;
        }
      }
    }

    // Objective compass direction
    let objectiveDirectionAngle: number | null = null;
    let objectiveDistanceM: number | null = null;
    if (mission?.objectivePos) {
      const dx = mission.objectivePos.x - this.player.x;
      const dy = mission.objectivePos.y - this.player.y;
      objectiveDirectionAngle = Math.atan2(dy, dx);
      objectiveDistanceM = Math.round(Math.hypot(dx, dy) / 6);
    }

    // Minimap dots
    const dots: MinimapEntityDot[] = [];
    for (const c of this.policeSys.getCruisers()) {
      if (!c.destroyed) dots.push({ x: c.x, y: c.y, kind: 'police' });
    }
    for (const rb of this.policeSys.getRoadblocks()) {
      dots.push({ x: rb.x, y: rb.y, kind: 'roadblock' });
    }
    if (policeSnap.lastKnownPos && policeSnap.phase === 'SEARCH') {
      dots.push({ x: policeSnap.lastKnownPos.x, y: policeSnap.lastKnownPos.y, kind: 'last_known' });
    }
    for (const m of this.missionSys.getStartMarkers()) {
      dots.push({ x: m.x, y: m.y, kind: 'mission_start' });
    }
    if (mission?.objectivePos) {
      dots.push({ x: mission.objectivePos.x, y: mission.objectivePos.y, kind: 'objective' });
    }
    if (mission?.targetVehiclePos) {
      dots.push({ x: mission.targetVehiclePos.x, y: mission.targetVehiclePos.y, kind: 'target_vehicle' });
    }
    if (mission?.enemyPositions) {
      for (const ep of mission.enemyPositions) {
        dots.push({ x: ep.x, y: ep.y, kind: 'enemy' });
      }
    }

    eventBus.emit('hud_updated', {
      health: Math.round(this.player.health),
      maxHealth: this.player.maxHealth,
      armor: Math.round(this.player.armor),
      money: Math.round(this.player.money),
      wantedLevel: this.policeSys.wantedLevel,
      wantedCooldownRatio: this.policeSys.getEvadeRatio(),
      isEvadingPolice:
        this.policeSys.wantedLevel > 0 && policeSnap.phase === 'SEARCH',
      districtName: this.map.name && this.map.id ? `${this.map.name} · ${district.name}` : district.name,
      mapName: this.map.name ?? 'Frederico Westphalen',
      mapWidth: this.map.width,
      mapHeight: this.map.height,
      mapRoadCenters: this.map.roadCenters,
      mapRoadLines: this.cachedMapRoadLines,
      isPlaytest: this.isPlaytest,
      activeWeapon: slot.id,
      activeWeaponName: weaponDef.name,
      activeWeaponAmmo: slot.ammo,
      inVehicle: veh !== null,
      vehicleName: veh ? veh.spec.name : null,
      vehicleHealthPct: veh ? Math.round((veh.health / veh.spec.maxHealth) * 100) : 0,
      vehicleSpeedKmh: veh ? Math.round(veh.speed * 0.32) : 0,
      vehicleFuelPct: veh ? Math.round((veh.fuelLiters / veh.spec.fuelTankLiters) * 100) : undefined,
      vehicleHeadlightsOn: veh
        ? veh.areHeadlightsOn(worldEnvironment.getState().lights.vehicleHeadlightFactor)
        : undefined,
      vehicleSirenOn: veh ? veh.sirenActive : undefined,
      vehicleHasSiren: veh ? Boolean(veh.spec.hasLightbar) : undefined,
      missionTitle: mission?.title ?? null,
      missionObjective: mission?.objectiveText ?? null,
      missionTimerSec: mission?.timerSec !== null && mission?.timerSec !== undefined
        ? Math.max(0, Math.ceil(mission.timerSec))
        : null,
      missionType: mission?.typeLabel ?? null,
      objectiveDirectionAngle,
      objectiveDistanceM,
      nearbyInteractPrompt,
      playerPos: { x: this.player.x, y: this.player.y },
      playerAngle: this.player.angle,
      minimapDots: dots,
      activeRegionsCount: this.activeRegionsCount,
      completedMissions: this.missionSys.getCompletedIds(),
      availableMissions: this.missionSys.getCatalogStatus(),
      gps: this.gpsMgr ? this.gpsMgr.getSnapshot() : undefined,
      police: policeSnap,
      environment: worldEnvironment.getHudSnapshot(),
    });
  }
}
