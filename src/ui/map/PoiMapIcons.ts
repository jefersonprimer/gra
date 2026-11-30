import type { CityPoiCategory } from '../../systems/city/CityTypes';
import type { CityMapData } from '../../world/districts/DistrictTypes';

export type MapPoiCategory =
  | 'hospital'
  | 'police'
  | 'fire_station'
  | 'gas_station'
  | 'bank'
  | 'supermarket'
  | 'pharmacy'
  | 'shop'
  | 'restaurant'
  | 'hotel'
  | 'school'
  | 'religious'
  | 'public_service'
  | 'transport'
  | 'workshop';

export interface MapPoiMarker {
  id: string;
  name: string;
  categoryLabel: string;
  category: MapPoiCategory;
  x: number;
  y: number;
  priority: 1 | 2;
}

const CATEGORY_LABELS: Record<MapPoiCategory, string> = {
  hospital: 'Hospital / Saúde',
  police: 'Polícia',
  fire_station: 'Bombeiros',
  gas_station: 'Posto de Combustível',
  bank: 'Banco',
  supermarket: 'Supermercado',
  pharmacy: 'Farmácia',
  shop: 'Comércio',
  restaurant: 'Restaurante',
  hotel: 'Hotel',
  school: 'Escola',
  religious: 'Igreja / Templo',
  public_service: 'Serviço Público',
  transport: 'Transporte',
  workshop: 'Oficina',
};

const CATEGORY_FALLBACK_NAMES: Record<MapPoiCategory, string> = {
  hospital: 'Hospital Municipal',
  police: 'Delegacia de Polícia',
  fire_station: 'Corpo de Bombeiros',
  gas_station: 'Posto de Combustível',
  bank: 'Agência Bancária',
  supermarket: 'Supermercado',
  pharmacy: 'Farmácia',
  shop: 'Loja',
  restaurant: 'Restaurante',
  hotel: 'Hotel',
  school: 'Escola',
  religious: 'Igreja',
  public_service: 'Órgão Público',
  transport: 'Terminal / Ponto',
  workshop: 'Oficina Mecânica',
};

const PRIORITY_1_CATEGORIES = new Set<MapPoiCategory>([
  'hospital',
  'police',
  'fire_station',
  'gas_station',
  'bank',
  'supermarket',
  'transport',
]);

function mapCityPoiCategory(category: CityPoiCategory, name: string): MapPoiCategory | null {
  switch (category) {
    case 'address':
    case 'traffic_infra':
    case 'neighborhood':
      return null;
    case 'public_service':
      if (/bombeiro|193/i.test(name)) return 'fire_station';
      return 'public_service';
    case 'hospital':
    case 'police':
    case 'gas_station':
    case 'bank':
    case 'supermarket':
    case 'pharmacy':
    case 'shop':
    case 'restaurant':
    case 'hotel':
    case 'school':
    case 'religious':
    case 'transport':
    case 'workshop':
      return category;
    default:
      return 'shop';
  }
}

function hasNearbySameCategory(
  list: MapPoiMarker[],
  category: MapPoiCategory,
  x: number,
  y: number,
  minDistPx: number
): boolean {
  const minDistSq = minDistPx * minDistPx;
  for (const item of list) {
    if (item.category !== category) continue;
    const dx = item.x - x;
    const dy = item.y - y;
    if (dx * dx + dy * dy <= minDistSq) {
      return true;
    }
  }
  return false;
}

