import type { WeaponId } from '../engine/core/Types';
import type { OsmLayerId, RoadCategory, RoadHighwayType } from '../systems/city/CityTypes';
import type { RoadGenerationConfig, RoadSurfaceStyle } from '../systems/roads/RoadConfig';
import type {
  EditorLayerId,
  NpcSpawnBehavior,
  NpcSpawnKind,
  PropKind,
  TileTerrainType,
  ZoneKind,
} from '../world/districts/DistrictTypes';

import type {
  BuildingArchetype,
  BuildingCategory,
  RoofStyle,
  TreeSpecies,
  UrbanObjectKind,
  VegetationKind,
} from '../systems/ProceduralWorldGenerator/ProceduralWorldTypes';

export type EditorToolId =
  | 'pan'
  | 'select'
  | 'erase'
  | 'paint_terrain'
  | 'place_building'
  | 'place_object'
  | 'place_asset'
  | 'place_collision'
  | 'place_procedural'
  | 'pick_procedural_region'
  | 'traffic_node'
  | 'traffic_edge'
  | 'traffic_signal'
  | 'ped_node'
  | 'ped_edge';

export type TerrainBrushMode = 'cell' | 'rect' | 'road_auto';

export type EditorObjectKind =
  | { group: 'prop'; propKind: PropKind; solid: boolean; label: string }
  | { group: 'gas_pump'; label: string }
  | { group: 'pickup'; kind: 'health' | 'armor' | 'cash' | 'weapon'; weaponId?: WeaponId; amount: number; label: string }
  | { group: 'parked_car'; specId: string; label: string }
  | { group: 'marker'; markerKind: 'player_start' | 'hospital' | 'police_station' | 'fire_station'; label: string };

export interface EditorLayerState {
  id: EditorLayerId;
  label: string;
  visible: boolean;
  locked: boolean;
}

export type EditorSelection =
  | { kind: 'building'; id: string; label?: string; zoneKind: ZoneKind; x: number; y: number; w: number; h: number; heightLevel: 1 | 2 | 3; solid: boolean; roofColor: number }
  | { kind: 'collision'; id: string; label?: string; x: number; y: number; w: number; h: number }
  | { kind: 'prop'; id: string; propKind: PropKind; x: number; y: number; solid: boolean }
  | { kind: 'pickup'; id: string; pickupKind: 'health' | 'armor' | 'cash' | 'weapon'; amount: number; weaponId?: WeaponId; x: number; y: number }
  | { kind: 'gas_pump'; id: string; x: number; y: number }
  | { kind: 'parked_car'; index: number; specId: string; x: number; y: number; angle: number }
  | { kind: 'npc'; id: string; npcKind: NpcSpawnKind; behavior: NpcSpawnBehavior; x: number; y: number; angle: number; label?: string }
  | { kind: 'custom_object'; id: string; assetId: string; label?: string; x: number; y: number; w: number; h: number; solid: boolean; rotation: number }
  | { kind: 'road_node'; id: string; x: number; y: number }
  | { kind: 'road_edge'; id: string; fromNodeId: string; toNodeId: string; bidirectional: boolean; lanes: 1 | 2; roadType: 'street' | 'avenue' }
  | { kind: 'traffic_signal'; id: string; nodeId: string; x: number; y: number; phaseOffsetSec: number }
  | { kind: 'ped_node'; id: string; x: number; y: number }
  | { kind: 'ped_edge'; id: string; fromId: string; toId: string; edgeKind: 'sidewalk' | 'crosswalk' }
  | {
      kind: 'osm_road';
      roadId: string;
      name: string | null;
      highway: RoadHighwayType;
      category: RoadCategory;
      surfaceStyle: RoadSurfaceStyle;
      widthPixels: number;
      hasSidewalk: boolean;
      lanes: number;
      oneway: boolean;
      showMarkings: boolean;
      showCrosswalks: boolean;
      showArrows: boolean;
      showParking: boolean;
      speedBumpCount: number;
      hasOverride: boolean;
    }
  | {
      kind: 'procedural_building';
      id: string;
      archetype: BuildingArchetype;
      category: BuildingCategory;
      x: number;
      y: number;
      w: number;
      d: number;
      floors: number;
      rotation: number;
      roofStyle: RoofStyle;
      wallColor: number;
      roofColor: number;
      accentColor: number;
      label?: string;
      bairro?: string;
      locked: boolean;
      manual: boolean;
    }
  | {
      kind: 'procedural_vegetation';
      id: string;
      vegKind: VegetationKind;
      species?: TreeSpecies;
      x: number;
      y: number;
      scale: number;
      rotation: number;
      tintColor: number;
      locked: boolean;
      manual: boolean;
    }
  | {
      kind: 'procedural_urban';
      id: string;
      urbanKind: UrbanObjectKind;
      x: number;
      y: number;
      rotation: number;
      scale: number;
      variant?: string;
      locked: boolean;
      manual: boolean;
    };

