import * as THREE from 'three';
import {
  addAcCondenserUnits,
  addBrazilianWaterTank,
  addEntranceDoor,
  addPartBox,
  addPartCylinder,
  addRoof,
  addRooftopAntenna,
  addSignBoard,
  addWindowGridOnFace,
} from './BuildingParts';
import { proceduralMaterialLibrary } from './MaterialLibrary';
import type { LodTier, ProceduralBuildingPlacement } from './ProceduralWorldTypes';

/**
 * Generates civic & public Brazilian buildings at real-world metric scale (1m ≈ 11u):
 * hospitals, schools, city hall (prefeitura), health clinics (posto de saúde),
 * fire stations (bombeiros), police stations (delegacia), and prisons (presídio).
 */
export function buildProceduralPublicBuilding(
  b: ProceduralBuildingPlacement,
  lod: LodTier = 'near'
): THREE.Group {
  const group = new THREE.Group();
  const w = Math.max(34, b.w);
  const d = Math.max(30, b.d);

  switch (b.archetype) {
    case 'hospital':
      buildHospital(group, b, w, d, lod);
      break;
    case 'health_clinic':
      buildHealthClinic(group, b, w, d, lod);
      break;
    case 'police_station':
      buildPoliceStation(group, b, w, d, lod);
      break;
    case 'fire_station':
      buildFireStation(group, b, w, d, lod);
      break;
    case 'school':
      buildSchool(group, b, w, d, lod);
      break;
    case 'city_hall':
      buildCityHall(group, b, w, d, lod);
      break;
    case 'prison':
      buildPrison(group, b, w, d, lod);
      break;
    default:
      buildCityHall(group, b, w, d, lod);
      break;
  }

  group.rotation.y = -b.rotation;
  group.position.set(b.x, 0, b.y);
  return group;
}

function buildHospital(
  group: THREE.Group,
  b: ProceduralBuildingPlacement,
  w: number,
  d: number,
  lod: LodTier
): void {
  const floors = Math.max(3, b.floors);
  const floorH = 35.0;
  const h = floors * floorH;
  const whiteMat = proceduralMaterialLibrary.getSurfaceMaterial('wall', 0xf8fafc, {
    repeatX: 3,
    repeatY: floors,
  });
  const tealMat = proceduralMaterialLibrary.getSolidMaterial(0x0d9488, { roughness: 0.62 });
  const redCrossMat = proceduralMaterialLibrary.getSignEmissiveMaterial(
    0xef4444,
    0xdc2626,
    0.12,
    1.55
  );

  // Main hospital block
  addPartBox(group, w, h, d * 0.78, 0, h * 0.5, -d * 0.08, whiteMat);
  addPartBox(group, w + 2.4, 3.4, d * 0.8, 0, h - 2.5, -d * 0.08, tealMat, { castShadow: false });

  // Ambulance canopy bay (Pronto-Socorro - 35u tall for ambulance clearance)
  addPartBox(group, w * 0.44, 3.2, d * 0.36, 0, 35.0, d * 0.4, whiteMat);
  addPartBox(group, w * 0.46, 2.0, d * 0.38, 0, 37.1, d * 0.4, redCrossMat, { castShadow: false });
  addPartCylinder(group, 1.6, 34.5, -w * 0.17, 17.25, d * 0.53, whiteMat);
  addPartCylinder(group, 1.6, 34.5, w * 0.17, 17.25, d * 0.53, whiteMat);
  addEntranceDoor(group, 0, d * 0.31, 17, 28.0, 0x0d9488, false, true, { lod });

  const winLimit = lod === 'near' ? Math.min(floors, 6) : Math.min(floors, 3);
  for (let fl = 0; fl < winLimit; fl++) {
    const excludeSpan = fl === 0 ? { center: 0, width: 17 } : fl === winLimit - 1 ? { center: 0, width: 12 } : undefined;
    addWindowGridOnFace(group, 'south', w, fl * floorH, floorH, d * 0.31, Math.max(3, Math.floor(w / 16)), 0.4, b.seed + fl, {
      lod,
      excludeSpan,
    });
    addWindowGridOnFace(group, 'north', w, fl * floorH, floorH, d * 0.47, Math.max(3, Math.floor(w / 16)), 0.3, b.seed + fl, {
      lod,
    });
  }

  // Red Cross emblem on facade (distinct depths & clear of teal cornice and top-center window)
  addPartBox(group, 3.2, 10.5, 1.4, 0, h - 10.5, d * 0.32 + 1.0, redCrossMat, { castShadow: false });
  addPartBox(group, 10.5, 3.2, 1.7, 0, h - 10.5, d * 0.32 + 1.0, redCrossMat, { castShadow: false });

  addRoof(group, 'flat_slab', w, d * 0.78, h, 9.0, 0xcbd5e1, 'concrete', 0x0d9488, { lod });
  const padMat = proceduralMaterialLibrary.getSolidMaterial(0x1e293b);
  const yellowMat = proceduralMaterialLibrary.getSolidMaterial(0xfacc15);
  addPartBox(group, 22, 1.0, 22, 0, h + 3.2, -d * 0.08, padMat, { castShadow: false });
  addPartBox(group, 2.8, 1.2, 12.5, -4.5, h + 3.5, -d * 0.08, yellowMat, { castShadow: false });
  addPartBox(group, 2.8, 1.2, 12.5, 4.5, h + 3.5, -d * 0.08, yellowMat, { castShadow: false });
  addPartBox(group, 6.2, 1.2, 2.8, 0, h + 3.5, -d * 0.08, yellowMat, { castShadow: false });
  if (lod === 'near') {
    addAcCondenserUnits(group, w * 0.24, h + 3.0, -d * 0.22, 2);
    addRooftopAntenna(group, -w * 0.3, h + 3.0, -d * 0.22, 24, true);
  }
}

