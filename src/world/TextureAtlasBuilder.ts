import Phaser from 'phaser';
import { VEHICLE_CATALOG, type VehicleSpec } from '../systems/vehicles/VehicleCatalog';
import type { CustomAssetDef } from '../world/districts/DistrictTypes';

export function customAssetTextureKey(assetId: string): string {
  return `custom_asset_${assetId}`;
}

export function registerCustomMapTextures(
  scene: Phaser.Scene,
  customAssets?: CustomAssetDef[]
): void {
  if (!customAssets || customAssets.length === 0) return;
  for (const asset of customAssets) {
    const key = customAssetTextureKey(asset.id);
    if (scene.textures.exists(key)) continue;
    const w = Math.max(12, Math.round(asset.width || 48));
    const h = Math.max(12, Math.round(asset.height || 48));
    const tex = scene.textures.createCanvas(key, w, h);
    if (!tex) continue;
    const ctx = tex.getContext();
    // Draw crisp temporary silhouette until Image finishes async decode
    ctx.fillStyle = 'rgba(245, 158, 11, 0.25)';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);
    tex.refresh();

    const img = new Image();
    img.onload = () => {
      if (!scene.textures || !scene.textures.exists(key)) return;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      tex.refresh();
    };
    img.src = asset.dataUrl;
  }
}

/**
 * Generates crisp procedural CanvasTextures for vehicles, animated characters,
 * pickups, projectiles, and particles so the game runs with zero missing assets.
 */
export function buildGameTextures(scene: Phaser.Scene): void {
  // 1. All 12 Vehicle Sprites (pointing RIGHT = 0 radians in Phaser)
  Object.values(VEHICLE_CATALOG).forEach((spec) => {
    createVehicleTexture(scene, spec);
  });

  // 2. Character walk sprites (4 frames each for Player, Civilian variants, Police)
  createCharacterFrames(scene, 'player', '#f59e0b', '#1e293b', '#fcd34d');
  createCharacterFrames(scene, 'ped_0', '#38bdf8', '#334155', '#f1c27d');
  createCharacterFrames(scene, 'ped_1', '#ec4899', '#1f2937', '#e0ac69');
  createCharacterFrames(scene, 'ped_2', '#10b981', '#27272a', '#8d5524');
  createCharacterFrames(scene, 'ped_3', '#e2e8f0', '#475569', '#ffdbac');
  createCharacterFrames(scene, 'police', '#1d4ed8', '#0f172a', '#f1c27d', true);
  createCharacterFrames(scene, 'gang', '#b91c1c', '#18181b', '#e0ac69');

  // 3. Pickups & Props
  createPickupTextures(scene);

  // 4. Bullets & Particle puffs
  createFxTextures(scene);
}

