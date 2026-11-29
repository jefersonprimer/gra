import type { WeaponId } from '../engine/core/Types';
import { VEHICLE_CATALOG } from '../systems/vehicles/VehicleCatalog';
import type {
  CustomAssetCategory,
  CustomAssetDef,
  NpcSpawnBehavior,
  NpcSpawnKind,
  PropKind,
  ZoneKind,
} from '../world/districts/DistrictTypes';

export type AssetBrowserCategory =
  | 'all'
  | 'buildings'
  | 'vehicles'
  | 'npcs'
  | 'props'
  | 'pickups'
  | 'custom';

export type AssetPayload =
  | {
      kind: 'building';
      zoneKind: ZoneKind;
      wTiles: number;
      hTiles: number;
      roofColor: number;
      accentColor: number;
      heightLevel: 1 | 2 | 3;
      solid: boolean;
      label: string;
    }
  | {
      kind: 'vehicle';
      specId: string;
      name: string;
      length: number;
      width: number;
    }
  | {
      kind: 'npc';
      npcKind: NpcSpawnKind;
      behavior: NpcSpawnBehavior;
      label: string;
    }
  | {
      kind: 'prop';
      propKind: PropKind;
      solid: boolean;
      label: string;
    }
  | {
      kind: 'gas_pump';
      label: string;
    }
  | {
      kind: 'collision_box';
      w: number;
      h: number;
      label: string;
    }
  | {
      kind: 'pickup';
      pickupKind: 'health' | 'armor' | 'cash' | 'weapon';
      weaponId?: WeaponId;
      amount: number;
      label: string;
    }
  | {
      kind: 'marker';
      markerKind: 'player_start' | 'hospital' | 'police_station' | 'fire_station';
      label: string;
    }
  | {
      kind: 'custom';
      asset: CustomAssetDef;
    };

export interface AssetCatalogItem {
  id: string;
  name: string;
  subtitle: string;
  category: Exclude<AssetBrowserCategory, 'all' | 'custom'>;
  isCustom?: boolean;
  footprintW: number;
  footprintH: number;
  payload: AssetPayload;
}

const CUSTOM_ASSETS_KEY = 'gta_classic_custom_assets_v1';

