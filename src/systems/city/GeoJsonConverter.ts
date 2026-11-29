import bboxClip from '@turf/bbox-clip';
import type {
  BBox,
  Feature,
  GeoJsonObject,
  Geometry,
  GeometryCollection,
  LineString,
  MultiLineString,
  MultiPoint,
  MultiPolygon,
  Point,
  Polygon,
  Position,
} from 'geojson';
import type {
  CityAreaCategory,
  CityAreaFeature,
  CityBounds,
  CityBuildingCategory,
  CityBuildingFeature,
  CityImportConfig,
  CityPoiCategory,
  CityPoiFeature,
  CityPolygonGeometry,
  CityRoadFeature,
  ImportedCityBundle,
  OsmLayerId,
  OsmPropertyValue,
  RoadCategory,
  RoadHighwayType,
  XY,
} from './CityTypes';

const EARTH_RADIUS_METERS = 6371000;
const DEG_TO_RAD = Math.PI / 180;

const ROAD_WIDTH_DEFAULTS_METERS: Record<RoadHighwayType, number> = {
  motorway: 14,
  motorway_link: 8,
  trunk: 12,
  trunk_link: 7.5,
  primary: 11,
  primary_link: 7,
  secondary: 9.5,
  secondary_link: 6.5,
  tertiary: 8,
  tertiary_link: 6,
  residential: 7,
  unclassified: 6.5,
  living_street: 5.5,
  service: 4.5,
  pedestrian: 4.0,
  track: 3.5,
  cycleway: 2.5,
  footway: 2.0,
  path: 1.5,
  other: 6.0,
};

const HIGHWAY_TYPES = new Set<RoadHighwayType>([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
  'tertiary',
  'tertiary_link',
  'residential',
  'unclassified',
  'service',
  'living_street',
  'pedestrian',
  'footway',
  'path',
  'cycleway',
  'track',
]);

const DEFAULT_BUILDING_HEIGHTS: Record<
  CityBuildingCategory,
  { heightMeters: number; levels: number }
> = {
  residential: { heightMeters: 4.2, levels: 1 },
  commercial: { heightMeters: 7.5, levels: 2 },
  industrial: { heightMeters: 8.0, levels: 2 },
  civic: { heightMeters: 9.0, levels: 2 },
  religious: { heightMeters: 12.0, levels: 3 },
  education: { heightMeters: 7.5, levels: 2 },
  health: { heightMeters: 9.0, levels: 2 },
  service: { heightMeters: 4.5, levels: 1 },
  other: { heightMeters: 5.0, levels: 1 },
};

const RELEVANT_OSM_KEYS = [
  'name',
  'alt_name',
  'ref',
  'highway',
  'building',
  'building:levels',
  'height',
  'width',
  'est_width',
  'lanes',
  'oneway',
  'surface',
  'maxspeed',
  'sidewalk',
  'bridge',
  'tunnel',
  'layer',
  'area',
  'lit',
  'junction',
  'traffic_calming',
  'amenity',
  'shop',
  'leisure',
  'landuse',
  'natural',
  'water',
  'waterway',
  'place',
  'barrier',
  'traffic_signals',
  'crossing',
  'railway',
  'public_transport',
  'tourism',
  'craft',
  'brand',
  'addr:street',
  'addr:housenumber',
];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export class LocalProjection {
  readonly widthPx: number;
  readonly heightPx: number;
  private readonly centerLat: number;
  private readonly centerLon: number;
  private readonly pixelsPerMeter: number;
  private readonly metersPerDegLat: number;
  private readonly metersPerDegLon: number;

  constructor(config: CityImportConfig) {
    this.centerLat = config.center.lat;
    this.centerLon = config.center.lon;
    this.pixelsPerMeter = config.mapConfig.pixelsPerMeter;
    this.widthPx = config.mapConfig.widthMeters * this.pixelsPerMeter;
    this.heightPx = config.mapConfig.heightMeters * this.pixelsPerMeter;
    this.metersPerDegLat = DEG_TO_RAD * EARTH_RADIUS_METERS;
    this.metersPerDegLon =
      this.metersPerDegLat * Math.cos(this.centerLat * DEG_TO_RAD);
  }

  project(lon: number, lat: number): XY {
    const dxMeters = (lon - this.centerLon) * this.metersPerDegLon;
    const dyMeters = (lat - this.centerLat) * this.metersPerDegLat;
    const x = round2(this.widthPx * 0.5 + dxMeters * this.pixelsPerMeter);
    const y = round2(this.heightPx * 0.5 - dyMeters * this.pixelsPerMeter);
    return [x, y];
  }

  computeGeoBounds(config: CityImportConfig): {
    minLat: number;
    maxLat: number;
    minLon: number;
    maxLon: number;
  } {
    const halfWMeters = config.mapConfig.widthMeters * 0.5;
    const halfHMeters = config.mapConfig.heightMeters * 0.5;
    const dLon = halfWMeters / this.metersPerDegLon;
    const dLat = halfHMeters / this.metersPerDegLat;
    return {
      minLat: Number((this.centerLat - dLat).toFixed(6)),
      maxLat: Number((this.centerLat + dLat).toFixed(6)),
      minLon: Number((this.centerLon - dLon).toFixed(6)),
      maxLon: Number((this.centerLon + dLon).toFixed(6)),
    };
  }
}

