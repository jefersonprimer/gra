import {
  generateAsphaltTextureCanvas,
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
  patterns: WeakMap<CanvasRenderingContext2D, Map<string, CanvasPattern | null>>;
}

const FALLBACK_COLORS: Record<RoadSurfaceStyle, string> = {
  asphalt: '#20242c',
  aged_asphalt: '#2a2e36',
  concrete: '#5c616a',
  paving_stones: '#4a4e56',
  unpaved: '#564436',
  dirt: '#5c4230',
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
      return ctxMap.get(patKey) ?? '#7a8088';
    }

    if (!entry.sidewalkCanvas) {
      entry.sidewalkCanvas = generateSidewalkTextureCanvas(cfg);
    }
    const pattern = entry.sidewalkCanvas ? ctx.createPattern(entry.sidewalkCanvas, 'repeat') : null;
    ctxMap.set(patKey, pattern);
    return pattern ?? '#7a8088';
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
      return ctxMap.get(patKey) ?? '#5e6470';
    }

    if (!entry.pedestrianCanvas) {
      entry.pedestrianCanvas = generatePedestrianPaverCanvas(cfg);
    }
    const pattern = entry.pedestrianCanvas ? ctx.createPattern(entry.pedestrianCanvas, 'repeat') : null;
    ctxMap.set(patKey, pattern);
    return pattern ?? '#5e6470';
  }
}

export const roadMaterialManager = new RoadMaterialManagerService();