const BUILTIN_BUILDING_ASSETS: AssetCatalogItem[] = [
  {
    id: 'bld_house',
    name: 'Casa Residencial',
    subtitle: '2×2 blocos · Sólido',
    category: 'buildings',
    footprintW: 104,
    footprintH: 104,
    payload: {
      kind: 'building',
      zoneKind: 'house',
      wTiles: 2,
      hTiles: 2,
      roofColor: 0x7c4a3a,
      accentColor: 0xf59e0b,
      heightLevel: 1,
      solid: true,
      label: 'CASA',
    },
  },
  {
    id: 'bld_shop',
    name: 'Loja Comercial',
    subtitle: '3×2 blocos · Sólido',
    category: 'buildings',
    footprintW: 156,
    footprintH: 104,
    payload: {
      kind: 'building',
      zoneKind: 'shop',
      wTiles: 3,
      hTiles: 2,
      roofColor: 0x475569,
      accentColor: 0xf59e0b,
      heightLevel: 1,
      solid: true,
      label: 'LOJA',
    },
  },
  {
    id: 'bld_tower',
    name: 'Prédio Urbano',
    subtitle: '4×4 blocos · 3 andares',
    category: 'buildings',
    footprintW: 208,
    footprintH: 208,
    payload: {
      kind: 'building',
      zoneKind: 'building',
      wTiles: 4,
      hTiles: 4,
      roofColor: 0x334155,
      accentColor: 0x38bdf8,
      heightLevel: 3,
      solid: true,
      label: 'PRÉDIO',
    },
  },
  {
    id: 'bld_warehouse',
    name: 'Galpão Industrial',
    subtitle: '4×3 blocos · Sólido',
    category: 'buildings',
    footprintW: 208,
    footprintH: 156,
    payload: {
      kind: 'building',
      zoneKind: 'warehouse',
      wTiles: 4,
      hTiles: 3,
      roofColor: 0x3f3f46,
      accentColor: 0xf97316,
      heightLevel: 2,
      solid: true,
      label: 'GALPÃO',
    },
  },
  {
    id: 'bld_bank',
    name: 'Banco Central',
    subtitle: '3×2 blocos · Sólido',
    category: 'buildings',
    footprintW: 156,
    footprintH: 104,
    payload: {
      kind: 'building',
      zoneKind: 'building',
      wTiles: 3,
      hTiles: 2,
      roofColor: 0x713f12,
      accentColor: 0xfacc15,
      heightLevel: 2,
      solid: true,
      label: 'BANCO',
    },
  },
  {
    id: 'bld_hospital',
    name: 'Hospital / Saúde',
    subtitle: '4×3 blocos · Sólido',
    category: 'buildings',
    footprintW: 208,
    footprintH: 156,
    payload: {
      kind: 'building',
      zoneKind: 'building',
      wTiles: 4,
      hTiles: 3,
      roofColor: 0x475569,
      accentColor: 0xef4444,
      heightLevel: 2,
      solid: true,
      label: 'HOSPITAL',
    },
  },
  {
    id: 'bld_police',
    name: 'Delegacia DP',
    subtitle: '4×3 blocos · Sólido',
    category: 'buildings',
    footprintW: 208,
    footprintH: 156,
    payload: {
      kind: 'building',
      zoneKind: 'building',
      wTiles: 4,
      hTiles: 3,
      roofColor: 0x1e3a8a,
      accentColor: 0x38bdf8,
      heightLevel: 2,
      solid: true,
      label: 'DP CENTRAL',
    },
  },
  {
    id: 'bld_market',
    name: 'Supermercado',
    subtitle: '4×3 blocos · Sólido',
    category: 'buildings',
    footprintW: 208,
    footprintH: 156,
    payload: {
      kind: 'building',
      zoneKind: 'shop',
      wTiles: 4,
      hTiles: 3,
      roofColor: 0x2f5a44,
      accentColor: 0x22c55e,
      heightLevel: 1,
      solid: true,
      label: 'MERCADO',
    },
  },
  {
    id: 'bld_gas_station',
    name: 'Pátio Posto',
    subtitle: '4×3 blocos · Aberto',
    category: 'buildings',
    footprintW: 208,
    footprintH: 156,
    payload: {
      kind: 'building',
      zoneKind: 'gas_station',
      wTiles: 4,
      hTiles: 3,
      roofColor: 0x333842,
      accentColor: 0xef4444,
      heightLevel: 1,
      solid: false,
      label: 'POSTO',
    },
  },
  {
    id: 'bld_parking',
    name: 'Estacionamento',
    subtitle: '4×3 blocos · Aberto',
    category: 'buildings',
    footprintW: 208,
    footprintH: 156,
    payload: {
      kind: 'building',
      zoneKind: 'parking',
      wTiles: 4,
      hTiles: 3,
      roofColor: 0x2d3138,
      accentColor: 0xeab308,
      heightLevel: 1,
      solid: false,
      label: 'ESTAC.',
    },
  },
  {
    id: 'bld_park',
    name: 'Parque Verde',
    subtitle: '4×4 blocos · Aberto',
    category: 'buildings',
    footprintW: 208,
    footprintH: 208,
    payload: {
      kind: 'building',
      zoneKind: 'park',
      wTiles: 4,
      hTiles: 4,
      roofColor: 0x2f6b3c,
      accentColor: 0x4ca65b,
      heightLevel: 1,
      solid: false,
      label: 'PARQUE',
    },
  },
  {
    id: 'bld_plaza',
    name: 'Praça Urbana',
    subtitle: '3×3 blocos · Aberto',
    category: 'buildings',
    footprintW: 156,
    footprintH: 156,
    payload: {
      kind: 'building',
      zoneKind: 'plaza',
      wTiles: 3,
      hTiles: 3,
      roofColor: 0x8a8478,
      accentColor: 0xcbd5e1,
      heightLevel: 1,
      solid: false,
      label: 'PRAÇA',
    },
  },
];

