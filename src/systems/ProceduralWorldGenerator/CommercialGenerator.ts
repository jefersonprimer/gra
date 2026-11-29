import * as THREE from 'three';
import {
  addAcCondenserUnits,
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
 * Generates Brazilian commercial buildings:
 * markets/supermarkets, pharmacies, shops, restaurants, gas stations,
 * mechanic workshops, car dealerships, and commercial warehouses.
 */
export function buildProceduralCommercial(b: ProceduralBuildingPlacement): THREE.Group {
  const group = new THREE.Group();
  const w = Math.max(24, b.w);
  const d = Math.max(22, b.d);

  if (b.archetype === 'gas_station') {
    buildGasStation(group, b, w, d);
  } else if (b.archetype === 'workshop' || b.archetype === 'warehouse') {
    buildWorkshopOrWarehouse(group, b, w, d);
  } else if (b.archetype === 'dealership') {
    buildDealership(group, b, w, d);
  } else {
    buildRetailBuilding(group, b, w, d);
  }

  group.rotation.y = -b.rotation;
  group.position.set(b.x, 0, b.y);
  return group;
}

function buildRetailBuilding(
  group: THREE.Group,
  b: ProceduralBuildingPlacement,
  w: number,
  d: number
): void {
  const floors = Math.max(1, Math.min(2, b.floors));
  const h = floors === 2 ? 23 : 14.5;
  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial(b.wallMaterial, b.wallColor, {
    repeatX: Math.max(1, Math.round(w / 24)),
    repeatY: floors,
  });

  // Main commercial shell
  addPartBox(group, w, h, d, 0, h * 0.5, 0, wallMat);

  // Storefront fascia colors by commercial subtype
  let fasciaColor = b.accentColor;
  let stripeColor = 0xf8fafc;
  if (b.archetype === 'market') {
    fasciaColor = 0x16a34a;
    stripeColor = 0xfacc15;
  } else if (b.archetype === 'pharmacy') {
    fasciaColor = 0x0ea5e9;
    stripeColor = 0xef4444;
  } else if (b.archetype === 'restaurant') {
    fasciaColor = 0xb91c1c;
    stripeColor = 0xf59e0b;
  }

  // Sidewalk apron
  const sidewalkMat = proceduralMaterialLibrary.getSurfaceMaterial('sidewalk', 0x94a3b8, {
    repeatX: 3,
    repeatY: 1,
  });
  addPartBox(group, w + 4, 0.8, d + 6, 0, 0.4, 2, sidewalkMat, { castShadow: false });

  // Illuminated storefront sign board (letreiro / fachada comercial)
  addSignBoard(group, 0, h - 2.6, d * 0.5 + 1.0, Math.min(w - 4, w * 0.86), 4.8, fasciaColor, stripeColor);

  // Glass entrance & vitrines
  addEntranceDoor(group, 0, d * 0.5, Math.min(13, w * 0.36), 9.6, fasciaColor, true, true);
  addWindowGridOnFace(group, 'south', w, 0, 12, d * 0.5, Math.max(2, Math.floor(w / 16)), 0.75, b.seed);

  if (b.archetype === 'shop' || b.archetype === 'pharmacy') {
    // Striped Brazilian sidewalk awning (toldo)
    const awningMat = proceduralMaterialLibrary.getSolidMaterial(fasciaColor, { roughness: 0.65 });
    const whiteMat = proceduralMaterialLibrary.getSolidMaterial(0xf8fafc, { roughness: 0.65 });
    const awningW = w * 0.78;
    addPartBox(group, awningW, 1.4, 6.2, 0, 9.8, d * 0.5 + 3.1, awningMat, { rotX: 0.18 });
    const stripes = Math.max(2, Math.floor(awningW / 8));
    for (let i = 0; i < stripes; i++) {
      const sx = -awningW * 0.42 + (i / Math.max(1, stripes - 1)) * awningW * 0.84;
      addPartBox(group, 2.2, 1.5, 6.3, sx, 9.85, d * 0.5 + 3.1, whiteMat, {
        rotX: 0.18,
        castShadow: false,
      });
    }
  }

  if (b.archetype === 'pharmacy') {
    // Glowing green/red pharmacy cross totem
    const crossMat = proceduralMaterialLibrary.getSolidMaterial(0x10b981, {
      emissive: 0x10b981,
      emissiveIntensity: 0.65,
    });
    addPartBox(group, 1.4, 5.5, 1.2, w * 0.36, h + 1.5, d * 0.5 + 1.2, crossMat);
    addPartBox(group, 5.5, 1.4, 1.2, w * 0.36, h + 1.5, d * 0.5 + 1.2, crossMat);
  }

  if (b.archetype === 'restaurant') {
    // Outdoor patio pergola & tables with umbrellas
    const woodMat = proceduralMaterialLibrary.getSurfaceMaterial('wood', 0x9a5b32);
    const umbrellaMat = proceduralMaterialLibrary.getSolidMaterial(0xef4444, { roughness: 0.6 });
    const tableMat = proceduralMaterialLibrary.getSolidMaterial(0xf8fafc, { roughness: 0.6 });
    const deckZ = d * 0.5 + 5.5;
    addPartBox(group, w * 0.6, 0.9, 8.5, 0, 0.45, deckZ, woodMat, { castShadow: false });
    const tables = w > 34 ? [-w * 0.2, w * 0.2] : [w * 0.22];
    for (const tx of tables) {
      addPartCylinder(group, 2.2, 0.7, tx, 2.8, deckZ, tableMat, false);
      addPartCylinder(group, 0.35, 6.5, tx, 3.6, deckZ, woodMat, false);
      addPartCylinder(group, 4.4, 1.2, tx, 7.2, deckZ, umbrellaMat, true);
    }
    // Kitchen exhaust chimney
    addPartBox(
      group,
      3.5,
      6.5,
      3.5,
      -w * 0.25,
      h + 3.2,
      -d * 0.2,
      proceduralMaterialLibrary.getSolidMaterial(0x64748b, { metalness: 0.5 })
    );
  }

  if (b.archetype === 'market' && w > 34) {
    // Loading dock + cart shelter
    const dockMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0x64748b);
    addPartBox(group, 10, 8, 2.5, -w * 0.3, 4.5, -d * 0.5 - 1.0, dockMat);
    addAcCondenserUnits(group, w * 0.15, h + 2.2, -d * 0.1, 3);
  }

  if (floors >= 2) {
    addWindowGridOnFace(group, 'south', w, 12, 10.5, d * 0.5, Math.max(2, Math.floor(w / 14)), 0.35, b.seed);
    addWindowGridOnFace(group, 'north', w, 12, 10.5, d * 0.5, Math.max(2, Math.floor(w / 14)), 0.2, b.seed);
  }

  addRoof(group, 'flat_slab', w, d, h, 4.5, b.roofColor, 'concrete', fasciaColor);
}

