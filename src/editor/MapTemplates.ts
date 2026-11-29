import type {
  BuildingFootprint,
  CityMapData,
  DistrictDefinition,
  DistrictId,
  MapPedEdge,
  MapPedNode,
  MapRoadEdge,
  MapTrafficSignal,
  RoadNode,
  TileTerrainType,
} from '../world/districts/DistrictTypes';
import { generateLibertyBayCity } from '../world/maps/CityGenerator';

export function getDefaultDistricts(): Record<DistrictId, DistrictDefinition> {
  return {
    residential: {
      id: 'residential',
      name: 'Bairro Residencial',
      subtitle: 'Subúrbio',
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
      subtitle: 'Comércio',
      ambientColor: 0x363846,
      sidewalkColor: 0x9398a0,
    },
    harbor: {
      id: 'harbor',
      name: 'Zona Portuária',
      subtitle: 'Docas',
      ambientColor: 0x2c363f,
      sidewalkColor: 0x7c828a,
    },
  };
}

export function createEmptyGridMap(
  cols: number,
  rows: number,
  name = 'Nova Cidade',
  tileSize = 52
): CityMapData {
  const safeCols = Math.max(8, Math.min(256, Math.round(cols)));
  const safeRows = Math.max(8, Math.min(256, Math.round(rows)));
  const width = safeCols * tileSize;
  const height = safeRows * tileSize;
  const regionSize = 800;

  return {
    version: 2,
    id: `city_${Date.now()}`,
    name,
    updatedAt: new Date().toISOString(),
    gridCols: safeCols,
    gridRows: safeRows,
    tileSize,
    terrainGrid: new Array<TileTerrainType>(safeCols * safeRows).fill('grass'),
    width,
    height,
    regionSize,
    regionsCols: Math.max(1, Math.ceil(width / regionSize)),
    regionsRows: Math.max(1, Math.ceil(height / regionSize)),
    roadCenters: [],
    roadWidth: tileSize * 2,
    sidewalkWidth: 26,
    districts: getDefaultDistricts(),
    buildings: [],
    collisions: [],
    props: [],
    gasPumps: [],
    pickups: [],
    roadNodes: [],
    roadEdges: [],
    trafficSignals: [],
    pedNodes: [],
    pedEdges: [],
    sidewalks: [],
    parkedSpots: [],
    playerStartPos: { x: Math.round(width * 0.5), y: Math.round(height * 0.5) },
    hospitalPos: { x: Math.round(width * 0.25), y: Math.round(height * 0.25) },
    policeStationPos: { x: Math.round(width * 0.75), y: Math.round(height * 0.25) },
  };
}

/**
 * Generates a playable 48x48 urban starter city built entirely with the Editor's tile-grid & graph format.
 */
