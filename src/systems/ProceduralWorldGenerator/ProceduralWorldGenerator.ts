import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { detectSoftwareWebGL } from '../../editor/GlbTopDownConverter';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import type { SignalColor } from '../traffic/TrafficLightSystem';
import { sharedArchGeos } from './BuildingParts';
import { proceduralGrassGenerator } from './GrassGenerator';
import { proceduralMaterialLibrary } from './MaterialLibrary';
import { proceduralCollisionManager } from './ProceduralCollisionManager';
import {
  DEFAULT_PROCEDURAL_OPTIONS,
  type ProceduralBuildingPlacement,
  type ProceduralUrbanObjectPlacement,
  type ProceduralVegetationPlacement,
  type ProceduralWorldData,
  type ProceduralWorldGenerationOptions,
  type ProceduralWorldPerformanceStats,
  type ProceduralWorldPreview,
} from './ProceduralWorldTypes';
import { proceduralRoadObjectGenerator } from './RoadObjectGenerator';
import { proceduralTextureGenerator } from './TextureGenerator';
import { proceduralTrafficObjectGenerator } from './TrafficObjectGenerator';
import { proceduralTreeGenerator } from './TreeGenerator';
import { proceduralWorldDistribution } from './WorldDistribution';
import { WorldChunkManager } from './WorldChunkManager';
import { AtmosphereOverlayPass } from '../WorldEnvironment/LightingSystem';
import { CloudSystem } from '../WorldEnvironment/CloudSystem';
import { FogSystem } from '../WorldEnvironment/FogSystem';
import { RainSystem } from '../WorldEnvironment/RainSystem';
import type { WorldEnvironmentState } from '../WorldEnvironment/EnvironmentTypes';
import { vehicleModelFactory } from '../vehicles/VehicleModelFactory';
import { VehicleRenderer3D, type VehicleRenderState } from '../vehicles/VehicleRenderer3D';
import { CharacterRenderer3D } from '../characters/CharacterRenderer3D';
import type { BloodBurstEvent, CharacterRenderState } from '../characters/CharacterTypes';
import { humanModelBuilder } from '../characters/HumanModelBuilder';
import { humanTextureFactory } from '../characters/HumanTextureFactory';
import type { FireInstance, WaterJetVisual } from '../emergency/EmergencyTypes';
import { EmergencyVfx3D } from '../emergency/EmergencyVfx3D';

export interface WorldCameraSyncState {
  centerX: number;
  centerY: number;
  viewWidth: number;
  viewHeight: number;
  zoom: number;
  pitchDeg?: number;
  yawDeg?: number;
}

/**
 * Facade & 2.5D/3D WebGL renderer for the Procedural World Generator system.
 * Coordinates generation, preview diffs, selective region regeneration,
 * Three.js lighting/shadow pipeline, chunk streaming, and collisions.
 */
export class ProceduralWorldGenerator {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.OrthographicCamera | null = null;
  private pmremTarget: THREE.WebGLRenderTarget | null = null;
  private worldGroup: THREE.Group | null = null;
  private shadowGround: THREE.Mesh | null = null;
  private ambientLight: THREE.AmbientLight | null = null;
  private hemiLight: THREE.HemisphereLight | null = null;
  private dirLight: THREE.DirectionalLight | null = null;
  private chunkMgr: WorldChunkManager | null = null;
  private cloudSys: CloudSystem | null = null;
  private atmospherePass: AtmosphereOverlayPass | null = null;
  private fogSys: FogSystem | null = null;
  private rainSys: RainSystem | null = null;
  private vehicleRenderer3D: VehicleRenderer3D | null = null;
  private characterRenderer3D: CharacterRenderer3D | null = null;
  private emergencyVfx3D: EmergencyVfx3D | null = null;
  private atmosphereEnabled = true;
  private latestEnvState: WorldEnvironmentState | null = null;
  private sunOffset = new THREE.Vector3(320, 520, 240);
  private lastEnvRenderMs = 0;
  private isSoftwareGl = false;
  private startTimeMs = Date.now();
  private lastStats: ProceduralWorldPerformanceStats = {
    activeChunks: 0,
    totalChunks: 0,
    visibleBuildings: 0,
    instancedMeshes: 0,
    totalInstances: 0,
    drawCalls: 0,
    lastBuildMs: 0,
    isSoftwareWebGL: false,
  };

