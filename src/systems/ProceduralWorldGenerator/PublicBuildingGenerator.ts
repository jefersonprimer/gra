import * as THREE from 'three';
import {
  addAcCondenserUnits,
  addBrazilianWaterTank,
  addEntranceDoor,
  addPartBox,
  addPartCylinder,
  addRoof,
  addSignBoard,
  addWindowGridOnFace,
} from './BuildingParts';
import { proceduralMaterialLibrary } from './MaterialLibrary';
import type { ProceduralBuildingPlacement } from './ProceduralWorldTypes';

/**
 * Generates civic & public Brazilian buildings:
 * hospitals, schools, city hall (prefeitura), health clinics (posto de saúde),
 * fire stations (bombeiros), police stations (delegacia), and prisons (presídio).
 */
export function buildProceduralPublicBuilding(b: ProceduralBuildingPlacement): THREE.Group {
  const group = new THREE.Group();
  const w = Math.max(28, b.w);
  const d = Math.max(26, b.d);

  switch (b.archetype) {
    case 'hospital':
      buildHospital(group, b, w, d);
      break;
    case 'health_clinic':
      buildHealthClinic(group, b, w, d);
      break;
    case 'police_station':
      buildPoliceStation(group, b, w, d);
      break;
    case 'fire_station':
      buildFireStation(group, b, w, d);
      break;
    case 'school':
      buildSchool(group, b, w, d);
      break;
    case 'city_hall':
      buildCityHall(group, b, w, d);
      break;
    case 'prison':
      buildPrison(group, b, w, d);
      break;
    default:
      buildCityHall(group, b, w, d);
      break;
  }

  group.rotation.y = -b.rotation;
  group.position.set(b.x, 0, b.y);
  return group;
}

function buildHospital(group: THREE.Group, b: ProceduralBuildingPlacement, w: number, d: number): void {
  const floors = Math.max(3, b.floors);
  const h = floors * 11;
  const whiteMat = proceduralMaterialLibrary.getSurfaceMaterial('wall', 0xf8fafc, {
    repeatX: 3,
    repeatY: floors,
  });
  const tealMat = proceduralMaterialLibrary.getSolidMaterial(0x0d9488, { roughness: 0.65 });
  const redCrossMat = proceduralMaterialLibrary.getSolidMaterial(0xef4444, {
    emissive: 0xdc2626,
    emissiveIntensity: 0.45,
  });

  // Main hospital block + side wing
  addPartBox(group, w, h, d * 0.78, 0, h * 0.5, -d * 0.08, whiteMat);
  addPartBox(group, w + 1.5, 2.0, d * 0.8, 0, h - 1.5, -d * 0.08, tealMat, { castShadow: false });

  // Ambulance canopy bay (Pronto-Socorro)
  addPartBox(group, w * 0.42, 2.2, d * 0.34, 0, 10.5, d * 0.4, whiteMat);
  addPartBox(group, w * 0.44, 1.4, d * 0.36, 0, 11.8, d * 0.4, redCrossMat, { castShadow: false });
  addPartCylinder(group, 1.1, 10, -w * 0.16, 5, d * 0.52, whiteMat);
  addPartCylinder(group, 1.1, 10, w * 0.16, 5, d * 0.52, whiteMat);
  addEntranceDoor(group, 0, d * 0.31, 11, 9.2, 0x0d9488, false, true);

  for (let fl = 0; fl < Math.min(floors, 5); fl++) {
    addWindowGridOnFace(group, 'south', w, fl * 11, 11, d * 0.31, Math.max(3, Math.floor(w / 12)), 0.4, b.seed + fl);
    addWindowGridOnFace(group, 'north', w, fl * 11, 11, d * 0.47, Math.max(3, Math.floor(w / 12)), 0.3, b.seed + fl);
  }

  // Red Cross emblem on facade & rooftop Helipad
  addPartBox(group, 2.2, 7.5, 1.2, 0, h - 5, d * 0.32, redCrossMat, { castShadow: false });
  addPartBox(group, 7.5, 2.2, 1.2, 0, h - 5, d * 0.32, redCrossMat, { castShadow: false });

  addRoof(group, 'flat_slab', w, d * 0.78, h, 4.5, 0xcbd5e1, 'concrete', 0x0d9488);
  const padMat = proceduralMaterialLibrary.getSolidMaterial(0x1e293b);
  const yellowMat = proceduralMaterialLibrary.getSolidMaterial(0xfacc15);
  addPartBox(group, 15, 0.8, 15, 0, h + 2.4, -d * 0.08, padMat, { castShadow: false });
  addPartBox(group, 2, 1.0, 8.5, -3.2, h + 2.6, -d * 0.08, yellowMat, { castShadow: false });
  addPartBox(group, 2, 1.0, 8.5, 3.2, h + 2.6, -d * 0.08, yellowMat, { castShadow: false });
  addPartBox(group, 6.5, 1.0, 2, 0, h + 2.6, -d * 0.08, yellowMat, { castShadow: false });
  addAcCondenserUnits(group, w * 0.25, h + 2.2, -d * 0.2, 2);
}