function buildHealthClinic(
  group: THREE.Group,
  b: ProceduralBuildingPlacement,
  w: number,
  d: number,
  lod: LodTier
): void {
  const h = 40.0;
  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial('wall', 0xf8fafc);
  const susBlue = 0x0284c7;
  addPartBox(group, w, h, d, 0, h * 0.5, 0, wallMat);
  addSignBoard(group, 0, h - 5.4, d * 0.5 + 1.8, w * 0.78, 5.8, susBlue, 0xf8fafc, 'POSTO DE SAUDE');
  addEntranceDoor(group, 0, d * 0.5, 15, 27.5, susBlue, true, true, { lod });
  addWindowGridOnFace(group, 'south', w, 0, h - 4, d * 0.5, Math.max(2, Math.floor(w / 16)), 0.45, b.seed, {
    lod,
    excludeSpan: { center: 0, width: 15 },
  });
  addRoof(group, 'gable', w, d, h, 14.0, 0x0369a1, 'roof', susBlue, { lod });
  if (lod === 'near') {
    addBrazilianWaterTank(group, -w * 0.28, h + 2.5, -d * 0.22);
  }
}

function buildPoliceStation(
  group: THREE.Group,
  b: ProceduralBuildingPlacement,
  w: number,
  d: number,
  lod: LodTier
): void {
  const floors = Math.max(2, Math.min(3, b.floors));
  const floorH = 35.0;
  const h = floors * floorH;
  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0xdbe4ee);
  const navyMat = proceduralMaterialLibrary.getSolidMaterial(0x1e3a8a, { roughness: 0.55 });
  const beaconBlue = proceduralMaterialLibrary.getSignEmissiveMaterial(
    0x3b82f6,
    0x2563eb,
    0.22,
    1.75
  );

  addPartBox(group, w, h, d, 0, h * 0.5, 0, wallMat);
  addPartBox(group, w + 2.2, 4.2, d + 2.2, 0, floorH, 0, navyMat, { castShadow: false });
  addSignBoard(group, 0, floorH + 0.6, d * 0.5 + 2.2, w * 0.74, 5.4, 0x0f172a, 0x3b82f6, 'BRIGADA MILITAR');
  addEntranceDoor(group, 0, d * 0.5, 16, 27.5, 0x1e3a8a, true, true, { lod });
  addPartBox(group, 4.8, 2.0, 2.2, 0, 32.5, d * 0.5 + 4.4, beaconBlue, { castShadow: false });

  for (let fl = 0; fl < floors; fl++) {
    addWindowGridOnFace(group, 'south', w, fl * floorH, floorH, d * 0.5, Math.max(2, Math.floor(w / 16)), 0.4, b.seed + fl, {
      lod,
      excludeSpan: fl === 0 ? { center: 0, width: 16 } : undefined,
    });
    addWindowGridOnFace(group, 'north', w, fl * floorH, floorH, d * 0.5, Math.max(2, Math.floor(w / 16)), 0.22, b.seed + fl, {
      lod,
    });
  }

  addRoof(group, 'flat_slab', w, d, h, 8.5, 0x1e293b, 'concrete', 0x3b82f6, { lod });
  addRooftopAntenna(group, w * 0.28, h + 3, -d * 0.2, 34, true);
}