const BUILTIN_VEHICLE_ASSETS: AssetCatalogItem[] = Object.values(VEHICLE_CATALOG).map((spec) => ({
  id: `veh_${spec.id}`,
  name: spec.name,
  subtitle: `${spec.category.toUpperCase()} · ${Math.round(spec.maxSpeed * 0.32)} km/h`,
  category: 'vehicles',
  footprintW: spec.length,
  footprintH: spec.width,
  payload: {
    kind: 'vehicle',
    specId: spec.id,
    name: spec.name,
    length: spec.length,
    width: spec.width,
  },
}));

const BUILTIN_NPC_ASSETS: AssetCatalogItem[] = [
  {
    id: 'npc_ped_0',
    name: 'Pedestre Urbano A',
    subtitle: 'Civil · Caminhada livre',
    category: 'npcs',
    footprintW: 24,
    footprintH: 24,
    payload: { kind: 'npc', npcKind: 'ped_0', behavior: 'wander', label: 'Civil A' },
  },
  {
    id: 'npc_ped_1',
    name: 'Pedestre Urbano B',
    subtitle: 'Civil · Caminhada livre',
    category: 'npcs',
    footprintW: 24,
    footprintH: 24,
    payload: { kind: 'npc', npcKind: 'ped_1', behavior: 'wander', label: 'Civil B' },
  },
  {
    id: 'npc_ped_2',
    name: 'Pedestre Urbano C',
    subtitle: 'Civil · Caminhada livre',
    category: 'npcs',
    footprintW: 24,
    footprintH: 24,
    payload: { kind: 'npc', npcKind: 'ped_2', behavior: 'wander', label: 'Civil C' },
  },
  {
    id: 'npc_ped_3',
    name: 'Pedestre Urbano D',
    subtitle: 'Civil · Caminhada livre',
    category: 'npcs',
    footprintW: 24,
    footprintH: 24,
    payload: { kind: 'npc', npcKind: 'ped_3', behavior: 'wander', label: 'Civil D' },
  },
  {
    id: 'npc_police_guard',
    name: 'Policial (Guarda)',
    subtitle: 'Posto fixo · Vigia local',
    category: 'npcs',
    footprintW: 24,
    footprintH: 24,
    payload: { kind: 'npc', npcKind: 'police', behavior: 'guard', label: 'Policial' },
  },
  {
    id: 'npc_police_patrol',
    name: 'Policial (Patrulha)',
    subtitle: 'Ronda pelas calçadas',
    category: 'npcs',
    footprintW: 24,
    footprintH: 24,
    payload: { kind: 'npc', npcKind: 'police', behavior: 'patrol', label: 'Patrulha' },
  },
  {
    id: 'npc_gang_guard',
    name: 'Gangue (Guarda)',
    subtitle: 'Ponto fixo · Segurança',
    category: 'npcs',
    footprintW: 24,
    footprintH: 24,
    payload: { kind: 'npc', npcKind: 'gang', behavior: 'guard', label: 'Gangue' },
  },
  {
    id: 'npc_gang_patrol',
    name: 'Gangue (Patrulha)',
    subtitle: 'Circula pelo quarteirão',
    category: 'npcs',
    footprintW: 24,
    footprintH: 24,
    payload: { kind: 'npc', npcKind: 'gang', behavior: 'patrol', label: 'Gangue Ronda' },
  },
];