function buildGasStation(
  group: THREE.Group,
  b: ProceduralBuildingPlacement,
  w: number,
  d: number
): void {
  const brandColor = b.accentColor || 0xef4444;
  const trimColor = 0xfacc15;

  // Concrete forecourt pad
  const padMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0x475569, {
    repeatX: 4,
    repeatY: 4,
  });
  addPartBox(group, w, 0.8, d, 0, 0.4, 0, padMat, { castShadow: false });

  // Convenience store (loja de conveniência) at back edge
  const storeW = w * 0.82;
  const storeD = Math.max(12, d * 0.32);
  const storeH = 12.5;
  const storeZ = -d * 0.5 + storeD * 0.5 + 2;
  const storeMat = proceduralMaterialLibrary.getSurfaceMaterial('wall', 0xf1f5f9);
  addPartBox(group, storeW, storeH, storeD, 0, storeH * 0.5 + 0.6, storeZ, storeMat);
  addSignBoard(group, 0, storeH - 1.5, storeZ + storeD * 0.5 + 0.8, storeW * 0.8, 3.2, brandColor, trimColor);
  addEntranceDoor(group, 0, storeZ + storeD * 0.5, 9, 8.2, brandColor, true, true);

  // Cantilevered fuel canopy (cobertura das bombas)
  const canopyW = w * 0.86;
  const canopyD = Math.max(18, d * 0.44);
  const canopyY = 14.5;
  const canopyZ = d * 0.14;
  const canopyMat = proceduralMaterialLibrary.getSolidMaterial(0xf8fafc, { roughness: 0.45 });
  const fasciaMat = proceduralMaterialLibrary.getSolidMaterial(brandColor, {
    roughness: 0.4,
    emissive: brandColor,
    emissiveIntensity: 0.15,
  });
  const pillarMat = proceduralMaterialLibrary.getSolidMaterial(0xe2e8f0, {
    metalness: 0.35,
    roughness: 0.4,
  });

  addPartBox(group, canopyW, 2.2, canopyD, 0, canopyY, canopyZ, canopyMat);
  addPartBox(group, canopyW + 1.2, 2.6, canopyD + 1.2, 0, canopyY + 0.2, canopyZ, fasciaMat, {
    castShadow: false,
  });

  // Support columns
  const colOffX = canopyW * 0.32;
  const colOffZ = canopyD * 0.22;
  for (const cx of [-colOffX, colOffX]) {
    for (const cz of [canopyZ - colOffZ, canopyZ + colOffZ]) {
      addPartCylinder(group, 1.3, canopyY, cx, canopyY * 0.5, cz, pillarMat);
    }
  }

  // Fuel pump islands & dispensers
  const islandMat = proceduralMaterialLibrary.getSolidMaterial(0x94a3b8);
  const pumpMat = proceduralMaterialLibrary.getSolidMaterial(brandColor, { roughness: 0.38 });
  const screenMat = proceduralMaterialLibrary.getSolidMaterial(0x38bdf8, {
    emissive: 0x0284c7,
    emissiveIntensity: 0.45,
  });
  const pumpsX = canopyW > 36 ? [-canopyW * 0.22, 0, canopyW * 0.22] : [-canopyW * 0.18, canopyW * 0.18];
  for (const px of pumpsX) {
    addPartBox(group, 4.6, 1.2, 7.6, px, 1.0, canopyZ, islandMat);
    addPartBox(group, 2.6, 5.8, 2.2, px, 4.2, canopyZ, pumpMat);
    addPartBox(group, 1.8, 1.6, 2.4, px, 5.2, canopyZ, screenMat, { castShadow: false });
  }

  // Roadside price totem monolith
  addPartBox(group, 4.2, 19, 2.2, w * 0.42, 9.5, d * 0.4, fasciaMat);
  addPartBox(
    group,
    3.4,
    8,
    2.4,
    w * 0.42,
    13,
    d * 0.4,
    proceduralMaterialLibrary.getSolidMaterial(0x0f172a, { emissive: 0x22c55e, emissiveIntensity: 0.25 }),
    { castShadow: false }
  );
}

