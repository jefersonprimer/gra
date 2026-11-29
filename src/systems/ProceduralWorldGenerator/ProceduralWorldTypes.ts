export type BuildingCategory = 'residential' | 'commercial' | 'public' | 'highrise';

export type BuildingArchetype =
  // Residencial
  | 'house_small'
  | 'house_medium'
  | 'house_large'
  | 'house_sobrado'
  | 'house_garage'
  | 'house_walled'
  | 'house_yard'
  // Comercial
  | 'market'
  | 'pharmacy'
  | 'shop'
  | 'restaurant'
  | 'gas_station'
  | 'workshop'
  | 'dealership'
  | 'warehouse'
  // Público
  | 'hospital'
  | 'school'
  | 'city_hall'
  | 'health_clinic'
  | 'fire_station'
  | 'police_station'
  | 'prison'
  // Edifícios
  | 'apartment_block'
  | 'commercial_tower'
  | 'office_building'
  | 'mixed_midrise';

export type RoofStyle = 'gable' | 'hip' | 'flat_slab' | 'shed' | 'sawtooth' | 'canopy';

export type ProceduralMaterialKind =
  | 'asphalt'
  | 'concrete'
  | 'sidewalk'
  | 'grass'
  | 'dirt'
  | 'stone'
  | 'wall'
  | 'roof'
  | 'brick'
  | 'wood'
  | 'facade'
  | 'parking';

export type TreeSpecies =
  | 'ipe_amarelo'
  | 'ipe_roxo'
  | 'araucaria'
  | 'palmeira'
  | 'urbana_copa'
  | 'figueira'
  | 'pinheiro';

export type VegetationKind =
  | 'tree'
  | 'bush'
  | 'hedge'
  | 'grass_tuft'
  | 'flower_bed'
  | 'ornamental_pot'
  | 'forest_cluster';

export type UrbanObjectKind =
  | 'streetlight'
  | 'traffic_signal'
  | 'traffic_sign'
  | 'street_sign'
  | 'crosswalk'
  | 'speed_bump'
  | 'hydrant'
  | 'trash_bin'
  | 'bench'
  | 'wall'
  | 'fence'
  | 'gate'
  | 'bus_shelter'
  | 'power_box'
  | 'manhole';

export type LodTier = 'near' | 'mid' | 'far';

export interface ProceduralBuildingPlacement {
  id: string;
  sourceBuildingId?: string;
  category: BuildingCategory;
  archetype: BuildingArchetype;
  x: number; // world center X
  y: number; // world center Y (Three.js Z)
  w: number; // local width along rotated axis
  d: number; // local depth along rotated axis
  floors: number;
  heightPx: number;
  rotation: number; // radians around vertical Y
  roofStyle: RoofStyle;
  wallColor: number;
  roofColor: number;
  accentColor: number;
  wallMaterial: ProceduralMaterialKind;
  roofMaterial: ProceduralMaterialKind;
  hasGarage: boolean;
  hasYard: boolean;
  hasWalls: boolean;
  hasBalcony: boolean;
  hasShutter?: boolean;
  hasGutter?: boolean;
  variantStyle?: number;
  label?: string;
  bairro?: string;
  regionX: number;
  regionY: number;
  seed: number;
  solid: boolean;
  locked?: boolean;
  manual?: boolean;
}

export interface ProceduralVegetationPlacement {
  id: string;
  kind: VegetationKind;
  species?: TreeSpecies;
  x: number;
  y: number;
  scale: number;
  heightScale: number;
  rotation: number;
  tintColor: number;
  densityWeight: number;
  bairro?: string;
  regionX: number;
  regionY: number;
  seed: number;
  solid: boolean;
  locked?: boolean;
  manual?: boolean;
}

export interface ProceduralUrbanObjectPlacement {
  id: string;
  kind: UrbanObjectKind;
  x: number;
  y: number;
  rotation: number;
  scale: number;
  length?: number; // used for walls/fences/crosswalks/speed_bumps
  variant?: string; // e.g., 'PARE' | '60' | 'sentido' | street name
  signalNodeId?: string; // link to TrafficLightSystem nodeId
  signalAxis?: 'ew' | 'ns';
  colorOverride?: number;
  bairro?: string;
  regionX: number;
  regionY: number;
  seed: number;
  solid: boolean;
  locked?: boolean;
  manual?: boolean;
}

export interface InteractiveAccessPoint {
  id: string;
  buildingId: string;
  archetype: BuildingArchetype;
  label: string;
  x: number;
  y: number;
  radius: number;
  actionKind:
    | 'heal'
    | 'police_service'
    | 'shop'
    | 'refuel'
    | 'repair'
    | 'food'
    | 'civic'
    | 'enter_interior';
  regionX: number;
  regionY: number;
}

export interface ProceduralWorldGenerationOptions {
  seed: number;
  enableBuildings: boolean;
  enableVegetation: boolean;
  enableUrbanObjects: boolean;
  includeResidential: boolean;
  includeCommercial: boolean;
  includePublic: boolean;
  includeHighrise: boolean;
  vegetationDensity: number; // 0.0 to 2.0
  urbanObjectDensity: number; // 0.0 to 2.0
  colorPreset: 'brasileira_padrao' | 'centro_historico' | 'moderno_urbano' | 'suburbano_verde';
  targetScope: 'full_map' | 'region' | 'bairro';
  targetRegionX?: number;
  targetRegionY?: number;
  targetBairro?: string;
  preserveLocked: boolean;
  preserveManual: boolean;
}