export function createStarterCityMap(name = 'Costa Dourada (Starter)'): CityMapData {
  const cols = 48;
  const rows = 48;
  const ts = 52;
  const map = createEmptyGridMap(cols, rows, name, ts);
  const grid = map.terrainGrid!;

  const setTile = (c: number, r: number, t: TileTerrainType) => {
    if (c >= 0 && c < cols && r >= 0 && r < rows) {
      grid[r * cols + c] = t;
    }
  };

  // Paint a clean urban road grid with sidewalks around 2-tile-wide roads
  const roadCols = [6, 18, 30, 40];
  const roadRows = [6, 18, 30, 40];

  // Sidewalks bordering roads
  for (const rc of roadCols) {
    for (let r = 4; r <= 43; r++) {
      setTile(rc - 1, r, 'sidewalk');
      setTile(rc + 2, r, 'sidewalk');
    }
  }
  for (const rr of roadRows) {
    for (let c = 4; c <= 43; c++) {
      setTile(c, rr - 1, 'sidewalk');
      setTile(c, rr + 2, 'sidewalk');
    }
  }

  // Paint asphalt roads & central avenue
  for (const rc of roadCols) {
    const kind: TileTerrainType = rc === 18 ? 'avenue' : 'road';
    for (let r = 4; r <= 43; r++) {
      setTile(rc, r, kind);
      setTile(rc + 1, r, kind);
    }
  }
  for (const rr of roadRows) {
    const kind: TileTerrainType = rr === 18 ? 'avenue' : 'road';
    for (let c = 4; c <= 43; c++) {
      setTile(c, rr, kind);
      setTile(c, rr + 1, kind);
    }
  }

  // Paint crosswalks right next to intersections
  for (const rc of roadCols) {
    for (const rr of roadRows) {
      setTile(rc, rr - 1, 'crosswalk');
      setTile(rc + 1, rr - 1, 'crosswalk');
      setTile(rc, rr + 2, 'crosswalk');
      setTile(rc + 1, rr + 2, 'crosswalk');
      setTile(rc - 1, rr, 'crosswalk');
      setTile(rc - 1, rr + 1, 'crosswalk');
      setTile(rc + 2, rr, 'crosswalk');
      setTile(rc + 2, rr + 1, 'crosswalk');
    }
  }

  // Add sample buildings, houses, shops, park, gas station
  const addBld = (
    c: number,
    r: number,
    wc: number,
    hr: number,
    kind: BuildingFootprint['kind'],
    roofColor: number,
    accentColor: number,
    heightLevel: 1 | 2 | 3,
    solid = true,
    label?: string
  ) => {
    const x = c * ts + 6;
    const y = r * ts + 6;
    map.buildings.push({
      id: `bld_${map.buildings.length + 1}`,
      x,
      y,
      w: wc * ts - 12,
      h: hr * ts - 12,
      kind,
      roofColor,
      accentColor,
      heightLevel,
      label,
      solid,
      regionX: Math.floor(x / map.regionSize),
      regionY: Math.floor(y / map.regionSize),
    });
  };

  addBld(9, 9, 4, 4, 'house', 0x7c4a3a, 0xd97706, 1, true, 'CASA OAK');
  addBld(13, 9, 4, 4, 'house', 0x5c6b73, 0x38bdf8, 1, true);
  addBld(9, 13, 8, 4, 'park', 0x2f6b3c, 0x1e4d2b, 1, false);

  addBld(21, 9, 4, 7, 'building', 0x334155, 0x38bdf8, 3, true, 'TORRE NORTE');
  addBld(25, 9, 4, 4, 'shop', 0x475569, 0xf59e0b, 1, true, 'MERCADO');
  addBld(25, 13, 4, 4, 'shop', 0x4c1d95, 0xec4899, 1, true, 'CAFÉ 97');

  addBld(33, 9, 6, 4, 'warehouse', 0x3f3f46, 0xf97316, 2, true, 'DEPÓSITO');
  addBld(33, 13, 6, 4, 'parking', 0x2d3138, 0xeab308, 1, false);

  addBld(9, 21, 8, 7, 'gas_station', 0x333842, 0xef4444, 1, false, 'POSTO');
  addBld(21, 21, 8, 7, 'building', 0x1e293b, 0x22d3ee, 3, true, 'CENTRO CORP');
  addBld(33, 21, 6, 7, 'building', 0x1e3a8a, 0x60a5fa, 2, true, 'DP METRÓPOLE');

  map.gasPumps.push({
    id: 'pump_1',
    x: 12 * ts,
    y: 24 * ts,
    destroyed: false,
    regionX: Math.floor((12 * ts) / map.regionSize),
    regionY: Math.floor((24 * ts) / map.regionSize),
  });

  map.playerStartPos = { x: 17 * ts + 26, y: 20 * ts + 26 };
  map.policeStationPos = { x: 32 * ts + 26, y: 24 * ts };
  map.hospitalPos = { x: 8 * ts, y: 20 * ts };

  map.parkedSpots.push({
    x: 35 * ts,
    y: 15 * ts,
    angle: 0,
    preferredTypes: ['sports_gt', 'muscle_v8'],
    regionX: Math.floor((35 * ts) / map.regionSize),
    regionY: Math.floor((15 * ts) / map.regionSize),
  });

  map.pickups.push(
    {
      id: 'pk_1',
      x: 12 * ts,
      y: 15 * ts,
      kind: 'weapon',
      weaponId: 'smg',
      amount: 60,
      respawnTimer: 0,
      regionX: 0,
      regionY: 0,
    },
    {
      id: 'pk_2',
      x: 23 * ts,
      y: 19 * ts,
      kind: 'armor',
      amount: 50,
      respawnTimer: 0,
      regionX: 0,
      regionY: 0,
    }
  );

  // Auto-build road nodes, directed edges, traffic signals, and pedestrian paths
  autoGenerateNavigationFromTiles(map);
  return map;
}

/**
 * Clones Liberty Bay 97 into a fully editable CityMapData with explicit roadEdges, trafficSignals, and pedGraph.
 */