  /**
   * Generates or regenerates procedural world data for the given map and scope,
   * preserving locked & manual edits and syncing collisions/access points.
   */
  generateForMap(
    map: CityMapData,
    partialOpts?: Partial<ProceduralWorldGenerationOptions>
  ): ProceduralWorldData {
    const data = proceduralWorldDistribution.generateWorld(map, partialOpts, map.proceduralWorld);
    map.proceduralWorld = data;
    proceduralCollisionManager.syncCollisionsIntoMap(map, data);
    if (this.chunkMgr) {
      this.chunkMgr.loadData(data, map.regionSize || 800);
    }
    return data;
  }

  /**
   * Computes a non-destructive preview before applying procedural generation to the map.
   */
  previewGeneration(
    map: CityMapData,
    partialOpts?: Partial<ProceduralWorldGenerationOptions>
  ): ProceduralWorldPreview {
    const opts: ProceduralWorldGenerationOptions = {
      ...DEFAULT_PROCEDURAL_OPTIONS,
      ...(map.proceduralWorld?.options ?? {}),
      ...partialOpts,
    };
    const existing = map.proceduralWorld;
    const regionSize = map.regionSize || 800;

    let scopeLabel = 'Todo o Mapa';
    let regionBounds = { minX: 0, minY: 0, maxX: map.width, maxY: map.height };
    if (opts.targetScope === 'region') {
      const rx = opts.targetRegionX ?? 0;
      const ry = opts.targetRegionY ?? 0;
      scopeLabel = `Região (${rx}, ${ry})`;
      regionBounds = {
        minX: rx * regionSize,
        minY: ry * regionSize,
        maxX: Math.min(map.width, (rx + 1) * regionSize),
        maxY: Math.min(map.height, (ry + 1) * regionSize),
      };
    } else if (opts.targetScope === 'bairro') {
      scopeLabel = `Bairro: ${opts.targetBairro ?? 'Centro'}`;
    }

    const previewData = proceduralWorldDistribution.generateWorld(map, opts, existing);
    const oldBIds = new Set((existing?.buildings ?? []).map((b) => b.id));
    const newBIds = new Set(previewData.buildings.map((b) => b.id));

    let preserved = 0;
    let toReplace = 0;
    for (const b of existing?.buildings ?? []) {
      if (newBIds.has(b.id)) preserved++;
      else toReplace++;
    }
    let toAdd = 0;
    for (const b of previewData.buildings) {
      if (!oldBIds.has(b.id)) toAdd++;
    }

    const oldVIds = new Set((existing?.vegetation ?? []).map((v) => v.id));
    const oldUIds = new Set((existing?.urbanObjects ?? []).map((u) => u.id));
    const vegAdded = previewData.vegetation.filter((v) => !oldVIds.has(v.id)).length;
    const urbanAdded = previewData.urbanObjects.filter((u) => !oldUIds.has(u.id)).length;

    const sampleBuildings = previewData.buildings
      .filter((b) => !oldBIds.has(b.id))
      .slice(0, 120);

    return {
      scopeLabel,
      regionBounds,
      buildingsToReplace: toReplace,
      buildingsToAdd: toAdd,
      buildingsPreserved: preserved,
      vegetationToAdd: vegAdded,
      urbanObjectsToAdd: urbanAdded,
      accessPointsCount: previewData.accessPoints.length,
      sampleBuildings,
      data: previewData,
    };
  }

  /**
   * Commits a previously computed preview directly onto the map & loads chunks.
   */
  commitPreview(map: CityMapData, preview: ProceduralWorldPreview): ProceduralWorldData {
    map.proceduralWorld = preview.data;
    proceduralCollisionManager.syncCollisionsIntoMap(map, preview.data);
    if (this.chunkMgr) {
      this.chunkMgr.loadData(preview.data, map.regionSize || 800);
    }
    return preview.data;
  }