function buildHealthClinic(group: THREE.Group, b: ProceduralBuildingPlacement, w: number, d: number): void {
  const h = 13.5;
  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial('wall', 0xf8fafc);
  const susBlue = 0x0284c7;
  addPartBox(group, w, h, d, 0, h * 0.5, 0, wallMat);
  addSignBoard(group, 0, h - 2.2, d * 0.5 + 0.9, w * 0.75, 4.0, susBlue, 0xf8fafc);
  addEntranceDoor(group, 0, d * 0.5, 10, 8.5, susBlue, true, true);
  addWindowGridOnFace(group, 'south', w, 0, 12, d * 0.5, Math.max(2, Math.floor(w / 14)), 0.45, b.seed);
  addRoof(group, 'gable', w, d, h, 5.5, 0x0369a1, 'roof', susBlue);
  addBrazilianWaterTank(group, -w * 0.28, h + 1.5, -d * 0.22);
}

function buildPoliceStation(group: THREE.Group, b: ProceduralBuildingPlacement, w: number, d: number): void {
  const floors = Math.max(2, Math.min(3, b.floors));
  const h = floors * 11;
  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0xdbe4ee);
  const navyMat = proceduralMaterialLibrary.getSolidMaterial(0x1e3a8a, { roughness: 0.6 });
  const beaconBlue = proceduralMaterialLibrary.getSolidMaterial(0x3b82f6, {
    emissive: 0x2563eb,
    emissiveIntensity: 0.9,
  });

  addPartBox(group, w, h, d, 0, h * 0.5, 0, wallMat);
  addPartBox(group, w + 1.6, 2.8, d + 1.6, 0, 11.2, 0, navyMat, { castShadow: false });
  addSignBoard(group, 0, h - 2.4, d * 0.5 + 1.0, w * 0.72, 4.2, 0x0f172a, 0x3b82f6);
  addEntranceDoor(group, 0, d * 0.5, 11, 9.0, 0x1e3a8a, true, true);
  addPartBox(group, 3.2, 1.4, 1.6, 0, 12.2, d * 0.5 + 3.4, beaconBlue, { castShadow: false });

  for (let fl = 0; fl < floors; fl++) {
    addWindowGridOnFace(group, 'south', w, fl * 11, 11, d * 0.5, Math.max(2, Math.floor(w / 13)), 0.4, b.seed + fl);
    addWindowGridOnFace(group, 'north', w, fl * 11, 11, d * 0.5, Math.max(2, Math.floor(w / 13)), 0.2, b.seed + fl);
  }

  addRoof(group, 'flat_slab', w, d, h, 4.5, 0x1e293b, 'concrete', 0x3b82f6);
  // Radio communications mast
  const mastMat = proceduralMaterialLibrary.getSolidMaterial(0x94a3b8, { metalness: 0.65 });
  addPartCylinder(group, 0.6, 16, w * 0.28, h + 8, -d * 0.2, mastMat);
}

function buildFireStation(group: THREE.Group, b: ProceduralBuildingPlacement, w: number, d: number): void {
  const h = 15.5;
  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial('wall', 0xf8fafc);
  const redMat = proceduralMaterialLibrary.getSolidMaterial(0xdc2626, { roughness: 0.5 });
  const bayMat = proceduralMaterialLibrary.getSolidMaterial(0x334155, { metalness: 0.5 });

  addPartBox(group, w, h, d, 0, h * 0.5, 0, wallMat);
  addPartBox(group, w + 1.4, 3.0, d + 1.4, 0, h - 1.5, 0, redMat, { castShadow: false });

  // Large fire truck bay doors
  addPartBox(group, w * 0.28, 10.5, 1.4, -w * 0.22, 5.2, d * 0.5 + 0.3, bayMat, { castShadow: false });
  addPartBox(group, w * 0.28, 10.5, 1.4, w * 0.22, 5.2, d * 0.5 + 0.3, bayMat, { castShadow: false });

  // Hose-drying tower (torre dos bombeiros)
  addPartBox(group, 9, h + 16, 9, -w * 0.34, (h + 16) * 0.5, -d * 0.28, redMat);
  addRoof(group, 'flat_slab', w, d, h, 4, 0x991b1b, 'concrete', 0xfacc15);
}