export function convertLibertyBayToEditableMap(): CityMapData {
  const base = generateLibertyBayCity();
  const roadEdges: MapRoadEdge[] = [];
  const trafficSignals: MapTrafficSignal[] = [];
  const rcLen = base.roadCenters.length;

  for (let r = 0; r < rcLen; r++) {
    for (let c = 0; c < rcLen; c++) {
      const id = `n_${c}_${r}`;
      const x = base.roadCenters[c];
      const y = base.roadCenters[r];
      if (c < rcLen - 1) {
        roadEdges.push({
          id: `re_${id}_e`,
          fromNodeId: id,
          toNodeId: `n_${c + 1}_${r}`,
          bidirectional: true,
          lanes: 1,
          roadType: 'street',
        });
      }
      if (r < rcLen - 1) {
        roadEdges.push({
          id: `re_${id}_s`,
          fromNodeId: id,
          toNodeId: `n_${c}_${r + 1}`,
          bidirectional: true,
          lanes: 1,
          roadType: 'street',
        });
      }
      trafficSignals.push({
        id: `sig_${id}`,
        nodeId: id,
        x,
        y,
        phaseOffsetSec: ((c + r) % 4) * 3.5,
      });
    }
  }

  return {
    ...base,
    version: 2,
    id: `liberty_custom_${Date.now()}`,
    name: 'Liberty Bay 97 (Editável)',
    updatedAt: new Date().toISOString(),
    collisions: [],
    props: [],
    roadEdges,
    trafficSignals,
  };
}

/**
 * Inspects painted `road`, `avenue`, and `crosswalk` tiles on `map.terrainGrid` and synthesizes
 * clean road intersection nodes, directed road edges, traffic signals, and sidewalk pedestrian graphs.
 */
