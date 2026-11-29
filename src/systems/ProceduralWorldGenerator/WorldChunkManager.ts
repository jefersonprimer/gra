import * as THREE from 'three';
import type { SignalColor } from '../traffic/TrafficLightSystem';
import { proceduralBuildingGenerator } from './BuildingGenerator';
import { proceduralGrassGenerator } from './GrassGenerator';
import { proceduralMaterialLibrary } from './MaterialLibrary';
import type {
  LodTier,
  ProceduralBuildingPlacement,
  ProceduralUrbanObjectPlacement,
  ProceduralVegetationPlacement,
  ProceduralWorldData,
  ProceduralWorldPerformanceStats,
  TreeSpecies,
} from './ProceduralWorldTypes';
import { proceduralRoadObjectGenerator } from './RoadObjectGenerator';
import {
  proceduralTrafficObjectGenerator,
  type LiveTrafficSignalVisual,
} from './TrafficObjectGenerator';
import { proceduralTreeGenerator } from './TreeGenerator';

interface ChunkBucketData {
  rx: number;
  ry: number;
  boundsMinX: number;
  boundsMinZ: number;
  boundsMaxX: number;
  boundsMaxZ: number;
  buildings: ProceduralBuildingPlacement[];
  vegetation: ProceduralVegetationPlacement[];
  urbanObjects: ProceduralUrbanObjectPlacement[];
}

interface ActiveChunkRuntime {
  key: string;
  rx: number;
  ry: number;
  lod: LodTier;
  root: THREE.Group;
  instancedMeshes: THREE.InstancedMesh[];
  liveSignals: LiveTrafficSignalVisual[];
  buildingCount: number;
  instanceCount: number;
}

const TEMP_MAT = new THREE.Matrix4();
const TEMP_POS = new THREE.Vector3();
const TEMP_QUAT = new THREE.Quaternion();
const TEMP_EULER = new THREE.Euler();
const TEMP_SCALE = new THREE.Vector3();
const TEMP_COLOR = new THREE.Color();
const CHUNK_BOX = new THREE.Box3();

/**
 * Streams 800x800 Three.js world chunks with:
 * - InstancedMesh batching for vegetation & urban props
 * - Near vs Far LOD switching
 * - Camera Frustum Culling & distant chunk unloading
 * - Live traffic signal synchronization
 */
export class WorldChunkManager {
  private parentGroup: THREE.Group;
  private regionSize = 800;
  private buckets = new Map<string, ChunkBucketData>();
  private activeChunks = new Map<string, ActiveChunkRuntime>();
  private frustum = new THREE.Frustum();
  private projScreenMatrix = new THREE.Matrix4();
  private lastBuildMs = 0;
  private enableShadows = true;

  constructor(parentGroup: THREE.Group, enableShadows = true) {
    this.parentGroup = parentGroup;
    this.enableShadows = enableShadows;
  }

  setEnableShadows(enabled: boolean): void {
    this.enableShadows = enabled;
  }

  loadData(data: ProceduralWorldData, regionSize: number): void {
    this.clearAllChunks();
    this.buckets.clear();
    this.regionSize = Math.max(200, regionSize || 800);

    const ensureBucket = (rx: number, ry: number): ChunkBucketData => {
      const key = `${rx},${ry}`;
      let b = this.buckets.get(key);
      if (!b) {
        b = {
          rx,
          ry,
          boundsMinX: rx * this.regionSize,
          boundsMinZ: ry * this.regionSize,
          boundsMaxX: (rx + 1) * this.regionSize,
          boundsMaxZ: (ry + 1) * this.regionSize,
          buildings: [],
          vegetation: [],
          urbanObjects: [],
        };
        this.buckets.set(key, b);
      }
      return b;
    };

    for (const b of data.buildings) {
      ensureBucket(b.regionX, b.regionY).buildings.push(b);
    }
    for (const v of data.vegetation) {
      ensureBucket(v.regionX, v.regionY).vegetation.push(v);
    }
    for (const u of data.urbanObjects) {
      ensureBucket(u.regionX, u.regionY).urbanObjects.push(u);
    }
  }