export interface ProceduralWorldData {
  version: number;
  seed: number;
  generatedAt: string;
  options: ProceduralWorldGenerationOptions;
  buildings: ProceduralBuildingPlacement[];
  vegetation: ProceduralVegetationPlacement[];
  urbanObjects: ProceduralUrbanObjectPlacement[];
  accessPoints: InteractiveAccessPoint[];
  bairros: Array<{ name: string; x: number; y: number }>;
}

export interface ProceduralWorldPreview {
  scopeLabel: string;
  regionBounds: { minX: number; minY: number; maxX: number; maxY: number };
  buildingsToReplace: number;
  buildingsToAdd: number;
  buildingsPreserved: number;
  vegetationToAdd: number;
  urbanObjectsToAdd: number;
  accessPointsCount: number;
  sampleBuildings: ProceduralBuildingPlacement[];
  data: ProceduralWorldData;
}

export interface ProceduralWorldPerformanceStats {
  activeChunks: number;
  totalChunks: number;
  visibleBuildings: number;
  instancedMeshes: number;
  totalInstances: number;
  drawCalls: number;
  lastBuildMs: number;
  isSoftwareWebGL: boolean;
}

export interface ProceduralColorPresetPalette {
  id: ProceduralWorldGenerationOptions['colorPreset'];
  label: string;
  wallColors: number[];
  roofColors: number[];
  accentColors: number[];
  towerWallColors: number[];
}

export const DEFAULT_PROCEDURAL_OPTIONS: ProceduralWorldGenerationOptions = {
  seed: 202604,
  enableBuildings: true,
  enableVegetation: true,
  enableUrbanObjects: true,
  includeResidential: true,
  includeCommercial: true,
  includePublic: true,
  includeHighrise: true,
  vegetationDensity: 1.0,
  urbanObjectDensity: 1.0,
  colorPreset: 'brasileira_padrao',
  targetScope: 'region',
  preserveLocked: true,
  preserveManual: true,
};

export const COLOR_PRESET_PALETTES: Record<
  ProceduralWorldGenerationOptions['colorPreset'],
  ProceduralColorPresetPalette
> = {
  brasileira_padrao: {
    id: 'brasileira_padrao',
    label: 'Cidade Brasileira Padrão',
    wallColors: [0xf4efe6, 0xeadbc8, 0xe2e8f0, 0xfde68a, 0xfecaca, 0xdbeafe, 0xd1fae5, 0xe5e0d8],
    roofColors: [0xa8432b, 0x933a24, 0x7c3626, 0x52525b, 0x475569, 0x854d0e],
    accentColors: [0xf59e0b, 0x0ea5e9, 0xef4444, 0x10b981, 0x6366f1, 0xd97706],
    towerWallColors: [0xe2e8f0, 0xdbe4ee, 0xe7e5e4, 0xd6d3d1, 0xcbd5e1, 0xf1f5f9],
  },
  centro_historico: {
    id: 'centro_historico',
    label: 'Centro Histórico Gaúcho',
    wallColors: [0xfef3c7, 0xfde68a, 0xf5d0fe, 0xfecdd3, 0xe7e5e4, 0xd6d3d1],
    roofColors: [0x9a3412, 0x7c2d12, 0xb45309, 0x57534e],
    accentColors: [0xb45309, 0x0f766e, 0x991b1b, 0x1e40af],
    towerWallColors: [0xe7e5e4, 0xf5f5f4, 0xd6d3d1, 0xe2d9c8],
  },
  moderno_urbano: {
    id: 'moderno_urbano',
    label: 'Urbano Contemporâneo',
    wallColors: [0xf1f5f9, 0xe2e8f0, 0xcbd5e1, 0x94a3b8, 0xf8fafc, 0xdde6f0],
    roofColors: [0x334155, 0x1e293b, 0x475569, 0x52525b],
    accentColors: [0x38bdf8, 0x22d3ee, 0xf97316, 0x818cf8],
    towerWallColors: [0xcbd5e1, 0x94a3b8, 0xe2e8f0, 0x64748b],
  },
  suburbano_verde: {
    id: 'suburbano_verde',
    label: 'Bairro Arborizado',
    wallColors: [0xfef9c3, 0xfaf5ff, 0xecfdf5, 0xfff7ed, 0xf3f4f6, 0xeef2ff],
    roofColors: [0xb45309, 0x9a3412, 0x7c2d12, 0x365314, 0x475569],
    accentColors: [0x16a34a, 0xd97706, 0x0284c7, 0x65a30d],
    towerWallColors: [0xf1f5f9, 0xecfdf5, 0xe2e8f0],
  },
};

export const ARCHETYPE_LABELS_PT: Record<BuildingArchetype, string> = {
  house_small: 'Casa Térrea Pequena',
  house_medium: 'Casa Térrea Média',
  house_large: 'Casa Grande',
  house_sobrado: 'Sobrado 2 Pav.',
  house_garage: 'Casa com Garagem',
  house_walled: 'Casa com Muro e Cerca',
  house_yard: 'Casa com Quintal',
  market: 'Supermercado',
  pharmacy: 'Farmácia',
  shop: 'Loja Comercial',
  restaurant: 'Restaurante',
  gas_station: 'Posto de Combustível',
  workshop: 'Oficina Mecânica',
  dealership: 'Concessionária',
  warehouse: 'Galpão Comercial',
  hospital: 'Hospital',
  school: 'Escola',
  city_hall: 'Prefeitura',
  health_clinic: 'Posto de Saúde',
  fire_station: 'Corpo de Bombeiros',
  police_station: 'Delegacia de Polícia',
  prison: 'Presídio',
  apartment_block: 'Prédio Residencial',
  commercial_tower: 'Edifício Comercial',
  office_building: 'Prédio de Escritórios',
  mixed_midrise: 'Edifício de Apartamentos',
};
