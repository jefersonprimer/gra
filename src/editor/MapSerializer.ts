import { BUILTIN_FREDERICO_MAP_ID } from '../systems/city/OsmToPlayableMap';
import type { CityMapData, TileTerrainType } from '../world/districts/DistrictTypes';
import { getDefaultDistricts } from './MapTemplates';

export interface SavedCitySummary {
  id: string;
  name: string;
  gridCols: number;
  gridRows: number;
  updatedAt: string;
  buildingsCount: number;
  roadNodesCount: number;
}

const CUSTOM_MAPS_KEY = 'gta_classic_custom_maps_v1';
const ACTIVE_MAP_PREF_KEY = 'gta_classic_selected_map_v1';

const TERRAIN_PALETTE: TileTerrainType[] = [
  'empty',
  'grass',
  'sidewalk',
  'road',
  'avenue',
  'crosswalk',
  'plaza',
  'parking',
  'water',
];

interface SerializedCityMap extends Omit<CityMapData, 'terrainGrid'> {
  terrainGrid?: TileTerrainType[];
  terrainRle?: number[]; // Alternating [paletteIndex, count, paletteIndex, count, ...]
}

function encodeTerrainRle(grid: TileTerrainType[]): number[] {
  const out: number[] = [];
  if (grid.length === 0) return out;
  let currIdx = Math.max(0, TERRAIN_PALETTE.indexOf(grid[0]));
  let run = 1;
  for (let i = 1; i < grid.length; i++) {
    const idx = Math.max(0, TERRAIN_PALETTE.indexOf(grid[i]));
    if (idx === currIdx) {
      run++;
    } else {
      out.push(currIdx, run);
      currIdx = idx;
      run = 1;
    }
  }
  out.push(currIdx, run);
  return out;
}

function decodeTerrainRle(rle: number[], totalCells: number): TileTerrainType[] {
  const grid = new Array<TileTerrainType>(totalCells).fill('empty');
  let cursor = 0;
  for (let i = 0; i + 1 < rle.length && cursor < totalCells; i += 2) {
    const type = TERRAIN_PALETTE[rle[i]] ?? 'empty';
    const count = Math.max(0, Math.floor(rle[i + 1]));
    const end = Math.min(totalCells, cursor + count);
    for (let k = cursor; k < end; k++) {
      grid[k] = type;
    }
    cursor = end;
  }
  return grid;
}

export function cloneMapData(map: CityMapData): CityMapData {
  const cloned = JSON.parse(JSON.stringify(map)) as CityMapData;
  return cloned;
}

export function serializeMapToJson(map: CityMapData, pretty = true): string {
  const copy: SerializedCityMap = {
    ...map,
    version: 2,
    updatedAt: new Date().toISOString(),
  };
  if (map.terrainGrid && map.terrainGrid.length > 0) {
    copy.terrainRle = encodeTerrainRle(map.terrainGrid);
    delete copy.terrainGrid;
  }
  return pretty ? JSON.stringify(copy, null, 2) : JSON.stringify(copy);
}