  /**
   * Ensures a map has procedural world data (used automatically when launching gameplay/editor).
   */
  ensureGenerated(map: CityMapData): ProceduralWorldData {
    if (map.proceduralWorld && (map.proceduralWorld.buildings.length > 0 || map.proceduralWorld.vegetation.length > 0)) {
      proceduralCollisionManager.syncCollisionsIntoMap(map, map.proceduralWorld);
      if (this.chunkMgr) {
        this.chunkMgr.loadData(map.proceduralWorld, map.regionSize || 800);
      }
      return map.proceduralWorld;
    }
    return this.generateForMap(map, { targetScope: 'full_map' });
  }

  // ===== Manual Editing & Locking Helpers =====

  setBuildingLocked(map: CityMapData, buildingId: string, locked: boolean): void {
    const b = map.proceduralWorld?.buildings.find((x) => x.id === buildingId);
    if (b) b.locked = locked;
  }

  updateBuilding(
    map: CityMapData,
    buildingId: string,
    patch: Partial<ProceduralBuildingPlacement>
  ): ProceduralBuildingPlacement | null {
    const b = map.proceduralWorld?.buildings.find((x) => x.id === buildingId);
    if (!b) return null;
    Object.assign(b, patch);
    b.regionX = Math.floor(b.x / (map.regionSize || 800));
    b.regionY = Math.floor(b.y / (map.regionSize || 800));
    b.heightPx =
      b.category === 'highrise'
        ? 44 + Math.max(0, b.floors - 1) * 33 + 12
        : b.category === 'commercial'
          ? 43 + Math.max(0, b.floors - 1) * 33 + 9
          : b.category === 'public'
            ? b.floors * 35 + 12
            : b.floors * 35 + (b.roofStyle === 'flat_slab' ? 7 : 18);
    if (map.proceduralWorld) {
      map.proceduralWorld.accessPoints = proceduralWorldDistribution.buildInteractiveAccessPoints(
        map.proceduralWorld.buildings
      );
      proceduralCollisionManager.syncCollisionsIntoMap(map, map.proceduralWorld);
      this.chunkMgr?.loadData(map.proceduralWorld, map.regionSize || 800);
    }
    return b;
  }

  removePlacement(map: CityMapData, id: string): boolean {
    if (!map.proceduralWorld) return false;
    const before =
      map.proceduralWorld.buildings.length +
      map.proceduralWorld.vegetation.length +
      map.proceduralWorld.urbanObjects.length;
    map.proceduralWorld.buildings = map.proceduralWorld.buildings.filter((x) => x.id !== id);
    map.proceduralWorld.vegetation = map.proceduralWorld.vegetation.filter((x) => x.id !== id);
    map.proceduralWorld.urbanObjects = map.proceduralWorld.urbanObjects.filter((x) => x.id !== id);
    const after =
      map.proceduralWorld.buildings.length +
      map.proceduralWorld.vegetation.length +
      map.proceduralWorld.urbanObjects.length;
    if (before !== after) {
      map.proceduralWorld.accessPoints = proceduralWorldDistribution.buildInteractiveAccessPoints(
        map.proceduralWorld.buildings
      );
      proceduralCollisionManager.syncCollisionsIntoMap(map, map.proceduralWorld);
      this.chunkMgr?.loadData(map.proceduralWorld, map.regionSize || 800);
      return true;
    }
    return false;
  }

  addManualBuilding(map: CityMapData, b: ProceduralBuildingPlacement): void {
    if (!map.proceduralWorld) {
      map.proceduralWorld = proceduralWorldDistribution.generateWorld(map, {
        enableBuildings: false,
        enableVegetation: false,
        enableUrbanObjects: false,
      });
    }
    b.manual = true;
    b.locked = true;
    map.proceduralWorld.buildings.push(b);
    map.proceduralWorld.accessPoints = proceduralWorldDistribution.buildInteractiveAccessPoints(
      map.proceduralWorld.buildings
    );
    proceduralCollisionManager.syncCollisionsIntoMap(map, map.proceduralWorld);
    this.chunkMgr?.loadData(map.proceduralWorld, map.regionSize || 800);
  }

