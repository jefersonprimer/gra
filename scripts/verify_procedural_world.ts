import fs from 'node:fs';
import path from 'node:path';
import type { GeoJsonObject } from 'geojson';
import * as THREE from 'three';

import {
  FREDERICO_WESTPHALEN_CONFIG,
  OSM_LAYER_DEFINITIONS,
  type CityPolygonGeometry,
  type OsmLayerId,
  type XY,
} from '../src/systems/city/CityTypes';
import { convertLayeredGeoJsonToCityBundle } from '../src/systems/city/GeoJsonConverter';
import {
  BUILTIN_FREDERICO_MAP_ID,
  convertImportedCityToPlayableMap,
} from '../src/systems/city/OsmToPlayableMap';
import { createStarterCityMap } from '../src/editor/MapTemplates';
import { proceduralWorldGenerator } from '../src/systems/ProceduralWorldGenerator/ProceduralWorldGenerator';
import { proceduralWorldDistribution } from '../src/systems/ProceduralWorldGenerator/WorldDistribution';
import { proceduralCollisionManager } from '../src/systems/ProceduralWorldGenerator/ProceduralCollisionManager';
import { proceduralBuildingGenerator } from '../src/systems/ProceduralWorldGenerator/BuildingGenerator';
import { proceduralTreeGenerator } from '../src/systems/ProceduralWorldGenerator/TreeGenerator';
import { proceduralGrassGenerator } from '../src/systems/ProceduralWorldGenerator/GrassGenerator';
import { proceduralRoadObjectGenerator } from '../src/systems/ProceduralWorldGenerator/RoadObjectGenerator';
import { proceduralTrafficObjectGenerator } from '../src/systems/ProceduralWorldGenerator/TrafficObjectGenerator';
import { proceduralTextureGenerator } from '../src/systems/ProceduralWorldGenerator/TextureGenerator';
import {
  ARCHETYPE_LABELS_PT,
  type BuildingArchetype,
  type ProceduralMaterialKind,
  type TreeSpecies,
  type UrbanObjectKind,
} from '../src/systems/ProceduralWorldGenerator/ProceduralWorldTypes';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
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
  for (const hole of poly.holes) {
    if (pointInRing(px, py, hole)) return false;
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
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

function loadFredericoMapFromDisk() {
  const baseDir = path.resolve(process.cwd(), 'public/maps/frederico');
  const loadedGeoJsonLayers: Array<{ layerId: OsmLayerId; geojson: GeoJsonObject }> = [];
  for (const def of OSM_LAYER_DEFINITIONS) {
    const filePath = path.join(baseDir, def.fileName);
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as GeoJsonObject;
    loadedGeoJsonLayers.push({ layerId: def.id, geojson: parsed });
  }
  assert(loadedGeoJsonLayers.length > 0, 'Frederico GeoJSON layers must load from public/maps/frederico');
  const bundle = convertLayeredGeoJsonToCityBundle(loadedGeoJsonLayers, FREDERICO_WESTPHALEN_CONFIG);
  return convertImportedCityToPlayableMap(bundle, {
    id: BUILTIN_FREDERICO_MAP_ID,
    worldScale: 2.0,
    tileSize: 50,
  });
}

function assertValidGeometry(root: THREE.Object3D, label: string): number {
  let meshCount = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    meshCount++;
    const pos = mesh.geometry.getAttribute('position');
    assert(Boolean(pos && pos.count > 0), `${label}: mesh geometry must have vertices`);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      assert(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z), `${label}: NaN/Inf vertex`);
    }
  });
  assert(meshCount > 0, `${label}: expected at least 1 mesh`);
  return meshCount;
}