export function autoGenerateNavigationFromTiles(map: CityMapData): void {
  if (!map.terrainGrid || !map.gridCols || !map.gridRows || !map.tileSize) return;
  const cols = map.gridCols;
  const rows = map.gridRows;
  const ts = map.tileSize;
  const grid = map.terrainGrid;

  const isDrive = (c: number, r: number) => {
    if (c < 0 || c >= cols || r < 0 || r >= rows) return false;
    const t = grid[r * cols + c];
    return t === 'road' || t === 'avenue' || t === 'crosswalk';
  };

  // Find candidate road axis columns/rows where >= 2 consecutive drive tiles run orthogonally
  const horizCenters: number[] = [];
  const vertCenters: number[] = [];

  for (let r = 0; r < rows - 1; r++) {
    let hits = 0;
    for (let c = 0; c < cols; c++) {
      if (isDrive(c, r) && isDrive(c, r + 1)) hits++;
    }
    if (hits >= Math.max(4, Math.floor(cols * 0.2))) {
      if (horizCenters.length === 0 || r - horizCenters[horizCenters.length - 1] >= 3) {
        horizCenters.push(r);
      }
    }
  }

  for (let c = 0; c < cols - 1; c++) {
    let hits = 0;
    for (let r = 0; r < rows; r++) {
      if (isDrive(c, r) && isDrive(c + 1, r)) hits++;
    }
    if (hits >= Math.max(4, Math.floor(rows * 0.2))) {
      if (vertCenters.length === 0 || c - vertCenters[vertCenters.length - 1] >= 3) {
        vertCenters.push(c);
      }
    }
  }

  if (vertCenters.length === 0 || horizCenters.length === 0) return;

  const roadNodes: RoadNode[] = [];
  const roadEdges: MapRoadEdge[] = [];
  const trafficSignals: MapTrafficSignal[] = [];
  const pedNodes: MapPedNode[] = [];
  const pedEdges: MapPedEdge[] = [];

  const nodeGrid: (RoadNode | null)[][] = [];
  for (let rIdx = 0; rIdx < horizCenters.length; rIdx++) {
    nodeGrid[rIdx] = [];
    for (let cIdx = 0; cIdx < vertCenters.length; cIdx++) {
      const tc = vertCenters[cIdx];
      const tr = horizCenters[rIdx];
      if (!isDrive(tc, tr)) {
        nodeGrid[rIdx][cIdx] = null;
        continue;
      }
      const id = `n_${cIdx}_${rIdx}`;
      const x = (tc + 1) * ts;
      const y = (tr + 1) * ts;
      const rn: RoadNode = { id, x, y, col: cIdx, row: rIdx };
      nodeGrid[rIdx][cIdx] = rn;
      roadNodes.push(rn);
      trafficSignals.push({
        id: `sig_${id}`,
        nodeId: id,
        x,
        y,
        phaseOffsetSec: ((cIdx + rIdx) % 4) * 3.5,
      });

      const cornerOff = ts + 14;
      const corners: Array<{ key: 'nw' | 'ne' | 'sw' | 'se'; dx: number; dy: number }> = [
        { key: 'nw', dx: -cornerOff, dy: -cornerOff },
        { key: 'ne', dx: cornerOff, dy: -cornerOff },
        { key: 'sw', dx: -cornerOff, dy: cornerOff },
        { key: 'se', dx: cornerOff, dy: cornerOff },
      ];
      for (const co of corners) {
        pedNodes.push({
          id: `sw_${cIdx}_${rIdx}_${co.key}`,
          x: x + co.dx,
          y: y + co.dy,
          intersectionId: id,
        });
      }
      pedEdges.push(
        { id: `pe_${id}_n`, fromId: `sw_${cIdx}_${rIdx}_nw`, toId: `sw_${cIdx}_${rIdx}_ne`, kind: 'crosswalk', intersectionId: id, crossingAxis: 'vertical_road' },
        { id: `pe_${id}_s`, fromId: `sw_${cIdx}_${rIdx}_sw`, toId: `sw_${cIdx}_${rIdx}_se`, kind: 'crosswalk', intersectionId: id, crossingAxis: 'vertical_road' },
        { id: `pe_${id}_w`, fromId: `sw_${cIdx}_${rIdx}_nw`, toId: `sw_${cIdx}_${rIdx}_sw`, kind: 'crosswalk', intersectionId: id, crossingAxis: 'horizontal_road' },
        { id: `pe_${id}_e`, fromId: `sw_${cIdx}_${rIdx}_ne`, toId: `sw_${cIdx}_${rIdx}_se`, kind: 'crosswalk', intersectionId: id, crossingAxis: 'horizontal_road' }
      );
    }
  }

  for (let rIdx = 0; rIdx < horizCenters.length; rIdx++) {
    for (let cIdx = 0; cIdx < vertCenters.length; cIdx++) {
      const curr = nodeGrid[rIdx][cIdx];
      if (!curr) continue;
      if (cIdx < vertCenters.length - 1 && nodeGrid[rIdx][cIdx + 1]) {
        const right = nodeGrid[rIdx][cIdx + 1]!;
        const isAv = grid[horizCenters[rIdx] * cols + vertCenters[cIdx]] === 'avenue';
        roadEdges.push({
          id: `re_${curr.id}_${right.id}`,
          fromNodeId: curr.id,
          toNodeId: right.id,
          bidirectional: true,
          lanes: isAv ? 2 : 1,
          roadType: isAv ? 'avenue' : 'street',
        });
        pedEdges.push(
          { id: `pe_sw_t_${curr.id}_${right.id}`, fromId: `sw_${cIdx}_${rIdx}_ne`, toId: `sw_${cIdx + 1}_${rIdx}_nw`, kind: 'sidewalk' },
          { id: `pe_sw_b_${curr.id}_${right.id}`, fromId: `sw_${cIdx}_${rIdx}_se`, toId: `sw_${cIdx + 1}_${rIdx}_sw`, kind: 'sidewalk' }
        );
      }
      if (rIdx < horizCenters.length - 1 && nodeGrid[rIdx + 1][cIdx]) {
        const down = nodeGrid[rIdx + 1][cIdx]!;
        const isAv = grid[horizCenters[rIdx] * cols + vertCenters[cIdx]] === 'avenue';
        roadEdges.push({
          id: `re_${curr.id}_${down.id}`,
          fromNodeId: curr.id,
          toNodeId: down.id,
          bidirectional: true,
          lanes: isAv ? 2 : 1,
          roadType: isAv ? 'avenue' : 'street',
        });
        pedEdges.push(
          { id: `pe_sw_l_${curr.id}_${down.id}`, fromId: `sw_${cIdx}_${rIdx}_sw`, toId: `sw_${cIdx}_${rIdx + 1}_nw`, kind: 'sidewalk' },
          { id: `pe_sw_r_${curr.id}_${down.id}`, fromId: `sw_${cIdx}_${rIdx}_se`, toId: `sw_${cIdx}_${rIdx + 1}_ne`, kind: 'sidewalk' }
        );
      }
    }
  }

  map.roadNodes = roadNodes;
  map.roadEdges = roadEdges;
  map.trafficSignals = trafficSignals;
  map.pedNodes = pedNodes;
  map.pedEdges = pedEdges;
}