  addManualVegetation(map: CityMapData, v: ProceduralVegetationPlacement): void {
    if (!map.proceduralWorld) {
      map.proceduralWorld = proceduralWorldDistribution.generateWorld(map, {
        enableBuildings: false,
        enableVegetation: false,
        enableUrbanObjects: false,
      });
    }
    v.manual = true;
    v.locked = true;
    map.proceduralWorld.vegetation.push(v);
    proceduralCollisionManager.syncCollisionsIntoMap(map, map.proceduralWorld);
    this.chunkMgr?.loadData(map.proceduralWorld, map.regionSize || 800);
  }

  addManualUrbanObject(map: CityMapData, u: ProceduralUrbanObjectPlacement): void {
    if (!map.proceduralWorld) {
      map.proceduralWorld = proceduralWorldDistribution.generateWorld(map, {
        enableBuildings: false,
        enableVegetation: false,
        enableUrbanObjects: false,
      });
    }
    u.manual = true;
    u.locked = true;
    map.proceduralWorld.urbanObjects.push(u);
    proceduralCollisionManager.syncCollisionsIntoMap(map, map.proceduralWorld);
    this.chunkMgr?.loadData(map.proceduralWorld, map.regionSize || 800);
  }

  isViewportMounted(): boolean {
    return this.renderer !== null && this.scene !== null;
  }

  // ===== Three.js 2.5D Viewport Lifecycle =====

  mountViewport(canvas: HTMLCanvasElement, width: number, height: number): boolean {
    this.unmountViewport();
    try {
      this.isSoftwareGl = detectSoftwareWebGL();
      const renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: !this.isSoftwareGl,
        powerPreference: 'high-performance',
      });
      renderer.setClearColor(0x000000, 0);
      renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(Math.max(1, width), Math.max(1, height), false);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.shadowMap.enabled = !this.isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      proceduralTextureGenerator.setMaxAnisotropy(
        this.isSoftwareGl ? 1 : Math.min(8, renderer.capabilities.getMaxAnisotropy())
      );
      humanTextureFactory.setMaxAnisotropy(
        this.isSoftwareGl ? 1 : Math.min(8, renderer.capabilities.getMaxAnisotropy())
      );

      const scene = new THREE.Scene();
      if (!this.isSoftwareGl) {
        const pmrem = new THREE.PMREMGenerator(renderer);
        this.pmremTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
        scene.environment = this.pmremTarget.texture;
        pmrem.dispose();
      }

      // Dynamic ambient + hemisphere + directional sun/moon lighting rig
      const ambient = new THREE.AmbientLight(0xeef5ff, 0.45);
      scene.add(ambient);

      const hemi = new THREE.HemisphereLight(0xdbeafe, 0x475569, 0.85);
      scene.add(hemi);

      const dirLight = new THREE.DirectionalLight(0xfff5e4, 1.55);
      dirLight.position.set(320, 520, 240);
      dirLight.castShadow = !this.isSoftwareGl;
      if (dirLight.castShadow) {
        dirLight.shadow.mapSize.set(2048, 2048);
        dirLight.shadow.camera.near = 20;
        dirLight.shadow.camera.far = 2000;
        const d = 460;
        dirLight.shadow.camera.left = -d;
        dirLight.shadow.camera.right = d;
        dirLight.shadow.camera.top = d;
        dirLight.shadow.camera.bottom = -d;
        dirLight.shadow.bias = -0.0004;
        dirLight.shadow.normalBias = 0.02;
      }
      scene.add(dirLight);
      scene.add(dirLight.target);

      // Ground shadow catcher plane (transparent except where 3D buildings/trees/characters cast shadows!)
      const shadowGeo = new THREE.PlaneGeometry(1800, 1800);
      shadowGeo.rotateX(-Math.PI / 2);
      const shadowMat = new THREE.ShadowMaterial({ opacity: 0.32 });
      const shadowGround = new THREE.Mesh(shadowGeo, shadowMat);
      shadowGround.position.y = 0.08;
      shadowGround.receiveShadow = true;
      scene.add(shadowGround);

