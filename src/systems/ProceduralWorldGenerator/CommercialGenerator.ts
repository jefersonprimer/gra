import * as THREE from 'three';
import {
  addAcCondenserUnits,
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
 * Generates Brazilian commercial buildings at realistic scale (1m ≈ 11u):
 * markets/supermarkets, pharmacies, shops, restaurants, gas stations (canopy y=46u for truck clearance),
 * mechanic workshops, car dealerships, and commercial warehouses.
 */
export function buildProceduralCommercial(
  b: ProceduralBuildingPlacement,
  lod: LodTier = 'near'
): THREE.Group {
  const group = new THREE.Group();
  const w = Math.max(26, b.w);
  const d = Math.max(24, b.d);

  if (b.archetype === 'gas_station') {
    buildGasStation(group, b, w, d, lod);
  } else if (b.archetype === 'workshop' || b.archetype === 'warehouse') {
    buildWorkshopOrWarehouse(group, b, w, d, lod);
  } else if (b.archetype === 'dealership') {
    buildDealership(group, b, w, d, lod);
  } else {
    buildRetailBuilding(group, b, w, d, lod);
  }

  group.rotation.y = -b.rotation;
  group.position.set(b.x, 0, b.y);
  return group;
}

function buildRetailBuilding(
  group: THREE.Group,
  b: ProceduralBuildingPlacement,
  w: number,
  d: number,
  lod: LodTier
): void {
  const floors = Math.max(1, Math.min(3, b.floors));
  const groundH = 43.0;
  const upperH = 33.0;
  const h = groundH + (floors - 1) * upperH;

  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial(b.wallMaterial, b.wallColor, {
    repeatX: Math.max(2, Math.round(w / 22)),
    repeatY: floors,
  });

  // Main commercial shell
  addPartBox(group, w, h, d, 0, h * 0.5, 0, wallMat);

  // Storefront fascia colors & readable Brazilian signage by commercial subtype
  let fasciaColor = b.accentColor;
  let stripeColor = 0xf8fafc;
  const fallbackNames: Record<string, string[]> = {
    market: ['SUPERMERCADO', 'MERCADO CENTRAL', 'ATACAREJO', 'EMPORIO BRASIL'],
    pharmacy: ['FARMACIA SAO JOAO', 'DROGARIA CENTRAL', 'FARMA VIDA'],
    restaurant: ['CHURRASCARIA', 'PADARIA & CAFE', 'RESTAURANTE GRILL', 'PIZZARIA'],
    shop: ['LOJA CENTRO', 'MAGAZINE SUL', 'CASA & MODA', 'MERCADINHO'],
  };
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
  const namePool = fallbackNames[b.archetype] ?? fallbackNames.shop;
  const signLabel = b.label?.trim() || namePool[Math.abs(b.seed) % namePool.length];

  // Sidewalk apron
  const sidewalkMat = proceduralMaterialLibrary.getSurfaceMaterial('sidewalk', 0xc7c2b9, {
    repeatX: 3,
    repeatY: 1,
  });
  addPartBox(group, w + 5, 1.0, d + 8, 0, 0.5, 3, sidewalkMat, { castShadow: false });

  // Illuminated storefront sign board (letreiro / fachada comercial) clear of roof cornice & awning
  const doorW = Math.min(17, w * 0.38);
  const hasStripedAwning = b.archetype === 'shop' || b.archetype === 'pharmacy';
  addSignBoard(
    group,
    0,
    groundH - 5.6,
    d * 0.5 + 2.0,
    Math.min(w - 4, w * 0.88),
    6.8,
    fasciaColor,
    stripeColor,
    signLabel
  );

  // Glass entrance (27.5u tall) & vitrines (omit door canopy when building already has striped awning)
  addEntranceDoor(group, 0, d * 0.5, doorW, 27.5, fasciaColor, !hasStripedAwning, true, { lod });
  addWindowGridOnFace(group, 'south', w, 0, groundH - 7, d * 0.5, Math.max(2, Math.floor(w / 18)), 0.78, b.seed, {
    lod,
    excludeSpan: { center: 0, width: doorW },
  });

  if (hasStripedAwning) {
    // Striped Brazilian sidewalk awning (toldo at 29.5u clearance)
    const awningMat = proceduralMaterialLibrary.getSolidMaterial(fasciaColor, { roughness: 0.62 });
    const whiteMat = proceduralMaterialLibrary.getSolidMaterial(0xf8fafc, { roughness: 0.62 });
    const awningW = w * 0.8;
    const tilt = 0.22;
    addPartBox(group, awningW, 1.8, 9.2, 0, 29.5, d * 0.5 + 4.6, awningMat, { rotX: tilt });
    if (lod === 'near') {
      const stripes = Math.max(3, Math.floor(awningW / 8));
      const normalOffY = Math.cos(tilt) * 0.75;
      const normalOffZ = Math.sin(tilt) * 0.75;
      for (let i = 0; i < stripes; i++) {
        const sx = -awningW * 0.42 + (i / Math.max(1, stripes - 1)) * awningW * 0.84;
        addPartBox(group, 2.4, 0.9, 9.3, sx, 29.5 + normalOffY, d * 0.5 + 4.6 + normalOffZ, whiteMat, {
          rotX: tilt,
          castShadow: false,
        });
      }
    }
  }

  if (b.archetype === 'pharmacy') {
    // Glowing green pharmacy cross totem (distinct arm depths to prevent intersection flicker)
    const crossMat = proceduralMaterialLibrary.getSignEmissiveMaterial(
      0x10b981,
      0x10b981,
      0.12,
      1.65
    );
    addPartBox(group, 1.8, 7.2, 1.3, w * 0.38, h + 4.5, d * 0.5 + 1.4, crossMat);
    addPartBox(group, 7.2, 1.8, 1.7, w * 0.38, h + 4.5, d * 0.5 + 1.4, crossMat);
  }

  if (b.archetype === 'restaurant' && lod === 'near') {
    // Outdoor patio deck & tables with umbrellas
    const woodMat = proceduralMaterialLibrary.getSurfaceMaterial('wood', 0x9a5b32);
    const umbrellaMat = proceduralMaterialLibrary.getSolidMaterial(0xef4444, { roughness: 0.6 });
    const tableMat = proceduralMaterialLibrary.getSolidMaterial(0xf8fafc, { roughness: 0.6 });
    const deckZ = d * 0.5 + 7.5;
    addPartBox(group, w * 0.64, 1.1, 11.0, 0, 0.55, deckZ, woodMat, { castShadow: false });
    const tables = w > 34 ? [-w * 0.2, w * 0.2] : [w * 0.22];
    for (const tx of tables) {
      addPartCylinder(group, 3.4, 0.9, tx, 7.8, deckZ, tableMat, false);
      addPartCylinder(group, 0.45, 22.0, tx, 11.2, deckZ, woodMat, false);
      addPartCylinder(group, 7.5, 2.0, tx, 22.5, deckZ, umbrellaMat, true);
    }
    // Stainless kitchen exhaust chimney
    addPartBox(
      group,
      4.5,
      11.0,
      4.5,
      -w * 0.25,
      h + 5.5,
      -d * 0.2,
      proceduralMaterialLibrary.getArchitecturalMetalMaterial(0x64748b)
    );
  }

  if (b.archetype === 'market' && w > 34 && lod === 'near') {
    // Loading dock + commercial rooftop HVAC units
    const dockMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0x64748b);
    addPartBox(group, 14, 24, 3.2, -w * 0.3, 12, -d * 0.5 - 1.4, dockMat);
    addAcCondenserUnits(group, w * 0.12, h + 3.0, -d * 0.1, 3);
  }

  for (let fl = 1; fl < floors; fl++) {
    const fy = groundH + (fl - 1) * upperH;
    addWindowGridOnFace(group, 'south', w, fy, upperH, d * 0.5, Math.max(2, Math.floor(w / 16)), 0.35, b.seed + fl, {
      lod,
    });
    addWindowGridOnFace(group, 'north', w, fy, upperH, d * 0.5, Math.max(2, Math.floor(w / 16)), 0.22, b.seed + fl, {
      lod,
    });
  }

  addRoof(group, 'flat_slab', w, d, h, 9.0, b.roofColor, 'concrete', fasciaColor, { lod });
}