function buildSchool(group: THREE.Group, b: ProceduralBuildingPlacement, w: number, d: number): void {
  const floors = Math.max(1, Math.min(2, b.floors));
  const h = floors * 11;
  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial('wall', 0xfef3c7);
  const trimMat = proceduralMaterialLibrary.getSolidMaterial(0x0284c7);

  // Classroom wing + covered sports court (quadra coberta)
  addPartBox(group, w, h, d * 0.56, 0, h * 0.5, -d * 0.2, wallMat);
  addRoof(group, 'gable', w, d * 0.56, h, 5.5, 0xb45309, 'roof', 0x0284c7);
  addEntranceDoor(group, 0, d * 0.08, 10, 8.2, 0x0284c7, true, false);
  for (let fl = 0; fl < floors; fl++) {
    addWindowGridOnFace(group, 'south', w, fl * 11, 11, d * 0.08, Math.max(3, Math.floor(w / 12)), 0.3, b.seed + fl);
  }

  // Sports court slab + arched/gable open canopy
  const courtMat = proceduralMaterialLibrary.getSolidMaterial(0x15803d, { roughness: 0.75 });
  addPartBox(group, w * 0.8, 0.9, d * 0.34, 0, 0.45, d * 0.3, courtMat, { castShadow: false });
  addPartBox(group, w * 0.78, 1.5, d * 0.32, 0, 12.0, d * 0.3, trimMat);
  for (const cx of [-w * 0.34, w * 0.34]) {
    addPartCylinder(group, 0.8, 12, cx, 6, d * 0.16, trimMat);
    addPartCylinder(group, 0.8, 12, cx, 6, d * 0.44, trimMat);
  }
}

function buildCityHall(group: THREE.Group, b: ProceduralBuildingPlacement, w: number, d: number): void {
  const floors = Math.max(2, Math.min(3, b.floors));
  const h = floors * 12;
  const stoneMat = proceduralMaterialLibrary.getSurfaceMaterial('stone', 0xf1f5f9, { repeatX: 3, repeatY: 2 });
  const plazaMat = proceduralMaterialLibrary.getSurfaceMaterial('sidewalk', 0xcbd5e1);
  const colMat = proceduralMaterialLibrary.getSolidMaterial(0xf8fafc, { roughness: 0.5 });

  // Civic steps + main building
  addPartBox(group, w + 8, 1.6, d + 10, 0, 0.8, 3, plazaMat, { castShadow: false });
  addPartBox(group, w, h, d * 0.8, 0, h * 0.5 + 1.2, -d * 0.06, stoneMat);

  // Portico columns
  const cols = 4;
  for (let i = 0; i < cols; i++) {
    const cx = ((i / (cols - 1)) - 0.5) * (w * 0.52);
    addPartCylinder(group, 1.3, h - 2, cx, h * 0.5 + 0.5, d * 0.42, colMat);
  }
  addPartBox(group, w * 0.64, 3.2, 8.5, 0, h + 1.0, d * 0.36, colMat);
  addEntranceDoor(group, 0, d * 0.34, 12, 9.8, 0x1d4ed8, false, true);

  for (let fl = 0; fl < floors; fl++) {
    addWindowGridOnFace(group, 'south', w, fl * 12 + 1.2, 12, d * 0.34, Math.max(3, Math.floor(w / 13)), 0.35, b.seed + fl);
  }
  addRoof(group, 'hip', w, d * 0.8, h + 1.2, 7.5, 0x475569, 'roof', 0xeab308);
}

function buildPrison(group: THREE.Group, b: ProceduralBuildingPlacement, w: number, d: number): void {
  const concreteMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0x94a3b8, {
    repeatX: 4,
    repeatY: 2,
  });
  const wallH = 14;
  const thick = 2.6;

  // High perimeter walls
  addPartBox(group, w, wallH, thick, 0, wallH * 0.5, -d * 0.5, concreteMat);
  addPartBox(group, w, wallH, thick, 0, wallH * 0.5, d * 0.5, concreteMat);
  addPartBox(group, thick, wallH, d, -w * 0.5, wallH * 0.5, 0, concreteMat);
  addPartBox(group, thick, wallH, d, w * 0.5, wallH * 0.5, 0, concreteMat);

  // Corner guard watchtowers (guaritas)
  const towerMat = proceduralMaterialLibrary.getSolidMaterial(0x64748b);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addPartBox(group, 7, wallH + 9, 7, sx * (w * 0.5 - 1.5), (wallH + 9) * 0.5, sz * (d * 0.5 - 1.5), towerMat);
    }
  }

  // Interior cellblock wings
  addPartBox(group, w * 0.65, 19, d * 0.34, 0, 9.5, -d * 0.14, concreteMat);
  addPartBox(group, w * 0.65, 19, d * 0.24, 0, 9.5, d * 0.18, concreteMat);
  addRoof(group, 'flat_slab', w * 0.65, d * 0.34, 19, 3.5, 0x334155, 'concrete', 0xf97316);
}