function buildFireStation(
  group: THREE.Group,
  _b: ProceduralBuildingPlacement,
  w: number,
  d: number,
  lod: LodTier
): void {
  const h = 50.0;
  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial('wall', 0xf8fafc);
  const redMat = proceduralMaterialLibrary.getSolidMaterial(0xdc2626, { roughness: 0.48 });
  const bayMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(0x334155);

  addPartBox(group, w, h, d, 0, h * 0.5, 0, wallMat);
  addPartBox(group, w + 2.0, 5.0, d + 2.0, 0, h - 2.5, 0, redMat, { castShadow: false });

  // Large fire truck bay doors (36u tall for full fire engine clearance)
  addPartBox(group, w * 0.3, 36.0, 1.8, -w * 0.22, 18.0, d * 0.5 + 0.45, bayMat, { castShadow: false });
  addPartBox(group, w * 0.3, 36.0, 1.8, w * 0.22, 18.0, d * 0.5 + 0.45, bayMat, { castShadow: false });

  // Hose-drying tower (torre dos bombeiros)
  const towerH = h + 44.0;
  addPartBox(group, 14, towerH, 14, -w * 0.34, towerH * 0.5, -d * 0.28, redMat);
  addRoof(group, 'flat_slab', w, d, h, 8.0, 0x991b1b, 'concrete', 0xfacc15, { lod });
  if (lod === 'near') {
    addSignBoard(group, 0, h - 5.6, d * 0.5 + 2.2, w * 0.65, 5.6, 0x991b1b, 0xfacc15, 'BOMBEIROS 193');
  }
}

function buildSchool(
  group: THREE.Group,
  b: ProceduralBuildingPlacement,
  w: number,
  d: number,
  lod: LodTier
): void {
  const floors = Math.max(1, Math.min(2, b.floors));
  const floorH = 35.0;
  const h = floors * floorH;
  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial('wall', 0xfef3c7);
  const trimMat = proceduralMaterialLibrary.getSolidMaterial(0x0284c7);

  // Classroom wing + covered sports court (quadra coberta)
  addPartBox(group, w, h, d * 0.56, 0, h * 0.5, -d * 0.2, wallMat);
  addRoof(group, 'gable', w, d * 0.56, h, 15.0, 0xb45309, 'roof', 0x0284c7, { lod });
  addEntranceDoor(group, 0, d * 0.08, 15, 27.5, 0x0284c7, true, false, { lod });
  for (let fl = 0; fl < floors; fl++) {
    addWindowGridOnFace(group, 'south', w, fl * floorH, floorH, d * 0.08, Math.max(3, Math.floor(w / 16)), 0.3, b.seed + fl, {
      lod,
      excludeSpan: fl === 0 ? { center: 0, width: 15 } : undefined,
    });
  }

  // Sports court slab + arched/gable open canopy (y = 38u clearance)
  const courtMat = proceduralMaterialLibrary.getSolidMaterial(0x15803d, { roughness: 0.75 });
  const canopyH = 38.0;
  addPartBox(group, w * 0.82, 1.1, d * 0.34, 0, 0.55, d * 0.3, courtMat, { castShadow: false });
  addPartBox(group, w * 0.8, 2.4, d * 0.32, 0, canopyH, d * 0.3, trimMat);
  for (const cx of [-w * 0.34, w * 0.34]) {
    addPartCylinder(group, 1.1, canopyH, cx, canopyH * 0.5, d * 0.16, trimMat);
    addPartCylinder(group, 1.1, canopyH, cx, canopyH * 0.5, d * 0.44, trimMat);
  }
}

