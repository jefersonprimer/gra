import type { Rect, Vec2, WeaponId } from '../../engine/core/Types';
import type { ImportedCityBundle, OsmLayerId } from '../../systems/city/CityTypes';
import type { RoadGenerationConfig, RoadProceduralOverride } from '../../systems/roads/RoadConfig';
import type { ProceduralWorldData } from '../../systems/ProceduralWorldGenerator/ProceduralWorldTypes';

export type DistrictId = 'residential' | 'downtown' | 'commercial' | 'harbor';

export interface DistrictDefinition {
  id: DistrictId;
  name: string;
  subtitle: string;
  ambientColor: number;
  sidewalkColor: number;
}

export type ZoneKind =
  | 'building'
  | 'house'
  | 'shop'
  | 'park'
  | 'parking'
  | 'gas_station'
  | 'plaza'
  | 'warehouse'
  | 'containers';

export type TileTerrainType =
  | 'empty'
  | 'grass'
  | 'sidewalk'
  | 'road'
  | 'avenue'
  | 'crosswalk'
  | 'plaza'
  | 'parking'
  | 'water';

export type EditorLayerId =
  | 'terrain'
  | 'buildings'
  | 'objects'
  | 'collisions'
  | 'traffic_nav'
  | 'pedestrian_nav';

export type PropKind = 'tree' | 'streetlight' | 'hydrant' | 'bench' | 'crate' | 'barrier';

export type NpcSpawnKind = 'ped_0' | 'ped_1' | 'ped_2' | 'ped_3' | 'police' | 'gang';
export type NpcSpawnBehavior = 'wander' | 'guard' | 'patrol';

export interface MapNpcSpawn {
  id: string;
  kind: NpcSpawnKind;
  x: number;
  y: number;
  angle: number;
  behavior: NpcSpawnBehavior;
  label?: string;
}

export type CustomAssetCategory = 'buildings' | 'vehicles' | 'npcs' | 'props' | 'pickups';

export interface CustomAssetDef {
  id: string;
  name: string;
  category: CustomAssetCategory;
  dataUrl: string;
  width: number;
  height: number;
  solid: boolean;
  createdAt: string;
}

export interface MapCustomObject {
  id: string;
  assetId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  solid: boolean;
  rotation?: number;
  label?: string;
}

export interface BuildingFootprint extends Rect {
  id: string;
  kind: ZoneKind;
  roofColor: number;
  accentColor: number;
  heightLevel: 1 | 2 | 3;
  label?: string;
  solid: boolean;
  regionX: number;
  regionY: number;
}

export interface MapCollisionBox extends Rect {
  id: string;
  label?: string;
}

export interface MapPropObject {
  id: string;
  kind: PropKind;
  x: number;
  y: number;
  solid: boolean;
  rotation?: number;
}

export interface GasStationPump {
  id: string;
  x: number;
  y: number;
  destroyed: boolean;
  regionX: number;
  regionY: number;
}

export interface PickupSpawn {
  id: string;
  x: number;
  y: number;
  kind: 'health' | 'armor' | 'weapon' | 'cash';
  weaponId?: WeaponId;
  amount: number;
  respawnTimer: number;
  regionX: number;
  regionY: number;
}

export interface RoadNode {
  id: string;
  x: number;
  y: number;
  row: number;
  col: number;
}

export interface MapRoadEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  bidirectional: boolean;
  lanes: 1 | 2;
  roadType: 'street' | 'avenue';
  speedLimit?: number;
}

export interface MapTrafficSignal {
  id: string;
  nodeId: string;
  x: number;
  y: number;
  phaseOffsetSec: number;
  greenDurationSec?: number;
}

export interface MapPedNode {
  id: string;
  x: number;
  y: number;
  intersectionId?: string;
}

export interface MapPedEdge {
  id: string;
  fromId: string;
  toId: string;
  kind: 'sidewalk' | 'crosswalk';
  intersectionId?: string;
  crossingAxis?: 'horizontal_road' | 'vertical_road';
}

export interface RoadLaneSegment {
  from: Vec2;
  to: Vec2;
  dirX: number;
  dirY: number;
}

export interface SidewalkLoop {
  rect: Rect;
  regionX: number;
  regionY: number;
}

export interface ParkedVehicleSpot {
  x: number;
  y: number;
  angle: number;
  preferredTypes: string[];
  regionX: number;
  regionY: number;
}

export interface CityMapData {
  version?: number;
  id?: string;
  name?: string;
  updatedAt?: string;
  gridCols?: number;
  gridRows?: number;
  tileSize?: number;
  terrainGrid?: TileTerrainType[];
  width: number;
  height: number;
  regionSize: number;
  regionsCols: number;
  regionsRows: number;
  roadCenters: number[];
  roadWidth: number;
  sidewalkWidth: number;
  districts: Record<DistrictId, DistrictDefinition>;
  buildings: BuildingFootprint[];
  collisions?: MapCollisionBox[];
  props?: MapPropObject[];
  npcs?: MapNpcSpawn[];
  customAssets?: CustomAssetDef[];
  customObjects?: MapCustomObject[];
  gasPumps: GasStationPump[];
  pickups: PickupSpawn[];
  roadNodes: RoadNode[];
  roadEdges?: MapRoadEdge[];
  trafficSignals?: MapTrafficSignal[];
  pedNodes?: MapPedNode[];
  pedEdges?: MapPedEdge[];
  sidewalks: SidewalkLoop[];
  parkedSpots: ParkedVehicleSpot[];
  hospitalPos: Vec2;
  policeStationPos: Vec2;
  fireStationPos?: Vec2;
  playerStartPos: Vec2;
  osmVectorBase?: ImportedCityBundle;
  osmLayerVisibility?: Partial<Record<OsmLayerId, boolean>>;
  proceduralRoadConfig?: Partial<RoadGenerationConfig>;
  roadOverrides?: Record<string, RoadProceduralOverride>;
  proceduralWorld?: ProceduralWorldData;
}
