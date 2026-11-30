import {
  generateAsphaltTextureCanvas,
  generateCopacabanaPaverCanvas,
  generatePedestrianPaverCanvas,
  generateSidewalkTextureCanvas,
} from './AsphaltTextureGenerator';
import {
  hashRoadConfig,
  resolveRoadConfig,
  type RoadGenerationConfig,
  type RoadSurfaceStyle,
} from './RoadConfig';

interface CachedMaterials {
  configHash: string;
  surfaces: Partial<Record<RoadSurfaceStyle, HTMLCanvasElement>>;
  sidewalkCanvas: HTMLCanvasElement | null;
  pedestrianCanvas: HTMLCanvasElement | null;
  copacabanaCanvas: HTMLCanvasElement | null;
  patterns: WeakMap<CanvasRenderingContext2D, Map<string, CanvasPattern | null>>;
}

const FALLBACK_COLORS: Record<RoadSurfaceStyle, string> = {
  asphalt: '#282b30',
  aged_asphalt: '#30343a',
  concrete: '#76797e',
  paving_stones: '#585a60',
  unpaved: '#72563e',
  dirt: '#765236',
};

class RoadMaterialManagerService {
  private cache = new Map<string, CachedMaterials>();
  private maxCachedConfigs = 6;

  private ensureEntry(config: RoadGenerationConfig): CachedMaterials {
    const key = hashRoadConfig(config);
    let entry = this.cache.get(key);
    if (entry) return entry;

    if (this.cache.size >= this.maxCachedConfigs) {
      const firstKey = this.cache.keys().next().value;
      if (firstKey) this.cache.delete(firstKey);
    }

    entry = {
      configHash: key,
      surfaces: {},
      sidewalkCanvas: null,
      pedestrianCanvas: null,
      copacabanaCanvas: null,
      patterns: new WeakMap(),
    };
    this.cache.set(key, entry);
    return entry;
  }

  invalidateAll(): void {
    this.cache.clear();
  }

  getSurfaceFill(
    ctx: CanvasRenderingContext2D,
    surface: RoadSurfaceStyle,
    partialConfig?: Partial<RoadGenerationConfig>
  ): string | CanvasPattern {
    const cfg = resolveRoadConfig(partialConfig);
    const entry = this.ensureEntry(cfg);

    let ctxMap = entry.patterns.get(ctx);
    if (!ctxMap) {
      ctxMap = new Map();
      entry.patterns.set(ctx, ctxMap);
    }

    const patKey = `surf_${surface}`;
    if (ctxMap.has(patKey)) {
      return ctxMap.get(patKey) ?? FALLBACK_COLORS[surface];
    }

    if (!entry.surfaces[surface]) {
      entry.surfaces[surface] = generateAsphaltTextureCanvas(surface, cfg) ?? undefined;
    }
    const texCanvas = entry.surfaces[surface];
    const pattern = texCanvas ? ctx.createPattern(texCanvas, 'repeat') : null;
    ctxMap.set(patKey, pattern);
    return pattern ?? FALLBACK_COLORS[surface];
  }

  getSidewalkFill(
    ctx: CanvasRenderingContext2D,
    partialConfig?: Partial<RoadGenerationConfig>
  ): string | CanvasPattern {
    const cfg = resolveRoadConfig(partialConfig);
    const entry = this.ensureEntry(cfg);

    let ctxMap = entry.patterns.get(ctx);
    if (!ctxMap) {
      ctxMap = new Map();
      entry.patterns.set(ctx, ctxMap);
    }

    const patKey = 'sidewalk';
    if (ctxMap.has(patKey)) {
      return ctxMap.get(patKey) ?? '#beb8af';
    }

    if (!entry.sidewalkCanvas) {
      entry.sidewalkCanvas = generateSidewalkTextureCanvas(cfg);
    }
    const pattern = entry.sidewalkCanvas ? ctx.createPattern(entry.sidewalkCanvas, 'repeat') : null;
    ctxMap.set(patKey, pattern);
    return pattern ?? '#beb8af';
  }

  getCopacabanaPaverFill(
    ctx: CanvasRenderingContext2D,
    partialConfig?: Partial<RoadGenerationConfig>
  ): string | CanvasPattern {
    const cfg = resolveRoadConfig(partialConfig);
    const entry = this.ensureEntry(cfg);

    let ctxMap = entry.patterns.get(ctx);
    if (!ctxMap) {
      ctxMap = new Map();
      entry.patterns.set(ctx, ctxMap);
    }

    const patKey = 'copacabana';
    if (ctxMap.has(patKey)) {
      return ctxMap.get(patKey) ?? '#dcd6ca';
    }

    if (!entry.copacabanaCanvas) {
      entry.copacabanaCanvas = generateCopacabanaPaverCanvas(cfg);
    }
    const pattern = entry.copacabanaCanvas ? ctx.createPattern(entry.copacabanaCanvas, 'repeat') : null;
    ctxMap.set(patKey, pattern);
    return pattern ?? '#dcd6ca';
  }

  getPedestrianPaverFill(
    ctx: CanvasRenderingContext2D,
    partialConfig?: Partial<RoadGenerationConfig>
  ): string | CanvasPattern {
    const cfg = resolveRoadConfig(partialConfig);
    const entry = this.ensureEntry(cfg);

    let ctxMap = entry.patterns.get(ctx);
    if (!ctxMap) {
      ctxMap = new Map();
      entry.patterns.set(ctx, ctxMap);
    }

    const patKey = 'ped_paver';
    if (ctxMap.has(patKey)) {
      return ctxMap.get(patKey) ?? '#8f8c86';
    }

    if (!entry.pedestrianCanvas) {
      entry.pedestrianCanvas = generatePedestrianPaverCanvas(cfg);
    }
    const pattern = entry.pedestrianCanvas ? ctx.createPattern(entry.pedestrianCanvas, 'repeat') : null;
    ctxMap.set(patKey, pattern);
    return pattern ?? '#8f8c86';
  }
}

export const roadMaterialManager = new RoadMaterialManagerService();