function createVehicleTexture(scene: Phaser.Scene, spec: VehicleSpec): void {
  const key = `veh_${spec.id}`;
  if (scene.textures.exists(key)) return;

  const pad = 8;
  const w = spec.length + pad * 2;
  const h = spec.width + pad * 2;
  const tex = scene.textures.createCanvas(key, w, h);
  if (!tex) return;
  const ctx = tex.getContext();

  const x = pad;
  const y = pad;
  const len = spec.length;
  const wid = spec.width;

  // Soft drop shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
  roundRect(ctx, x + 2, y + 3, len, wid, 5);
  ctx.fill();

  if (spec.category === 'motocicleta') {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x + 2, y + wid * 0.3, 7, wid * 0.4);
    ctx.fillRect(x + len - 9, y + wid * 0.3, 7, wid * 0.4);
    ctx.fillStyle = spec.primaryColor;
    roundRect(ctx, x + 4, y + 2, len - 8, wid - 4, 3);
    ctx.fill();
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x + 6, y + 3.5, 9, wid - 7);
    ctx.fillStyle = '#fef9c3';
    ctx.fillRect(x + len - 4, y + wid * 0.35, 2.5, wid * 0.3);
    tex.refresh();
    return;
  }

  // Tires
  ctx.fillStyle = '#0f172a';
  const tireLen = Math.max(8, Math.min(14, len * 0.16));
  ctx.fillRect(x + len * 0.14, y - 1.5, tireLen, 3);
  ctx.fillRect(x + len * 0.68, y - 1.5, tireLen, 3);
  ctx.fillRect(x + len * 0.14, y + wid - 1.5, tireLen, 3);
  ctx.fillRect(x + len * 0.68, y + wid - 1.5, tireLen, 3);

  // Main chassis body
  ctx.fillStyle = spec.primaryColor;
  const cornerR =
    spec.category.startsWith('caminhao') || spec.category.startsWith('onibus') || spec.category === 'van'
      ? 3
      : 6;
  roundRect(ctx, x, y, len, wid, cornerR);
  ctx.fill();

  if (spec.isArticulated) {
    // Semi-trailer box + tractor separation
    ctx.fillStyle = '#f1f5f9';
    roundRect(ctx, x + 1, y + 1, len * 0.65, wid - 2, 2);
    ctx.fill();
    ctx.fillStyle = spec.primaryColor;
    ctx.fillRect(x + 2, y + wid * 0.36, len * 0.63, wid * 0.28);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x + len * 0.87, y + 3, len * 0.08, wid - 6);
  } else if (spec.id === 'mb_atego_bau') {
    ctx.fillStyle = '#f8fafc';
    roundRect(ctx, x + 2, y + 2, len * 0.66, wid - 4, 2);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x + len * 0.8, y + 3, len * 0.11, wid - 6);
  } else if (spec.id === 'mb_atego_cacamba') {
    ctx.fillStyle = '#475569';
    roundRect(ctx, x + 2, y + 2, len * 0.65, wid - 4, 2);
    ctx.fill();
    ctx.fillStyle = '#78716c';
    ctx.fillRect(x + 5, y + 5, len * 0.56, wid - 10);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x + len * 0.8, y + 3, len * 0.11, wid - 6);
  } else if (spec.id === 'vw_constellation_tanque') {
    ctx.fillStyle = '#cbd5e1';
    roundRect(ctx, x + 2, y + 3, len * 0.64, wid - 6, 8);
    ctx.fill();
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(x + len * 0.28, y + 3, 5, wid - 6);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x + len * 0.8, y + 3, len * 0.11, wid - 6);
  } else if (spec.id === 'caminhao_bombeiros') {
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(x + 6, y + 4, len * 0.58, 5);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(x + 2, y + wid * 0.42, len - 4, 3);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x + len * 0.78, y + 3, len * 0.12, wid - 6);
  } else if (spec.category === 'onibus_urbano' || spec.category === 'onibus_rodoviario') {
    ctx.fillStyle = spec.secondaryColor;
    ctx.fillRect(x + 4, y + 2, len - 10, 3);
    ctx.fillRect(x + 4, y + wid - 5, len - 10, 3);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(x + len * 0.2, y + 7, 14, wid - 14);
    ctx.fillRect(x + len * 0.54, y + 7, 14, wid - 14);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x + len - 7, y + 3, 5, wid - 6);
  } else {
    if (spec.id === 'viatura_brigada_militar' || spec.id === 'viatura_trailblazer') {
      ctx.fillStyle = '#1e3a8a';
      ctx.fillRect(x + len * 0.22, y + 1, len * 0.48, wid - 2);
      ctx.fillStyle = '#eab308';
      ctx.fillRect(x + len * 0.22, y + wid * 0.42, len * 0.48, 3);
    }
    if (spec.hasTruckBed) {
      ctx.fillStyle = '#18181b';
      ctx.fillRect(x + 3, y + 4, len * 0.36, wid - 8);
    }
    if (spec.id === 'ambulancia_samu') {
      ctx.fillStyle = '#dc2626';
      const cx = x + len * 0.34;
      const cy = y + wid * 0.5;
      ctx.fillRect(cx - 5, cy - 1.8, 10, 3.6);
      ctx.fillRect(cx - 1.8, cy - 5, 3.6, 10);
    }

    const cabX = spec.hasTruckBed ? x + len * 0.42 : x + len * 0.2;
    const cabLen = spec.hasTruckBed ? len * 0.34 : len * 0.48;
    ctx.fillStyle = '#0f172a';
    roundRect(ctx, cabX, y + 3, cabLen, wid - 6, 3);
    ctx.fill();

    ctx.fillStyle = spec.isEmergency ? '#f8fafc' : spec.primaryColor;
    const roofInset = spec.category === 'van' || spec.id === 'ambulancia_samu' ? 4 : 6;
    roundRect(ctx, cabX + roofInset, y + 4.5, Math.max(8, cabLen - roofInset * 2.2), wid - 9, 2);
    ctx.fill();
  }

  if (spec.hasLightbar) {
    const lx = spec.id === 'caminhao_bombeiros' ? x + len * 0.72 : x + len * 0.52;
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(lx, y + 5, 4, (wid - 10) / 2);
    ctx.fillStyle = spec.id === 'caminhao_bombeiros' ? '#f8fafc' : '#3b82f6';
    ctx.fillRect(lx, y + wid / 2, 4, (wid - 10) / 2);
  }

  ctx.fillStyle = '#fef9c3';
  ctx.fillRect(x + len - 2.5, y + 3, 2.5, 5);
  ctx.fillRect(x + len - 2.5, y + wid - 8, 2.5, 5);

  ctx.fillStyle = '#ef4444';
  ctx.fillRect(x, y + 3, 2, 5);
  ctx.fillRect(x, y + wid - 8, 2, 5);

  ctx.strokeStyle = 'rgba(15, 23, 42, 0.7)';
  ctx.lineWidth = 1.2;
  roundRect(ctx, x, y, len, wid, cornerR);
  ctx.stroke();

  tex.refresh();
}

