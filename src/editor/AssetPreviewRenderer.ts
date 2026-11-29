import { VEHICLE_CATALOG, type VehicleSpec } from '../systems/vehicles/VehicleCatalog';
import type { NpcSpawnKind } from '../world/districts/DistrictTypes';
import type { AssetCatalogItem } from './AssetCatalog';

const previewCache = new Map<string, string>();

function toHex(num: number): string {
  return `#${(num >>> 0).toString(16).padStart(6, '0')}`;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawVehiclePreview(ctx: CanvasRenderingContext2D, spec: VehicleSpec): void {
  const scale = Math.min(48 / spec.length, 34 / spec.width);
  const len = spec.length * scale;
  const wid = spec.width * scale;
  const x = (64 - len) * 0.5;
  const y = (64 - wid) * 0.5;

  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  roundRect(ctx, x + 2, y + 3, len, wid, 4);
  ctx.fill();

  if (spec.category === 'motocicleta') {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x + 1, y + wid * 0.3, 6, wid * 0.4);
    ctx.fillRect(x + len - 7, y + wid * 0.3, 6, wid * 0.4);
    ctx.fillStyle = spec.primaryColor;
    roundRect(ctx, x + 3, y + 1, len - 6, wid - 2, 3);
    ctx.fill();
    return;
  }

  ctx.fillStyle = '#0f172a';
  const tireLen = Math.max(4, len * 0.16);
  ctx.fillRect(x + len * 0.14, y - 1.5, tireLen, 2.5);
  ctx.fillRect(x + len * 0.67, y - 1.5, tireLen, 2.5);
  ctx.fillRect(x + len * 0.14, y + wid - 1, tireLen, 2.5);
  ctx.fillRect(x + len * 0.67, y + wid - 1, tireLen, 2.5);

  ctx.fillStyle = spec.primaryColor;
  roundRect(ctx, x, y, len, wid, 3.5);
  ctx.fill();

  if (spec.id === 'viatura_brigada_militar' || spec.id === 'viatura_trailblazer') {
    ctx.fillStyle = '#1e3a8a';
    ctx.fillRect(x + len * 0.25, y + 1, len * 0.45, wid - 2);
  }
  if (spec.hasTruckBed) {
    ctx.fillStyle = '#18181b';
    ctx.fillRect(x + 2, y + 3, len * 0.35, wid - 6);
  }

  ctx.fillStyle = '#0f172a';
  roundRect(ctx, x + len * 0.24, y + 2.5, len * 0.44, wid - 5, 2);
  ctx.fill();

  ctx.fillStyle = spec.isEmergency ? '#f8fafc' : spec.primaryColor;
  roundRect(ctx, x + len * 0.31, y + 3.8, len * 0.27, wid - 7.6, 1.5);
  ctx.fill();

  if (spec.hasLightbar) {
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(x + len * 0.5, y + 4, 3, (wid - 8) / 2);
    ctx.fillStyle = '#3b82f6';
    ctx.fillRect(x + len * 0.5, y + wid * 0.5, 3, (wid - 8) / 2);
  }

  ctx.fillStyle = '#fef08a';
  ctx.fillRect(x + len - 2, y + 2.5, 2, 4);
  ctx.fillRect(x + len - 2, y + wid - 6.5, 2, 4);
}

const NPC_PALETTE: Record<NpcSpawnKind, { shirt: string; pants: string; skin: string; police?: boolean }> = {
  ped_0: { shirt: '#38bdf8', pants: '#334155', skin: '#f1c27d' },
  ped_1: { shirt: '#ec4899', pants: '#1f2937', skin: '#e0ac69' },
  ped_2: { shirt: '#10b981', pants: '#27272a', skin: '#8d5524' },
  ped_3: { shirt: '#e2e8f0', pants: '#475569', skin: '#ffdbac' },
  police: { shirt: '#1d4ed8', pants: '#0f172a', skin: '#f1c27d', police: true },
  gang: { shirt: '#b91c1c', pants: '#18181b', skin: '#e0ac69' },
};