function buildCityHall(
  group: THREE.Group,
  b: ProceduralBuildingPlacement,
  w: number,
  d: number,
  lod: LodTier
): void {
  const floors = Math.max(2, Math.min(3, b.floors));
  const floorH = 36.0;
  const h = floors * floorH;
  const stoneMat = proceduralMaterialLibrary.getSurfaceMaterial('stone', 0xf1f5f9, { repeatX: 3, repeatY: 2 });
  const plazaMat = proceduralMaterialLibrary.getSurfaceMaterial('sidewalk', 0xcbd5e1);
  const colMat = proceduralMaterialLibrary.getSolidMaterial(0xf8fafc, { roughness: 0.48 });

  // Civic steps + main building
  addPartBox(group, w + 10, 2.6, d + 12, 0, 1.3, 4, plazaMat, { castShadow: false });
  addPartBox(group, w, h, d * 0.8, 0, h * 0.5 + 2.2, -d * 0.06, stoneMat);

  // Portico columns
  const cols = 4;
  for (let i = 0; i < cols; i++) {
    const cx = ((i / (cols - 1)) - 0.5) * (w * 0.54);
    addPartCylinder(group, 1.8, h - 3.0, cx, h * 0.5 + 1.0, d * 0.42, colMat);
  }
  addPartBox(group, w * 0.66, 5.2, 11.0, 0, h + 1.6, d * 0.36, colMat);
  addEntranceDoor(group, 0, d * 0.34, 17, 28.0, 0x1d4ed8, false, true, { lod, baseY: 2.2 });

  for (let fl = 0; fl < floors; fl++) {
    addWindowGridOnFace(group, 'south', w, fl * floorH + 2.2, floorH, d * 0.34, Math.max(3, Math.floor(w / 16)), 0.35, b.seed + fl, {
      lod,
      excludeSpan: fl === 0 ? { center: 0, width: 17 } : undefined,
    });
  }
  addRoof(group, 'hip', w, d * 0.8, h + 2.2, 16.0, 0x475569, 'roof', 0xeab308, { lod });
}

function buildPrison(
  group: THREE.Group,
  _b: ProceduralBuildingPlacement,
  w: number,
  d: number,
  lod: LodTier
): void {
  const concreteMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0x94a3b8, {
    repeatX: 4,
    repeatY: 2,
  });
  const wallH = 38.0; // ~3.5m security wall
  const thick = 3.4;

  // High perimeter walls
  addPartBox(group, w, wallH, thick, 0, wallH * 0.5, -d * 0.5, concreteMat);
  addPartBox(group, w, wallH, thick, 0, wallH * 0.5, d * 0.5, concreteMat);
  addPartBox(group, thick, wallH, d, -w * 0.5, wallH * 0.5, 0, concreteMat);
  addPartBox(group, thick, wallH, d, w * 0.5, wallH * 0.5, 0, concreteMat);

  // Corner guard watchtowers (guaritas)
  const towerMat = proceduralMaterialLibrary.getSolidMaterial(0x64748b);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addPartBox(group, 10, wallH + 22, 10, sx * (w * 0.5 - 2.0), (wallH + 22) * 0.5, sz * (d * 0.5 - 2.0), towerMat);
    }
  }

  // Interior cellblock wings
  addPartBox(group, w * 0.66, 54, d * 0.34, 0, 27, -d * 0.14, concreteMat);
  addPartBox(group, w * 0.66, 54, d * 0.24, 0, 27, d * 0.18, concreteMat);
  addRoof(group, 'flat_slab', w * 0.66, d * 0.34, 54, 7.5, 0x334155, 'concrete', 0xf97316, { lod });
}
