import * as THREE from 'three';
import {
  addAcCondenserUnits,
  addBalcony,
  addBrazilianWaterTank,
  addEntranceDoor,
  addPartBox,
  addRoof,
  addRooftopAntenna,
  addSignBoard,
  addWindowGridOnFace,
} from './BuildingParts';
import { proceduralMaterialLibrary } from './MaterialLibrary';
import type { LodTier, ProceduralBuildingPlacement } from './ProceduralWorldTypes';

/**
 * Generates multi-story apartment blocks, commercial towers, office buildings, and mixed midrises (3–15 floors)
 * at real-world metric scale (groundH = 38u, upperFloorH = 28u => 15 floors ≈ 440u tall).
 */
export function buildProceduralHighrise(
  b: ProceduralBuildingPlacement,
  lod: LodTier = 'near'
): THREE.Group {
  const group = new THREE.Group();
  const w = Math.max(28, b.w);
  const d = Math.max(28, b.d);
  const floors = Math.max(3, Math.min(15, b.floors));
  const groundH = 44.0;
  const upperFloorH = 33.0;
  const upperFloors = floors - 1;
  const towerH = upperFloors * upperFloorH;

  const isGlassTower = b.archetype === 'office_building' || b.archetype === 'commercial_tower';
  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial(
    isGlassTower ? 'facade' : b.wallMaterial,
    b.wallColor,
    {
      repeatX: Math.max(2, Math.round(w / 24)),
      repeatY: Math.max(2, upperFloors),
      metalness: isGlassTower ? 0.65 : 0.06,
      roughness: isGlassTower ? 0.22 : 0.82,
    }
  );
  const podiumMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0x334155, {
    repeatX: 3,
    repeatY: 1,
  });
  const corniceMat = proceduralMaterialLibrary.getSolidMaterial(0xe2e8f0, { roughness: 0.62 });
  const accentMat = proceduralMaterialLibrary.getSolidMaterial(b.accentColor, { roughness: 0.52 });
  const mullionMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(0x1e293b);

  // 1. Ground-floor podium / commercial base (térreo comercial / hall)
  addPartBox(group, w, groundH, d, 0, groundH * 0.5, 0, podiumMat);
  addPartBox(group, w + 3.2, 2.8, d + 3.2, 0, groundH + 0.6, 0, accentMat, { castShadow: false });
  const podiumDoorW = Math.min(18, w * 0.34);
  addEntranceDoor(group, 0, d * 0.5, podiumDoorW, 28.0, b.accentColor, true, true, {
    lod,
  });

  // Ground floor storefronts/lobby glazing
  addWindowGridOnFace(group, 'south', w, 0, groundH, d * 0.5, Math.max(2, Math.floor(w / 18)), 0.55, b.seed, {
    lod,
    excludeSpan: { center: 0, width: podiumDoorW },
  });

  if (b.archetype === 'mixed_midrise' || b.archetype === 'commercial_tower') {
    addSignBoard(
      group,
      0,
      groundH - 5.4,
      d * 0.5 + 2.1,
      Math.min(38, w * 0.68),
      6.0,
      0x0f172a,
      b.accentColor,
      b.label?.trim() || (b.archetype === 'commercial_tower' ? 'EDIFICIO COMERCIAL' : 'GALERIA CENTRAL')
    );
  }

  // 2. Stepped tower shaft (recuo de torre para prédio alto)
  const setback = floors >= 6 ? 4.2 : 1.6;
  const tw = Math.max(20, w - setback * 2);
  const td = Math.max(20, d - setback * 2);

  addPartBox(group, tw, towerH, td, 0, groundH + towerH * 0.5, 0, wallMat);

  // Corner architectural piers on apartment & midrise towers for strong silhouette volume
  if (lod === 'near') {
    const pierW = 2.8;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addPartBox(
          group,
          pierW,
          towerH - 0.6,
          pierW,
          sx * (tw * 0.5 - 0.6),
          groundH + towerH * 0.5,
          sz * (td * 0.5 - 0.6),
          corniceMat,
          { castShadow: false }
        );
      }
    }
  }

  // Vertical architectural fins on glass/office towers
  if (isGlassTower && lod === 'near') {
    const fins = Math.max(2, Math.floor(tw / 16));
    for (let f = 0; f < fins; f++) {
      const fx = ((f + 1) / (fins + 1) - 0.5) * (tw - 6);
      addPartBox(group, 1.3, towerH - 0.6, 1.8, fx, groundH + towerH * 0.5, td * 0.5 + 0.6, mullionMat, {
        castShadow: false,
      });
      addPartBox(group, 1.3, towerH - 0.6, 1.8, fx, groundH + towerH * 0.5, -td * 0.5 - 0.6, mullionMat, {
        castShadow: false,
      });
    }
  }

  // Horizontal slab cornices + recessed reflective windows + balconies
  const winFront = Math.max(2, Math.min(6, Math.floor(tw / 16)));
  const winSide = Math.max(2, Math.min(6, Math.floor(td / 16)));
  const maxWinFloors = lod === 'near' ? Math.min(upperFloors, 14) : Math.min(upperFloors, 5);

  for (let i = 0; i < upperFloors; i++) {
    const fy = groundH + i * upperFloorH;
    addPartBox(group, tw + 2.0, 1.8, td + 2.0, 0, fy, 0, corniceMat, { castShadow: false });

    if (!isGlassTower && i < maxWinFloors) {
      addWindowGridOnFace(group, 'south', tw, fy, upperFloorH, td * 0.5, winFront, 0.35, b.seed + i, { lod });
      addWindowGridOnFace(group, 'north', tw, fy, upperFloorH, td * 0.5, winFront, 0.25, b.seed + 7 + i, { lod });
      if (lod === 'near') {
        addWindowGridOnFace(group, 'east', td, fy, upperFloorH, tw * 0.5, winSide, 0.22, b.seed + 13 + i, { lod });
        addWindowGridOnFace(group, 'west', td, fy, upperFloorH, tw * 0.5, winSide, 0.22, b.seed + 19 + i, { lod });
      }
    }

    // Residential balconies on apartment & mixed buildings
    if (
      (b.archetype === 'apartment_block' || b.archetype === 'mixed_midrise') &&
      b.hasBalcony &&
      tw > 28 &&
      (lod === 'near' || i < 5)
    ) {
      addBalcony(group, -tw * 0.24, fy + 1.5, td * 0.5 + 3.8, tw * 0.34, 7.6, 0x334155, lod);
      addBalcony(group, tw * 0.24, fy + 1.5, td * 0.5 + 3.8, tw * 0.34, 7.6, 0x334155, lod);
    }
  }

  // 3. Detailed Rooftop (platibanda, casa de máquinas, caixa d'água, condensadoras, antenas, heliponto)
  const roofY = groundH + towerH;
  addRoof(group, 'flat_slab', tw, td, roofY, 12, b.roofColor, 'concrete', b.accentColor, { lod });

  // Elevator penthouse / casa de máquinas
  const pentW = tw * 0.36;
  const pentD = td * 0.36;
  const pentH = 19.0;
  addPartBox(group, pentW, pentH, pentD, -tw * 0.14, roofY + 2.8 + pentH * 0.5, -td * 0.12, corniceMat);
  addBrazilianWaterTank(group, tw * 0.24, roofY + 2.8, -td * 0.2);

  if (lod === 'near') {
    addAcCondenserUnits(group, -tw * 0.24, roofY + 2.8, td * 0.22, 2);
    addRooftopAntenna(group, -tw * 0.14, roofY + 2.8 + pentH, -td * 0.12, floors >= 8 ? 32 : 22, floors >= 8);
  }

  // Helipad on tall commercial/office towers
  if (floors >= 7 && w >= 36 && d >= 36) {
    const padMat = proceduralMaterialLibrary.getSolidMaterial(0x1e293b, { roughness: 0.7 });
    const yellowMat = proceduralMaterialLibrary.getSolidMaterial(0xfacc15, { roughness: 0.5 });
    addPartBox(group, 22, 1.0, 22, 0, roofY + 3.2, 0, padMat, { castShadow: false });
    addPartBox(group, 2.6, 1.2, 12.5, -4.5, roofY + 3.5, 0, yellowMat, { castShadow: false });
    addPartBox(group, 2.6, 1.2, 12.5, 4.5, roofY + 3.5, 0, yellowMat, { castShadow: false });
    addPartBox(group, 6.4, 1.2, 2.6, 0, roofY + 3.5, 0, yellowMat, { castShadow: false });
  }

  group.rotation.y = -b.rotation;
  group.position.set(b.x, 0, b.y);
  return group;
}