export function extractMapPois(map: CityMapData): MapPoiMarker[] {
  const result: MapPoiMarker[] = [];

  // 1. Core city emergency anchors
  result.push({
    id: 'poi_anchor_hospital',
    name: 'Hospital Municipal',
    categoryLabel: CATEGORY_LABELS.hospital,
    category: 'hospital',
    x: map.hospitalPos.x,
    y: map.hospitalPos.y,
    priority: 1,
  });

  result.push({
    id: 'poi_anchor_police',
    name: 'Delegacia de Polícia',
    categoryLabel: CATEGORY_LABELS.police,
    category: 'police',
    x: map.policeStationPos.x,
    y: map.policeStationPos.y,
    priority: 1,
  });

  if (map.fireStationPos) {
    result.push({
      id: 'poi_anchor_fire',
      name: 'Corpo de Bombeiros',
      categoryLabel: CATEGORY_LABELS.fire_station,
      category: 'fire_station',
      x: map.fireStationPos.x,
      y: map.fireStationPos.y,
      priority: 1,
    });
  }

  // 2. Cluster individual gas pumps into one gas station POI per station
  let gasStationIdx = 1;
  for (const pump of map.gasPumps) {
    if (hasNearbySameCategory(result, 'gas_station', pump.x, pump.y, 120)) continue;
    result.push({
      id: `poi_gas_${pump.id}`,
      name: `Posto de Combustível ${gasStationIdx}`,
      categoryLabel: CATEGORY_LABELS.gas_station,
      category: 'gas_station',
      x: pump.x,
      y: pump.y,
      priority: 1,
    });
    gasStationIdx++;
  }

  // 3. Imported OSM vector POIs (deduplicated within category proximity)
  const rawOsmPois = map.osmVectorBase?.pois?.pois ?? [];
  for (const poi of rawOsmPois) {
    if (poi.lines && poi.lines.length > 0) continue;
    const mappedCat = mapCityPoiCategory(poi.category, poi.name ?? '');
    if (!mappedCat) continue;

    // Avoid duplicating exact anchor or adjacent duplicate OSM points
    const dedupeRadius = mappedCat === 'gas_station' ? 130 : 85;
    if (hasNearbySameCategory(result, mappedCat, poi.x, poi.y, dedupeRadius)) {
      continue;
    }

    const cleanName = poi.name?.trim() || CATEGORY_FALLBACK_NAMES[mappedCat];
    result.push({
      id: `poi_osm_${poi.id}`,
      name: cleanName,
      categoryLabel: CATEGORY_LABELS[mappedCat],
      category: mappedCat,
      x: poi.x,
      y: poi.y,
      priority: PRIORITY_1_CATEGORIES.has(mappedCat) ? 1 : 2,
    });
  }

  // 4. Custom / Liberty Bay building POIs when present
  for (const b of map.buildings) {
    if (b.kind !== 'gas_station' && b.kind !== 'shop') continue;
    const mappedCat: MapPoiCategory = b.kind === 'gas_station' ? 'gas_station' : 'shop';
    const cx = b.x + b.w * 0.5;
    const cy = b.y + b.h * 0.5;
    if (hasNearbySameCategory(result, mappedCat, cx, cy, 110)) continue;
    result.push({
      id: `poi_bld_${b.id}`,
      name: b.label?.trim() || CATEGORY_FALLBACK_NAMES[mappedCat],
      categoryLabel: CATEGORY_LABELS[mappedCat],
      category: mappedCat,
      x: cx,
      y: cy,
      priority: PRIORITY_1_CATEGORIES.has(mappedCat) ? 1 : 2,
    });
  }

  return result;
}

/**
 * Draws a crisp GTA 6-style monochrome black-and-white POI badge + geometric vector glyph
 * directly in Canvas2D screen space.
 */
