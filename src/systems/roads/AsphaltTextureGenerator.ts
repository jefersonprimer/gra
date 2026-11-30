import {
  createSeededRng,
  type RoadGenerationConfig,
  type RoadSurfaceStyle,
} from './RoadConfig';

function makeOffscreenCanvas(width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function clampByte(n: number): number {
  return n < 0 ? 0 : n > 255 ? 255 : Math.round(n);
}

/**
 * Generates seamless tileable procedural asphalt & road surface textures with zero external assets.
 * Upgraded to 512px with fine multi-scale stone aggregate, mineral variation, and natural weathering.
 */
export function generateAsphaltTextureCanvas(
  surface: RoadSurfaceStyle,
  config: RoadGenerationConfig
): HTMLCanvasElement | null {
  const size = 512;
  const canvas = makeOffscreenCanvas(size, size);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const surfaceSeedOffset: Record<RoadSurfaceStyle, number> = {
    asphalt: 101,
    aged_asphalt: 203,
    concrete: 307,
    paving_stones: 409,
    unpaved: 521,
    dirt: 631,
  };
  const rng = createSeededRng(config.seed + surfaceSeedOffset[surface]);

  const baseRgb: Record<RoadSurfaceStyle, [number, number, number]> = {
    asphalt: [42, 45, 50],
    aged_asphalt: [49, 52, 57],
    concrete: [118, 121, 126],
    paving_stones: [88, 90, 96],
    unpaved: [114, 86, 62],
    dirt: [118, 82, 54],
  };
  const [br, bg, bb] = baseRgb[surface];

  const img = ctx.createImageData(size, size);
  const data = img.data;
  const grainAmp =
    surface === 'concrete'
      ? 11 + config.asphaltGrain * 12
      : surface === 'unpaved' || surface === 'dirt'
        ? 18 + config.asphaltGrain * 20
        : 14 + config.asphaltGrain * 22;

  const p1 = rng() * Math.PI * 2;
  const p2 = rng() * Math.PI * 2;
  const p3 = rng() * Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const ny = (y / size) * Math.PI * 2;
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * Math.PI * 2;
      const idx = (y * size + x) * 4;

      const lowFreq =
        Math.sin(nx * 2 + p1) * Math.cos(ny * 2 + p2) * 5.2 +
        Math.sin(nx * 5 - ny * 4 + p3) * 3.1;

      const micro = (rng() - 0.5) * grainAmp;
      const stoneSpike =
        rng() < 0.065 * (0.4 + config.asphaltGrain) ? (rng() > 0.42 ? 18 : -15) : 0;
      const warmShift =
        surface === 'unpaved' || surface === 'dirt'
          ? (rng() - 0.5) * 10
          : (rng() - 0.5) * 3;

      const delta = lowFreq * (0.55 + config.wearIntensity * 0.7) + micro + stoneSpike;
      data[idx] = clampByte(br + delta + warmShift);
      data[idx + 1] = clampByte(bg + delta + warmShift * 0.45);
      data[idx + 2] = clampByte(bb + delta - warmShift * 0.4);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  if (surface === 'paving_stones') {
    const brickW = 16;
    const brickH = 10;
    let rowIdx = 0;
    for (let y = 0; y < size; y += brickH) {
      const shift = (rowIdx % 2) * (brickW * 0.5);
      for (let x = -brickW; x < size + brickW; x += brickW) {
        const shade = Math.round((rng() - 0.5) * 20);
        ctx.fillStyle = `rgb(${clampByte(96 + shade)}, ${clampByte(98 + shade)}, ${clampByte(103 + shade)})`;
        ctx.fillRect(x + shift + 1, y + 1, brickW - 2, brickH - 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
        ctx.fillRect(x + shift + 1, y + 1, brickW - 2, 1.5);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
        ctx.fillRect(x + shift + 1, y + brickH - 2, brickW - 2, 1);
      }
      rowIdx++;
    }
  }

  if (surface === 'concrete') {
    const step = 64;
    ctx.strokeStyle = 'rgba(28, 32, 38, 0.44)';
    ctx.lineWidth = 1.5;
    for (let p = 0; p < size; p += step) {
      ctx.beginPath();
      ctx.moveTo(p + 0.5, 0);
      ctx.lineTo(p + 0.5, size);
      ctx.moveTo(0, p + 0.5);
      ctx.lineTo(size, p + 0.5);
      ctx.stroke();
    }
  }

  const pebbleCount = Math.round(
    (surface === 'unpaved' || surface === 'dirt' ? 440 : 340) * (0.35 + config.asphaltGrain)
  );
  for (let i = 0; i < pebbleCount; i++) {
    const px = rng() * size;
    const py = rng() * size;
    const r = 0.6 + rng() * (surface === 'unpaved' ? 2.1 : 1.25);
    const light = rng() > 0.42;
    ctx.fillStyle =
      surface === 'unpaved' || surface === 'dirt'
        ? light
          ? 'rgba(175, 146, 114, 0.34)'
          : 'rgba(62, 44, 28, 0.38)'
        : light
          ? 'rgba(176, 184, 196, 0.16)'
          : 'rgba(14, 16, 20, 0.26)';

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const cx = px + ox;
        const cy = py + oy;
        if (cx < -4 || cx > size + 4 || cy < -4 || cy > size + 4) continue;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const stainCount = Math.round(28 * (0.25 + config.stainDensity));
  for (let i = 0; i < stainCount; i++) {
    const sx = rng() * size;
    const sy = rng() * size;
    const sr = 16 + rng() * 34;
    const dark = rng() > 0.32;
    const alpha = (dark ? 0.11 : 0.065) * (0.45 + config.wearIntensity);

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const cx = sx + ox;
        const cy = sy + oy;
        if (cx + sr < 0 || cx - sr > size || cy + sr < 0 || cy - sr > size) continue;
        const grad = ctx.createRadialGradient(cx, cy, 1, cx, cy, sr);
        grad.addColorStop(
          0,
          dark ? `rgba(12, 13, 16, ${alpha.toFixed(3)})` : `rgba(130, 134, 142, ${alpha.toFixed(3)})`
        );
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, sr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  if ((surface === 'asphalt' || surface === 'aged_asphalt') && config.crackIntensity > 0.08) {
    const microCracks = Math.round((surface === 'aged_asphalt' ? 14 : 6) * config.crackIntensity);
    ctx.strokeStyle = 'rgba(12, 14, 18, 0.42)';
    ctx.lineWidth = 0.95;
    for (let c = 0; c < microCracks; c++) {
      let cx = rng() * size;
      let cy = rng() * size;
      let ang = rng() * Math.PI * 2;
      const steps = 5 + Math.floor(rng() * 6);
      for (let s = 0; s < steps; s++) {
        const stepLen = 5 + rng() * 9;
        const nx = cx + Math.cos(ang) * stepLen;
        const ny = cy + Math.sin(ang) * stepLen;
        for (const ox of [-size, 0, size]) {
          for (const oy of [-size, 0, size]) {
            if (
              Math.max(cx + ox, nx + ox) < 0 ||
              Math.min(cx + ox, nx + ox) > size ||
              Math.max(cy + oy, ny + oy) < 0 ||
              Math.min(cy + oy, ny + oy) > size
            ) {
              continue;
            }
            ctx.beginPath();
            ctx.moveTo(cx + ox, cy + oy);
            ctx.lineTo(nx + ox, ny + oy);
            ctx.stroke();
          }
        }
        cx = nx;
        cy = ny;
        ang += (rng() - 0.5) * 0.9;
      }
    }
  }

  return canvas;
}

/**
 * Generates bright warm concrete interlocking paver ("bloquete" / bone-shape stone) sidewalk texture
 * with crisp individual joints, bevel highlights, and natural weathering matching the Brazilian street refs.
 */
export function generateSidewalkTextureCanvas(
  config: RoadGenerationConfig
): HTMLCanvasElement | null {
  const size = 192;
  const canvas = makeOffscreenCanvas(size, size);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rng = createSeededRng(config.seed + 777);

  // Dark recessed mortar bed
  ctx.fillStyle = '#736d65';
  ctx.fillRect(0, 0, size, size);

  const bw = 12;
  const bh = 6;
  let row = 0;
  for (let y = 0; y < size; y += bh) {
    const offset = (row % 2) * (bw * 0.5);
    for (let x = -bw; x < size + bw; x += bw) {
      const shade = Math.round((rng() - 0.5) * 18);
      const warm = Math.round((rng() - 0.35) * 8);
      const r = clampByte(192 + shade + warm);
      const g = clampByte(186 + shade + warm * 0.6);
      const b = clampByte(178 + shade);
      const px = x + offset;

      ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
      ctx.fillRect(px + 0.8, y + 0.7, bw - 1.5, bh - 1.4);

      // Subtle bevel highlight & shadow for 3D interlocking block depth
      ctx.fillStyle = 'rgba(255, 252, 246, 0.24)';
      ctx.fillRect(px + 0.8, y + 0.7, bw - 1.5, 1.0);
      ctx.fillStyle = 'rgba(42, 38, 34, 0.28)';
      ctx.fillRect(px + 0.8, y + bh - 1.3, bw - 1.5, 0.8);
    }
    row++;
  }

  // Subtle mineral dust & weathering blotches across pavers
  const stainCount = 8;
  for (let i = 0; i < stainCount; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const rad = 14 + rng() * 24;
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const g = ctx.createRadialGradient(cx + ox, cy + oy, 1, cx + ox, cy + oy, rad);
        g.addColorStop(0, 'rgba(65, 58, 52, 0.14)');
        g.addColorStop(1, 'rgba(65, 58, 52, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx + ox, cy + oy, rad, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  return canvas;
}

/**
 * Generates Copacabana black-and-white wave Portuguese mosaic ("pedra portuguesa") texture
 * for major avenues, boulevards, and promenade sidewalks.
 */
export function generateCopacabanaPaverCanvas(
  config: RoadGenerationConfig
): HTMLCanvasElement | null {
  const size = 128;
  const canvas = makeOffscreenCanvas(size, size);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rng = createSeededRng(config.seed + 987);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const ny = (y / size) * Math.PI * 2;
    const wave = Math.sin(ny * 2) * 14.0;
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const bandCoord = ((x + wave + size * 2) % 32) / 32;
      const isDark = bandCoord < 0.48;
      const edgeDist = Math.min(
        Math.abs(bandCoord - 0.0),
        Math.abs(bandCoord - 0.48),
        Math.abs(bandCoord - 1.0)
      );
      const mortar = edgeDist < 0.045 ? -18 : 0;
      const pebble = (rng() - 0.5) * 18;
      const stoneGrid = ((x % 4 === 0) || (y % 4 === 0)) ? -10 : 4;

      if (isDark) {
        const v = clampByte(42 + pebble + stoneGrid + mortar);
        data[idx] = v;
        data[idx + 1] = clampByte(v + 2);
        data[idx + 2] = clampByte(v + 6);
      } else {
        const v = clampByte(226 + pebble + stoneGrid * 0.7 + mortar);
        data[idx] = clampByte(v + 4);
        data[idx + 1] = clampByte(v);
        data[idx + 2] = clampByte(v - 8);
      }
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * Generates decorative cobblestone/brick plaza paver texture for pedestrian walkways & public squares.
 */
export function generatePedestrianPaverCanvas(
  config: RoadGenerationConfig
): HTMLCanvasElement | null {
  const size = 128;
  const canvas = makeOffscreenCanvas(size, size);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rng = createSeededRng(config.seed + 911);
  ctx.fillStyle = '#6c6862';
  ctx.fillRect(0, 0, size, size);

  const bw = 16;
  const bh = 8;
  let row = 0;
  for (let y = 0; y < size; y += bh) {
    const offset = (row % 2) * (bw * 0.5);
    for (let x = -bw; x < size + bw; x += bw) {
      const shade = Math.round((rng() - 0.5) * 18);
      const warm = rng() < 0.35 ? 10 : 0;
      ctx.fillStyle = `rgb(${clampByte(142 + shade + warm)}, ${clampByte(140 + shade + warm * 0.5)}, ${clampByte(138 + shade)})`;
      ctx.fillRect(x + offset + 0.8, y + 0.8, bw - 1.6, bh - 1.6);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(x + offset + 0.8, y + 0.8, bw - 1.6, 1.0);
    }
    row++;
  }

  return canvas;
}