function isValidLonLat(pos: unknown): pos is Position {
  if (!Array.isArray(pos) || pos.length < 2) return false;
  const lon = pos[0];
  const lat = pos[1];
  return (
    typeof lon === 'number' &&
    typeof lat === 'number' &&
    Number.isFinite(lon) &&
    Number.isFinite(lat) &&
    Math.abs(lon) <= 180 &&
    Math.abs(lat) <= 90
  );
}

function dedupeConsecutive(pts: XY[]): XY[] {
  if (pts.length === 0) return pts;
  const out: XY[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = out[out.length - 1];
    const curr = pts[i];
    if (Math.abs(curr[0] - prev[0]) > 0.01 || Math.abs(curr[1] - prev[1]) > 0.01) {
      out.push(curr);
    }
  }
  return out;
}

function polygonAreaAbs(ring: XY[]): number {
  if (ring.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) * 0.5;
}

function ensureClosedRing(pts: XY[]): XY[] {
  const cleaned = dedupeConsecutive(pts);
  if (cleaned.length < 3) return [];
  const first = cleaned[0];
  const last = cleaned[cleaned.length - 1];
  if (Math.abs(first[0] - last[0]) > 0.01 || Math.abs(first[1] - last[1]) > 0.01) {
    cleaned.push([first[0], first[1]]);
  }
  if (cleaned.length < 4) return [];
  return cleaned;
}

function clipLineToBbox(
  rawCoords: Position[],
  proj: LocalProjection,
  bbox: BBox,
  warnings: string[],
  label: string
): XY[][] {
  const projected: XY[] = [];
  for (const pos of rawCoords) {
    if (!isValidLonLat(pos)) {
      warnings.push(`${label}: coordenada inválida ignorada em linha.`);
      continue;
    }
    projected.push(proj.project(pos[0], pos[1]));
  }
  const clean = dedupeConsecutive(projected);
  if (clean.length < 2) return [];

  const clipped = bboxClip(
    {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: clean },
      properties: {},
    },
    bbox
  );

  const out: XY[][] = [];
  if (clipped.geometry.type === 'LineString') {
    const line = dedupeConsecutive(
      clipped.geometry.coordinates.map((c) => [round2(c[0]), round2(c[1])] as XY)
    );
    if (line.length >= 2) out.push(line);
  } else if (clipped.geometry.type === 'MultiLineString') {
    for (const seg of clipped.geometry.coordinates) {
      const line = dedupeConsecutive(
        seg.map((c) => [round2(c[0]), round2(c[1])] as XY)
      );
      if (line.length >= 2) out.push(line);
    }
  }
  return out;
}

function clipPolygonRingsToBbox(
  rawRings: Position[][],
  proj: LocalProjection,
  bbox: BBox,
  warnings: string[],
  label: string
): CityPolygonGeometry | null {
  if (!Array.isArray(rawRings) || rawRings.length === 0) {
    warnings.push(`${label}: polígono sem anéis.`);
    return null;
  }

  const projectedRings: XY[][] = [];
  for (let rIdx = 0; rIdx < rawRings.length; rIdx++) {
    const rawRing = rawRings[rIdx];
    if (!Array.isArray(rawRing)) continue;
    const pts: XY[] = [];
    for (const pos of rawRing) {
      if (!isValidLonLat(pos)) {
        warnings.push(`${label}: coordenada inválida em anel ${rIdx}.`);
        continue;
      }
      pts.push(proj.project(pos[0], pos[1]));
    }
    const closed = ensureClosedRing(pts);
    if (rIdx === 0 && closed.length < 4) {
      warnings.push(`${label}: anel externo incompleto/inválido descartado.`);
      return null;
    }
    if (closed.length >= 4) {
      projectedRings.push(closed);
    }
  }

  if (projectedRings.length === 0) return null;

  const clipped = bboxClip(
    {
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: projectedRings },
      properties: {},
    },
    bbox
  );

  if (clipped.geometry.type !== 'Polygon' || clipped.geometry.coordinates.length === 0) {
    return null;
  }

  // Validate outer ring (index 0) first: NEVER promote inner hole rings to outer polygon
  const outerRaw = clipped.geometry.coordinates[0].map(
    (c) => [round2(c[0]), round2(c[1])] as XY
  );
  const outer = ensureClosedRing(outerRaw);
  if (outer.length < 4 || polygonAreaAbs(outer) < 0.25) {
    return null;
  }

  const holes: XY[][] = [];
  for (let i = 1; i < clipped.geometry.coordinates.length; i++) {
    const holeRaw = clipped.geometry.coordinates[i].map(
      (c) => [round2(c[0]), round2(c[1])] as XY
    );
    const hole = ensureClosedRing(holeRaw);
    if (hole.length >= 4 && polygonAreaAbs(hole) >= 0.25) {
      holes.push(hole);
    }
  }

  return { outer, holes };
}