function drawNpcPreview(ctx: CanvasRenderingContext2D, kind: NpcSpawnKind): void {
  const pal = NPC_PALETTE[kind];
  ctx.save();
  ctx.translate(32, 32);
  ctx.scale(1.85, 1.85);
  ctx.translate(-12, -12);

  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(12, 13, 7, 7, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = pal.pants;
  ctx.fillRect(10, 6, 6, 4);
  ctx.fillRect(10, 14, 6, 4);

  ctx.fillStyle = pal.shirt;
  roundRect(ctx, 8, 5, 9, 14, 4);
  ctx.fill();

  ctx.fillStyle = pal.skin;
  ctx.fillRect(13, 4, 4, 3);
  ctx.fillRect(13, 17, 4, 3);

  ctx.fillStyle = pal.skin;
  ctx.beginPath();
  ctx.arc(13, 12, 4.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = pal.police ? '#1e3a8a' : '#1c1917';
  ctx.beginPath();
  ctx.arc(11.5, 12, 4.2, Math.PI * 0.45, Math.PI * 1.55);
  ctx.fill();
  if (pal.police) {
    ctx.fillStyle = '#facc15';
    ctx.fillRect(15, 11, 2, 2);
  }
  ctx.restore();
}

export function getAssetPreviewDataUrl(item: AssetCatalogItem): string {
  if (item.payload.kind === 'custom') {
    return item.payload.asset.dataUrl;
  }

  const cached = previewCache.get(item.id);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.clearRect(0, 0, 64, 64);

  const p = item.payload;
  if (p.kind === 'vehicle') {
    const spec = VEHICLE_CATALOG[p.specId] ?? VEHICLE_CATALOG.vw_gol;
    drawVehiclePreview(ctx, spec);
  } else if (p.kind === 'npc') {
    drawNpcPreview(ctx, p.npcKind);
  } else if (p.kind === 'building') {
    const maxTiles = Math.max(p.wTiles, p.hTiles, 1);
    const w = Math.max(20, (p.wTiles / maxTiles) * 44);
    const h = Math.max(20, (p.hTiles / maxTiles) * 44);
    const x = (64 - w) * 0.5;
    const y = (64 - h) * 0.5;

    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(x + 3, y + 3, w, h);

    ctx.fillStyle = toHex(p.roofColor);
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = toHex(p.accentColor);
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);

    if (p.zoneKind === 'house') {
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.beginPath();
      ctx.moveTo(x + 3, y + h * 0.5);
      ctx.lineTo(x + w - 3, y + h * 0.5);
      ctx.stroke();
    } else if (p.zoneKind === 'park') {
      ctx.fillStyle = '#22c55e';
      ctx.beginPath();
      ctx.arc(x + 11, y + 11, 5, 0, Math.PI * 2);
      ctx.arc(x + w - 11, y + h - 11, 5, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.zoneKind === 'parking') {
      ctx.strokeStyle = '#eab308';
      ctx.lineWidth = 1.5;
      for (let sx = x + 9; sx < x + w - 6; sx += 10) {
        ctx.beginPath();
        ctx.moveTo(sx, y + 6);
        ctx.lineTo(sx, y + 18);
        ctx.stroke();
      }
    } else if (p.label) {
      ctx.fillStyle = 'rgba(248,250,252,0.9)';
      ctx.font = 'bold 8px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.label.slice(0, 7), 32, 32);
    }
  } else if (p.kind === 'prop') {
    if (p.propKind === 'tree') {
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.arc(35, 35, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#15803d';
      ctx.beginPath();
      ctx.arc(32, 32, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#22c55e';
      ctx.beginPath();
      ctx.arc(28, 28, 9, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.propKind === 'streetlight') {
      ctx.fillStyle = 'rgba(253, 224, 71, 0.35)';
      ctx.beginPath();
      ctx.arc(32, 32, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(32, 32, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else if (p.propKind === 'hydrant') {
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(32, 32, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else if (p.propKind === 'bench') {
      ctx.fillStyle = '#92400e';
      ctx.fillRect(14, 24, 36, 16);
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 2;
      ctx.strokeRect(14, 24, 36, 16);
    } else if (p.propKind === 'crate') {
      ctx.fillStyle = '#b45309';
      ctx.fillRect(16, 16, 32, 32);
      ctx.strokeStyle = '#78350f';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(16, 16, 32, 32);
      ctx.beginPath();
      ctx.moveTo(16, 16);
      ctx.lineTo(48, 48);
      ctx.stroke();
    } else if (p.propKind === 'barrier') {
      ctx.fillStyle = '#f97316';
      ctx.fillRect(10, 24, 44, 16);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(20, 24, 8, 16);
      ctx.fillRect(36, 24, 8, 16);
    }
  } else if (p.kind === 'gas_pump') {
    ctx.fillStyle = '#ef4444';
    roundRect(ctx, 16, 16, 32, 32, 5);
    ctx.fill();
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(22, 20, 20, 12);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(24, 22, 16, 8);
  } else if (p.kind === 'collision_box') {
    ctx.fillStyle = 'rgba(239, 68, 68, 0.25)';
    ctx.fillRect(12, 12, 40, 40);
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 2;
    ctx.strokeRect(12, 12, 40, 40);
    ctx.beginPath();
    ctx.moveTo(12, 12);
    ctx.lineTo(52, 52);
    ctx.moveTo(52, 12);
    ctx.lineTo(12, 52);
    ctx.stroke();
  } else if (p.kind === 'pickup') {
    const bg =
      p.pickupKind === 'health'
        ? '#dc2626'
        : p.pickupKind === 'armor'
          ? '#2563eb'
          : p.pickupKind === 'cash'
            ? '#16a34a'
            : '#d97706';
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(32, 32, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    if (p.pickupKind === 'health') {
      ctx.fillRect(29, 23, 6, 18);
      ctx.fillRect(23, 29, 18, 6);
    } else if (p.pickupKind === 'armor') {
      ctx.fillRect(23, 23, 18, 14);
      ctx.fillStyle = '#93c5fd';
      ctx.fillRect(26, 26, 12, 8);
    } else if (p.pickupKind === 'cash') {
      ctx.font = 'bold 20px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('$', 32, 33);
    } else {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(21, 26, 22, 7);
      ctx.fillRect(23, 33, 6, 7);
    }
  } else if (p.kind === 'marker') {
    const color =
      p.markerKind === 'player_start'
        ? '#f59e0b'
        : p.markerKind === 'hospital'
          ? '#ef4444'
          : p.markerKind === 'fire_station'
            ? '#f97316'
            : '#3b82f6';
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(32, 32, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      p.markerKind === 'player_start'
        ? 'P'
        : p.markerKind === 'hospital'
          ? 'H'
          : p.markerKind === 'fire_station'
            ? 'BM'
            : 'DP',
      32,
      33
    );
  }

  const url = canvas.toDataURL('image/png');
  previewCache.set(item.id, url);
  return url;
}
