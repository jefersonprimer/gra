export type XY = [number, number];

export interface GeoCoordinates {
  lat: number;
  lon: number;
}

export interface MapRegionConfig {
  widthMeters: number;
  heightMeters: number;
  pixelsPerMeter: number;
}

export interface CityImportConfig {
  cityName: string;
  state: string;
  country: string;
  dataSource: string;
  attribution: string;
  center: GeoCoordinates;
  mapConfig: MapRegionConfig;
  defaultBuildingHeightsMeters?: Partial<Record<CityBuildingCategory, { heightMeters: number; levels: number }>>;
}

export type RoadHighwayType =
  | 'motorway'
  | 'motorway_link'
  | 'trunk'
  | 'trunk_link'
  | 'primary'
  | 'primary_link'
  | 'secondary'
  | 'secondary_link'
  | 'tertiary'
  | 'tertiary_link'
  | 'residential'
  | 'unclassified'
  | 'service'
  | 'living_street'
  | 'pedestrian'
  | 'footway'
  | 'path'
  | 'cycleway'
  | 'track'
  | 'other';

export type RoadCategory = 'highway' | 'arterial' | 'local' | 'pedestrian' | 'cycle' | 'service';

export type OsmPropertyValue = string | number | boolean;

export interface CityPolygonGeometry {
  /** Outer contour ring in local pixel coordinates [x, y]. */
  outer: XY[];
  /** Interior rings (courtyards, lake islands, voids) preserved in [x, y]. */
  holes: XY[][];
}

export interface CityBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export type OsmLayerId =
  | 'roads'
  | 'buildings'
  | 'water'
  | 'parks'
  | 'vegetation'
  | 'traffic-infrastructure'
  | 'banks'
  | 'gas-stations'
  | 'hospitals'
  | 'hotels'
  | 'pharmacies'
  | 'police'
  | 'public-services'
  | 'religious-buildings'
  | 'restaurants'
  | 'schools'
  | 'shops'
  | 'supermarkets'
  | 'transport'
  | 'workshops'
  | 'neighborhoods'
  | 'addresses';

export interface OsmLayerMeta {
  id: OsmLayerId;
  fileName: string;
  label: string;
  group: 'base' | 'services' | 'commerce' | 'infra';
  swatch: string;
  defaultVisible: boolean;
}

export const OSM_LAYER_DEFINITIONS: OsmLayerMeta[] = [
  { id: 'roads', fileName: 'roads.geojson', label: 'Ruas & Rodovias', group: 'base', swatch: '#334155', defaultVisible: true },
  { id: 'buildings', fileName: 'buildings.geojson', label: 'Edifícios & Casas', group: 'base', swatch: '#7c4d3c', defaultVisible: true },
  { id: 'water', fileName: 'water.geojson', label: 'Água & Rios', group: 'base', swatch: '#1e6094', defaultVisible: true },
  { id: 'parks', fileName: 'parks.geojson', label: 'Parques & Praças', group: 'base', swatch: '#2f6b3c', defaultVisible: true },
  { id: 'vegetation', fileName: 'vegetation.geojson', label: 'Vegetação', group: 'base', swatch: '#214c2b', defaultVisible: true },
  { id: 'traffic-infrastructure', fileName: 'traffic-infrastructure.geojson', label: 'Infra Viária & Barreiras', group: 'infra', swatch: '#f59e0b', defaultVisible: true },
  { id: 'neighborhoods', fileName: 'neighborhoods.geojson', label: 'Bairros & Localidades', group: 'infra', swatch: '#cbd5e1', defaultVisible: true },
  { id: 'transport', fileName: 'transport.geojson', label: 'Transporte & Rodoviária', group: 'infra', swatch: '#0ea5e9', defaultVisible: true },
  { id: 'police', fileName: 'police.geojson', label: 'Polícia & Bombeiros', group: 'services', swatch: '#3b82f6', defaultVisible: true },
  { id: 'hospitals', fileName: 'hospitals.geojson', label: 'Hospitais & Saúde', group: 'services', swatch: '#ef4444', defaultVisible: true },
  { id: 'pharmacies', fileName: 'pharmacies.geojson', label: 'Farmácias', group: 'services', swatch: '#10b981', defaultVisible: true },
  { id: 'schools', fileName: 'schools.geojson', label: 'Escolas & Ensino', group: 'services', swatch: '#14b8a6', defaultVisible: true },
  { id: 'public-services', fileName: 'public-services.geojson', label: 'Serviços Públicos', group: 'services', swatch: '#6366f1', defaultVisible: true },
  { id: 'religious-buildings', fileName: 'religious-buildings.geojson', label: 'Igrejas & Templos', group: 'services', swatch: '#a855f7', defaultVisible: true },
  { id: 'banks', fileName: 'banks.geojson', label: 'Bancos', group: 'commerce', swatch: '#eab308', defaultVisible: true },
  { id: 'gas-stations', fileName: 'gas-stations.geojson', label: 'Postos de Combustível', group: 'commerce', swatch: '#f97316', defaultVisible: true },
  { id: 'supermarkets', fileName: 'supermarkets.geojson', label: 'Supermercados', group: 'commerce', swatch: '#22c55e', defaultVisible: true },
  { id: 'shops', fileName: 'shops.geojson', label: 'Lojas & Comércio', group: 'commerce', swatch: '#38bdf8', defaultVisible: true },
  { id: 'restaurants', fileName: 'restaurants.geojson', label: 'Restaurantes & Bares', group: 'commerce', swatch: '#fb7185', defaultVisible: true },
  { id: 'hotels', fileName: 'hotels.geojson', label: 'Hotéis', group: 'commerce', swatch: '#8b5cf6', defaultVisible: true },
  { id: 'workshops', fileName: 'workshops.geojson', label: 'Oficinas', group: 'commerce', swatch: '#94a3b8', defaultVisible: true },
  { id: 'addresses', fileName: 'addresses.geojson', label: 'Endereços', group: 'infra', swatch: '#64748b', defaultVisible: false },
];