export function drawGta6PoiIcon(
  ctx: CanvasRenderingContext2D,
  category: MapPoiCategory,
  sx: number,
  sy: number,
  radius: number,
  isHovered = false
): void {
  const r = Math.max(4.5, radius);
  const u = r * 0.54; // Glyph half-extent inside the circular badge

  ctx.save();
  ctx.translate(sx, sy);

  // Subtle drop shadow for crisp separation over roads, buildings, and parks
  ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
  ctx.beginPath();
  ctx.arc(0, 1.1, r + (isHovered ? 1.5 : 0.8), 0, Math.PI * 2);
  ctx.fill();

  // Outer pure-white hover halo ring
  if (isHovered) {
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, r + 3, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Solid obsidian-black circular badge with crisp pure-white border
  ctx.fillStyle = isHovered ? '#141821' : '#090b10';
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = r >= 9 ? (isHovered ? 2.1 : 1.55) : 1.15;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();

  // Monochrome pure-white vector symbol
  ctx.fillStyle = '#f8fafc';
  ctx.strokeStyle = '#f8fafc';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (category) {
    case 'hospital': {
      // Bold medical cross
      const arm = u * 0.92;
      const thick = Math.max(1.8, u * 0.36);
      ctx.fillRect(-thick * 0.5, -arm, thick, arm * 2);
      ctx.fillRect(-arm, -thick * 0.5, arm * 2, thick);
      break;
    }

    case 'police': {
      // Classic law-enforcement shield silhouette
      ctx.beginPath();
      ctx.moveTo(0, -u * 0.95);
      ctx.lineTo(u * 0.84, -u * 0.62);
      ctx.lineTo(u * 0.74, u * 0.14);
      ctx.quadraticCurveTo(u * 0.5, u * 0.74, 0, u * 0.98);
      ctx.quadraticCurveTo(-u * 0.5, u * 0.74, -u * 0.74, u * 0.14);
      ctx.lineTo(-u * 0.84, -u * 0.62);
      ctx.closePath();
      ctx.fill();

      // Inner dark chevron notch for unmistakable GTA badge detail
      ctx.strokeStyle = '#090b10';
      ctx.lineWidth = Math.max(1.1, r * 0.11);
      ctx.beginPath();
      ctx.moveTo(-u * 0.42, -u * 0.12);
      ctx.lineTo(0, u * 0.24);
      ctx.lineTo(u * 0.42, -u * 0.12);
      ctx.stroke();
      break;
    }

    case 'fire_station': {
      // Clean stylized flame silhouette
      ctx.beginPath();
      ctx.moveTo(0, -u * 1.02);
      ctx.bezierCurveTo(u * 0.62, -u * 0.42, u * 0.92, u * 0.15, u * 0.58, u * 0.72);
      ctx.quadraticCurveTo(u * 0.25, u * 1.02, 0, u * 0.98);
      ctx.quadraticCurveTo(-u * 0.25, u * 1.02, -u * 0.58, u * 0.72);
      ctx.bezierCurveTo(-u * 0.92, u * 0.15, -u * 0.58, -u * 0.35, -u * 0.12, -u * 0.62);
      ctx.quadraticCurveTo(-u * 0.08, -u * 0.86, 0, -u * 1.02);
      ctx.closePath();
      ctx.fill();

      // Dark inner flame core
      ctx.fillStyle = '#090b10';
      ctx.beginPath();
      ctx.moveTo(0, u * 0.02);
      ctx.quadraticCurveTo(u * 0.3, u * 0.36, 0, u * 0.74);
      ctx.quadraticCurveTo(-u * 0.3, u * 0.36, 0, u * 0.02);
      ctx.closePath();
      ctx.fill();
      break;
    }

    case 'gas_station': {
      // Fuel pump body + nozzle hose
      const bw = u * 0.92;
      const bh = u * 1.48;
      ctx.fillRect(-bw * 0.62, -bh * 0.46, bw, bh);
      // Base foot
      ctx.fillRect(-bw * 0.78, bh * 0.44, bw * 1.32, Math.max(1.4, u * 0.22));
      // Display window cutout
      ctx.fillStyle = '#090b10';
      ctx.fillRect(-bw * 0.42, -bh * 0.32, bw * 0.6, bh * 0.34);
      // Hose & nozzle on right
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = Math.max(1.1, r * 0.12);
      ctx.beginPath();
      ctx.moveTo(bw * 0.38, -bh * 0.18);
      ctx.lineTo(u * 0.78, -bh * 0.06);
      ctx.lineTo(u * 0.78, bh * 0.28);
      ctx.stroke();
      break;
    }

    case 'bank': {
      // Bold crisp vector "$" currency glyph
      ctx.lineWidth = Math.max(1.25, r * 0.14);
      ctx.beginPath();
      // Vertical bar
      ctx.moveTo(0, -u * 0.96);
      ctx.lineTo(0, u * 0.96);
      ctx.stroke();

      ctx.lineWidth = Math.max(1.3, r * 0.145);
      ctx.beginPath();
      ctx.moveTo(u * 0.46, -u * 0.44);
      ctx.bezierCurveTo(u * 0.4, -u * 0.76, -u * 0.5, -u * 0.74, -u * 0.46, -u * 0.34);
      ctx.bezierCurveTo(-u * 0.42, 0.0, u * 0.48, -u * 0.02, u * 0.48, u * 0.36);
      ctx.bezierCurveTo(u * 0.48, u * 0.74, -u * 0.42, u * 0.78, -u * 0.5, u * 0.42);
      ctx.stroke();
      break;
    }

    case 'supermarket': {
      // Minimalist shopping cart
      ctx.lineWidth = Math.max(1.15, r * 0.125);
      ctx.beginPath();
      ctx.moveTo(-u * 0.88, -u * 0.62);
      ctx.lineTo(-u * 0.54, -u * 0.62);
      ctx.lineTo(-u * 0.3, u * 0.28);
      ctx.lineTo(u * 0.62, u * 0.28);
      ctx.lineTo(u * 0.82, -u * 0.36);
      ctx.lineTo(-u * 0.46, -u * 0.36);
      ctx.stroke();

      // Wheels
      const wr = Math.max(1.1, u * 0.19);
      ctx.beginPath();
      ctx.arc(-u * 0.22, u * 0.66, wr, 0, Math.PI * 2);
      ctx.arc(u * 0.5, u * 0.66, wr, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'pharmacy': {
      // Diagonal two-tone medicine capsule pill
      ctx.save();
      ctx.rotate(-Math.PI / 4);
      const pw = u * 1.44;
      const ph = u * 0.68;
      const hr = ph * 0.5;
      // Left half filled white
      ctx.beginPath();
      ctx.arc(-pw * 0.25, 0, hr, Math.PI * 0.5, Math.PI * 1.5);
      ctx.lineTo(0, -hr);
      ctx.lineTo(0, hr);
      ctx.closePath();
      ctx.fill();

      // Full capsule outline
      ctx.lineWidth = Math.max(1.15, r * 0.12);
      ctx.beginPath();
      ctx.arc(-pw * 0.25, 0, hr, Math.PI * 0.5, Math.PI * 1.5);
      ctx.arc(pw * 0.25, 0, hr, -Math.PI * 0.5, Math.PI * 0.5);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
      break;
    }

    case 'shop': {
      // Shopping bag with arched handle
      ctx.lineWidth = Math.max(1.1, r * 0.12);
      ctx.beginPath();
      ctx.arc(0, -u * 0.32, u * 0.34, Math.PI, 0);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-u * 0.56, -u * 0.28);
      ctx.lineTo(u * 0.56, -u * 0.28);
      ctx.lineTo(u * 0.66, u * 0.78);
      ctx.lineTo(-u * 0.66, u * 0.78);
      ctx.closePath();
      ctx.fill();
      break;
    }

    case 'restaurant': {
      // Fork (left) & knife (right)
      ctx.lineWidth = Math.max(1.1, r * 0.115);
      // Fork handle + tines
      ctx.beginPath();
      ctx.moveTo(-u * 0.38, u * 0.86);
      ctx.lineTo(-u * 0.38, -u * 0.22);
      ctx.moveTo(-u * 0.6, -u * 0.84);
      ctx.lineTo(-u * 0.6, -u * 0.22);
      ctx.lineTo(-u * 0.16, -u * 0.22);
      ctx.lineTo(-u * 0.16, -u * 0.84);
      ctx.moveTo(-u * 0.38, -u * 0.84);
      ctx.lineTo(-u * 0.38, -u * 0.22);
      ctx.stroke();

      // Knife handle + blade
      ctx.beginPath();
      ctx.moveTo(u * 0.38, u * 0.86);
      ctx.lineTo(u * 0.38, -u * 0.84);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(u * 0.38, -u * 0.84);
      ctx.quadraticCurveTo(u * 0.7, -u * 0.4, u * 0.48, u * 0.08);
      ctx.lineTo(u * 0.38, u * 0.08);
      ctx.closePath();
      ctx.fill();
      break;
    }

    case 'hotel': {
      // Minimalist bed silhouette
      ctx.lineWidth = Math.max(1.15, r * 0.125);
      ctx.beginPath();
      ctx.moveTo(-u * 0.82, -u * 0.54);
      ctx.lineTo(-u * 0.82, u * 0.62);
      ctx.moveTo(-u * 0.82, u * 0.22);
      ctx.lineTo(u * 0.82, u * 0.22);
      ctx.moveTo(u * 0.82, -u * 0.16);
      ctx.lineTo(u * 0.82, u * 0.62);
      ctx.stroke();
      // Pillow + blanket block
      ctx.fillRect(-u * 0.68, -u * 0.24, u * 0.42, u * 0.34);
      ctx.fillRect(-u * 0.16, -u * 0.12, u * 0.88, u * 0.24);
      break;
    }

    case 'school': {
      // Graduation mortarboard cap
      ctx.beginPath();
      ctx.moveTo(0, -u * 0.76);
      ctx.lineTo(u * 0.92, -u * 0.22);
      ctx.lineTo(0, u * 0.32);
      ctx.lineTo(-u * 0.92, -u * 0.22);
      ctx.closePath();
      ctx.fill();

      // Cap base + tassel
      ctx.lineWidth = Math.max(1.1, r * 0.115);
      ctx.beginPath();
      ctx.moveTo(-u * 0.46, u * 0.16);
      ctx.lineTo(-u * 0.46, u * 0.56);
      ctx.quadraticCurveTo(0, u * 0.78, u * 0.46, u * 0.56);
      ctx.lineTo(u * 0.46, u * 0.16);
      ctx.moveTo(u * 0.82, -u * 0.14);
      ctx.lineTo(u * 0.82, u * 0.48);
      ctx.stroke();
      break;
    }

    case 'religious': {
      // Clean Latin cross on subtle base
      const armW = Math.max(1.6, u * 0.3);
      ctx.fillRect(-armW * 0.5, -u * 0.92, armW, u * 1.72);
      ctx.fillRect(-u * 0.62, -u * 0.44, u * 1.24, armW);
      ctx.fillRect(-u * 0.44, u * 0.7, u * 0.88, Math.max(1.4, u * 0.2));
      break;
    }

    case 'public_service': {
      // Classical civic building pediment & 3 pillars
      ctx.beginPath();
      ctx.moveTo(0, -u * 0.86);
      ctx.lineTo(u * 0.82, -u * 0.28);
      ctx.lineTo(-u * 0.82, -u * 0.28);
      ctx.closePath();
      ctx.fill();

      const colW = Math.max(1.3, u * 0.22);
      ctx.fillRect(-u * 0.56, -u * 0.18, colW, u * 0.76);
      ctx.fillRect(-colW * 0.5, -u * 0.18, colW, u * 0.76);
      ctx.fillRect(u * 0.56 - colW, -u * 0.18, colW, u * 0.76);
      ctx.fillRect(-u * 0.76, u * 0.58, u * 1.52, Math.max(1.5, u * 0.22));
      break;
    }

    case 'transport': {
      // Front-facing transit bus silhouette
      const bw = u * 1.32;
      const bh = u * 1.44;
      ctx.fillRect(-bw * 0.5, -bh * 0.5, bw, bh);
      // Windshield cutout
      ctx.fillStyle = '#090b10';
      ctx.fillRect(-bw * 0.36, -bh * 0.34, bw * 0.72, bh * 0.38);
      // Headlight cutouts
      const lr = Math.max(1.0, u * 0.14);
      ctx.beginPath();
      ctx.arc(-bw * 0.26, bh * 0.26, lr, 0, Math.PI * 2);
      ctx.arc(bw * 0.26, bh * 0.26, lr, 0, Math.PI * 2);
      ctx.fill();
      // Wheel pegs
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(-bw * 0.42, bh * 0.5, bw * 0.22, Math.max(1.2, u * 0.16));
      ctx.fillRect(bw * 0.2, bh * 0.5, bw * 0.22, Math.max(1.2, u * 0.16));
      break;
    }

    case 'workshop': {
      // Diagonal mechanic wrench
      ctx.save();
      ctx.rotate(-Math.PI / 4);
      ctx.lineWidth = Math.max(1.6, r * 0.18);
      ctx.beginPath();
      ctx.moveTo(-u * 0.58, 0);
      ctx.lineTo(u * 0.45, 0);
      ctx.stroke();
      // Open jaw head
      ctx.beginPath();
      ctx.arc(u * 0.56, 0, u * 0.34, 0.55, Math.PI * 2 - 0.55);
      ctx.lineWidth = Math.max(1.25, r * 0.13);
      ctx.stroke();
      ctx.restore();
      break;
    }
  }

  ctx.restore();
}