export function parseAndValidateMapJson(
  jsonText: string
): { ok: true; map: CityMapData } | { ok: false; error: string } {
  try {
    const raw = JSON.parse(jsonText) as SerializedCityMap;
    if (!raw || typeof raw !== 'object') {
      return { ok: false, error: 'JSON inválido: objeto raiz ausente.' };
    }

    const tileSize = typeof raw.tileSize === 'number' && raw.tileSize >= 24 ? raw.tileSize : 52;
    const gridCols =
      typeof raw.gridCols === 'number'
        ? Math.max(8, Math.min(256, Math.round(raw.gridCols)))
        : undefined;
    const gridRows =
      typeof raw.gridRows === 'number'
        ? Math.max(8, Math.min(256, Math.round(raw.gridRows)))
        : undefined;

    const width =
      gridCols !== undefined
        ? gridCols * tileSize
        : typeof raw.width === 'number' && raw.width >= 400
          ? raw.width
          : 2496;
    const height =
      gridRows !== undefined
        ? gridRows * tileSize
        : typeof raw.height === 'number' && raw.height >= 400
          ? raw.height
          : 2496;

    const regionSize = typeof raw.regionSize === 'number' && raw.regionSize >= 400 ? raw.regionSize : 800;

    let terrainGrid: TileTerrainType[] | undefined = Array.isArray(raw.terrainGrid)
      ? raw.terrainGrid
      : undefined;
    if (!terrainGrid && Array.isArray(raw.terrainRle) && gridCols && gridRows) {
      terrainGrid = decodeTerrainRle(raw.terrainRle, gridCols * gridRows);
    }

    const map: CityMapData = {
      version: 2,
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : `city_${Date.now()}`,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : 'Cidade Importada',
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
      gridCols,
      gridRows,
      tileSize,
      terrainGrid,
      width,
      height,
      regionSize,
      regionsCols: Math.max(1, Math.ceil(width / regionSize)),
      regionsRows: Math.max(1, Math.ceil(height / regionSize)),
      roadCenters: Array.isArray(raw.roadCenters) ? raw.roadCenters : [],
      roadWidth: typeof raw.roadWidth === 'number' ? raw.roadWidth : 104,
      sidewalkWidth: typeof raw.sidewalkWidth === 'number' ? raw.sidewalkWidth : 26,
      districts: raw.districts ?? getDefaultDistricts(),
      buildings: Array.isArray(raw.buildings) ? raw.buildings : [],
      collisions: Array.isArray(raw.collisions) ? raw.collisions : [],
      props: Array.isArray(raw.props) ? raw.props : [],
      npcs: Array.isArray(raw.npcs) ? raw.npcs : [],
      customAssets: Array.isArray(raw.customAssets) ? raw.customAssets : [],
      customObjects: Array.isArray(raw.customObjects) ? raw.customObjects : [],
      gasPumps: Array.isArray(raw.gasPumps) ? raw.gasPumps : [],
      pickups: Array.isArray(raw.pickups) ? raw.pickups : [],
      roadNodes: Array.isArray(raw.roadNodes) ? raw.roadNodes : [],
      roadEdges: Array.isArray(raw.roadEdges) ? raw.roadEdges : undefined,
      trafficSignals: Array.isArray(raw.trafficSignals) ? raw.trafficSignals : undefined,
      pedNodes: Array.isArray(raw.pedNodes) ? raw.pedNodes : undefined,
      pedEdges: Array.isArray(raw.pedEdges) ? raw.pedEdges : undefined,
      sidewalks: Array.isArray(raw.sidewalks) ? raw.sidewalks : [],
      parkedSpots: Array.isArray(raw.parkedSpots) ? raw.parkedSpots : [],
      hospitalPos: raw.hospitalPos ?? { x: width * 0.5, y: height * 0.5 },
      policeStationPos: raw.policeStationPos ?? { x: width * 0.4, y: height * 0.4 },
      fireStationPos: raw.fireStationPos ?? { x: width * 0.62, y: height * 0.38 },
      playerStartPos: raw.playerStartPos ?? { x: Math.min(300, width * 0.5), y: Math.min(300, height * 0.5) },
      osmVectorBase:
        raw.osmVectorBase &&
        typeof raw.osmVectorBase === 'object' &&
        raw.osmVectorBase.metadata &&
        raw.osmVectorBase.roads
          ? raw.osmVectorBase
          : undefined,
      osmLayerVisibility:
        raw.osmLayerVisibility && typeof raw.osmLayerVisibility === 'object'
          ? raw.osmLayerVisibility
          : undefined,
      proceduralRoadConfig:
        raw.proceduralRoadConfig && typeof raw.proceduralRoadConfig === 'object'
          ? raw.proceduralRoadConfig
          : undefined,
      roadOverrides:
        raw.roadOverrides && typeof raw.roadOverrides === 'object'
          ? raw.roadOverrides
          : undefined,
    };

    return { ok: true, map };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao interpretar JSON do mapa.',
    };
  }
}

class MapStorageService {
  private readStore(): Record<string, string> {
    try {
      const raw = localStorage.getItem(CUSTOM_MAPS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private writeStore(store: Record<string, string>): void {
    localStorage.setItem(CUSTOM_MAPS_KEY, JSON.stringify(store));
  }

  listMaps(): SavedCitySummary[] {
    const store = this.readStore();
    const list: SavedCitySummary[] = [];
    for (const [id, jsonStr] of Object.entries(store)) {
      const res = parseAndValidateMapJson(jsonStr);
      if (!res.ok) continue;
      const m = res.map;
      list.push({
        id,
        name: m.name ?? 'Cidade Sem Nome',
        gridCols: m.gridCols ?? Math.round(m.width / (m.tileSize ?? 52)),
        gridRows: m.gridRows ?? Math.round(m.height / (m.tileSize ?? 52)),
        updatedAt: m.updatedAt ?? new Date().toISOString(),
        buildingsCount: m.buildings.length,
        roadNodesCount: m.roadNodes.length,
      });
    }
    return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  saveMap(map: CityMapData): CityMapData {
    const store = this.readStore();
    const id = map.id && map.id.trim() ? map.id : `city_${Date.now()}`;
    const stamped: CityMapData = {
      ...map,
      id,
      updatedAt: new Date().toISOString(),
    };
    store[id] = serializeMapToJson(stamped, false);
    this.writeStore(store);
    return stamped;
  }

  loadMap(id: string): CityMapData | null {
    const store = this.readStore();
    const raw = store[id];
    if (!raw) return null;
    const res = parseAndValidateMapJson(raw);
    return res.ok ? res.map : null;
  }

  deleteMap(id: string): void {
    const store = this.readStore();
    delete store[id];
    this.writeStore(store);
    if (this.getSelectedPlayMapId() === id) {
      this.setSelectedPlayMapId(BUILTIN_FREDERICO_MAP_ID);
    }
  }

  getSelectedPlayMapId(): string {
    const stored = localStorage.getItem(ACTIVE_MAP_PREF_KEY);
    if (!stored || stored === 'liberty_bay_97') {
      return BUILTIN_FREDERICO_MAP_ID;
    }
    return stored;
  }

  setSelectedPlayMapId(id: string): void {
    localStorage.setItem(ACTIVE_MAP_PREF_KEY, id);
  }
}

export const mapStorage = new MapStorageService();