function buildGasStation(
  group: THREE.Group,
  b: ProceduralBuildingPlacement,
  w: number,
  d: number,
  lod: LodTier
): void {
  const brandColor = b.accentColor || 0xef4444;
  const trimColor = 0xfacc15;

  // Concrete forecourt pad
  const padMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0x475569, {
    repeatX: 4,
    repeatY: 4,
  });
  addPartBox(group, w, 1.0, d, 0, 0.5, 0, padMat, { castShadow: false });

  // Convenience store (loja de conveniência) at back edge
  const storeW = w * 0.82;
  const storeD = Math.max(14, d * 0.34);
  const storeH = 39.0;
  const storeZ = -d * 0.5 + storeD * 0.5 + 2;
  const storeMat = proceduralMaterialLibrary.getSurfaceMaterial('wall', 0xf1f5f9);
  addPartBox(group, storeW, storeH, storeD, 0, storeH * 0.5 + 0.8, storeZ, storeMat);
  addSignBoard(
    group,
    0,
    storeH - 4.4,
    storeZ + storeD * 0.5 + 1.8,
    storeW * 0.82,
    6.0,
    brandColor,
    trimColor,
    b.label?.trim() || 'POSTO CENTRAL'
  );
  addEntranceDoor(group, 0, storeZ + storeD * 0.5, 14, 27.0, brandColor, true, true, { lod });

  // High cantilevered fuel canopy (y = 50u so 37u trucks clear comfortably!)
  const canopyW = w * 0.88;
  const canopyD = Math.max(22, d * 0.46);
  const canopyY = 50.0;
  const canopyZ = d * 0.14;
  const canopyMat = proceduralMaterialLibrary.getSolidMaterial(0xf8fafc, { roughness: 0.42 });
  const fasciaMat = proceduralMaterialLibrary.getSignEmissiveMaterial(
    brandColor,
    brandColor,
    0.08,
    1.25
  );
  const pillarMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(0xe2e8f0);

  addPartBox(group, canopyW, 4.2, canopyD, 0, canopyY, canopyZ, canopyMat);
  addPartBox(group, canopyW + 1.6, 5.2, canopyD + 1.6, 0, canopyY + 0.3, canopyZ, fasciaMat, {
    castShadow: false,
  });

  // Support columns
  const colOffX = canopyW * 0.32;
  const colOffZ = canopyD * 0.24;
  for (const cx of [-colOffX, colOffX]) {
    for (const cz of [canopyZ - colOffZ, canopyZ + colOffZ]) {
      addPartCylinder(group, 1.8, canopyY, cx, canopyY * 0.5, cz, pillarMat);
    }
  }

  // Fuel pump islands & dispensers (human-waist/chest height ~16u)
  const islandMat = proceduralMaterialLibrary.getSolidMaterial(0x94a3b8);
  const pumpMat = proceduralMaterialLibrary.getSolidMaterial(brandColor, { roughness: 0.36 });
  const screenMat = proceduralMaterialLibrary.getSignEmissiveMaterial(0x38bdf8, 0x0284c7, 0.12, 1.4);
  const pumpsX = canopyW > 42 ? [-canopyW * 0.24, 0, canopyW * 0.24] : [-canopyW * 0.18, canopyW * 0.18];
  for (const px of pumpsX) {
    addPartBox(group, 6.2, 2.0, 11.0, px, 1.5, canopyZ, islandMat);
    addPartBox(group, 4.2, 14.5, 3.6, px, 9.2, canopyZ, pumpMat);
    addPartBox(group, 2.8, 3.2, 3.9, px, 12.2, canopyZ, screenMat, { castShadow: false });
  }

  // Roadside price totem monolith
  addPartBox(group, 6.5, 48, 3.0, w * 0.42, 24, d * 0.4, fasciaMat);
  addPartBox(
    group,
    5.2,
    18,
    3.4,
    w * 0.42,
    32,
    d * 0.4,
    proceduralMaterialLibrary.getSignEmissiveMaterial(0x0f172a, 0x22c55e, 0.1, 1.3),
    { castShadow: false }
  );
}

