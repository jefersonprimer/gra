import type {
  CityAreaCategory,
  CityBuildingCategory,
  CityPoiCategory,
  CityPolygonGeometry,
  ImportedCityBundle,
  OsmLayerId,
  XY,
} from './CityTypes';
import type {
  RoadGenerationConfig,
  RoadProceduralOverride,
  RoadRenderLod,
} from '../roads/RoadConfig';
import { proceduralRoadGenerator } from '../roads/ProceduralRoadGenerator';

const AREA_COLORS: Record<CityAreaCategory, { fill: string; stroke?: string }> = {
  residential_zone: { fill: '#4a853c' },
  commercial_zone: { fill: '#6c727c' },
  industrial_zone: { fill: '#575d66' },
  plaza: { fill: '#a9a296', stroke: '#c5beb2' },
  grass: { fill: '#4a843c' },
  greenery: { fill: '#3f7937' },
  park: { fill: '#417d38', stroke: '#5fa14d' },
  forest: { fill: '#2a5a2c' },
  water: { fill: '#1e698f', stroke: '#d1b588' },
  lake: { fill: '#21749c', stroke: '#d8be90' },
  river: { fill: '#207198', stroke: '#c9ad7c' },
  other: { fill: '#437738' },
};

let cachedGrassPatternCanvas: HTMLCanvasElement | null = null;
let cachedCommercialPatternCanvas: HTMLCanvasElement | null = null;

function getGrassPattern(ctx: CanvasRenderingContext2D): string | CanvasPattern {
  if (typeof document === 'undefined') return '#457b39';
  if (!cachedGrassPatternCanvas) {
    const s = 192;
    const c = document.createElement('canvas');
    c.width = s;
    c.height = s;
    const g = c.getContext('2d');
    if (g) {
      g.fillStyle = '#477d3b';
      g.fillRect(0, 0, s, s);
      let seed = 13379;
      const rnd = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      // Natural warm/cool soil & turf organic blotches (toroidally wrapped)
      for (let i = 0; i < 34; i++) {
        const px = rnd() * s;
        const py = rnd() * s;
        const r = 10 + rnd() * 24;
        const dark = rnd() > 0.45;
        const earth = rnd() < 0.18;
        for (const ox of [-s, 0, s]) {
          for (const oy of [-s, 0, s]) {
            const grad = g.createRadialGradient(px + ox, py + oy, 1, px + ox, py + oy, r);
            grad.addColorStop(
              0,
              earth
                ? 'rgba(116, 86, 48, 0.24)'
                : dark
                  ? 'rgba(36, 78, 32, 0.28)'
                  : 'rgba(104, 166, 62, 0.24)'
            );
            grad.addColorStop(1, 'rgba(0,0,0,0)');
            g.fillStyle = grad;
            g.beginPath();
            g.arc(px + ox, py + oy, r, 0, Math.PI * 2);
            g.fill();
          }
        }
      }
      // Fine turf blade flecks
      for (let i = 0; i < 480; i++) {
        const fx = rnd() * s;
        const fy = rnd() * s;
        g.fillStyle =
          rnd() > 0.48 ? 'rgba(128, 188, 74, 0.25)' : 'rgba(28, 62, 26, 0.26)';
        g.fillRect(fx, fy, 1.5, 2.8);
      }
    }
    cachedGrassPatternCanvas = c;
  }
  return ctx.createPattern(cachedGrassPatternCanvas, 'repeat') ?? '#457b39';
}

function getCommercialPadPattern(ctx: CanvasRenderingContext2D): string | CanvasPattern {
  if (typeof document === 'undefined') return '#767c85';
  if (!cachedCommercialPatternCanvas) {
    const s = 128;
    const c = document.createElement('canvas');
    c.width = s;
    c.height = s;
    const g = c.getContext('2d');
    if (g) {
      g.fillStyle = '#8b8f96';
      g.fillRect(0, 0, s, s);
      g.strokeStyle = 'rgba(40, 44, 52, 0.22)';
      g.lineWidth = 1;
      for (let p = 0; p < s; p += 16) {
        g.beginPath();
        g.moveTo(p + 0.5, 0);
        g.lineTo(p + 0.5, s);
        g.moveTo(0, p + 0.5);
        g.lineTo(s, p + 0.5);
        g.stroke();
      }
    }
    cachedCommercialPatternCanvas = c;
  }
  return ctx.createPattern(cachedCommercialPatternCanvas, 'repeat') ?? '#767c85';
}