function runTextureAndGeometryChecks() {
  console.log('1) Testing procedural textures & all 3D geometry generators...');
  const materials: ProceduralMaterialKind[] = [
    'asphalt',
    'concrete',
    'sidewalk',
    'grass',
    'dirt',
    'stone',
    'wall',
    'roof',
    'brick',
    'wood',
    'facade',
    'parking',
  ];
  for (const mat of materials) {
    const texSet = proceduralTextureGenerator.getTextureSet(mat);
    assert(
      Boolean(texSet.map && texSet.normalMap && texSet.roughnessMap && texSet.aoMap),
      `TextureSet for ${mat} must include diffuse, normal, roughness, & AO maps`
    );
  }

  const measureHeight = (obj: THREE.Object3D): number => {
    const box = new THREE.Box3().setFromObject(obj);
    return box.max.y - box.min.y;
  };

  const allArchetypes = Object.keys(ARCHETYPE_LABELS_PT) as BuildingArchetype[];
  let totalArchMeshes = 0;
  for (let i = 0; i < allArchetypes.length; i++) {
    const arch = allArchetypes[i];
    const placement = {
      id: `test_${arch}`,
      category: (
        arch.startsWith('house')
          ? 'residential'
          : ['hospital', 'school', 'city_hall', 'health_clinic', 'fire_station', 'police_station', 'prison'].includes(arch)
            ? 'public'
            : ['apartment_block', 'commercial_tower', 'office_building', 'mixed_midrise'].includes(arch)
              ? 'highrise'
              : 'commercial'
      ) as 'residential' | 'public' | 'highrise' | 'commercial',
      archetype: arch,
      x: 500,
      y: 500,
      w: 44,
      d: 34,
      floors: arch === 'commercial_tower' ? 15 : arch === 'house_sobrado' ? 2 : 1,
      heightPx: arch === 'commercial_tower' ? 442 : arch === 'house_sobrado' ? 74 : 46,
      rotation: 0.25,
      roofStyle: (arch === 'gas_station' ? 'canopy' : arch === 'warehouse' ? 'sawtooth' : 'gable') as 'canopy' | 'sawtooth' | 'gable',
      wallColor: 0xe2e8f0,
      roofColor: 0x933a24,
      accentColor: 0xf59e0b,
      wallMaterial: 'wall' as const,
      roofMaterial: 'roof' as const,
      hasGarage: true,
      hasYard: true,
      hasWalls: true,
      hasBalcony: true,
      hasShutter: true,
      hasGutter: true,
      regionX: 0,
      regionY: 0,
      seed: 100 + i,
      solid: true,
    };

    const nearObj = proceduralBuildingGenerator.buildBuilding(placement, 'near');
    totalArchMeshes += assertValidGeometry(nearObj, `building_${arch}_near`);
    const midObj = proceduralBuildingGenerator.buildBuilding(placement, 'mid');
    assertValidGeometry(midObj, `building_${arch}_mid`);
    const farObj = proceduralBuildingGenerator.buildBuilding(placement, 'far');
    assertValidGeometry(farObj, `building_${arch}_far`);

    const h = measureHeight(nearObj);
    if (arch === 'house_medium') {
      assert(h >= 40 && h <= 100, `house_medium realistic height expected 40..100u, got ${h.toFixed(1)}`);
    } else if (arch === 'commercial_tower') {
      assert(h >= 380, `15-floor commercial_tower expected >=380u, got ${h.toFixed(1)}`);
    }
  }
  console.log(`   Verified all ${allArchetypes.length} building archetypes across near/mid/far LODs (${totalArchMeshes} composite sub-meshes).`);

  const speciesList: TreeSpecies[] = [
    'ipe_amarelo',
    'ipe_roxo',
    'araucaria',
    'palmeira',
    'urbana_copa',
    'figueira',
    'pinheiro',
  ];
  for (const sp of speciesList) {
    const tpl = proceduralTreeGenerator.getTemplate(sp);
    assert(tpl.trunkGeo.getAttribute('position').count > 0, `Tree ${sp} trunk vertices > 0`);
    assert(tpl.canopyGeo.getAttribute('position').count > 0, `Tree ${sp} canopy vertices > 0`);
    assert(Boolean(tpl.trunkGeo.getAttribute('uv2')), `Tree ${sp} trunk must have uv2 for aoMap`);
    assert(Boolean(tpl.canopyGeo.getAttribute('uv2')), `Tree ${sp} canopy must have uv2 for aoMap`);
    assert(Boolean(tpl.canopyGeo.getAttribute('color')), `Tree ${sp} canopy must have baked vertex AO color attribute`);
    const treeBox = new THREE.Box3().setFromBufferAttribute(tpl.canopyGeo.getAttribute('position') as THREE.BufferAttribute);
    assert(treeBox.max.y >= 50, `Tree ${sp} realistic height expected >=50u, got ${treeBox.max.y.toFixed(1)}`);
  }
  const bushGeo = proceduralGrassGenerator.getBushGeometry();
  const hedgeGeo = proceduralGrassGenerator.getHedgeGeometry();
  const grassGeo = proceduralGrassGenerator.getGrassTuftGeometry();
  assert(bushGeo.getAttribute('position').count > 0 && Boolean(bushGeo.getAttribute('color')), 'Bush vertices & vertex colors > 0');
  assert(hedgeGeo.getAttribute('position').count > 0 && Boolean(hedgeGeo.getAttribute('color')), 'Hedge vertices & vertex colors > 0');
  assert(grassGeo.getAttribute('position').count > 0 && Boolean(grassGeo.getAttribute('color')), 'Grass tuft vertices & vertex colors > 0');
  const fl = proceduralGrassGenerator.getFlowerGeometries();
  assert(fl.stemGeo.getAttribute('position').count > 0 && fl.headGeo.getAttribute('position').count > 0, 'Flower vertices > 0');
  const pot = proceduralGrassGenerator.getOrnamentalPlanterGeometries();
  assert(pot.baseGeo.getAttribute('position').count > 0 && pot.foliageGeo.getAttribute('position').count > 0, 'Planter vertices > 0');

  const urbanKinds: UrbanObjectKind[] = [
    'streetlight',
    'traffic_signal',
    'traffic_sign',
    'street_sign',
    'crosswalk',
    'speed_bump',
    'hydrant',
    'trash_bin',
    'bench',
    'wall',
    'fence',
    'gate',
    'bus_shelter',
    'power_box',
    'manhole',
  ];
  for (const uk of urbanKinds) {
    const placement = {
      id: `u_${uk}`,
      kind: uk,
      x: 100,
      y: 100,
      rotation: 0,
      scale: 1,
      length: 30,
      regionX: 0,
      regionY: 0,
      seed: 1,
      solid: true,
    };
    const obj =
      uk === 'traffic_signal'
        ? proceduralTrafficObjectGenerator.buildFunctionalTrafficSignal(placement).group
        : uk === 'traffic_sign' ||
            uk === 'street_sign' ||
            uk === 'crosswalk' ||
            uk === 'speed_bump'
          ? proceduralTrafficObjectGenerator.buildStandaloneTrafficObject(placement)
          : proceduralRoadObjectGenerator.buildStandaloneObject(placement);
    assertValidGeometry(obj, `urban_${uk}`);
    const uh = measureHeight(obj);
    if (uk === 'streetlight') {
      assert(uh >= 55, `streetlight realistic height expected >=55u, got ${uh.toFixed(1)}`);
    } else if (uk === 'traffic_signal') {
      assert(uh >= 45, `traffic_signal cantilever realistic height expected >=45u, got ${uh.toFixed(1)}`);
    }
  }
  console.log(`   Verified ${speciesList.length} tree species, 5 ground plant types, ${urbanKinds.length} urban objects.`);
}