function buildWorkshopOrWarehouse(
  group: THREE.Group,
  b: ProceduralBuildingPlacement,
  w: number,
  d: number,
  lod: LodTier
): void {
  const isWorkshop = b.archetype === 'workshop';
  const h = isWorkshop ? 46.0 : 58.0; // tall enough for trucks and lifts
  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial(
    isWorkshop ? 'brick' : 'concrete',
    b.wallColor,
    { repeatX: 3, repeatY: 2 }
  );
  addPartBox(group, w, h, d, 0, h * 0.5, 0, wallMat);

  // Rolling metal garage bays (32u tall for vans & trucks)
  const bayMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(0x475569);
  const bayCount = Math.max(1, Math.min(3, Math.floor(w / 22)));
  for (let i = 0; i < bayCount; i++) {
    const bx = bayCount === 1 ? 0 : ((i / (bayCount - 1)) - 0.5) * (w * 0.64);
    addPartBox(group, Math.min(16, w * 0.28), 32.0, 1.6, bx, 16.0, d * 0.5 + 0.4, bayMat, {
      castShadow: false,
    });
  }

  if (isWorkshop) {
    addSignBoard(
      group,
      0,
      h - 4.8,
      d * 0.5 + 1.8,
      w * 0.76,
      5.8,
      0x1e293b,
      0xf97316,
      b.label?.trim() || 'AUTO MECANICA'
    );
    if (lod === 'near') {
      const tireMat = proceduralMaterialLibrary.getSolidMaterial(0x0f172a, { roughness: 0.9 });
      addPartCylinder(group, 2.6, 6.4, w * 0.42, 3.2, d * 0.5 + 3.4, tireMat);
      addPartCylinder(group, 2.6, 4.4, w * 0.34, 2.2, d * 0.5 + 3.4, tireMat);
    }
  } else if (lod === 'near') {
    addRooftopAntenna(group, w * 0.35, h + 6, -d * 0.3, 18, false);
  }

  addRoof(
    group,
    isWorkshop ? 'gable' : 'sawtooth',
    w,
    d,
    h,
    isWorkshop ? 14.0 : 16.0,
    b.roofColor,
    'concrete',
    b.accentColor,
    { lod }
  );
}