const BUILTIN_PROP_ASSETS: AssetCatalogItem[] = [
  {
    id: 'prop_tree',
    name: 'Árvore Urbana',
    subtitle: 'Vegetação · Sólido',
    category: 'props',
    footprintW: 30,
    footprintH: 30,
    payload: { kind: 'prop', propKind: 'tree', solid: true, label: 'Árvore' },
  },
  {
    id: 'prop_streetlight',
    name: 'Poste de Luz',
    subtitle: 'Iluminação · Livre',
    category: 'props',
    footprintW: 20,
    footprintH: 20,
    payload: { kind: 'prop', propKind: 'streetlight', solid: false, label: 'Poste de Luz' },
  },
  {
    id: 'prop_hydrant',
    name: 'Hidrante',
    subtitle: 'Calçada · Sólido',
    category: 'props',
    footprintW: 16,
    footprintH: 16,
    payload: { kind: 'prop', propKind: 'hydrant', solid: true, label: 'Hidrante' },
  },
  {
    id: 'prop_bench',
    name: 'Banco de Praça',
    subtitle: 'Mobiliário · Sólido',
    category: 'props',
    footprintW: 22,
    footprintH: 14,
    payload: { kind: 'prop', propKind: 'bench', solid: true, label: 'Banco' },
  },
  {
    id: 'prop_crate',
    name: 'Caixote / Carga',
    subtitle: 'Depósito · Sólido',
    category: 'props',
    footprintW: 20,
    footprintH: 20,
    payload: { kind: 'prop', propKind: 'crate', solid: true, label: 'Caixote' },
  },
  {
    id: 'prop_barrier',
    name: 'Barreira Viária',
    subtitle: 'Bloqueio · Sólido',
    category: 'props',
    footprintW: 28,
    footprintH: 14,
    payload: { kind: 'prop', propKind: 'barrier', solid: true, label: 'Barreira' },
  },
  {
    id: 'prop_gas_pump',
    name: 'Bomba Combustível',
    subtitle: 'Explosiva · Interativa',
    category: 'props',
    footprintW: 24,
    footprintH: 24,
    payload: { kind: 'gas_pump', label: 'Bomba Combustível' },
  },
  {
    id: 'prop_collision_box',
    name: 'Caixa de Colisão',
    subtitle: 'Parede invisível 52×52',
    category: 'props',
    footprintW: 52,
    footprintH: 52,
    payload: { kind: 'collision_box', w: 52, h: 52, label: 'Barreira' },
  },
];

const BUILTIN_PICKUP_ASSETS: AssetCatalogItem[] = [
  {
    id: 'pk_health',
    name: 'Kit Médico',
    subtitle: '+45 Saúde · Respawn',
    category: 'pickups',
    footprintW: 26,
    footprintH: 26,
    payload: { kind: 'pickup', pickupKind: 'health', amount: 45, label: 'Kit Médico' },
  },
  {
    id: 'pk_armor',
    name: 'Colete Balístico',
    subtitle: '+50 Colete · Respawn',
    category: 'pickups',
    footprintW: 26,
    footprintH: 26,
    payload: { kind: 'pickup', pickupKind: 'armor', amount: 50, label: 'Colete Balístico' },
  },
  {
    id: 'pk_cash',
    name: 'Maleta Dinheiro',
    subtitle: '+$250 · Respawn',
    category: 'pickups',
    footprintW: 26,
    footprintH: 26,
    payload: { kind: 'pickup', pickupKind: 'cash', amount: 250, label: 'Maleta Dinheiro' },
  },
  {
    id: 'pk_smg',
    name: 'Submetralhadora SMG',
    subtitle: '60 munições',
    category: 'pickups',
    footprintW: 26,
    footprintH: 26,
    payload: {
      kind: 'pickup',
      pickupKind: 'weapon',
      weaponId: 'smg',
      amount: 60,
      label: 'Pickup SMG',
    },
  },
  {
    id: 'pk_shotgun',
    name: 'Escopeta 12',
    subtitle: '24 cartuchos',
    category: 'pickups',
    footprintW: 26,
    footprintH: 26,
    payload: {
      kind: 'pickup',
      pickupKind: 'weapon',
      weaponId: 'shotgun',
      amount: 24,
      label: 'Pickup Escopeta',
    },
  },
  {
    id: 'mk_player_start',
    name: 'Spawn do Jogador',
    subtitle: 'Ponto inicial da partida',
    category: 'pickups',
    footprintW: 28,
    footprintH: 28,
    payload: { kind: 'marker', markerKind: 'player_start', label: 'Spawn Jogador' },
  },
  {
    id: 'mk_hospital',
    name: 'Ponto Hospital',
    subtitle: 'Respawn pós-Wasted',
    category: 'pickups',
    footprintW: 28,
    footprintH: 28,
    payload: { kind: 'marker', markerKind: 'hospital', label: 'Ponto Hospital' },
  },
  {
    id: 'mk_police_station',
    name: 'Ponto Delegacia',
    subtitle: 'Base policial no mapa',
    category: 'pickups',
    footprintW: 28,
    footprintH: 28,
    payload: { kind: 'marker', markerKind: 'police_station', label: 'Ponto Delegacia' },
  },
  {
    id: 'mk_fire_station',
    name: 'Ponto Bombeiros',
    subtitle: 'Base 193 no mapa',
    category: 'pickups',
    footprintW: 28,
    footprintH: 28,
    payload: { kind: 'marker', markerKind: 'fire_station', label: 'Ponto Bombeiros' },
  },
];