function parseNumericMetric(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase().replace(',', '.');
  const match = cleaned.match(/^(\d+(?:\.\d+)?)\s*(m|meters|metros)?$/);
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function parseLevels(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  if (typeof raw !== 'string') return null;
  const num = Number(raw.trim().replace(',', '.'));
  if (!Number.isFinite(num) || num <= 0 || num > 200) return null;
  return Math.max(1, Math.round(num));
}

function extractOsmId(feature: Feature): string | number | undefined {
  if (feature.id !== undefined && feature.id !== null) return feature.id;
  const props = feature.properties;
  if (props && typeof props === 'object') {
    if (typeof props['@id'] === 'string' || typeof props['@id'] === 'number') return props['@id'];
    if (typeof props.osm_id === 'string' || typeof props.osm_id === 'number') return props.osm_id;
    if (typeof props.id === 'string' || typeof props.id === 'number') return props.id;
  }
  return undefined;
}

function extractRelevantProperties(rawProps: Record<string, unknown> | null): Record<string, OsmPropertyValue> {
  const out: Record<string, OsmPropertyValue> = {};
  if (!rawProps) return out;
  for (const key of RELEVANT_OSM_KEYS) {
    const val = rawProps[key];
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
      out[key] = val;
    }
  }
  return out;
}

function classifyRoadCategory(hw: RoadHighwayType): RoadCategory {
  if (hw === 'motorway' || hw === 'motorway_link' || hw === 'trunk' || hw === 'trunk_link') {
    return 'highway';
  }
  if (
    hw === 'primary' ||
    hw === 'primary_link' ||
    hw === 'secondary' ||
    hw === 'secondary_link' ||
    hw === 'tertiary' ||
    hw === 'tertiary_link'
  ) {
    return 'arterial';
  }
  if (hw === 'pedestrian' || hw === 'footway' || hw === 'path') return 'pedestrian';
  if (hw === 'cycleway') return 'cycle';
  if (hw === 'service' || hw === 'track') return 'service';
  return 'local';
}

function classifyBuildingCategory(
  buildingVal: string,
  props: Record<string, unknown>
): CityBuildingCategory {
  const b = buildingVal.toLowerCase();
  const amenity = typeof props.amenity === 'string' ? props.amenity.toLowerCase() : '';
  const shop = typeof props.shop === 'string' ? props.shop.toLowerCase() : '';
  const tourism = typeof props.tourism === 'string' ? props.tourism.toLowerCase() : '';

  if (b === 'church' || b === 'cathedral' || b === 'chapel' || b === 'religious' || amenity === 'place_of_worship') {
    return 'religious';
  }
  if (b === 'school' || b === 'university' || b === 'college' || b === 'kindergarten' || amenity === 'school' || amenity === 'university') {
    return 'education';
  }
  if (b === 'hospital' || b === 'clinic' || amenity === 'hospital' || amenity === 'clinic') {
    return 'health';
  }
  if (b === 'civic' || b === 'public' || b === 'government' || b === 'townhall' || b === 'station' || amenity === 'townhall' || amenity === 'police' || amenity === 'fire_station' || amenity === 'bus_station') {
    return 'civic';
  }
  if (b === 'industrial' || b === 'warehouse' || b === 'factory' || b === 'manufacture') {
    return 'industrial';
  }
  if (b === 'commercial' || b === 'retail' || b === 'supermarket' || b === 'office' || b === 'hotel' || shop.length > 0 || tourism === 'hotel' || amenity === 'bank' || amenity === 'restaurant') {
    return 'commercial';
  }
  if (b === 'garage' || b === 'garages' || b === 'shed' || b === 'roof' || b === 'carport' || b === 'service') {
    return 'service';
  }
  if (b === 'house' || b === 'residential' || b === 'apartments' || b === 'detached' || b === 'semidetached_house' || b === 'terrace') {
    return 'residential';
  }
  return 'other';
}