const BUILDING_COLORS: Record<CityBuildingCategory, { roof: string; stroke: string }> = {
  residential: { roof: '#7c4d3c', stroke: '#a16c58' },
  commercial: { roof: '#3d526b', stroke: '#607d9e' },
  industrial: { roof: '#4a505a', stroke: '#6d7582' },
  civic: { roof: '#374c6e', stroke: '#5d7ab0' },
  religious: { roof: '#6f3e4b', stroke: '#9e6272' },
  education: { roof: '#385d5a', stroke: '#598a86' },
  health: { roof: '#703e44', stroke: '#a6626a' },
  service: { roof: '#51545c', stroke: '#727680' },
  other: { roof: '#465263', stroke: '#67778f' },
};

function tracePolygonWithHoles(
  ctx: CanvasRenderingContext2D,
  poly: CityPolygonGeometry,
  offsetX: number,
  offsetY: number
): void {
  const traceRing = (ring: XY[]) => {
    if (ring.length < 3) return;
    ctx.moveTo(ring[0][0] - offsetX, ring[0][1] - offsetY);
    for (let i = 1; i < ring.length; i++) {
      ctx.lineTo(ring[i][0] - offsetX, ring[i][1] - offsetY);
    }
    ctx.closePath();
  };

  ctx.beginPath();
  traceRing(poly.outer);
  for (const hole of poly.holes) {
    traceRing(hole);
  }
}

export interface OsmChunkRenderOptions {
  drawBackground?: boolean;
  drawMetricGrid?: boolean;
  drawBuildings?: boolean;
  drawLabels?: boolean;
  drawPois?: boolean;
  drawPoiMarkers?: boolean;
  drawRegionBorder?: boolean;
  curbPaddingPx?: number;
  layerVisibility?: Partial<Record<OsmLayerId, boolean>>;
  roadLod?: RoadRenderLod;
  roadConfig?: Partial<RoadGenerationConfig>;
  roadOverrides?: Record<string, RoadProceduralOverride>;
}

function isLayerShown(
  layerId: OsmLayerId | undefined,
  vis: Partial<Record<OsmLayerId, boolean>> | undefined,
  defaultShown = true
): boolean {
  if (!layerId) return defaultShown;
  const val = vis?.[layerId];
  if (val !== undefined) return val;
  if (layerId === 'addresses') return false;
  return defaultShown;
}

const POI_STYLE: Record<CityPoiCategory, { bg: string; fg: string; glyph: string }> = {
  bank: { bg: '#eab308', fg: '#0f172a', glyph: '$' },
  gas_station: { bg: '#ef4444', fg: '#ffffff', glyph: 'G' },
  hospital: { bg: '#dc2626', fg: '#ffffff', glyph: '+' },
  hotel: { bg: '#8b5cf6', fg: '#ffffff', glyph: 'H' },
  pharmacy: { bg: '#10b981', fg: '#ffffff', glyph: '+' },
  police: { bg: '#2563eb', fg: '#ffffff', glyph: 'P' },
  public_service: { bg: '#6366f1', fg: '#ffffff', glyph: 'S' },
  religious: { bg: '#a855f7', fg: '#ffffff', glyph: '✝' },
  restaurant: { bg: '#fb7185', fg: '#0f172a', glyph: 'R' },
  school: { bg: '#14b8a6', fg: '#0f172a', glyph: 'E' },
  shop: { bg: '#38bdf8', fg: '#0f172a', glyph: 'L' },
  supermarket: { bg: '#22c55e', fg: '#0f172a', glyph: 'M' },
  traffic_infra: { bg: '#f59e0b', fg: '#0f172a', glyph: '!' },
  transport: { bg: '#0ea5e9', fg: '#ffffff', glyph: 'T' },
  workshop: { bg: '#94a3b8', fg: '#0f172a', glyph: 'W' },
  neighborhood: { bg: '#cbd5e1', fg: '#0f172a', glyph: '' },
  address: { bg: '#475569', fg: '#f8fafc', glyph: '' },
};

/**
 * Shared top-down canvas renderer for ImportedCityBundle chunks.
 * Used by CityScene (viewer), RegionManager (GTA gameplay), and MapEditorScene (map editor).
 */