export interface CityRoadFeature {
  id: string;
  osmId?: string | number;
  layerId?: OsmLayerId;
  name: string | null;
  highway: RoadHighwayType;
  category: RoadCategory;
  widthMeters: number;
  widthPixels: number;
  oneway: boolean;
  lanes?: number;
  surface?: string;
  /** Clipped polyline segments inside map bounds. Supports LineString & MultiLineString. */
  lines: XY[][];
  /** Optional closed area polygons (e.g., highway=pedestrian with area=yes). */
  areas?: CityPolygonGeometry[];
  /** Optional point markers if highway feature was exported as Point/MultiPoint. */
  points?: XY[];
  properties: Record<string, OsmPropertyValue>;
}

export type CityBuildingCategory =
  | 'residential'
  | 'commercial'
  | 'industrial'
  | 'civic'
  | 'religious'
  | 'education'
  | 'health'
  | 'service'
  | 'other';

export interface CityBuildingFeature {
  id: string;
  osmId?: string | number;
  layerId?: OsmLayerId;
  name: string | null;
  buildingType: string;
  category: CityBuildingCategory;
  heightMeters: number;
  levels: number;
  estimatedHeight: boolean;
  polygons: CityPolygonGeometry[];
  points?: XY[];
  bounds: CityBounds;
  properties: Record<string, OsmPropertyValue>;
}

export type CityAreaCategory =
  | 'park'
  | 'plaza'
  | 'grass'
  | 'forest'
  | 'greenery'
  | 'water'
  | 'lake'
  | 'river'
  | 'residential_zone'
  | 'commercial_zone'
  | 'industrial_zone'
  | 'other';

export interface CityAreaFeature {
  id: string;
  osmId?: string | number;
  layerId?: OsmLayerId;
  name: string | null;
  category: CityAreaCategory;
  sourceTag: string;
  polygons: CityPolygonGeometry[];
  /** Linear waterways (river/stream/canal) when stored as LineString/MultiLineString. */
  lines?: XY[][];
  points?: XY[];
  widthPixels?: number;
  properties: Record<string, OsmPropertyValue>;
}

export type CityPoiCategory =
  | 'bank'
  | 'gas_station'
  | 'hospital'
  | 'hotel'
  | 'pharmacy'
  | 'police'
  | 'public_service'
  | 'religious'
  | 'restaurant'
  | 'school'
  | 'shop'
  | 'supermarket'
  | 'traffic_infra'
  | 'transport'
  | 'workshop'
  | 'neighborhood'
  | 'address';

export interface CityPoiFeature {
  id: string;
  osmId?: string | number;
  layerId: OsmLayerId;
  category: CityPoiCategory;
  name: string | null;
  x: number;
  y: number;
  lines?: XY[][];
  polygons?: CityPolygonGeometry[];
  sourceTag: string;
  properties: Record<string, OsmPropertyValue>;
}

export interface CityPoisJson {
  formatVersion: 1;
  cityName: string;
  pixelsPerMeter: number;
  count: number;
  pois: CityPoiFeature[];
}

export interface CityRoadsJson {
  formatVersion: 1;
  cityName: string;
  pixelsPerMeter: number;
  count: number;
  roads: CityRoadFeature[];
}

export interface CityBuildingsJson {
  formatVersion: 1;
  cityName: string;
  pixelsPerMeter: number;
  count: number;
  buildings: CityBuildingFeature[];
}

export interface CityAreasJson {
  formatVersion: 1;
  cityName: string;
  pixelsPerMeter: number;
  count: number;
  areas: CityAreaFeature[];
}

export interface CityMetadataJson {
  formatVersion: 1;
  cityName: string;
  state: string;
  country: string;
  dataSource: string;
  attribution: string;
  center: GeoCoordinates;
  dimensionsMeters: {
    width: number;
    height: number;
  };
  dimensionsPixels: {
    width: number;
    height: number;
  };
  pixelsPerMeter: number;
  boundsGeo: {
    minLat: number;
    maxLat: number;
    minLon: number;
    maxLon: number;
  };
  importedAt: string;
  counts: {
    roads: number;
    buildings: number;
    areas: number;
    pois?: number;
    skippedOutOfBounds: number;
    warnings: number;
  };
  warnings: string[];
  loadedLayers?: OsmLayerId[];
}

export interface ImportedCityBundle {
  metadata: CityMetadataJson;
  roads: CityRoadsJson;
  buildings: CityBuildingsJson;
  areas: CityAreasJson;
  pois?: CityPoisJson;
}

export const FREDERICO_WESTPHALEN_CONFIG: CityImportConfig = {
  cityName: 'Frederico Westphalen',
  state: 'Rio Grande do Sul',
  country: 'Brasil',
  dataSource: 'OpenStreetMap GeoJSON',
  attribution: 'Dados geográficos © OpenStreetMap contributors — ODbL.',
  center: {
    lat: -27.35917,
    lon: -53.39444,
  },
  mapConfig: {
    widthMeters: 2000,
    heightMeters: 2000,
    pixelsPerMeter: 1.5,
  },
};
