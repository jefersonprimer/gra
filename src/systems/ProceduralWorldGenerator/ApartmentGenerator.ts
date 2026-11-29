import * as THREE from 'three';
import {
  addAcCondenserUnits,
  addBalcony,
  addBrazilianWaterTank,
  addEntranceDoor,
  addPartBox,
  addRoof,
  addSignBoard,
  addWindowGridOnFace,
} from './BuildingParts';
import { proceduralMaterialLibrary } from './MaterialLibrary';
import type { ProceduralBuildingPlacement } from './ProceduralWorldTypes';

/**
 * Generates multi-story apartment blocks, commercial towers, office buildings, and mixed midrises
 * with podium/lobby, repeating floor cornices, balconies, glass curtain walls, and detailed rooftops.
 */
export function buildProceduralHighrise(b: ProceduralBuildingPlacement): THREE.Group {
  const group = new THREE.Group();
  const w = Math.max(26, b.w);
  const d = Math.max(26, b.d);
  const floors = Math.max(3, b.floors);
  const groundH = 14.5;
  const upperFloorH = 10.5;
  const upperFloors = floors - 1;
  const towerH = upperFloors * upperFloorH;

  const isGlassTower = b.archetype === 'office_building' || b.archetype === 'commercial_tower';
  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial(
    isGlassTower ? 'facade' : b.wallMaterial,
    b.wallColor,
    {
      repeatX: Math.max(1, Math.round(w / 28)),
      repeatY: Math.max(1, Math.round(floors / 2)),
      metalness: isGlassTower ? 0.38 : 0.05,
      roughness: isGlassTower ? 0.28 : 0.82,
    }
  );
  const podiumMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0x334155, {
    repeatX: 2,
    repeatY: 1,
  });
  const corniceMat = proceduralMaterialLibrary.getSolidMaterial(0xe2e8f0, { roughness: 0.65 });
  const accentMat = proceduralMaterialLibrary.getSolidMaterial(b.accentColor, { roughness: 0.55 });

  // 1. Ground-floor podium / commercial base (térreo comercial / hall)
  addPartBox(group, w, groundH, d, 0, groundH * 0.5, 0, podiumMat);
  addPartBox(group, w + 2.4, 2.2, d + 2.4, 0, groundH + 0.5, 0, accentMat, { castShadow: false });
  addEntranceDoor(group, 0, d * 0.5, Math.min(14, w * 0.3), 10.5, b.accentColor, true, true);

  if (b.archetype === 'mixed_midrise' || b.archetype === 'commercial_tower') {
    addSignBoard(group, 0, groundH - 1.5, d * 0.5 + 1.5, Math.min(26, w * 0.55), 4.2, 0x0f172a, b.accentColor);
  }

  // 2. Stepped tower shaft (recuo de torre para prédio alto)
  const setback = floors >= 6 ? 3.5 : 1.2;
  const tw = Math.max(18, w - setback * 2);
  const td = Math.max(18, d - setback * 2);

  addPartBox(group, tw, towerH, td, 0, groundH + towerH * 0.5, 0, wallMat);

  // Horizontal slab cornices + window rows + balconies
  const winFront = Math.max(2, Math.min(6, Math.floor(tw / 12)));
  const winSide = Math.max(2, Math.min(6, Math.floor(td / 12)));
  const maxRenderedWinFloors = Math.min(upperFloors, 7); // cap detail rows for crispness & perf

  for (let i = 0; i < upperFloors; i++) {
    const fy = groundH + i * upperFloorH;
    addPartBox(group, tw + 1.4, 1.1, td + 1.4, 0, fy, 0, corniceMat, { castShadow: false });

    if (!isGlassTower && i < maxRenderedWinFloors) {
      addWindowGridOnFace(group, 'south', tw, fy, upperFloorH, td * 0.5, winFront, 0.35, b.seed + i);
      addWindowGridOnFace(group, 'north', tw, fy, upperFloorH, td * 0.5, winFront, 0.25, b.seed + 7 + i);
      addWindowGridOnFace(group, 'east', td, fy, upperFloorH, tw * 0.5, winSide, 0.22, b.seed + 13 + i);
      addWindowGridOnFace(group, 'west', td, fy, upperFloorH, tw * 0.5, winSide, 0.22, b.seed + 19 + i);
    }

    // Residential balconies on apartment buildings
    if (
      (b.archetype === 'apartment_block' || b.archetype === 'mixed_midrise') &&
      b.hasBalcony &&
      i < 6 &&
      tw > 24
    ) {
      addBalcony(group, -tw * 0.24, fy + 1.0, td * 0.5 + 2.4, tw * 0.34, 4.8);
      addBalcony(group, tw * 0.24, fy + 1.0, td * 0.5 + 2.4, tw * 0.34, 4.8);
    }
  }

  // 3. Detailed Rooftop (platibanda, casa de máquinas, caixa d'água, condensadoras, heliponto)
  const roofY = groundH + towerH;
  addRoof(group, 'flat_slab', tw, td, roofY, 6, b.roofColor, 'concrete', b.accentColor);

  // Elevator penthouse / casa de máquinas
  const pentW = tw * 0.34;
  const pentD = td * 0.34;
  addPartBox(group, pentW, 8.5, pentD, -tw * 0.14, roofY + 6.2, -td * 0.12, corniceMat);
  addBrazilianWaterTank(group, tw * 0.24, roofY + 2.2, -td * 0.2);
  addAcCondenserUnits(group, -tw * 0.22, roofY + 2.2, td * 0.22, 2);

  // Helipad on tall commercial/office towers
  if (floors >= 7 && w >= 36 && d >= 36) {
    const padMat = proceduralMaterialLibrary.getSolidMaterial(0x1e293b, { roughness: 0.7 });
    const yellowMat = proceduralMaterialLibrary.getSolidMaterial(0xfacc15, { roughness: 0.5 });
    addPartBox(group, 16, 0.8, 16, 0, roofY + 2.5, 0, padMat, { castShadow: false });
    addPartBox(group, 2, 1.0, 9, -3.5, roofY + 2.7, 0, yellowMat, { castShadow: false });
    addPartBox(group, 2, 1.0, 9, 3.5, roofY + 2.7, 0, yellowMat, { castShadow: false });
    addPartBox(group, 7, 1.0, 2, 0, roofY + 2.7, 0, yellowMat, { castShadow: false });
  }

  group.rotation.y = -b.rotation;
  group.position.set(b.x, 0, b.y);
  return group;
}