function classifyArea(
  props: Record<string, unknown>
): { category: CityAreaCategory; sourceTag: string } | null {
  const leisure = typeof props.leisure === 'string' ? props.leisure.toLowerCase() : '';
  const natural = typeof props.natural === 'string' ? props.natural.toLowerCase() : '';
  const landuse = typeof props.landuse === 'string' ? props.landuse.toLowerCase() : '';
  const water = typeof props.water === 'string' ? props.water.toLowerCase() : '';
  const waterway = typeof props.waterway === 'string' ? props.waterway.toLowerCase() : '';
  const place = typeof props.place === 'string' ? props.place.toLowerCase() : '';
  const amenity = typeof props.amenity === 'string' ? props.amenity.toLowerCase() : '';
  const highway = typeof props.highway === 'string' ? props.highway.toLowerCase() : '';
  const areaFlag = props.area === 'yes' || props.area === true;

  if (waterway === 'river' || waterway === 'riverbank' || waterway === 'stream' || waterway === 'canal') {
    return { category: 'river', sourceTag: `waterway=${waterway}` };
  }
  if (water === 'lake' || water === 'pond' || water === 'reservoir' || natural === 'lake') {
    return { category: 'lake', sourceTag: water ? `water=${water}` : `natural=${natural}` };
  }
  if (natural === 'water' || natural === 'wetland' || landuse === 'basin' || landuse === 'reservoir') {
    return { category: 'water', sourceTag: natural ? `natural=${natural}` : `landuse=${landuse}` };
  }
  if (place === 'square' || (highway === 'pedestrian' && areaFlag) || landuse === 'plaza') {
    return { category: 'plaza', sourceTag: place ? `place=${place}` : `highway=${highway}` };
  }
  if (leisure === 'park' || amenity === 'park') {
    return { category: 'park', sourceTag: leisure ? `leisure=${leisure}` : `amenity=${amenity}` };
  }
  if (landuse === 'forest' || natural === 'wood' || natural === 'scrub') {
    return { category: 'forest', sourceTag: landuse ? `landuse=${landuse}` : `natural=${natural}` };
  }
  if (landuse === 'grass' || landuse === 'meadow' || landuse === 'village_green' || landuse === 'recreation_ground') {
    return { category: 'grass', sourceTag: `landuse=${landuse}` };
  }
  if (
    leisure === 'garden' ||
    leisure === 'playground' ||
    leisure === 'nature_reserve' ||
    leisure === 'pitch' ||
    leisure === 'recreation_ground' ||
    leisure === 'sports_centre' ||
    leisure === 'stadium' ||
    natural === 'grassland'
  ) {
    return { category: 'greenery', sourceTag: leisure ? `leisure=${leisure}` : `natural=${natural}` };
  }
  if (landuse === 'residential') {
    return { category: 'residential_zone', sourceTag: 'landuse=residential' };
  }
  if (landuse === 'commercial' || landuse === 'retail') {
    return { category: 'commercial_zone', sourceTag: `landuse=${landuse}` };
  }
  if (landuse === 'industrial') {
    return { category: 'industrial_zone', sourceTag: 'landuse=industrial' };
  }
  return null;
}

function computePolygonBounds(polygons: CityPolygonGeometry[], points?: XY[]): CityBounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const poly of polygons) {
    for (const [x, y] of poly.outer) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (points) {
    for (const [x, y] of points) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }
  return {
    minX: round2(minX),
    minY: round2(minY),
    maxX: round2(maxX),
    maxY: round2(maxY),
  };
}

interface ExtractedGeometries {
  points: XY[];
  lines: XY[][];
  polygons: CityPolygonGeometry[];
}

function collectAndClipGeometries(
  geom: Geometry | null | undefined,
  proj: LocalProjection,
  bbox: BBox,
  warnings: string[],
  label: string,
  out: ExtractedGeometries
): void {
  if (!geom) {
    warnings.push(`${label}: geometria ausente.`);
    return;
  }

  switch (geom.type) {
    case 'Point': {
      const g = geom as Point;
      if (!isValidLonLat(g.coordinates)) {
        warnings.push(`${label}: Point com coordenada inválida.`);
        return;
      }
      const [x, y] = proj.project(g.coordinates[0], g.coordinates[1]);
      if (x >= bbox[0] && x <= bbox[2] && y >= bbox[1] && y <= bbox[3]) {
        out.points.push([x, y]);
      }
      break;
    }
    case 'MultiPoint': {
      const g = geom as MultiPoint;
      if (!Array.isArray(g.coordinates) || g.coordinates.length === 0) {
        warnings.push(`${label}: MultiPoint vazio.`);
        return;
      }
      for (const pos of g.coordinates) {
        if (!isValidLonLat(pos)) {
          warnings.push(`${label}: coordenada inválida em MultiPoint.`);
          continue;
        }
        const [x, y] = proj.project(pos[0], pos[1]);
        if (x >= bbox[0] && x <= bbox[2] && y >= bbox[1] && y <= bbox[3]) {
          out.points.push([x, y]);
        }
      }
      break;
    }
    case 'LineString': {
      const g = geom as LineString;
      if (!Array.isArray(g.coordinates) || g.coordinates.length < 2) {
        warnings.push(`${label}: LineString incompleta.`);
        return;
      }
      const segs = clipLineToBbox(g.coordinates, proj, bbox, warnings, label);
      out.lines.push(...segs);
      break;
    }
    case 'MultiLineString': {
      const g = geom as MultiLineString;
      if (!Array.isArray(g.coordinates) || g.coordinates.length === 0) {
        warnings.push(`${label}: MultiLineString vazio.`);
        return;
      }
      for (const line of g.coordinates) {
        if (!Array.isArray(line) || line.length < 2) continue;
        const segs = clipLineToBbox(line, proj, bbox, warnings, label);
        out.lines.push(...segs);
      }
      break;
    }
    case 'Polygon': {
      const g = geom as Polygon;
      const clippedPoly = clipPolygonRingsToBbox(
        g.coordinates,
        proj,
        bbox,
        warnings,
        label
      );
      if (clippedPoly) {
        out.polygons.push(clippedPoly);
      }
      break;
    }
    case 'MultiPolygon': {
      const g = geom as MultiPolygon;
      if (!Array.isArray(g.coordinates) || g.coordinates.length === 0) {
        warnings.push(`${label}: MultiPolygon vazio.`);
        return;
      }
      for (const polyRings of g.coordinates) {
        const clippedPoly = clipPolygonRingsToBbox(
          polyRings,
          proj,
          bbox,
          warnings,
          label
        );
        if (clippedPoly) {
          out.polygons.push(clippedPoly);
        }
      }
      break;
    }
    case 'GeometryCollection': {
      const g = geom as GeometryCollection;
      if (!Array.isArray(g.geometries) || g.geometries.length === 0) {
        warnings.push(`${label}: GeometryCollection vazia.`);
        return;
      }
      for (const sub of g.geometries) {
        collectAndClipGeometries(sub, proj, bbox, warnings, label, out);
      }
      break;
    }
    default:
      warnings.push(`${label}: tipo de geometria desconhecido.`);
  }
}