export const BUILTIN_ASSET_CATALOG: AssetCatalogItem[] = [
  ...BUILTIN_BUILDING_ASSETS,
  ...BUILTIN_VEHICLE_ASSETS,
  ...BUILTIN_NPC_ASSETS,
  ...BUILTIN_PROP_ASSETS,
  ...BUILTIN_PICKUP_ASSETS,
];

export function customDefToCatalogItem(def: CustomAssetDef): AssetCatalogItem {
  return {
    id: `custom_${def.id}`,
    name: def.name,
    subtitle: `${def.width}×${def.height}px · ${def.solid ? 'Sólido' : 'Livre'}`,
    category: def.category,
    isCustom: true,
    footprintW: def.width,
    footprintH: def.height,
    payload: { kind: 'custom', asset: def },
  };
}

export function getFullAssetCatalog(mapCustomAssets?: CustomAssetDef[]): AssetCatalogItem[] {
  const stored = assetLibraryStorage.listCustomAssets();
  const merged = new Map<string, CustomAssetDef>();
  for (const a of stored) merged.set(a.id, a);
  for (const a of mapCustomAssets ?? []) {
    if (!merged.has(a.id)) merged.set(a.id, a);
  }
  const customItems = Array.from(merged.values()).map(customDefToCatalogItem);
  return [...customItems, ...BUILTIN_ASSET_CATALOG];
}

export function findAssetItemById(
  assetId: string,
  mapCustomAssets?: CustomAssetDef[]
): AssetCatalogItem | undefined {
  return getFullAssetCatalog(mapCustomAssets).find(
    (item) =>
      item.id === assetId ||
      (item.payload.kind === 'custom' && item.payload.asset.id === assetId)
  );
}

class AssetLibraryStorageService {
  private readRaw(): CustomAssetDef[] {
    try {
      const raw = localStorage.getItem(CUSTOM_ASSETS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as CustomAssetDef[]) : [];
    } catch {
      return [];
    }
  }

  private writeRaw(items: CustomAssetDef[]): void {
    localStorage.setItem(CUSTOM_ASSETS_KEY, JSON.stringify(items));
  }