export interface EditorSnapshot {
  mapId: string;
  mapName: string;
  gridCols: number;
  gridRows: number;
  tileSize: number;
  worldWidth: number;
  worldHeight: number;
  activeTool: EditorToolId;
  activeTerrain: TileTerrainType;
  brushSize: 1 | 2 | 3;
  brushMode: TerrainBrushMode;
  activeBuildingKind: ZoneKind;
  activeObjectPresetIndex: number;
  activeAssetId: string | null;
  edgeBidirectional: boolean;
  edgeLanes: 1 | 2;
  edgeRoadType: 'street' | 'avenue';
  pedEdgeKind: 'sidewalk' | 'crosswalk';
  activeLayer: EditorLayerId;
  layers: EditorLayerState[];
  hasOsmBase: boolean;
  osmLayerVisibility: Partial<Record<OsmLayerId, boolean>>;
  osmLayerCounts: Partial<Record<OsmLayerId, number>>;
  proceduralRoadConfig: RoadGenerationConfig;
  showGrid: boolean;
  snapToGrid: boolean;
  zoom: number;
  cursorWorldX: number;
  cursorWorldY: number;
  cursorCol: number;
  cursorRow: number;
  canUndo: boolean;
  canRedo: boolean;
  pendingConnectNodeId: string | null;
  selection: EditorSelection | null;
  counts: {
    buildings: number;
    props: number;
    collisions: number;
    npcs: number;
    customObjects: number;
    roadNodes: number;
    roadEdges: number;
    signals: number;
    pedNodes: number;
    pedEdges: number;
  };
  proceduralViewEnabled: boolean;
  proceduralPitchDeg: number;
  proceduralYawDeg: number;
  proceduralActiveRegion: { rx: number; ry: number };
  proceduralBairros: string[];
  proceduralPreview: {
    scopeLabel: string;
    buildingsToReplace: number;
    buildingsToAdd: number;
    buildingsPreserved: number;
    vegetationToAdd: number;
    urbanObjectsToAdd: number;
  } | null;
  proceduralPlacePreset: {
    category: 'building' | 'vegetation' | 'urban';
    kindId: string;
    label: string;
  } | null;
  proceduralCounts: {
    buildings: number;
    vegetation: number;
    urbanObjects: number;
    locked: number;
  };
}

export const EDITOR_OBJECT_PRESETS: EditorObjectKind[] = [
  { group: 'prop', propKind: 'tree', solid: true, label: 'Árvore' },
  { group: 'prop', propKind: 'streetlight', solid: false, label: 'Poste de Luz' },
  { group: 'prop', propKind: 'hydrant', solid: true, label: 'Hidrante' },
  { group: 'prop', propKind: 'bench', solid: true, label: 'Banco' },
  { group: 'prop', propKind: 'crate', solid: true, label: 'Caixote' },
  { group: 'prop', propKind: 'barrier', solid: true, label: 'Barreira Viária' },
  { group: 'gas_pump', label: 'Bomba Combustível' },
  { group: 'pickup', kind: 'health', amount: 45, label: 'Kit Médico' },
  { group: 'pickup', kind: 'armor', amount: 50, label: 'Colete Balístico' },
  { group: 'pickup', kind: 'cash', amount: 250, label: 'Maleta Dinheiro' },
  { group: 'pickup', kind: 'weapon', weaponId: 'smg', amount: 60, label: 'Pickup SMG' },
  { group: 'pickup', kind: 'weapon', weaponId: 'shotgun', amount: 24, label: 'Pickup Escopeta' },
  { group: 'parked_car', specId: 'chevrolet_onix', label: 'Chevrolet Onix' },
  { group: 'parked_car', specId: 'fiat_toro', label: 'Fiat Toro' },
  { group: 'parked_car', specId: 'viatura_brigada_militar', label: 'Viatura Brigada Militar' },
  { group: 'marker', markerKind: 'player_start', label: 'Spawn Jogador' },
  { group: 'marker', markerKind: 'hospital', label: 'Ponto Hospital' },
  { group: 'marker', markerKind: 'police_station', label: 'Ponto Delegacia' },
  { group: 'marker', markerKind: 'fire_station', label: 'Ponto Bombeiros' },
];