function normalizeFeaturesInput(raw: GeoJsonObject, warnings: string[]): Feature[] {
  if (!raw || typeof raw !== 'object' || !('type' in raw)) {
    throw new Error('GeoJSON inválido: propriedade "type" ausente.');
  }
  if (raw.type === 'FeatureCollection') {
    const fc = raw as { type: 'FeatureCollection'; features?: unknown };
    if (!Array.isArray(fc.features)) {
      throw new Error('GeoJSON inválido: FeatureCollection sem array "features".');
    }
    return fc.features.filter((f): f is Feature => Boolean(f && typeof f === 'object'));
  }
  if (raw.type === 'Feature') {
    return [raw as Feature];
  }
  warnings.push('GeoJSON raiz não era FeatureCollection; convertido como Feature única.');
  return [
    {
      type: 'Feature',
      geometry: raw as Geometry,
      properties: {},
    },
  ];
}

const LAYER_TO_POI_CATEGORY: Partial<Record<OsmLayerId, CityPoiCategory>> = {
  banks: 'bank',
  'gas-stations': 'gas_station',
  hospitals: 'hospital',
  hotels: 'hotel',
  pharmacies: 'pharmacy',
  police: 'police',
  'public-services': 'public_service',
  'religious-buildings': 'religious',
  restaurants: 'restaurant',
  schools: 'school',
  shops: 'shop',
  supermarkets: 'supermarket',
  'traffic-infrastructure': 'traffic_infra',
  transport: 'transport',
  workshops: 'workshop',
  neighborhoods: 'neighborhood',
  addresses: 'address',
};

function inferPoiFromProperties(
  props: Record<string, unknown>
): { category: CityPoiCategory; layerId: OsmLayerId; sourceTag: string } | null {
  const amenity = typeof props.amenity === 'string' ? props.amenity.toLowerCase() : '';
  const shop = typeof props.shop === 'string' ? props.shop.toLowerCase() : '';
  const tourism = typeof props.tourism === 'string' ? props.tourism.toLowerCase() : '';
  const place = typeof props.place === 'string' ? props.place.toLowerCase() : '';
  const highway = typeof props.highway === 'string' ? props.highway.toLowerCase() : '';
  const barrier = typeof props.barrier === 'string' ? props.barrier.toLowerCase() : '';
  const craft = typeof props.craft === 'string' ? props.craft.toLowerCase() : '';

  if (amenity === 'bank' || amenity === 'atm') {
    return { category: 'bank', layerId: 'banks', sourceTag: `amenity=${amenity}` };
  }
  if (amenity === 'fuel') {
    return { category: 'gas_station', layerId: 'gas-stations', sourceTag: 'amenity=fuel' };
  }
  if (amenity === 'hospital' || amenity === 'clinic' || amenity === 'doctors') {
    return { category: 'hospital', layerId: 'hospitals', sourceTag: `amenity=${amenity}` };
  }
  if (amenity === 'pharmacy') {
    return { category: 'pharmacy', layerId: 'pharmacies', sourceTag: 'amenity=pharmacy' };
  }
  if (amenity === 'police' || amenity === 'fire_station') {
    return { category: 'police', layerId: 'police', sourceTag: `amenity=${amenity}` };
  }
  if (amenity === 'school' || amenity === 'university' || amenity === 'college' || amenity === 'kindergarten') {
    return { category: 'school', layerId: 'schools', sourceTag: `amenity=${amenity}` };
  }
  if (amenity === 'place_of_worship') {
    return { category: 'religious', layerId: 'religious-buildings', sourceTag: 'amenity=place_of_worship' };
  }
  if (amenity === 'restaurant' || amenity === 'cafe' || amenity === 'fast_food' || amenity === 'bar' || amenity === 'pub') {
    return { category: 'restaurant', layerId: 'restaurants', sourceTag: `amenity=${amenity}` };
  }
  if (amenity === 'townhall' || amenity === 'post_office' || amenity === 'courthouse' || amenity === 'community_centre' || amenity === 'library') {
    return { category: 'public_service', layerId: 'public-services', sourceTag: `amenity=${amenity}` };
  }
  if (amenity === 'bus_station' || highway === 'bus_stop' || props.public_transport) {
    return { category: 'transport', layerId: 'transport', sourceTag: amenity ? `amenity=${amenity}` : 'transport' };
  }
  if (tourism === 'hotel' || tourism === 'motel' || tourism === 'hostel' || tourism === 'guest_house') {
    return { category: 'hotel', layerId: 'hotels', sourceTag: `tourism=${tourism}` };
  }
  if (shop === 'supermarket' || shop === 'convenience') {
    return { category: 'supermarket', layerId: 'supermarkets', sourceTag: `shop=${shop}` };
  }
  if (shop === 'car_repair' || craft.length > 0) {
    return { category: 'workshop', layerId: 'workshops', sourceTag: shop ? `shop=${shop}` : `craft=${craft}` };
  }
  if (shop.length > 0) {
    return { category: 'shop', layerId: 'shops', sourceTag: `shop=${shop}` };
  }
  if (place === 'suburb' || place === 'neighbourhood' || place === 'quarter' || place === 'village' || place === 'hamlet' || place === 'town') {
    return { category: 'neighborhood', layerId: 'neighborhoods', sourceTag: `place=${place}` };
  }
  if (barrier.length > 0 || highway === 'traffic_signals' || highway === 'crossing') {
    return {
      category: 'traffic_infra',
      layerId: 'traffic-infrastructure',
      sourceTag: barrier ? `barrier=${barrier}` : `highway=${highway}`,
    };
  }
  if (typeof props['addr:housenumber'] === 'string' && typeof props['addr:street'] === 'string') {
    return { category: 'address', layerId: 'addresses', sourceTag: 'addr:housenumber' };
  }
  return null;
}

