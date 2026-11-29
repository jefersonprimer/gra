import type {
  CityMapData,
  DistrictDefinition,
  DistrictId,
} from '../districts/DistrictTypes';

const DEFAULT_WORLD_SIZE = 3200;

const DISTRICTS: Record<DistrictId, DistrictDefinition> = {
  residential: {
    id: 'residential',
    name: 'Zona Residencial',
    subtitle: 'Bairro Residencial',
    ambientColor: 0x3b4d3b,
    sidewalkColor: 0x8f9499,
  },
  downtown: {
    id: 'downtown',
    name: 'Centro',
    subtitle: 'Área Central',
    ambientColor: 0x2b313c,
    sidewalkColor: 0x9aa0a8,
  },
  commercial: {
    id: 'commercial',
    name: 'Distrito Comercial',
    subtitle: 'Comércio',
    ambientColor: 0x363846,
    sidewalkColor: 0x9398a0,
  },
  harbor: {
    id: 'harbor',
    name: 'Zona Sul',
    subtitle: 'Perímetro Urbano',
    ambientColor: 0x2c363f,
    sidewalkColor: 0x7c828a,
  },
};

export function getDistrictAt(x: number, y: number, map?: CityMapData): DistrictDefinition {
  const w = map?.width ?? DEFAULT_WORLD_SIZE;
  const h = map?.height ?? DEFAULT_WORLD_SIZE;
  const dicts = map?.districts ?? DISTRICTS;
  const rightHalf = x >= w * 0.5;
  const bottomHalf = y >= h * 0.5;
  const base = !rightHalf && !bottomHalf
    ? dicts.residential
    : rightHalf && !bottomHalf
      ? dicts.downtown
      : !rightHalf && bottomHalf
        ? dicts.commercial
        : dicts.harbor;

  const pois = map?.osmVectorBase?.pois?.pois;
  if (pois && pois.length > 0) {
    let bestName: string | null = null;
    let bestDist = 1100;
    for (let i = 0; i < pois.length; i++) {
      const p = pois[i];
      if (p.category !== 'neighborhood' || !p.name) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestDist) {
        bestDist = d;
        bestName = p.name;
      }
    }
    if (bestName) {
      return {
        ...base,
        name: bestName,
        subtitle: map?.name ? `${map.name} · Bairro` : base.subtitle,
      };
    }
  }

  return base;
}
