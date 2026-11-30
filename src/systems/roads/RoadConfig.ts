import type { RoadCategory, RoadHighwayType } from '../city/CityTypes';

export type RoadSurfaceStyle =
  | 'asphalt'
  | 'aged_asphalt'
  | 'concrete'
  | 'paving_stones'
  | 'unpaved'
  | 'dirt';

export type RoadRenderLod = 'high' | 'medium' | 'overview';

export interface RoadGenerationConfig {
  seed: number;
  /** Default street width multiplier reference in meters (7.0m baseline). */
  defaultRoadWidthMeters: number;
  /** Concrete sidewalk width in world pixels along paved urban streets. */
  sidewalkWidthPx: number;
  /** 2.5D curb lip height & shadow depth in world pixels. */
  curbHeightPx: number;
  /** Asphalt crack intensity (0 = none, 1 = heavy). */
  crackIntensity: number;
  /** Oil stains, grime & tar patch density (0..1). */
  stainDensity: number;
  /** Mineral grain & aggregate contrast on asphalt (0..1). */
  asphaltGrain: number;
  /** Concrete sidewalk slab size in world pixels. */
  sidewalkSlabSizePx: number;
  /** Roadside storm drains & inspection manhole frequency (0..1). */
  drainFrequency: number;
  /** Tire track and paint wear intensity (0..1). */
  wearIntensity: number;
  /** Road marking density (arrows, parking bays, speed bumps, stop bars) (0..1). */
  markingDensity: number;
  showParkingMarkings: boolean;
  showSpeedBumps: boolean;
  showDirectionalArrows: boolean;
}

export const DEFAULT_ROAD_CONFIG: RoadGenerationConfig = {
  seed: 42097,
  defaultRoadWidthMeters: 7.0,
  sidewalkWidthPx: 20,
  curbHeightPx: 4.5,
  crackIntensity: 0.62,
  stainDensity: 0.58,
  asphaltGrain: 0.78,
  sidewalkSlabSizePx: 16,
  drainFrequency: 0.62,
  wearIntensity: 0.72,
  markingDensity: 0.8,
  showParkingMarkings: true,
  showSpeedBumps: true,
  showDirectionalArrows: true,
};

export interface RoadProceduralOverride {
  widthPixels?: number;
  surfaceStyle?: RoadSurfaceStyle;
  hasSidewalk?: boolean;
  lanes?: number;
  showMarkings?: boolean;
  showCrosswalks?: boolean;
  showArrows?: boolean;
  showParking?: boolean;
  speedBumpCount?: number;
  seedOffset?: number;
}

export type PreparedPolylinePoint = [number, number];

export interface PreparedPolyline {
  points: PreparedPolylinePoint[];
  /** Cumulative distance at each point from polyline start (px). */
  cumDist: number[];
  totalLength: number;
  /** Per-segment unit tangent [tx, ty] and left normal [nx, ny]. */
  segDirs: Array<{ tx: number; ty: number; nx: number; ny: number; len: number }>;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface PreparedRoad {
  id: string;
  osmId?: string | number;
  name: string | null;
  highway: RoadHighwayType;
  category: RoadCategory;
  surfaceStyle: RoadSurfaceStyle;
  widthPixels: number;
  halfWidth: number;
  lanes: number;
  oneway: boolean;
  hasSidewalk: boolean;
  hasCurb: boolean;
  isDrivable: boolean;
  isLit: boolean;
  hasTrafficCalming: boolean;
  showMarkings: boolean;
  showCrosswalks: boolean;
  showArrows: boolean;
  showParking: boolean;
  speedBumpCount: number;
  seed: number;
  polylines: PreparedPolyline[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function resolveRoadConfig(
  partial?: Partial<RoadGenerationConfig>
): RoadGenerationConfig {
  if (!partial) return { ...DEFAULT_ROAD_CONFIG };
  return {
    seed: typeof partial.seed === 'number' && Number.isFinite(partial.seed) ? Math.round(partial.seed) : DEFAULT_ROAD_CONFIG.seed,
    defaultRoadWidthMeters: clampNum(partial.defaultRoadWidthMeters, 4.5, 12, DEFAULT_ROAD_CONFIG.defaultRoadWidthMeters),
    sidewalkWidthPx: clampNum(partial.sidewalkWidthPx, 0, 32, DEFAULT_ROAD_CONFIG.sidewalkWidthPx),
    curbHeightPx: clampNum(partial.curbHeightPx, 1, 10, DEFAULT_ROAD_CONFIG.curbHeightPx),
    crackIntensity: clampNum(partial.crackIntensity, 0, 1, DEFAULT_ROAD_CONFIG.crackIntensity),
    stainDensity: clampNum(partial.stainDensity, 0, 1, DEFAULT_ROAD_CONFIG.stainDensity),
    asphaltGrain: clampNum(partial.asphaltGrain, 0, 1, DEFAULT_ROAD_CONFIG.asphaltGrain),
    sidewalkSlabSizePx: clampNum(partial.sidewalkSlabSizePx, 8, 44, DEFAULT_ROAD_CONFIG.sidewalkSlabSizePx),
    drainFrequency: clampNum(partial.drainFrequency, 0, 1, DEFAULT_ROAD_CONFIG.drainFrequency),
    wearIntensity: clampNum(partial.wearIntensity, 0, 1, DEFAULT_ROAD_CONFIG.wearIntensity),
    markingDensity: clampNum(partial.markingDensity, 0, 1, DEFAULT_ROAD_CONFIG.markingDensity),
    showParkingMarkings: partial.showParkingMarkings ?? DEFAULT_ROAD_CONFIG.showParkingMarkings,
    showSpeedBumps: partial.showSpeedBumps ?? DEFAULT_ROAD_CONFIG.showSpeedBumps,
    showDirectionalArrows: partial.showDirectionalArrows ?? DEFAULT_ROAD_CONFIG.showDirectionalArrows,
  };
}

export function hashRoadConfig(
  cfg: RoadGenerationConfig,
  overrides?: Record<string, RoadProceduralOverride>
): string {
  const cfgKey = [
    cfg.seed,
    cfg.defaultRoadWidthMeters.toFixed(2),
    cfg.sidewalkWidthPx.toFixed(1),
    cfg.curbHeightPx.toFixed(1),
    cfg.crackIntensity.toFixed(2),
    cfg.stainDensity.toFixed(2),
    cfg.asphaltGrain.toFixed(2),
    cfg.sidewalkSlabSizePx.toFixed(1),
    cfg.drainFrequency.toFixed(2),
    cfg.wearIntensity.toFixed(2),
    cfg.markingDensity.toFixed(2),
    cfg.showParkingMarkings ? 1 : 0,
    cfg.showSpeedBumps ? 1 : 0,
    cfg.showDirectionalArrows ? 1 : 0,
  ].join('|');

  if (!overrides) return cfgKey;
  const entries = Object.entries(overrides).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return cfgKey;
  return `${cfgKey}::${JSON.stringify(entries)}`;
}

export function createSeededRng(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashStringSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}