  listCustomAssets(): CustomAssetDef[] {
    return this.readRaw().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  saveCustomAsset(def: CustomAssetDef): CustomAssetDef[] {
    const items = this.readRaw().filter((x) => x.id !== def.id);
    items.unshift(def);
    this.writeRaw(items);
    return items;
  }

  updateCustomAsset(
    id: string,
    patch: Partial<Pick<CustomAssetDef, 'name' | 'category' | 'width' | 'height' | 'solid'>>
  ): CustomAssetDef[] {
    const items = this.readRaw().map((item) => (item.id === id ? { ...item, ...patch } : item));
    this.writeRaw(items);
    return items;
  }

  deleteCustomAsset(id: string): CustomAssetDef[] {
    const items = this.readRaw().filter((item) => item.id !== id);
    this.writeRaw(items);
    return items;
  }

  exportPackJson(): string {
    return JSON.stringify(
      {
        formatVersion: 1,
        type: 'gra_asset_pack',
        exportedAt: new Date().toISOString(),
        assets: this.readRaw(),
      },
      null,
      2
    );
  }

  importPackJson(jsonText: string): { added: number; error?: string } {
    try {
      const parsed = JSON.parse(jsonText) as { assets?: unknown } | CustomAssetDef[];
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray(parsed.assets)
          ? (parsed.assets as CustomAssetDef[])
          : null;
      if (!list) {
        return { added: 0, error: 'JSON inválido: array "assets" não encontrado.' };
      }
      const existing = this.readRaw();
      const map = new Map(existing.map((a) => [a.id, a]));
      let added = 0;
      for (const item of list) {
        if (
          !item ||
          typeof item !== 'object' ||
          typeof item.dataUrl !== 'string' ||
          typeof item.name !== 'string'
        ) {
          continue;
        }
        const safeId =
          typeof item.id === 'string' && item.id.trim()
            ? item.id
            : `ast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        map.set(safeId, {
          id: safeId,
          name: item.name.trim() || 'Sprite Importado',
          category: item.category ?? 'props',
          dataUrl: item.dataUrl,
          width: Math.max(12, Math.min(512, Math.round(Number(item.width) || 64))),
          height: Math.max(12, Math.min(512, Math.round(Number(item.height) || 64))),
          solid: Boolean(item.solid),
          createdAt: item.createdAt ?? new Date().toISOString(),
        });
        added++;
      }
      this.writeRaw(Array.from(map.values()));
      return { added };
    } catch (err) {
      return {
        added: 0,
        error: err instanceof Error ? err.message : 'Falha ao importar pacote de assets.',
      };
    }
  }
}

export const assetLibraryStorage = new AssetLibraryStorageService();

export function importImageFileAsAsset(
  file: File,
  options: {
    name?: string;
    category: CustomAssetCategory;
    solid: boolean;
    width?: number;
    height?: number;
  }
): Promise<CustomAssetDef> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Falha ao ler arquivo ${file.name}.`));
    reader.onload = () => {
      const rawUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawUrl) {
        reject(new Error('Arquivo de imagem vazio.'));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error(`Imagem inválida: ${file.name}`));
      img.onload = () => {
        const natW = img.naturalWidth || 64;
        const natH = img.naturalHeight || 64;
        const maxDim = 256;
        const ratio = Math.min(1, maxDim / Math.max(natW, natH));
        const outW = Math.max(8, Math.round(natW * ratio));
        const outH = Math.max(8, Math.round(natH * ratio));

        let finalDataUrl = rawUrl;
        if (ratio < 1 || file.type === 'image/svg+xml') {
          const canvas = document.createElement('canvas');
          canvas.width = outW;
          canvas.height = outH;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, outW, outH);
            finalDataUrl = canvas.toDataURL('image/png');
          }
        }

        const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
        const def: CustomAssetDef = {
          id: `ast_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          name: (options.name?.trim() || baseName || 'Sprite Custom').slice(0, 40),
          category: options.category,
          dataUrl: finalDataUrl,
          width: Math.max(12, Math.min(512, Math.round(options.width ?? outW))),
          height: Math.max(12, Math.min(512, Math.round(options.height ?? outH))),
          solid: options.solid,
          createdAt: new Date().toISOString(),
        };
        resolve(def);
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}