function buildDealership(
  group: THREE.Group,
  b: ProceduralBuildingPlacement,
  w: number,
  d: number,
  lod: LodTier
): void {
  const h = 50.0;
  const glassMat = proceduralMaterialLibrary.getSurfaceMaterial('facade', 0xcfe8ff, {
    repeatX: 3,
    repeatY: 2,
    metalness: 0.72,
    roughness: 0.16,
  });
  const frameMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(0x1e293b);
  const lotMat = proceduralMaterialLibrary.getSurfaceMaterial('parking', 0x334155, {
    repeatX: 3,
    repeatY: 2,
  });

  // Outdoor display apron
  addPartBox(group, w + 5, 1.0, d + 8, 0, 0.5, 3, lotMat, { castShadow: false });
  // Glass showroom
  addPartBox(group, w, h, d * 0.78, 0, h * 0.5, -d * 0.08, glassMat);
  addPartBox(group, w + 3.0, 3.8, d * 0.82, 0, h + 1.5, -d * 0.08, frameMat);
  addSignBoard(
    group,
    0,
    h + 1.6,
    d * 0.33 + 1.8,
    w * 0.68,
    6.6,
    0x0f172a,
    0x38bdf8,
    b.label?.trim() || 'VEICULOS SEMINOVOS'
  );

  if (lod === 'near') {
    addEntranceDoor(group, 0, d * 0.31, 17, 28, 0x38bdf8, false, true, { lod });
    addPartBox(group, 18, 2.0, 10, -w * 0.24, 1.4, d * 0.48, frameMat, { castShadow: false });
  }
}