function computeExtractedCenter(extracted: ExtractedGeometries): XY | null {
  if (extracted.points.length > 0) {
    return extracted.points[0];
  }
  if (extracted.polygons.length > 0 && extracted.polygons[0].outer.length > 0) {
    const ring = extracted.polygons[0].outer;
    let sx = 0;
    let sy = 0;
    for (const [x, y] of ring) {
      sx += x;
      sy += y;
    }
    return [round2(sx / ring.length), round2(sy / ring.length)];
  }
  if (extracted.lines.length > 0 && extracted.lines[0].length > 0) {
    const line = extracted.lines[0];
    const mid = line[Math.floor(line.length * 0.5)];
    return [mid[0], mid[1]];
  }
  return null;
}

function extractPoiDisplayName(props: Record<string, unknown>, layerId?: OsmLayerId): string | null {
  if (typeof props.name === 'string' && props.name.trim()) {
    return props.name.trim();
  }
  if (layerId === 'addresses') {
    const street = typeof props['addr:street'] === 'string' ? props['addr:street'].trim() : '';
    const num = typeof props['addr:housenumber'] === 'string' ? props['addr:housenumber'].trim() : '';
    if (street && num) return `${street}, ${num}`;
    if (num) return num;
  }
  if (typeof props.brand === 'string' && props.brand.trim()) {
    return props.brand.trim();
  }
  return null;
}