function buildWorkshopOrWarehouse(
  group: THREE.Group,
  b: ProceduralBuildingPlacement,
  w: number,
  d: number
): void {
  const isWorkshop = b.archetype === 'workshop';
  const h = isWorkshop ? 14.5 : 18.5;
  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial(
    isWorkshop ? 'brick' : 'concrete',
    b.wallColor,
    { repeatX: 3, repeatY: 1 }
  );
  addPartBox(group, w, h, d, 0, h * 0.5, 0, wallMat);

  // Rolling metal garage bays
  const bayMat = proceduralMaterialLibrary.getSolidMaterial(0x475569, {
    metalness: 0.52,
    roughness: 0.42,
  });
  const bayCount = Math.max(1, Math.min(3, Math.floor(w / 18)));
  for (let i = 0; i < bayCount; i++) {
    const bx = bayCount === 1 ? 0 : ((i / (bayCount - 1)) - 0.5) * (w * 0.62);
    addPartBox(group, Math.min(11, w * 0.28), 9.6, 1.2, bx, 4.8, d * 0.5 + 0.3, bayMat, {
      castShadow: false,
    });
  }

  if (isWorkshop) {
    addSignBoard(group, 0, h - 2.0, d * 0.5 + 1.0, w * 0.72, 3.6, 0x1e293b, 0xf97316);
    // Tire stacks outdoors
    const tireMat = proceduralMaterialLibrary.getSolidMaterial(0x0f172a, { roughness: 0.9 });
    addPartCylinder(group, 1.8, 3.4, w * 0.42, 1.7, d * 0.5 + 2.4, tireMat);
    addPartCylinder(group, 1.8, 2.2, w * 0.34, 1.1, d * 0.5 + 2.4, tireMat);
  }

  addRoof(
    group,
    isWorkshop ? 'gable' : 'sawtooth',
    w,
    d,
    h,
    isWorkshop ? 6.5 : 7.5,
    b.roofColor,
    'concrete',
    b.accentColor
  );
}

function buildDealership(
  group: THREE.Group,
  b: ProceduralBuildingPlacement,
  w: number,
  d: number
): void {
  const h = 16.5;
  const glassMat = proceduralMaterialLibrary.getSurfaceMaterial('facade', 0xcfe8ff, {
    repeatX: 3,
    repeatY: 1,
    metalness: 0.45,
    roughness: 0.16,
  });
  const frameMat = proceduralMaterialLibrary.getSolidMaterial(0x1e293b, {
    metalness: 0.4,
    roughness: 0.45,
  });
  const lotMat = proceduralMaterialLibrary.getSurfaceMaterial('parking', 0x334155, {
    repeatX: 3,
    repeatY: 2,
  });

  // Outdoor display apron
  addPartBox(group, w + 4, 0.8, d + 6, 0, 0.4, 2, lotMat, { castShadow: false });
  // Glass showroom
  addPartBox(group, w, h, d * 0.78, 0, h * 0.5, -d * 0.08, glassMat);
  addPartBox(group, w + 2, 2.2, d * 0.82, 0, h + 1.0, -d * 0.08, frameMat);
  addSignBoard(group, 0, h + 1.2, d * 0.34, w * 0.65, 3.8, 0x0f172a, 0x38bdf8);

  // Outdoor car display plinth
  addPartBox(group, 12, 1.2, 7, -w * 0.25, 1.0, d * 0.44, frameMat, { castShadow: false });
}
