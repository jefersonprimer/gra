import type {
  BuildingFootprint,
  CityMapData,
  DistrictDefinition,
  DistrictId,
  GasStationPump,
  ParkedVehicleSpot,
  PickupSpawn,
  RoadNode,
  SidewalkLoop,
} from '../districts/DistrictTypes';

const WORLD_SIZE = 3200;
const REGION_SIZE = 800;
const BLOCK_STEP = 400;
const ROAD_WIDTH = 104;
const SIDEWALK_WIDTH = 26;
const ROAD_CENTERS = [200, 600, 1000, 1400, 1800, 2200, 2600, 3000];

const DISTRICTS: Record<DistrictId, DistrictDefinition> = {
  residential: {
    id: 'residential',
    name: 'Oakwood Heights',
    subtitle: 'Bairro Residencial',
    ambientColor: 0x3b4d3b,
    sidewalkColor: 0x8f9499,
  },
  downtown: {
    id: 'downtown',
    name: 'Centro Financeiro',
    subtitle: 'Downtown',
    ambientColor: 0x2b313c,
    sidewalkColor: 0x9aa0a8,
  },
  commercial: {
    id: 'commercial',
    name: 'Distrito Comercial',
    subtitle: 'Midtown Strip',
    ambientColor: 0x363846,
    sidewalkColor: 0x9398a0,
  },
  harbor: {
    id: 'harbor',
    name: 'Zona Portuária',
    subtitle: 'Harbor Docks',
    ambientColor: 0x2c363f,
    sidewalkColor: 0x7c828a,
  },
};