export function convertLayeredGeoJsonToCityBundle(
  layers: Array<{ layerId: OsmLayerId; geojson: GeoJsonObject }>,
  config: CityImportConfig
): ImportedCityBundle {
  const warnings: string[] = [];
  const proj = new LocalProjection(config);
  const bbox: BBox = [0, 0, proj.widthPx, proj.heightPx];

  const roads: CityRoadFeature[] = [];
  const buildings: CityBuildingFeature[] = [];
  const areas: CityAreaFeature[] = [];
  const pois: CityPoiFeature[] = [];
  const loadedLayers: OsmLayerId[] = [];

  const seenRoadIds = new Set<string>();
  const seenBuildingIds = new Set<string>();
  const seenAreaIds = new Set<string>();
  const seenPoiIds = new Set<string>();
  let skippedOutOfBounds = 0;

  for (const layerEntry of layers) {
    const { layerId, geojson } = layerEntry;
    loadedLayers.push(layerId);
    const features = normalizeFeaturesInput(geojson, warnings);

    for (let idx = 0; idx < features.length; idx++) {
      const feat = features[idx];
      const props = (feat.properties && typeof feat.properties === 'object'
        ? feat.properties
        : {}) as Record<string, unknown>;
      const osmId = extractOsmId(feat);
      const label = osmId !== undefined ? `OSM ${osmId}` : `${layerId}#${idx}`;

      const isHighwayTag = typeof props.highway === 'string' && props.highway.trim().length > 0;
      const isRoadSignalOrCrossing =
        layerId === 'traffic-infrastructure' ||
        (isHighwayTag &&
          (String(props.highway).toLowerCase() === 'traffic_signals' ||
            String(props.highway).toLowerCase() === 'crossing'));
      const isRoadLayerFeature =
        (layerId === 'roads' || (isHighwayTag && !isRoadSignalOrCrossing)) && !isRoadSignalOrCrossing;
      const isBuilding =
        typeof props.building === 'string' &&
        props.building.trim().length > 0 &&
        props.building.toLowerCase() !== 'no';

      let areaMatch = classifyArea(props);
      if (!areaMatch && layerId === 'water') {
        areaMatch = { category: 'water', sourceTag: 'layer=water' };
      } else if (!areaMatch && layerId === 'parks') {
        areaMatch = { category: 'park', sourceTag: 'layer=parks' };
      } else if (!areaMatch && layerId === 'vegetation') {
        areaMatch = { category: 'greenery', sourceTag: 'layer=vegetation' };
      }

      const explicitPoiCat = LAYER_TO_POI_CATEGORY[layerId];
      const inferredPoi = !explicitPoiCat ? inferPoiFromProperties(props) : null;
      const poiCategory = explicitPoiCat ?? inferredPoi?.category ?? null;

      if (!isRoadLayerFeature && !isBuilding && !areaMatch && !poiCategory) {
        continue;
      }

      const extracted: ExtractedGeometries = { points: [], lines: [], polygons: [] };
      collectAndClipGeometries(feat.geometry, proj, bbox, warnings, label, extracted);

      const hasAnyGeom =
        extracted.points.length > 0 ||
        extracted.lines.length > 0 ||
        extracted.polygons.length > 0;
      if (!hasAnyGeom) {
        skippedOutOfBounds++;
        continue;
      }

      const name = extractPoiDisplayName(props, layerId);
      const cleanProps = extractRelevantProperties(props);

      const isPedestrianPlaza =
        isHighwayTag &&
        String(props.highway).toLowerCase() === 'pedestrian' &&
        (props.area === 'yes' || props.area === true) &&
        extracted.polygons.length > 0;

      if (isRoadLayerFeature && isHighwayTag && !isPedestrianPlaza && extracted.lines.length > 0) {
        const dedupeKey = osmId !== undefined ? String(osmId) : `${layerId}_r_${idx}`;
        if (!seenRoadIds.has(dedupeKey)) {
          seenRoadIds.add(dedupeKey);
          const rawHw = String(props.highway).trim().toLowerCase() as RoadHighwayType;
          const highway: RoadHighwayType = HIGHWAY_TYPES.has(rawHw) ? rawHw : 'other';
          const explicitWidth =
            parseNumericMetric(props.width) ?? parseNumericMetric(props.est_width);
          const lanes = parseLevels(props.lanes) ?? undefined;
          const widthMeters =
            explicitWidth ??
            (lanes && lanes > 2
              ? Math.max(ROAD_WIDTH_DEFAULTS_METERS[highway], lanes * 3.25)
              : ROAD_WIDTH_DEFAULTS_METERS[highway]);
          const widthPixels = round2(widthMeters * config.mapConfig.pixelsPerMeter);
          const oneway =
            props.oneway === 'yes' ||
            props.oneway === true ||
            props.oneway === '1' ||
            props.oneway === '-1';

          roads.push({
            id: `road_${osmId ?? `${layerId}_${idx}`}`,
            osmId,
            layerId: 'roads',
            name,
            highway,
            category: classifyRoadCategory(highway),
            widthMeters: round2(widthMeters),
            widthPixels,
            oneway,
            lanes,
            surface: typeof props.surface === 'string' ? props.surface : undefined,
            lines: extracted.lines,
            areas: extracted.polygons.length > 0 ? extracted.polygons : undefined,
            points: extracted.points.length > 0 ? extracted.points : undefined,
            properties: cleanProps,
          });
        }
      }

      if (isBuilding) {
        const dedupeKey = osmId !== undefined ? String(osmId) : `${layerId}_b_${idx}`;
        if (!seenBuildingIds.has(dedupeKey)) {
          seenBuildingIds.add(dedupeKey);

          const buildingType = String(props.building).trim();
          const category = classifyBuildingCategory(buildingType, props);
          const overrideDefaults = config.defaultBuildingHeightsMeters?.[category];
          const fallback = overrideDefaults ?? DEFAULT_BUILDING_HEIGHTS[category];

          const parsedHeight = parseNumericMetric(props.height);
          const parsedLevels = parseLevels(props['building:levels']);
          const levels =
            parsedLevels ?? (parsedHeight ? Math.max(1, Math.round(parsedHeight / 3.2)) : fallback.levels);
          const heightMeters =
            parsedHeight ?? (parsedLevels ? round2(parsedLevels * 3.2) : fallback.heightMeters);
          const estimatedHeight = parsedHeight === null && parsedLevels === null;

          const polygons = [...extracted.polygons];
          if (polygons.length === 0 && extracted.lines.length > 0) {
            for (const line of extracted.lines) {
              const closed = ensureClosedRing(line);
              if (closed.length >= 4 && polygonAreaAbs(closed) >= 0.5) {
                polygons.push({ outer: closed, holes: [] });
              }
            }
          }

          if (polygons.length > 0 || (layerId === 'buildings' && extracted.points.length > 0)) {
            buildings.push({
              id: `bld_${osmId ?? `${layerId}_${idx}`}`,
              osmId,
              layerId: 'buildings',
              name,
              buildingType,
              category,
              heightMeters: round2(heightMeters),
              levels,
              estimatedHeight,
              polygons,
              points: extracted.points.length > 0 ? extracted.points : undefined,
              bounds: computePolygonBounds(polygons, extracted.points),
              properties: cleanProps,
            });
          }
        }
      }

      if (
        areaMatch &&
        !isBuilding &&
        (layerId === 'water' || layerId === 'parks' || layerId === 'vegetation' || !poiCategory)
      ) {
        const dedupeKey = osmId !== undefined ? String(osmId) : `${layerId}_a_${idx}`;
        if (!seenAreaIds.has(dedupeKey)) {
          seenAreaIds.add(dedupeKey);

          const isLinearWater = areaMatch.category === 'river' && extracted.lines.length > 0;
          const widthMeters = isLinearWater
            ? parseNumericMetric(props.width) ??
              (props.waterway === 'stream' ? 3 : props.waterway === 'canal' ? 6 : 12)
            : undefined;

          const areaLayerId: OsmLayerId =
            layerId === 'water' || layerId === 'parks' || layerId === 'vegetation'
              ? layerId
              : areaMatch.category === 'water' ||
                  areaMatch.category === 'lake' ||
                  areaMatch.category === 'river'
                ? 'water'
                : areaMatch.category === 'park' || areaMatch.category === 'plaza'
                  ? 'parks'
                  : 'vegetation';

          areas.push({
            id: `area_${osmId ?? `${layerId}_${idx}`}`,
            osmId,
            layerId: areaLayerId,
            name,
            category: areaMatch.category,
            sourceTag: areaMatch.sourceTag,
            polygons: extracted.polygons,
            lines: extracted.lines.length > 0 ? extracted.lines : undefined,
            points: extracted.points.length > 0 ? extracted.points : undefined,
            widthPixels:
              widthMeters !== undefined
                ? round2(widthMeters * config.mapConfig.pixelsPerMeter)
                : undefined,
            properties: cleanProps,
          });
        }
      }

      if (poiCategory) {
        const center = computeExtractedCenter(extracted);
        if (center) {
          const targetLayerId: OsmLayerId = explicitPoiCat
            ? layerId
            : (inferredPoi?.layerId ?? layerId);
          const poiKey = `${targetLayerId}:${osmId ?? idx}`;
          if (!seenPoiIds.has(poiKey)) {
            seenPoiIds.add(poiKey);
            pois.push({
              id: `poi_${targetLayerId}_${osmId ?? idx}`,
              osmId,
              layerId: targetLayerId,
              category: poiCategory,
              name,
              x: center[0],
              y: center[1],
              lines: extracted.lines.length > 0 ? extracted.lines : undefined,
              polygons: extracted.polygons.length > 0 ? extracted.polygons : undefined,
              sourceTag:
                inferredPoi?.sourceTag ??
                (typeof props.amenity === 'string'
                  ? `amenity=${props.amenity}`
                  : typeof props.shop === 'string'
                    ? `shop=${props.shop}`
                    : typeof props.barrier === 'string'
                      ? `barrier=${props.barrier}`
                      : typeof props.highway === 'string'
                        ? `highway=${props.highway}`
                        : `layer=${targetLayerId}`),
              properties: cleanProps,
            });
          }
        }
      }
    }
  }

  const metadata = {
    formatVersion: 1 as const,
    cityName: config.cityName,
    state: config.state,
    country: config.country,
    dataSource: config.dataSource,
    attribution: config.attribution,
    center: { ...config.center },
    dimensionsMeters: {
      width: config.mapConfig.widthMeters,
      height: config.mapConfig.heightMeters,
    },
    dimensionsPixels: {
      width: proj.widthPx,
      height: proj.heightPx,
    },
    pixelsPerMeter: config.mapConfig.pixelsPerMeter,
    boundsGeo: proj.computeGeoBounds(config),
    importedAt: new Date().toISOString(),
    counts: {
      roads: roads.length,
      buildings: buildings.length,
      areas: areas.length,
      pois: pois.length,
      skippedOutOfBounds,
      warnings: warnings.length,
    },
    warnings: warnings.slice(0, 50),
    loadedLayers,
  };

  return {
    metadata,
    roads: {
      formatVersion: 1,
      cityName: config.cityName,
      pixelsPerMeter: config.mapConfig.pixelsPerMeter,
      count: roads.length,
      roads,
    },
    buildings: {
      formatVersion: 1,
      cityName: config.cityName,
      pixelsPerMeter: config.mapConfig.pixelsPerMeter,
      count: buildings.length,
      buildings,
    },
    areas: {
      formatVersion: 1,
      cityName: config.cityName,
      pixelsPerMeter: config.mapConfig.pixelsPerMeter,
      count: areas.length,
      areas,
    },
    pois: {
      formatVersion: 1,
      cityName: config.cityName,
      pixelsPerMeter: config.mapConfig.pixelsPerMeter,
      count: pois.length,
      pois,
    },
  };
}

export function convertGeoJsonToCityBundle(
  rawGeoJson: GeoJsonObject,
  config: CityImportConfig
): ImportedCityBundle {
  return convertLayeredGeoJsonToCityBundle([{ layerId: 'roads', geojson: rawGeoJson }], config);
}