  updateVisibility(
    camera: THREE.Camera,
    focusX: number,
    focusZ: number,
    zoom: number,
    signalLookup?: (nodeId: string, axis: 'ew' | 'ns') => SignalColor
  ): ProceduralWorldPerformanceStats {
    const crx = Math.floor(focusX / this.regionSize);
    const cry = Math.floor(focusZ / this.regionSize);
    const ringRadius = zoom < 0.4 ? 2 : 1;

    camera.updateMatrixWorld();
    this.projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreenMatrix);

    const desiredLod: LodTier = zoom < 0.3 ? 'far' : zoom < 0.56 ? 'mid' : 'near';
    const keepKeys = new Set<string>();
    const pendingMounts: Array<{ key: string; bucket: ChunkBucketData; lod: LodTier; distSq: number; swap: boolean }> = [];

    for (let dy = -ringRadius; dy <= ringRadius; dy++) {
      for (let dx = -ringRadius; dx <= ringRadius; dx++) {
        const rx = crx + dx;
        const ry = cry + dy;
        const key = `${rx},${ry}`;
        const bucket = this.buckets.get(key);
        if (!bucket) continue;

        CHUNK_BOX.min.set(bucket.boundsMinX - 80, -10, bucket.boundsMinZ - 80);
        CHUNK_BOX.max.set(bucket.boundsMaxX + 80, 640, bucket.boundsMaxZ + 80);
        if (!this.frustum.intersectsBox(CHUNK_BOX)) {
          continue;
        }
        keepKeys.add(key);

        const existing = this.activeChunks.get(key);
        const manhattan = Math.abs(dx) + Math.abs(dy);
        const chunkLod: LodTier =
          desiredLod === 'far' || Math.abs(dx) > 1 || Math.abs(dy) > 1
            ? 'far'
            : desiredLod === 'mid' || manhattan > 1
              ? 'mid'
              : 'near';
        if (!existing || existing.lod !== chunkLod) {
          pendingMounts.push({
            key,
            bucket,
            lod: chunkLod,
            distSq: dx * dx + dy * dy,
            swap: Boolean(existing),
          });
        }
      }
    }

    // Unload distant or off-frustum chunks first to free memory immediately
    for (const key of Array.from(this.activeChunks.keys())) {
      if (!keepKeys.has(key)) {
        this.unloadChunk(key);
      }
    }

    // Progressive mount budget: prioritize nearest chunks; allow up to 4 on initial frame
    pendingMounts.sort((a, b) => a.distSq - b.distSq);
    const maxMounts = this.activeChunks.size === 0 ? 4 : 2;
    for (let i = 0; i < Math.min(pendingMounts.length, maxMounts); i++) {
      const m = pendingMounts[i];
      if (m.swap) this.unloadChunk(m.key);
      this.mountChunk(m.key, m.bucket, m.lod);
    }

    // Update live 3-state traffic signal bulbs
    let visibleBuildings = 0;
    let instancedMeshes = 0;
    let totalInstances = 0;
    this.activeChunks.forEach((chunk) => {
      visibleBuildings += chunk.buildingCount;
      instancedMeshes += chunk.instancedMeshes.length;
      totalInstances += chunk.instanceCount;
      if (signalLookup) {
        for (const sig of chunk.liveSignals) {
          const color = signalLookup(sig.nodeId, sig.axis);
          proceduralTrafficObjectGenerator.updateSignalVisual(sig, color);
        }
      }
    });