export function getDistrictAt(x: number, y: number, map?: CityMapData): DistrictDefinition {
  const w = map?.width ?? WORLD_SIZE;
  const h = map?.height ?? WORLD_SIZE;
  const dicts = map?.districts ?? DISTRICTS;
  const rightHalf = x >= w * 0.5;
  const bottomHalf = y >= h * 0.5;
  const base = !rightHalf && !bottomHalf
    ? dicts.residential
    : rightHalf && !bottomHalf
      ? dicts.downtown
      : !rightHalf && bottomHalf
        ? dicts.commercial
        : dicts.harbor;

  const pois = map?.osmVectorBase?.pois?.pois;
  if (pois && pois.length > 0) {
    let bestName: string | null = null;
    let bestDist = 1100;
    for (let i = 0; i < pois.length; i++) {
      const p = pois[i];
      if (p.category !== 'neighborhood' || !p.name) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestDist) {
        bestDist = d;
        bestName = p.name;
      }
    }
    if (bestName) {
      return {
        ...base,
        name: bestName,
        subtitle: map?.name ? `${map.name} · Bairro` : base.subtitle,
      };
    }
  }

  return base;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function generateLibertyBayCity(): CityMapData {
  const rand = seededRand(19970428);
  const buildings: BuildingFootprint[] = [];
  const gasPumps: GasStationPump[] = [];
  const pickups: PickupSpawn[] = [];
  const roadNodes: RoadNode[] = [];
  const sidewalks: SidewalkLoop[] = [];
  const parkedSpots: ParkedVehicleSpot[] = [];

  for (let r = 0; r < ROAD_CENTERS.length; r++) {
    for (let c = 0; c < ROAD_CENTERS.length; c++) {
      roadNodes.push({
        id: `n_${c}_${r}`,
        x: ROAD_CENTERS[c],
        y: ROAD_CENTERS[r],
        col: c,
        row: r,
      });
    }
  }

  // Interior city blocks exist between each consecutive pair of road centers (7x7 = 49 interior blocks)
  // Plus perimeter edge blocks (outer 122px margins)
  const blockCoords: Array<{ x: number; y: number; w: number; h: number; gx: number; gy: number; isEdge: boolean }> = [];

  const edgesX = [
    { start: 12, end: ROAD_CENTERS[0] - ROAD_WIDTH / 2 - SIDEWALK_WIDTH },
    ...ROAD_CENTERS.slice(0, -1).map((rc, i) => ({
      start: rc + ROAD_WIDTH / 2 + SIDEWALK_WIDTH,
      end: ROAD_CENTERS[i + 1] - ROAD_WIDTH / 2 - SIDEWALK_WIDTH,
    })),
    { start: ROAD_CENTERS[ROAD_CENTERS.length - 1] + ROAD_WIDTH / 2 + SIDEWALK_WIDTH, end: WORLD_SIZE - 12 },
  ];

  for (let gy = 0; gy < edgesX.length; gy++) {
    for (let gx = 0; gx < edgesX.length; gx++) {
      const bx = edgesX[gx].start;
      const by = edgesX[gy].start;
      const bw = edgesX[gx].end - bx;
      const bh = edgesX[gy].end - by;
      const isEdge = gx === 0 || gy === 0 || gx === edgesX.length - 1 || gy === edgesX.length - 1;
      blockCoords.push({ x: bx, y: by, w: bw, h: bh, gx, gy, isEdge });

      // Sidewalk loop around interior blocks
      if (!isEdge) {
        const swRect = {
          x: bx - SIDEWALK_WIDTH + 4,
          y: by - SIDEWALK_WIDTH + 4,
          w: bw + (SIDEWALK_WIDTH - 4) * 2,
          h: bh + (SIDEWALK_WIDTH - 4) * 2,
        };
        sidewalks.push({
          rect: swRect,
          regionX: Math.floor((bx + bw / 2) / REGION_SIZE),
          regionY: Math.floor((by + bh / 2) / REGION_SIZE),
        });
      }
    }
  }

  let bId = 0;
  let pumpId = 0;
  let pickupId = 0;

  for (const blk of blockCoords) {
    const cx = blk.x + blk.w / 2;
    const cy = blk.y + blk.h / 2;
    const regionX = Math.floor(cx / REGION_SIZE);
    const regionY = Math.floor(cy / REGION_SIZE);
    const district = getDistrictAt(cx, cy).id;

    // Special landmark blocks
    // 1. Gas stations (Commercial (2,5) and Harbor (6,5) and Residential (2,2))
    if (!blk.isEdge && ((blk.gx === 2 && blk.gy === 5) || (blk.gx === 6 && blk.gy === 5) || (blk.gx === 2 && blk.gy === 2))) {
      buildings.push({
        id: `b_${bId++}`,
        x: blk.x,
        y: blk.y,
        w: blk.w,
        h: blk.h,
        kind: 'gas_station',
        roofColor: 0x3b4048,
        accentColor: 0xef4444,
        heightLevel: 1,
        label: 'POSTO 24H',
        solid: false,
        regionX,
        regionY,
      });
      // Solid convenience store booth inside station
      buildings.push({
        id: `b_${bId++}`,
        x: blk.x + 18,
        y: blk.y + 18,
        w: 84,
        h: 58,
        kind: 'building',
        roofColor: 0xb91c1c,
        accentColor: 0xfacc15,
        heightLevel: 1,
        solid: true,
        regionX,
        regionY,
      });
      // Two explosive fuel pumps
      gasPumps.push(
        { id: `pump_${pumpId++}`, x: blk.x + 145, y: blk.y + 145, destroyed: false, regionX, regionY },
        { id: `pump_${pumpId++}`, x: blk.x + 195, y: blk.y + 145, destroyed: false, regionX, regionY }
      );
      parkedSpots.push({
        x: blk.x + 170,
        y: blk.y + 205,
        angle: 0,
        preferredTypes: ['sedan_classic', 'pickup_4x4', 'van_cargo'],
        regionX,
        regionY,
      });
      continue;
    }

    // 2. Parks in Residential & Downtown
    if (!blk.isEdge && ((blk.gx === 1 && blk.gy === 2) || (blk.gx === 5 && blk.gy === 3))) {
      buildings.push({
        id: `b_${bId++}`,
        x: blk.x,
        y: blk.y,
        w: blk.w,
        h: blk.h,
        kind: 'park',
        roofColor: 0x2f6b3d,
        accentColor: 0x4ca65b,
        heightLevel: 1,
        solid: false,
        regionX,
        regionY,
      });
      pickups.push({
        id: `pk_${pickupId++}`,
        x: cx,
        y: cy,
        kind: 'health',
        amount: 45,
        respawnTimer: 0,
        regionX,
        regionY,
      });
      continue;
    }

    // 3. Parking Lots in Commercial, Downtown, and Harbor
    if (!blk.isEdge && ((blk.gx === 3 && blk.gy === 5) || (blk.gx === 6 && blk.gy === 2) || (blk.gx === 5 && blk.gy === 6))) {
      buildings.push({
        id: `b_${bId++}`,
        x: blk.x,
        y: blk.y,
        w: blk.w,
        h: blk.h,
        kind: 'parking',
        roofColor: 0x30343d,
        accentColor: 0xeab308,
        heightLevel: 1,
        solid: false,
        regionX,
        regionY,
      });
      const pool =
        district === 'downtown'
          ? ['sports_gt', 'supercar_f1', 'limo_vip', 'muscle_v8']
          : district === 'harbor'
            ? ['delivery_truck', 'van_cargo', 'pickup_4x4']
            : ['taxi_cab', 'compact_hatch', 'sedan_classic', 'sports_gt'];
      for (let s = 0; s < 3; s++) {
        parkedSpots.push({
          x: blk.x + 56 + s * 66,
          y: blk.y + 68,
          angle: Math.PI / 2,
          preferredTypes: pool,
          regionX,
          regionY,
        });
      }
      if (blk.gx === 6 && blk.gy === 2) {
        pickups.push({
          id: `pk_${pickupId++}`,
          x: cx,
          y: blk.y + 190,
          kind: 'weapon',
          weaponId: 'smg',
          amount: 60,
          respawnTimer: 0,
          regionX,
          regionY,
        });
      }
      continue;
    }

    // 4. Police HQ in Downtown (gx=5, gy=2)
    if (!blk.isEdge && blk.gx === 5 && blk.gy === 2) {
      buildings.push({
        id: `b_${bId++}`,
        x: blk.x + 8,
        y: blk.y + 8,
        w: blk.w - 16,
        h: blk.h - 16,
        kind: 'building',
        roofColor: 0x263859,
        accentColor: 0x3b82f6,
        heightLevel: 2,
        label: 'DP CENTRAL',
        solid: true,
        regionX,
        regionY,
      });
      continue;
    }

    // 5. Harbor Container Yard (gx=6, gy=6 and gx=7, gy=6)
    if (!blk.isEdge && ((blk.gx === 6 && blk.gy === 6) || (blk.gx === 7 && blk.gy === 6))) {
      buildings.push({
        id: `b_${bId++}`,
        x: blk.x,
        y: blk.y,
        w: blk.w,
        h: blk.h,
        kind: 'containers',
        roofColor: 0x2e353d,
        accentColor: 0x94a3b8,
        heightLevel: 1,
        solid: false,
        regionX,
        regionY,
      });
      // Solid shipping container stacks inside
      const colors = [0xb91c1c, 0x1d4ed8, 0xd97706, 0x0f766e];
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 2; col++) {
          buildings.push({
            id: `b_${bId++}`,
            x: blk.x + 24 + col * 112,
            y: blk.y + 28 + row * 108,
            w: 84,
            h: 44,
            kind: 'warehouse',
            roofColor: colors[(row * 2 + col) % colors.length],
            accentColor: 0xe2e8f0,
            heightLevel: 1,
            solid: true,
            regionX,
            regionY,
          });
        }
      }
      if (blk.gx === 6 && blk.gy === 6) {
        pickups.push({
          id: `pk_${pickupId++}`,
          x: cx,
          y: cy,
          kind: 'weapon',
          weaponId: 'shotgun',
          amount: 18,
          respawnTimer: 0,
          regionX,
          regionY,
        });
      }
      continue;
    }

    // Standard urban blocks subdivided into 2-4 architectural footprints
    if (blk.isEdge) {
      buildings.push({
        id: `b_${bId++}`,
        x: blk.x + 6,
        y: blk.y + 6,
        w: Math.max(40, blk.w - 12),
        h: Math.max(40, blk.h - 12),
        kind: district === 'harbor' ? 'warehouse' : 'building',
        roofColor: district === 'residential' ? 0x5c4738 : district === 'downtown' ? 0x3b4252 : 0x4b4453,
        accentColor: district === 'commercial' ? 0xf59e0b : 0x64748b,
        heightLevel: district === 'downtown' ? 3 : 1,
        solid: true,
        regionX,
        regionY,
      });
      continue;
    }

    // Interior block subdivision by district style
    if (district === 'downtown') {
      const palette = [0x334155, 0x475569, 0x2d3748, 0x3f495a];
      const accents = [0x38bdf8, 0xf59e0b, 0x94a3b8];
      const splitH = rand() > 0.5;
      if (splitH) {
        const h1 = Math.floor(blk.h * 0.46);
        buildings.push(
          {
            id: `b_${bId++}`,
            x: blk.x + 8,
            y: blk.y + 8,
            w: blk.w - 16,
            h: h1,
            kind: 'building',
            roofColor: palette[Math.floor(rand() * palette.length)],
            accentColor: accents[Math.floor(rand() * accents.length)],
            heightLevel: 3,
            solid: true,
            regionX,
            regionY,
          },
          {
            id: `b_${bId++}`,
            x: blk.x + 8,
            y: blk.y + h1 + 20,
            w: blk.w - 16,
            h: blk.h - h1 - 28,
            kind: 'building',
            roofColor: palette[Math.floor(rand() * palette.length)],
            accentColor: accents[Math.floor(rand() * accents.length)],
            heightLevel: 2,
            solid: true,
            regionX,
            regionY,
          }
        );
      } else {
        buildings.push({
          id: `b_${bId++}`,
          x: blk.x + 10,
          y: blk.y + 10,
          w: blk.w - 20,
          h: blk.h - 20,
          kind: 'building',
          roofColor: palette[Math.floor(rand() * palette.length)],
          accentColor: accents[Math.floor(rand() * accents.length)],
          heightLevel: 3,
          solid: true,
          regionX,
          regionY,
        });
      }
    } else if (district === 'residential') {
      // Green lawn + 2-4 smaller house roofs
      buildings.push({
        id: `b_${bId++}`,
        x: blk.x,
        y: blk.y,
        w: blk.w,
        h: blk.h,
        kind: 'park',
        roofColor: 0x3a643f,
        accentColor: 0x4b7f52,
        heightLevel: 1,
        solid: false,
        regionX,
        regionY,
      });
      const houseColors = [0x7c3f34, 0x8a5a3b, 0x5d6b78, 0x735c47];
      for (let hr = 0; hr < 2; hr++) {
        for (let hc = 0; hc < 2; hc++) {
          buildings.push({
            id: `b_${bId++}`,
            x: blk.x + 18 + hc * 116,
            y: blk.y + 18 + hr * 116,
            w: 92,
            h: 88,
            kind: 'building',
            roofColor: houseColors[(hr * 2 + hc + blk.gx) % houseColors.length],
            accentColor: 0xd6d3d1,
            heightLevel: 1,
            solid: true,
            regionX,
            regionY,
          });
        }
      }
      if (blk.gx === 3 && blk.gy === 3) {
        pickups.push({
          id: `pk_${pickupId++}`,
          x: cx,
          y: cy,
          kind: 'armor',
          amount: 50,
          respawnTimer: 0,
          regionX,
          regionY,
        });
      }
    } else if (district === 'commercial') {
      const shopColors = [0x58425c, 0x454f63, 0x694741, 0x3f5a59];
      const neonAccents = [0xf43f5e, 0xf59e0b, 0x22d3ee, 0x10b981];
      for (let sc = 0; sc < 2; sc++) {
        buildings.push({
          id: `b_${bId++}`,
          x: blk.x + 10 + sc * 116,
          y: blk.y + 12,
          w: 106,
          h: blk.h - 24,
          kind: 'building',
          roofColor: shopColors[(sc + blk.gx + blk.gy) % shopColors.length],
          accentColor: neonAccents[(sc + blk.gy) % neonAccents.length],
          heightLevel: 2,
          solid: true,
          regionX,
          regionY,
        });
      }
      if (blk.gx === 1 && blk.gy === 6) {
        pickups.push({
          id: `pk_${pickupId++}`,
          x: cx,
          y: blk.y + 6,
          kind: 'weapon',
          weaponId: 'pistol',
          amount: 36,
          respawnTimer: 0,
          regionX,
          regionY,
        });
      }
    } else {
      // Harbor warehouses
      buildings.push({
        id: `b_${bId++}`,
        x: blk.x + 14,
        y: blk.y + 14,
        w: blk.w - 28,
        h: blk.h - 28,
        kind: 'warehouse',
        roofColor: 0x3b444e,
        accentColor: 0xd97706,
        heightLevel: 2,
        solid: true,
        regionX,
        regionY,
      });
    }
  }

  // Extra parked cars tucked safely into block driveways/curbs (clear of driving lanes & intersections)
  parkedSpots.push(
    { x: 912, y: 1560, angle: Math.PI / 2, preferredTypes: ['taxi_cab', 'sedan_classic'], regionX: 1, regionY: 1 },
    { x: 1488, y: 1240, angle: -Math.PI / 2, preferredTypes: ['sports_gt', 'muscle_v8'], regionX: 1, regionY: 1 },
    { x: 1888, y: 840, angle: -Math.PI / 2, preferredTypes: ['police_cruiser', 'sedan_classic'], regionX: 2, regionY: 1 },
    { x: 1088, y: 2040, angle: -Math.PI / 2, preferredTypes: ['ambulance', 'van_cargo'], regionX: 1, regionY: 2 },
    { x: 2288, y: 2360, angle: -Math.PI / 2, preferredTypes: ['delivery_truck', 'pickup_4x4'], regionX: 2, regionY: 2 }
  );

  // Additional strategic street pickups
  pickups.push(
    { id: `pk_${pickupId++}`, x: 1400, y: 1800, kind: 'health', amount: 40, respawnTimer: 0, regionX: 1, regionY: 2 },
    { id: `pk_${pickupId++}`, x: 2200, y: 1000, kind: 'armor', amount: 50, respawnTimer: 0, regionX: 2, regionY: 1 },
    { id: `pk_${pickupId++}`, x: 1000, y: 2200, kind: 'cash', amount: 250, respawnTimer: 0, regionX: 1, regionY: 2 }
  );

  return {
    width: WORLD_SIZE,
    height: WORLD_SIZE,
    regionSize: REGION_SIZE,
    regionsCols: WORLD_SIZE / REGION_SIZE,
    regionsRows: WORLD_SIZE / REGION_SIZE,
    roadCenters: ROAD_CENTERS,
    roadWidth: ROAD_WIDTH,
    sidewalkWidth: SIDEWALK_WIDTH,
    districts: DISTRICTS,
    buildings,
    gasPumps,
    pickups,
    roadNodes,
    sidewalks,
    parkedSpots,
    hospitalPos: { x: 1000, y: 1800 },
    policeStationPos: { x: 2200, y: 1000 },
    playerStartPos: { x: 1120, y: 1400 },
  };
}