      const worldGroup = new THREE.Group();
      scene.add(worldGroup);

      // Atmospheric weather & day/night layers
      const cloudSys = new CloudSystem();
      const atmospherePass = new AtmosphereOverlayPass();
      const fogSys = new FogSystem();
      const rainSys = new RainSystem(this.isSoftwareGl);
      scene.add(cloudSys.getObject());
      scene.add(atmospherePass.getObject());
      scene.add(fogSys.getObject());
      scene.add(rainSys.group);

      const camera = new THREE.OrthographicCamera(-400, 400, 300, -300, 1, 4500);

      this.renderer = renderer;
      this.scene = scene;
      this.camera = camera;
      this.ambientLight = ambient;
      this.hemiLight = hemi;
      this.dirLight = dirLight;
      this.shadowGround = shadowGround;
      this.worldGroup = worldGroup;
      this.cloudSys = cloudSys;
      this.atmospherePass = atmospherePass;
      this.fogSys = fogSys;
      this.rainSys = rainSys;
      this.vehicleRenderer3D = new VehicleRenderer3D(worldGroup, !this.isSoftwareGl);
      this.characterRenderer3D = new CharacterRenderer3D(worldGroup, !this.isSoftwareGl);
      this.emergencyVfx3D = new EmergencyVfx3D(scene);
      this.chunkMgr = new WorldChunkManager(worldGroup, !this.isSoftwareGl);
      this.startTimeMs = Date.now();
      this.lastEnvRenderMs = Date.now();
      return true;
    } catch {
      return false;
    }
  }

  setAtmosphereEnabled(enabled: boolean): void {
    this.atmosphereEnabled = enabled;
    if (!enabled && this.renderer) {
      // Restore neutral crisp daylight rig for Map Editor
      this.renderer.toneMappingExposure = 1.05;
      if (this.ambientLight) {
        this.ambientLight.color.setHex(0xffffff);
        this.ambientLight.intensity = 0.45;
      }
      if (this.hemiLight) {
        this.hemiLight.color.setHex(0xdbeafe);
        this.hemiLight.groundColor.setHex(0x475569);
        this.hemiLight.intensity = 0.85;
      }
      if (this.dirLight) {
        this.dirLight.color.setHex(0xfff5e4);
        this.dirLight.intensity = 1.55;
      }
      this.sunOffset.set(320, 520, 240);
      if (this.shadowGround) {
        (this.shadowGround.material as THREE.ShadowMaterial).opacity = 0.32;
      }
    }
  }

  applyEnvironmentState(state: WorldEnvironmentState): void {
    this.latestEnvState = state;
    if (!this.atmosphereEnabled) return;

    const l = state.lighting;
    if (this.ambientLight) {
      this.ambientLight.color.setHex(l.ambientColorHex);
      this.ambientLight.intensity = l.ambientIntensity;
    }
    if (this.hemiLight) {
      this.hemiLight.color.setHex(l.hemiSkyColorHex);
      this.hemiLight.groundColor.setHex(l.hemiGroundColorHex);
      this.hemiLight.intensity = l.hemiIntensity;
    }
    if (this.dirLight) {
      // During daytime follow sun arc; at night switch directional light gently to moonlight
      const useSun = l.sunIntensity >= l.moonIntensity * 0.6;
      if (useSun) {
        this.dirLight.color.setHex(l.sunColorHex);
        this.dirLight.intensity = l.sunIntensity;
        this.sunOffset.set(l.sunDirection.x, l.sunDirection.y, l.sunDirection.z);
      } else {
        this.dirLight.color.setHex(0x93c5fd);
        this.dirLight.intensity = l.moonIntensity;
        this.sunOffset.set(l.moonDirection.x, l.moonDirection.y, l.moonDirection.z);
      }
    }
    if (this.shadowGround) {
      (this.shadowGround.material as THREE.ShadowMaterial).opacity = l.shadowOpacity;
    }
    if (this.renderer) {
      this.renderer.toneMappingExposure = l.exposure;
    }
  }

  resizeViewport(width: number, height: number): void {
    if (!this.renderer) return;
    this.renderer.setSize(Math.max(1, width), Math.max(1, height), false);
  }

  syncMapToViewport(map: CityMapData): void {
    const data = this.ensureGenerated(map);
    this.chunkMgr?.loadData(data, map.regionSize || 800);
  }

  renderFrame(
    camSync: WorldCameraSyncState,
    signalLookup?: (nodeId: string, axis: 'ew' | 'ns') => SignalColor,
    vehicles?: VehicleRenderState[],
    characters?: CharacterRenderState[],
    bloodEvents?: BloodBurstEvent[],
    rainIntensity?: number,
    activeFires?: FireInstance[],
    waterJets?: WaterJetVisual[]
  ): ProceduralWorldPerformanceStats {
    if (!this.renderer || !this.scene || !this.camera || !this.chunkMgr) {
      return this.lastStats;
    }

    const elapsedSec = (Date.now() - this.startTimeMs) * 0.001;
    proceduralMaterialLibrary.updateTime(elapsedSec);

    const pitchDeg = camSync.pitchDeg ?? 57;
    const yawDeg = camSync.yawDeg ?? 0;
    const pitchRad = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(pitchDeg, 22, 88));
    const yawRad = THREE.MathUtils.degToRad(yawDeg);
    const sinP = Math.sin(pitchRad);

    const halfW = (camSync.viewWidth / Math.max(0.15, camSync.zoom)) * 0.5;
    const halfH = (camSync.viewHeight / Math.max(0.15, camSync.zoom)) * 0.5 * sinP;

    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.camera.updateProjectionMatrix();

    const dist = 1350;
    const horizDist = dist * Math.cos(pitchRad);
    const camX = camSync.centerX + Math.sin(yawRad) * horizDist;
    const camZ = camSync.centerY + Math.cos(yawRad) * horizDist;
    this.camera.position.set(camX, dist * sinP, camZ);
    this.camera.lookAt(camSync.centerX, 0, camSync.centerY);

    const nowMs = Date.now();
    const envDt = Math.min(0.1, Math.max(0.001, (nowMs - this.lastEnvRenderMs) * 0.001));
    this.lastEnvRenderMs = nowMs;

    if (this.dirLight) {
      this.dirLight.position.set(
        camSync.centerX + this.sunOffset.x,
        this.sunOffset.y,
        camSync.centerY + this.sunOffset.z
      );
      this.dirLight.target.position.set(camSync.centerX, 0, camSync.centerY);
    }
    if (this.shadowGround) {
      this.shadowGround.position.set(camSync.centerX, 0.08, camSync.centerY);
    }

    const viewWorldW = camSync.viewWidth / Math.max(0.15, camSync.zoom);
    const viewWorldH = camSync.viewHeight / Math.max(0.15, camSync.zoom);
    const env = this.latestEnvState;
    const fxEnabled = this.atmosphereEnabled && env !== null && env.settings.enableEffects;

    if (this.cloudSys) {
      this.cloudSys.update(envDt, this.camera, camSync.centerX, camSync.centerY, viewWorldW, viewWorldH, {
        enabled: fxEnabled && Boolean(env?.settings.enableClouds),
        coverage: env?.weather.cloudCoverage ?? 0,
        windSpeed: env?.weather.windSpeed ?? 0,
        windAngleRad: env?.weather.windAngleRad ?? 0,
        stormIntensity: env?.weather.stormIntensity ?? 0,
        nightFactor: env?.lighting.nightFactor ?? 0,
        lightningFlash: env?.weather.lightningFlash ?? 0,
      });
    }
    if (this.atmospherePass && env) {
      this.atmospherePass.update(
        envDt,
        this.camera,
        camSync.centerX,
        camSync.centerY,
        viewWorldW,
        viewWorldH,
        env.lighting,
        env.weather.lightningFlash,
        this.atmosphereEnabled
      );
    } else if (this.atmospherePass) {
      this.atmospherePass.getObject().visible = false;
    }
    if (this.fogSys) {
      this.fogSys.update(envDt, this.camera, {
        enabled: fxEnabled && Boolean(env?.settings.enableFog),
        density: env?.weather.fogDensity ?? 0,
        skyColorHex: env?.lighting.skyColorHex ?? 0x94a3b8,
        horizonTintHex: env?.lighting.horizonTintHex ?? 0xcbd5e1,
        nightFactor: env?.lighting.nightFactor ?? 0,
        lightningFlash: env?.weather.lightningFlash ?? 0,
      });
    }
    if (this.rainSys) {
      this.rainSys.update(envDt, camSync.centerX, camSync.centerY, viewWorldW, viewWorldH, {
        enabled: fxEnabled,
        rainIntensity: env?.weather.rainIntensity ?? 0,
        windSpeed: env?.weather.windSpeed ?? 0,
        windAngleRad: env?.weather.windAngleRad ?? 0,
        nightFactor: env?.lighting.nightFactor ?? 0,
        lightningFlash: env?.weather.lightningFlash ?? 0,
      });
    }

    const stats = this.chunkMgr.updateVisibility(
      this.camera,
      camSync.centerX,
      camSync.centerY,
      camSync.zoom,
      signalLookup
    );
    this.vehicleRenderer3D?.sync(
      envDt,
      vehicles ?? [],
      camSync.centerX,
      camSync.centerY,
      viewWorldW,
      viewWorldH,
      camSync.zoom
    );
    if (bloodEvents && bloodEvents.length > 0) {
      this.characterRenderer3D?.spawnBloodBursts(bloodEvents);
    }
    this.characterRenderer3D?.sync(
      envDt,
      characters ?? [],
      camSync.centerX,
      camSync.centerY,
      viewWorldW,
      viewWorldH,
      camSync.zoom,
      rainIntensity ?? env?.weather.rainIntensity ?? 0
    );
    this.emergencyVfx3D?.update(envDt, activeFires ?? [], waterJets ?? []);
    this.renderer.render(this.scene, this.camera);
    stats.drawCalls = this.renderer.info.render.calls;
    stats.isSoftwareWebGL = this.isSoftwareGl;
    this.lastStats = stats;
    return stats;
  }

  getLastStats(): ProceduralWorldPerformanceStats {
    return this.lastStats;
  }

  unmountViewport(): void {
    this.chunkMgr?.clearAllChunks();
    this.chunkMgr = null;
    this.cloudSys?.dispose();
    this.cloudSys = null;
    this.atmospherePass?.dispose();
    this.atmospherePass = null;
    this.fogSys?.dispose();
    this.fogSys = null;
    this.rainSys?.dispose();
    this.rainSys = null;
    this.vehicleRenderer3D?.dispose();
    this.vehicleRenderer3D = null;
    this.characterRenderer3D?.dispose();
    this.characterRenderer3D = null;
    this.emergencyVfx3D?.dispose();
    this.emergencyVfx3D = null;
    if (this.shadowGround) {
      this.shadowGround.geometry.dispose();
      (this.shadowGround.material as THREE.Material).dispose();
      this.shadowGround = null;
    }
    this.pmremTarget?.dispose();
    this.pmremTarget = null;
    this.renderer?.dispose();
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.ambientLight = null;
    this.hemiLight = null;
    this.dirLight = null;
    this.worldGroup = null;
  }

  disposeSharedResources(): void {
    this.unmountViewport();
    sharedArchGeos.dispose();
    proceduralTreeGenerator.disposeAll();
    proceduralGrassGenerator.disposeAll();
    proceduralRoadObjectGenerator.disposeAll();
    proceduralTrafficObjectGenerator.disposeAll();
    proceduralMaterialLibrary.disposeAll();
    proceduralTextureGenerator.disposeAll();
    vehicleModelFactory.disposeAll();
    humanModelBuilder.disposeAll();
  }
}

export const proceduralWorldGenerator = new ProceduralWorldGenerator();