    return {
      activeChunks: this.activeChunks.size,
      totalChunks: this.buckets.size,
      visibleBuildings,
      instancedMeshes,
      totalInstances,
      drawCalls: visibleBuildings * 6 + instancedMeshes,
      lastBuildMs: this.lastBuildMs,
      isSoftwareWebGL: !this.enableShadows,
    };
  }

  private mountChunk(key: string, bucket: ChunkBucketData, lod: LodTier): void {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const root = new THREE.Group();
    root.name = `chunk_${key}`;

    const instancedMeshes: THREE.InstancedMesh[] = [];
    const liveSignals: LiveTrafficSignalVisual[] = [];
    let instanceCount = 0;

    // 1. Buildings (multi-part or far LOD proxy)
    for (const b of bucket.buildings) {
      const grp = proceduralBuildingGenerator.buildBuilding(b, lod);
      if (!this.enableShadows || lod === 'far') {
        grp.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            obj.castShadow = false;
          }
        });
      }
      root.add(grp);
    }

    // 2. Instanced Vegetation (Trees by species + Bushes + Hedges + Grass + Flowers + Planters)
    const treesBySpecies = new Map<TreeSpecies, ProceduralVegetationPlacement[]>();
    const bushes: ProceduralVegetationPlacement[] = [];
    const hedges: ProceduralVegetationPlacement[] = [];
    const grasses: ProceduralVegetationPlacement[] = [];
    const flowers: ProceduralVegetationPlacement[] = [];
    const planters: ProceduralVegetationPlacement[] = [];

    for (const v of bucket.vegetation) {
      if (v.kind === 'tree' || v.kind === 'forest_cluster') {
        const sp = v.species ?? 'urbana_copa';
        let arr = treesBySpecies.get(sp);
        if (!arr) {
          arr = [];
          treesBySpecies.set(sp, arr);
        }
        arr.push(v);
      } else if (v.kind === 'bush') {
        bushes.push(v);
      } else if (v.kind === 'hedge') {
        if (lod !== 'far') hedges.push(v);
      } else if (v.kind === 'grass_tuft') {
        if (lod === 'near') grasses.push(v);
      } else if (v.kind === 'flower_bed') {
        if (lod === 'near') flowers.push(v);
      } else if (v.kind === 'ornamental_pot') {
        if (lod === 'near') planters.push(v);
      }
    }

    const trunkMat = proceduralMaterialLibrary.getBarkMaterial(0x5c3d28);
    treesBySpecies.forEach((items, species) => {
      if (items.length === 0) return;
      const tpl = proceduralTreeGenerator.getTemplate(species);
      const canopyMat = proceduralMaterialLibrary.getFoliageMaterial(0xffffff, 1.4, true);

      const trunkInst = new THREE.InstancedMesh(tpl.trunkGeo, trunkMat, items.length);
      const canopyInst = new THREE.InstancedMesh(tpl.canopyGeo, canopyMat, items.length);
      trunkInst.castShadow = this.enableShadows && lod === 'near';
      trunkInst.receiveShadow = true;
      canopyInst.castShadow = this.enableShadows && lod === 'near';
      canopyInst.receiveShadow = true;

      items.forEach((item, idx) => {
        TEMP_POS.set(item.x, 0, item.y);
        TEMP_EULER.set(0, -item.rotation, 0);
        TEMP_QUAT.setFromEuler(TEMP_EULER);
        TEMP_SCALE.set(item.scale, item.scale * item.heightScale, item.scale);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        trunkInst.setMatrixAt(idx, TEMP_MAT);
        canopyInst.setMatrixAt(idx, TEMP_MAT);
        TEMP_COLOR.setHex(item.tintColor || tpl.defaultCanopyColor);
        canopyInst.setColorAt(idx, TEMP_COLOR);
      });
      trunkInst.instanceMatrix.needsUpdate = true;
      canopyInst.instanceMatrix.needsUpdate = true;
      if (canopyInst.instanceColor) canopyInst.instanceColor.needsUpdate = true;
      trunkInst.computeBoundingSphere();
      canopyInst.computeBoundingSphere();
      root.add(trunkInst, canopyInst);
      instancedMeshes.push(trunkInst, canopyInst);
      instanceCount += items.length * 2;
    });

    if (bushes.length > 0) {
      const mesh = this.createVegetationInstance(
        proceduralGrassGenerator.getBushGeometry(),
        proceduralMaterialLibrary.getFoliageMaterial(0xffffff, 1.0, true),
        bushes,
        this.enableShadows && lod === 'near'
      );
      root.add(mesh);
      instancedMeshes.push(mesh);
      instanceCount += bushes.length;
    }

    if (hedges.length > 0) {
      const mesh = this.createVegetationInstance(
        proceduralGrassGenerator.getHedgeGeometry(),
        proceduralMaterialLibrary.getFoliageMaterial(0xffffff, 0.7, true),
        hedges,
        this.enableShadows && lod === 'near'
      );
      root.add(mesh);
      instancedMeshes.push(mesh);
      instanceCount += hedges.length;
    }

    if (grasses.length > 0) {
      const mesh = this.createVegetationInstance(
        proceduralGrassGenerator.getGrassTuftGeometry(),
        proceduralMaterialLibrary.getGrassBladeMaterial(0xffffff),
        grasses,
        false
      );
      root.add(mesh);
      instancedMeshes.push(mesh);
      instanceCount += grasses.length;
    }

    if (flowers.length > 0) {
      const { stemGeo, headGeo } = proceduralGrassGenerator.getFlowerGeometries();
      const stemMesh = this.createVegetationInstance(
        stemGeo,
        proceduralMaterialLibrary.getGrassBladeMaterial(0x3f8f29),
        flowers,
        false,
        true
      );
      const headMesh = this.createVegetationInstance(
        headGeo,
        proceduralMaterialLibrary.getFoliageMaterial(0xffffff, 1.6),
        flowers,
        false
      );
      root.add(stemMesh, headMesh);
      instancedMeshes.push(stemMesh, headMesh);
      instanceCount += flowers.length * 2;
    }

    if (planters.length > 0) {
      const { baseGeo, foliageGeo } = proceduralGrassGenerator.getOrnamentalPlanterGeometries();
      const baseMesh = this.createVegetationInstance(
        baseGeo,
        proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0xcbd5e1),
        planters,
        this.enableShadows,
        true
      );
      const folMesh = this.createVegetationInstance(
        foliageGeo,
        proceduralMaterialLibrary.getFoliageMaterial(0x16a34a, 0.8),
        planters,
        this.enableShadows,
        true
      );
      root.add(baseMesh, folMesh);
      instancedMeshes.push(baseMesh, folMesh);
      instanceCount += planters.length * 2;
    }

    // 3. Urban Objects (Instanced furniture + Live 3-state Traffic Signals + Stretched walls/fences)
    const instBuckets = new Map<string, ProceduralUrbanObjectPlacement[]>();
    const addToUrbanInst = (k: string, u: ProceduralUrbanObjectPlacement) => {
      let arr = instBuckets.get(k);
      if (!arr) {
        arr = [];
        instBuckets.set(k, arr);
      }
      arr.push(u);
    };

    for (const u of bucket.urbanObjects) {
      if (u.kind === 'traffic_signal') {
        const sigVis = proceduralTrafficObjectGenerator.buildFunctionalTrafficSignal(u);
        root.add(sigVis.group);
        liveSignals.push(sigVis);
      } else if (u.kind === 'wall' || u.kind === 'fence' || u.kind === 'gate') {
        if (lod === 'near') {
          root.add(proceduralRoadObjectGenerator.buildStandaloneObject(u));
        }
      } else if (u.kind === 'streetlight' || u.kind === 'bus_shelter') {
        addToUrbanInst(u.kind, u);
      } else if (lod === 'near') {
        addToUrbanInst(u.kind, u);
      }
    }

    const pushDualUrban = (
      items: ProceduralUrbanObjectPlacement[],
      primaryGeo: THREE.BufferGeometry,
      accentGeo: THREE.BufferGeometry,
      primaryMat: THREE.Material,
      accentMat: THREE.Material,
      castShadow: boolean
    ) => {
      const m1 = new THREE.InstancedMesh(primaryGeo, primaryMat, items.length);
      const m2 = new THREE.InstancedMesh(accentGeo, accentMat, items.length);
      m1.castShadow = castShadow && this.enableShadows;
      m1.receiveShadow = true;
      items.forEach((item, idx) => {
        TEMP_POS.set(item.x, 0, item.y);
        TEMP_EULER.set(0, -item.rotation, 0);
        TEMP_QUAT.setFromEuler(TEMP_EULER);
        TEMP_SCALE.setScalar(item.scale || 1);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        m1.setMatrixAt(idx, TEMP_MAT);
        m2.setMatrixAt(idx, TEMP_MAT);
      });
      m1.instanceMatrix.needsUpdate = true;
      m2.instanceMatrix.needsUpdate = true;
      m1.computeBoundingSphere();
      m2.computeBoundingSphere();
      root.add(m1, m2);
      instancedMeshes.push(m1, m2);
      instanceCount += items.length * 2;
    };

    const streetlights = instBuckets.get('streetlight');
    if (streetlights?.length) {
      const tpl = proceduralRoadObjectGenerator.getStreetlightTemplate();
      pushDualUrban(
        streetlights,
        tpl.primaryGeo,
        tpl.accentGeo,
        proceduralMaterialLibrary.getSolidMaterial(0x475569, { metalness: 0.6, roughness: 0.35 }),
        proceduralMaterialLibrary.getStreetLampBulbMaterial(),
        lod === 'near'
      );
    }

    const hydrants = instBuckets.get('hydrant');
    if (hydrants?.length) {
      const tpl = proceduralRoadObjectGenerator.getHydrantTemplate();
      pushDualUrban(
        hydrants,
        tpl.primaryGeo,
        tpl.accentGeo,
        proceduralMaterialLibrary.getSolidMaterial(0xdc2626, { roughness: 0.4 }),
        proceduralMaterialLibrary.getSolidMaterial(0xe2e8f0, { metalness: 0.5 }),
        true
      );
    }

    const bins = instBuckets.get('trash_bin');
    if (bins?.length) {
      const tpl = proceduralRoadObjectGenerator.getTrashBinTemplate();
      pushDualUrban(
        bins,
        tpl.primaryGeo,
        tpl.accentGeo,
        proceduralMaterialLibrary.getSolidMaterial(0x1e293b, { metalness: 0.35 }),
        proceduralMaterialLibrary.getSolidMaterial(0x16a34a, { roughness: 0.55 }),
        false
      );
    }

    const benches = instBuckets.get('bench');
    if (benches?.length) {
      const tpl = proceduralRoadObjectGenerator.getBenchTemplate();
      pushDualUrban(
        benches,
        tpl.primaryGeo,
        tpl.accentGeo,
        proceduralMaterialLibrary.getSurfaceMaterial('wood', 0x92400e),
        proceduralMaterialLibrary.getSolidMaterial(0x1e293b, { metalness: 0.5 }),
        true
      );
    }

    const shelters = instBuckets.get('bus_shelter');
    if (shelters?.length) {
      const tpl = proceduralRoadObjectGenerator.getBusShelterTemplate();
      pushDualUrban(
        shelters,
        tpl.primaryGeo,
        tpl.accentGeo,
        proceduralMaterialLibrary.getSolidMaterial(0x334155, { metalness: 0.45 }),
        proceduralMaterialLibrary.getSolidMaterial(0x0284c7, { roughness: 0.35 }),
        true
      );
    }

    const powerBoxes = instBuckets.get('power_box');
    if (powerBoxes?.length) {
      const tpl = proceduralRoadObjectGenerator.getPowerBoxTemplate();
      pushDualUrban(
        powerBoxes,
        tpl.primaryGeo,
        tpl.accentGeo,
        proceduralMaterialLibrary.getSolidMaterial(0x64748b, { roughness: 0.65 }),
        proceduralMaterialLibrary.getSolidMaterial(0xfacc15, { roughness: 0.4 }),
        true
      );
    }

    const manholes = instBuckets.get('manhole');
    if (manholes?.length) {
      const tpl = proceduralRoadObjectGenerator.getManholeTemplate();
      pushDualUrban(
        manholes,
        tpl.primaryGeo,
        tpl.accentGeo,
        proceduralMaterialLibrary.getSolidMaterial(0x475569, { roughness: 0.8 }),
        proceduralMaterialLibrary.getSolidMaterial(0x1e293b, { metalness: 0.45, roughness: 0.7 }),
        false
      );
    }

    const speedBumps = instBuckets.get('speed_bump');
    if (speedBumps?.length) {
      const mesh = this.createUrbanSingleInstance(
        proceduralTrafficObjectGenerator.getSpeedBumpGeometry(),
        proceduralMaterialLibrary.getSolidMaterial(0xeab308, { roughness: 0.72 }),
        speedBumps,
        false
      );
      root.add(mesh);
      instancedMeshes.push(mesh);
      instanceCount += speedBumps.length;
    }

    const crosswalks = instBuckets.get('crosswalk');
    if (crosswalks?.length) {
      const mesh = this.createUrbanSingleInstance(
        proceduralTrafficObjectGenerator.getCrosswalkGeometry(),
        proceduralMaterialLibrary.getSolidMaterial(0xf8fafc, { roughness: 0.78 }),
        crosswalks,
        false
      );
      root.add(mesh);
      instancedMeshes.push(mesh);
      instanceCount += crosswalks.length;
    }

    const trafficSigns = instBuckets.get('traffic_sign');
    if (trafficSigns?.length) {
      const geos = proceduralTrafficObjectGenerator.getTrafficSignGeometries();
      pushDualUrban(
        trafficSigns,
        geos.poleGeo,
        geos.stopFaceGeo,
        proceduralMaterialLibrary.getSolidMaterial(0x94a3b8, { metalness: 0.6 }),
        proceduralMaterialLibrary.getSolidMaterial(0xdc2626, { roughness: 0.45 }),
        true
      );
    }

    const streetSigns = instBuckets.get('street_sign');
    if (streetSigns?.length) {
      const geos = proceduralTrafficObjectGenerator.getTrafficSignGeometries();
      pushDualUrban(
        streetSigns,
        geos.poleGeo,
        geos.streetPlateGeo,
        proceduralMaterialLibrary.getSolidMaterial(0x94a3b8, { metalness: 0.6 }),
        proceduralMaterialLibrary.getSolidMaterial(0x1d4ed8, { roughness: 0.45 }),
        true
      );
    }

    this.parentGroup.add(root);
    this.activeChunks.set(key, {
      key,
      rx: bucket.rx,
      ry: bucket.ry,
      lod,
      root,
      instancedMeshes,
      liveSignals,
      buildingCount: bucket.buildings.length,
      instanceCount,
    });

    if (typeof performance !== 'undefined') {
      this.lastBuildMs = Math.round((performance.now() - t0) * 100) / 100;
    }
  }

  private createVegetationInstance(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    items: ProceduralVegetationPlacement[],
    castShadow: boolean,
    ignoreTint = false
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    items.forEach((item, idx) => {
      TEMP_POS.set(item.x, 0, item.y);
      TEMP_EULER.set(0, -item.rotation, 0);
      TEMP_QUAT.setFromEuler(TEMP_EULER);
      TEMP_SCALE.set(item.scale, item.scale * item.heightScale, item.scale);
      TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
      mesh.setMatrixAt(idx, TEMP_MAT);
      if (!ignoreTint) {
        TEMP_COLOR.setHex(item.tintColor || 0xffffff);
        mesh.setColorAt(idx, TEMP_COLOR);
      }
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  }

  private createUrbanSingleInstance(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    items: ProceduralUrbanObjectPlacement[],
    castShadow: boolean
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    items.forEach((item, idx) => {
      TEMP_POS.set(item.x, 0, item.y);
      TEMP_EULER.set(0, -item.rotation, 0);
      TEMP_QUAT.setFromEuler(TEMP_EULER);
      TEMP_SCALE.setScalar(item.scale || 1);
      TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
      mesh.setMatrixAt(idx, TEMP_MAT);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  }

  private unloadChunk(key: string): void {
    const chunk = this.activeChunks.get(key);
    if (!chunk) return;
    this.parentGroup.remove(chunk.root);
    for (const inst of chunk.instancedMeshes) {
      inst.dispose();
    }
    this.activeChunks.delete(key);
  }

  clearAllChunks(): void {
    for (const key of Array.from(this.activeChunks.keys())) {
      this.unloadChunk(key);
    }
  }
}