function runFredericoWorldChecks() {
  console.log('2) Loading Frederico Westphalen OSM map & generating full procedural world...');
  const map = loadFredericoMapFromDisk();
  const t0 = Date.now();
  const data = proceduralWorldGenerator.generateForMap(map, {
    targetScope: 'full_map',
    seed: 202604,
  });
  const elapsedMs = Date.now() - t0;

  assert(data.buildings.length > 500, `Expected >500 buildings in Frederico, got ${data.buildings.length}`);
  assert(data.vegetation.length > 200, `Expected >200 vegetation items, got ${data.vegetation.length}`);
  assert(data.urbanObjects.length > 100, `Expected >100 urban objects, got ${data.urbanObjects.length}`);
  assert(data.accessPoints.length > 10, `Expected >10 interactive accessPoints, got ${data.accessPoints.length}`);

  const archetypesPresent = new Set(data.buildings.map((b) => b.archetype));
  assert(archetypesPresent.has('hospital') || archetypesPresent.has('health_clinic'), 'Expected hospital/clinic');
  assert(archetypesPresent.has('police_station'), 'Expected police_station');
  assert(archetypesPresent.has('market'), 'Expected market');
  assert(archetypesPresent.has('gas_station'), 'Expected gas_station');
  assert(archetypesPresent.has('house_medium') || archetypesPresent.has('house_sobrado'), 'Expected houses');

  const urbanKindsPresent = new Set(data.urbanObjects.map((u) => u.kind));
  assert(urbanKindsPresent.has('traffic_signal'), 'Expected traffic_signal objects');
  assert(urbanKindsPresent.has('streetlight'), 'Expected streetlights');
  assert(urbanKindsPresent.has('street_sign'), 'Expected street_sign objects');

  // Verify coordinates & no trees placed inside roads or water
  const base = map.osmVectorBase!;
  const waterPolys = base.areas.areas
    .filter((a) => a.category === 'water')
    .flatMap((a) => a.polygons);
  const roadSegs: Array<{ ax: number; ay: number; bx: number; by: number; halfW: number }> = [];
  for (const r of base.roads.roads) {
    if (r.category === 'pedestrian') continue;
    const halfW = Math.max(8, r.widthPixels * 0.45);
    for (const line of r.lines) {
      for (let i = 0; i < line.length - 1; i++) {
        roadSegs.push({
          ax: line[i][0],
          ay: line[i][1],
          bx: line[i + 1][0],
          by: line[i + 1][1],
          halfW,
        });
      }
    }
  }

  let vegOnRoad = 0;
  let vegOnWater = 0;
  for (const v of data.vegetation) {
    assert(
      Number.isFinite(v.x) && Number.isFinite(v.y) && v.x >= 0 && v.x <= map.width && v.y >= 0 && v.y <= map.height,
      `Vegetation out of map bounds: (${v.x}, ${v.y})`
    );
    for (const wp of waterPolys) {
      if (pointInPolygon(v.x, v.y, wp)) {
        vegOnWater++;
        break;
      }
    }
    for (const seg of roadSegs) {
      const minX = Math.min(seg.ax, seg.bx) - seg.halfW;
      const maxX = Math.max(seg.ax, seg.bx) + seg.halfW;
      const minY = Math.min(seg.ay, seg.by) - seg.halfW;
      const maxY = Math.max(seg.ay, seg.by) + seg.halfW;
      if (v.x < minX || v.x > maxX || v.y < minY || v.y > maxY) continue;
      if (distToSegSq(v.x, v.y, seg.ax, seg.ay, seg.bx, seg.by) < seg.halfW * seg.halfW) {
        vegOnRoad++;
        break;
      }
    }
  }
  assert(vegOnWater === 0, `No vegetation should overlap water (found ${vegOnWater})`);
  assert(vegOnRoad === 0, `No vegetation should overlap road surface (found ${vegOnRoad})`);

  let solidSignalsOnRoad = 0;
  for (const u of data.urbanObjects) {
    if (u.kind !== 'traffic_signal' || !u.solid) continue;
    for (const seg of roadSegs) {
      const minX = Math.min(seg.ax, seg.bx) - seg.halfW;
      const maxX = Math.max(seg.ax, seg.bx) + seg.halfW;
      const minY = Math.min(seg.ay, seg.by) - seg.halfW;
      const maxY = Math.max(seg.ay, seg.by) + seg.halfW;
      if (u.x < minX || u.x > maxX || u.y < minY || u.y > maxY) continue;
      if (distToSegSq(u.x, u.y, seg.ax, seg.ay, seg.bx, seg.by) < seg.halfW * seg.halfW) {
        solidSignalsOnRoad++;
        break;
      }
    }
  }
  assert(
    solidSignalsOnRoad === 0,
    `No solid traffic_signal should sit inside road asphalt (found ${solidSignalsOnRoad})`
  );

  // Verify access points & collisions sync
  const hospAp = data.accessPoints.find((ap) => ap.actionKind === 'heal');
  assert(Boolean(hospAp), 'Expected hospital/clinic heal accessPoint');
  const nearAp = proceduralCollisionManager.findNearestAccessPoint(hospAp!.x + 4, hospAp!.y + 4, 40);
  assert(nearAp?.id === hospAp!.id, 'findNearestAccessPoint must match nearby entrance');

  const pcolCount = (map.collisions ?? []).filter((c) => c.id.startsWith('pcol_')).length;
  assert(pcolCount > 100, `Expected >100 procedural collisions synced, got ${pcolCount}`);

  console.log(
    `   Frederico generated in ${elapsedMs}ms: ${data.buildings.length} buildings, ${data.vegetation.length} vegetation, ${data.urbanObjects.length} urbanObjects, ${data.accessPoints.length} accessPoints, ${pcolCount} procedural collisions.`
  );

  // 3) Preview, Locking, Manual preservation & Scoped Region/Bairro Regeneration
  console.log('3) Testing Preview, Locking, Manual edits & Region/Bairro regeneration...');
  const sampleBld = data.buildings[0];
  sampleBld.locked = true;
  const lockedId = sampleBld.id;

  proceduralWorldGenerator.addManualBuilding(map, {
    id: 'manual_custom_house',
    category: 'residential',
    archetype: 'house_sobrado',
    x: sampleBld.regionX * map.regionSize + 150,
    y: sampleBld.regionY * map.regionSize + 150,
    w: 32,
    d: 26,
    floors: 2,
    heightPx: 30,
    rotation: 0,
    roofStyle: 'hip',
    wallColor: 0xf4efe6,
    roofColor: 0x933a24,
    accentColor: 0xf59e0b,
    wallMaterial: 'wall',
    roofMaterial: 'roof',
    hasGarage: true,
    hasYard: false,
    hasWalls: true,
    hasBalcony: true,
    label: 'Sobrado Manual',
    regionX: sampleBld.regionX,
    regionY: sampleBld.regionY,
    seed: 999,
    solid: true,
    locked: true,
    manual: true,
  });

  const preview = proceduralWorldGenerator.previewGeneration(map, {
    targetScope: 'region',
    targetRegionX: sampleBld.regionX,
    targetRegionY: sampleBld.regionY,
    preserveLocked: true,
    preserveManual: true,
    seed: 7777,
  });
  assert(preview.buildingsPreserved >= 2, 'Preview must report locked + manual buildings preserved');

  const committed = proceduralWorldGenerator.commitPreview(map, preview);
  assert(
    committed.buildings.some((b) => b.id === lockedId),
    'Locked building must survive regional regeneration'
  );
  assert(
    committed.buildings.some((b) => b.id === 'manual_custom_house'),
    'Manual building must survive regional regeneration'
  );

  // Also verify bairro scoping
  const bairros = proceduralWorldDistribution.extractBairros(map);
  if (bairros.length > 0) {
    const bairroName = bairros[0].name;
    const bPreview = proceduralWorldGenerator.previewGeneration(map, {
      targetScope: 'bairro',
      targetBairro: bairroName,
      seed: 8888,
    });
    assert(bPreview.scopeLabel.includes(bairroName), 'Bairro preview label must include bairro name');
  }

  // Also verify starter non-OSM map works
  const starterMap = createStarterCityMap('Starter Test');
  const starterData = proceduralWorldGenerator.generateForMap(starterMap, { targetScope: 'full_map' });
  assert(starterData.buildings.length > 0, 'Starter tile map must also generate procedural buildings');
  console.log('   Preview, locking, manual preservation, bairro scoping, and starter map verified.');
}

runTextureAndGeometryChecks();
runFredericoWorldChecks();
console.log('ALL PROCEDURAL WORLD GENERATOR CHECKS PASSED!');