function createCharacterFrames(
  scene: Phaser.Scene,
  prefix: string,
  shirtColor: string,
  pantsColor: string,
  skinColor: string,
  isPolice = false
): void {
  // 4 frames: 0=idle, 1=left step, 2=idle, 3=right step
  const offsets = [0, 3, 0, -3];
  for (let f = 0; f < 4; f++) {
    const key = `char_${prefix}_${f}`;
    if (scene.textures.exists(key)) continue;
    const tex = scene.textures.createCanvas(key, 24, 24);
    if (!tex) continue;
    const ctx = tex.getContext();

    // Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(12, 13, 7, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    // Feet (top-down stride facing RIGHT)
    const step = offsets[f];
    ctx.fillStyle = pantsColor;
    ctx.fillRect(10 + step, 6, 6, 4);
    ctx.fillRect(10 - step, 14, 6, 4);

    // Shoulders / Torso
    ctx.fillStyle = shirtColor;
    roundRect(ctx, 8, 5, 9, 14, 4);
    ctx.fill();

    // Arms
    ctx.fillStyle = skinColor;
    ctx.fillRect(13 + step * 0.4, 4, 4, 3);
    ctx.fillRect(13 - step * 0.4, 17, 4, 3);

    // Head
    ctx.fillStyle = skinColor;
    ctx.beginPath();
    ctx.arc(13, 12, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Hair or Police Cap
    ctx.fillStyle = isPolice ? '#1e3a8a' : '#1c1917';
    ctx.beginPath();
    ctx.arc(11.5, 12, 4.2, Math.PI * 0.45, Math.PI * 1.55);
    ctx.fill();
    if (isPolice) {
      ctx.fillStyle = '#facc15';
      ctx.fillRect(15, 11, 2, 2);
    }

    tex.refresh();
  }
}

function createPickupTextures(scene: Phaser.Scene): void {
  const makeIcon = (key: string, bg: string, draw: (ctx: CanvasRenderingContext2D) => void) => {
    if (scene.textures.exists(key)) return;
    const tex = scene.textures.createCanvas(key, 26, 26);
    if (!tex) return;
    const ctx = tex.getContext();
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.arc(13, 14, 10, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(13, 12, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    draw(ctx);
    tex.refresh();
  };

  makeIcon('pickup_health', '#dc2626', (ctx) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(11, 7, 4, 10);
    ctx.fillRect(8, 10, 10, 4);
  });

  makeIcon('pickup_armor', '#2563eb', (ctx) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(8, 7, 10, 8);
    ctx.fillStyle = '#93c5fd';
    ctx.fillRect(10, 9, 6, 4);
  });

  makeIcon('pickup_cash', '#16a34a', (ctx) => {
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('$', 13, 12.5);
  });

  makeIcon('pickup_weapon', '#d97706', (ctx) => {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(7, 9, 12, 4);
    ctx.fillRect(8, 13, 4, 4);
  });

  // Gas Pump sprite
  if (!scene.textures.exists('prop_gas_pump')) {
    const tex = scene.textures.createCanvas('prop_gas_pump', 24, 24);
    if (tex) {
      const ctx = tex.getContext();
      ctx.fillStyle = '#ef4444';
      roundRect(ctx, 4, 4, 16, 16, 3);
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(7, 6, 10, 6);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(8, 7, 8, 4);
      tex.refresh();
    }
  }
}

function createFxTextures(scene: Phaser.Scene): void {
  if (!scene.textures.exists('fx_bullet')) {
    const tex = scene.textures.createCanvas('fx_bullet', 12, 4);
    if (tex) {
      const ctx = tex.getContext();
      ctx.fillStyle = '#fde047';
      ctx.fillRect(0, 0, 12, 4);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(6, 1, 6, 2);
      tex.refresh();
    }
  }

  if (!scene.textures.exists('fx_smoke')) {
    const tex = scene.textures.createCanvas('fx_smoke', 16, 16);
    if (tex) {
      const ctx = tex.getContext();
      const grad = ctx.createRadialGradient(8, 8, 1, 8, 8, 8);
      grad.addColorStop(0, 'rgba(203, 213, 225, 0.8)');
      grad.addColorStop(1, 'rgba(100, 116, 139, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 16, 16);
      tex.refresh();
    }
  }

  if (!scene.textures.exists('fx_spark')) {
    const tex = scene.textures.createCanvas('fx_spark', 8, 8);
    if (tex) {
      const ctx = tex.getContext();
      ctx.fillStyle = '#fb923c';
      ctx.beginPath();
      ctx.arc(4, 4, 3.5, 0, Math.PI * 2);
      ctx.fill();
      tex.refresh();
    }
  }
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