export function renderOsmBundleToCanvas(
  ctx: CanvasRenderingContext2D,
  bundle: ImportedCityBundle,
  ox: number,
  oy: number,
  cw: number,
  ch: number,
  options: OsmChunkRenderOptions = {}
): void {
  const {
    drawBackground = true,
    drawMetricGrid = true,
    drawBuildings = true,
    drawLabels = false,
    drawPois = true,
    drawPoiMarkers = true,
    drawRegionBorder = false,
    layerVisibility,
    roadLod = 'high',
    roadConfig,
    roadOverrides,
  } = options;

  const totalW = Math.max(200, Math.ceil(bundle.metadata.dimensionsPixels.width));
  const totalH = Math.max(200, Math.ceil(bundle.metadata.dimensionsPixels.height));

  if (drawBackground) {
    ctx.fillStyle = getGrassPattern(ctx);
    ctx.fillRect(0, 0, cw, ch);
  }

  if (drawMetricGrid) {
    const stepPx = Math.max(80, 100 * bundle.metadata.pixelsPerMeter);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
    ctx.lineWidth = 1;
    for (let gx = Math.floor(ox / stepPx) * stepPx; gx <= ox + cw; gx += stepPx) {
      ctx.beginPath();
      ctx.moveTo(gx - ox, 0);
      ctx.lineTo(gx - ox, ch);
      ctx.stroke();
    }
    for (let gy = Math.floor(oy / stepPx) * stepPx; gy <= oy + ch; gy += stepPx) {
      ctx.beginPath();
      ctx.moveTo(0, gy - oy);
      ctx.lineTo(cw, gy - oy);
      ctx.stroke();
    }
  }

  const areaOrder = (cat: CityAreaCategory): number => {
    if (cat === 'residential_zone' || cat === 'commercial_zone' || cat === 'industrial_zone') return 1;
    if (cat === 'grass' || cat === 'greenery' || cat === 'forest' || cat === 'park') return 2;
    if (cat === 'plaza' || cat === 'other') return 3;
    return 4;
  };
  const sortedAreas = [...bundle.areas.areas]
    .filter((a) => {
      const inferredLayer: OsmLayerId =
        a.layerId ??
        (a.category === 'water' || a.category === 'lake' || a.category === 'river'
          ? 'water'
          : a.category === 'park' || a.category === 'plaza'
            ? 'parks'
            : 'vegetation');
      return isLayerShown(inferredLayer, layerVisibility, true);
    })
    .sort((a, b) => areaOrder(a.category) - areaOrder(b.category));

  const grassPat = getGrassPattern(ctx);
  const commercialPat = getCommercialPadPattern(ctx);

  for (const area of sortedAreas) {
    const style = AREA_COLORS[area.category] ?? AREA_COLORS.other;
    const isWater = area.category === 'water' || area.category === 'lake' || area.category === 'river';
    const fill =
      area.category === 'residential_zone' || area.category === 'grass' || area.category === 'greenery'
        ? grassPat
        : area.category === 'commercial_zone' || area.category === 'plaza'
          ? commercialPat
          : style.fill;

    for (const poly of area.polygons) {
      if (isWater) {
        // Warm sandy bank outline under water edge (matches Ref #2 & #9)
        tracePolygonWithHoles(ctx, poly, ox, oy);
        ctx.strokeStyle = 'rgba(208, 178, 126, 0.88)';
        ctx.lineWidth = 10;
        ctx.lineJoin = 'round';
        ctx.stroke();
      }
      tracePolygonWithHoles(ctx, poly, ox, oy);
      ctx.fillStyle = fill;
      ctx.fill('evenodd');
      if (style.stroke) {
        ctx.strokeStyle = style.stroke;
        ctx.lineWidth = isWater ? 2.5 : 1.5;
        ctx.stroke();
      }
    }
    if (area.lines && area.lines.length > 0) {
      ctx.strokeStyle = style.fill;
      ctx.lineWidth = Math.max(2, area.widthPixels ?? 8);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const line of area.lines) {
        if (line.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(line[0][0] - ox, line[0][1] - oy);
        for (let i = 1; i < line.length; i++) {
          ctx.lineTo(line[i][0] - ox, line[i][1] - oy);
        }
        ctx.stroke();
      }
    }
    if (area.points && area.points.length > 0) {
      ctx.fillStyle = style.stroke ?? style.fill;
      for (const [px, py] of area.points) {
        ctx.beginPath();
        ctx.arc(px - ox, py - oy, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  if (isLayerShown('roads', layerVisibility, true)) {
    proceduralRoadGenerator.renderOsmRoadsToCanvas(ctx, bundle, ox, oy, cw, ch, {
      lod: roadLod,
      roadConfig,
      roadOverrides,
    });
  }

  if (drawBuildings && isLayerShown('buildings', layerVisibility, true)) {
    for (const b of bundle.buildings.buildings) {
      const style = BUILDING_COLORS[b.category] ?? BUILDING_COLORS.other;
      const shadowOff = Math.min(14, Math.max(3, b.heightMeters * 0.6));

      for (const poly of b.polygons) {
        tracePolygonWithHoles(ctx, poly, ox - shadowOff, oy - shadowOff);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
        ctx.fill('evenodd');

        tracePolygonWithHoles(ctx, poly, ox, oy);
        ctx.fillStyle = style.roof;
        ctx.fill('evenodd');

        ctx.strokeStyle = style.stroke;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      if (b.points && b.points.length > 0) {
        ctx.fillStyle = style.roof;
        ctx.strokeStyle = style.stroke;
        ctx.lineWidth = 1.5;
        for (const [px, py] of b.points) {
          ctx.fillRect(px - ox - 7, py - oy - 7, 14, 14);
          ctx.strokeRect(px - ox - 7, py - oy - 7, 14, 14);
        }
      }

      if (drawLabels && b.name) {
        const cx = (b.bounds.minX + b.bounds.maxX) * 0.5 - ox;
        const cy = (b.bounds.minY + b.bounds.maxY) * 0.5 - oy;
        if (cx >= -120 && cx <= cw + 120 && cy >= -60 && cy <= ch + 60) {
          ctx.fillStyle = 'rgba(248, 250, 252, 0.88)';
          ctx.font = 'bold 12px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(b.name, cx, cy);
        }
      }
    }
  }

  // Render layered POIs, traffic infrastructure barriers/signals, and neighborhood labels
  if (drawPois && bundle.pois?.pois) {
    for (const poi of bundle.pois.pois) {
      if (!isLayerShown(poi.layerId, layerVisibility, poi.layerId !== 'addresses')) {
        continue;
      }

      // Linear barriers / walls from traffic-infrastructure.geojson
      if (poi.lines && poi.lines.length > 0) {
        ctx.strokeStyle = poi.sourceTag.includes('fence') ? '#94a3b8' : '#cbd5e1';
        ctx.lineWidth = 3.5;
        ctx.lineCap = 'round';
        for (const line of poi.lines) {
          if (line.length < 2) continue;
          ctx.beginPath();
          ctx.moveTo(line[0][0] - ox, line[0][1] - oy);
          for (let i = 1; i < line.length; i++) {
            ctx.lineTo(line[i][0] - ox, line[i][1] - oy);
          }
          ctx.stroke();
        }
        continue;
      }

      const px = poi.x - ox;
      const py = poi.y - oy;
      if (px < -140 || px > cw + 140 || py < -60 || py > ch + 60) {
        continue;
      }

      if (poi.category === 'neighborhood') {
        if (drawLabels && poi.name) {
          ctx.save();
          ctx.fillStyle = 'rgba(226, 232, 240, 0.52)';
          ctx.font = 'bold 15px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(poi.name.toUpperCase(), px, py);
          ctx.restore();
        }
        continue;
      }

      if (poi.category === 'address') {
        ctx.fillStyle = '#475569';
        ctx.fillRect(px - 2.5, py - 2.5, 5, 5);
        if (drawLabels && poi.name) {
          ctx.fillStyle = 'rgba(203, 213, 225, 0.78)';
          ctx.font = '10px monospace';
          ctx.textAlign = 'center';
          ctx.fillText(String(poi.properties['addr:housenumber'] ?? poi.name), px, py - 6);
        }
        continue;
      }

      if (drawPoiMarkers) {
        const st = POI_STYLE[poi.category] ?? POI_STYLE.shop;
        ctx.fillStyle = st.bg;
        ctx.fillRect(px - 8, py - 8, 16, 16);
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(px - 8, py - 8, 16, 16);

        if (st.glyph) {
          ctx.fillStyle = st.fg;
          ctx.font = 'bold 10px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(st.glyph, px, py + 0.5);
        }

        if (drawLabels && poi.name) {
          ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
          const textW = Math.min(150, ctx.measureText(poi.name).width + 8);
          ctx.fillRect(px - textW * 0.5, py + 10, textW, 13);
          ctx.fillStyle = '#f8fafc';
          ctx.font = '600 10px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(poi.name, px, py + 16.5);
        }
      }
    }
  }

  if (drawRegionBorder) {
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    if (ox === 0) {
      ctx.beginPath();
      ctx.moveTo(1, 0);
      ctx.lineTo(1, ch);
      ctx.stroke();
    }
    if (oy === 0) {
      ctx.beginPath();
      ctx.moveTo(0, 1);
      ctx.lineTo(cw, 1);
      ctx.stroke();
    }
    if (ox + cw >= totalW) {
      ctx.beginPath();
      ctx.moveTo(cw - 1, 0);
      ctx.lineTo(cw - 1, ch);
      ctx.stroke();
    }
    if (oy + ch >= totalH) {
      ctx.beginPath();
      ctx.moveTo(0, ch - 1);
      ctx.lineTo(cw, ch - 1);
      ctx.stroke();
    }
  }
}
