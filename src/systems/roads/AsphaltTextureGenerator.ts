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
 * All speckles, pebbles, blotches, and cracks wrap toroidally across edges to eliminate seams.
 */
export function generateAsphaltTextureCanvas(
  surface: RoadSurfaceStyle,
  config: RoadGenerationConfig
): HTMLCanvasElement | null {
  const size = 256;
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
    asphalt: [32, 36, 44],
    aged_asphalt: [42, 46, 54],
    concrete: [92, 97, 106],
    paving_stones: [74, 78, 86],
    unpaved: [86, 68, 54],
    dirt: [92, 66, 48],
  };
  const [br, bg, bb] = baseRgb[surface];

  // Pixel-level coherent multi-octave micro-granulation & aggregate stone noise
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const grainAmp =
    surface === 'concrete'
      ? 9 + config.asphaltGrain * 10
      : surface === 'unpaved' || surface === 'dirt'
        ? 14 + config.asphaltGrain * 18
        : 10 + config.asphaltGrain * 18;

  // Coarse tonal field (periodic trig + deterministic jitter so it tiles seamlessly!)
  const p1 = rng() * Math.PI * 2;
  const p2 = rng() * Math.PI * 2;
  const p3 = rng() * Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const ny = (y / size) * Math.PI * 2;
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * Math.PI * 2;
      const idx = (y * size + x) * 4;

      const lowFreq =
        Math.sin(nx * 2 + p1) * Math.cos(ny * 2 + p2) * 4.5 +
        Math.sin(nx * 4 - ny * 3 + p3) * 2.8;

      const micro = (rng() - 0.5) * grainAmp;
      const stoneSpike = rng() < 0.045 * (0.4 + config.asphaltGrain) ? (rng() > 0.45 ? 14 : -13) : 0;
      const warmShift = surface === 'unpaved' || surface === 'dirt' ? (rng() - 0.5) * 8 : 0;

      const delta = lowFreq * (0.5 + config.wearIntensity * 0.7) + micro + stoneSpike;
      data[idx] = clampByte(br + delta + warmShift);
      data[idx + 1] = clampByte(bg + delta + warmShift * 0.4);
      data[idx + 2] = clampByte(bb + delta - warmShift * 0.5);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // Special interlocking stone pavers pattern
  if (surface === 'paving_stones') {
    const brickW = 16;
    const brickH = 10;
    let rowIdx = 0;
    for (let y = 0; y < size; y += brickH) {
      const shift = (rowIdx % 2) * (brickW * 0.5);
      for (let x = -brickW; x < size + brickW; x += brickW) {
        const shade = Math.round((rng() - 0.5) * 16);
        ctx.fillStyle = `rgb(${clampByte(82 + shade)}, ${clampByte(86 + shade)}, ${clampByte(93 + shade)})`;
        ctx.fillRect(x + shift + 1, y + 1, brickW - 2, brickH - 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
        ctx.fillRect(x + shift + 1, y + 1, brickW - 2, 1.5);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
        ctx.fillRect(x + shift + 1, y + brickH - 2, brickW - 2, 1);
      }
      rowIdx++;
    }
  }

  // Concrete road slab expansion seams
  if (surface === 'concrete') {
    const step = 64;
    ctx.strokeStyle = 'rgba(24, 28, 36, 0.42)';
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

  // Natural aggregate pebbles (toroidal wrap on X & Y for seamless tiling)
  const pebbleCount = Math.round(
    (surface === 'unpaved' || surface === 'dirt' ? 190 : 120) * (0.35 + config.asphaltGrain)
  );
  for (let i = 0; i < pebbleCount; i++) {
    const px = rng() * size;
    const py = rng() * size;
    const r = 0.7 + rng() * (surface === 'unpaved' ? 2.1 : 1.3);
    const light = rng() > 0.45;
    ctx.fillStyle =
      surface === 'unpaved' || surface === 'dirt'
        ? light
          ? 'rgba(155, 128, 102, 0.28)'
          : 'rgba(54, 40, 28, 0.34)'
        : light
          ? 'rgba(148, 163, 184, 0.14)'
          : 'rgba(12, 15, 22, 0.24)';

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

  // Subtle bituminous stains & wear clouds (wrapped toroidally)
  const stainCount = Math.round(14 * (0.2 + config.stainDensity));
  for (let i = 0; i < stainCount; i++) {
    const sx = rng() * size;
    const sy = rng() * size;
    const sr = 12 + rng() * 24;
    const dark = rng() > 0.32;
    const alpha = (dark ? 0.09 : 0.055) * (0.4 + config.wearIntensity);

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const cx = sx + ox;
        const cy = sy + oy;
        if (cx + sr < 0 || cx - sr > size || cy + sr < 0 || cy - sr > size) continue;
        const grad = ctx.createRadialGradient(cx, cy, 1, cx, cy, sr);
        grad.addColorStop(
          0,
          dark ? `rgba(10, 12, 17, ${alpha.toFixed(3)})` : `rgba(118, 126, 140, ${alpha.toFixed(3)})`
        );
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, sr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Subtle baked micro-cracks on aged/standard asphalt
  if ((surface === 'asphalt' || surface === 'aged_asphalt') && config.crackIntensity > 0.08) {
    const microCracks = Math.round(
      (surface === 'aged_asphalt' ? 7 : 3) * config.crackIntensity
    );
    ctx.strokeStyle = 'rgba(10, 12, 18, 0.36)';
    ctx.lineWidth = 0.9;
    for (let c = 0; c < microCracks; c++) {
      let cx = rng() * size;
      let cy = rng() * size;
      let ang = rng() * Math.PI * 2;
      const steps = 4 + Math.floor(rng() * 5);
      for (let s = 0; s < steps; s++) {
        const stepLen = 5 + rng() * 8;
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
 * Generates seamless rectangular concrete slab sidewalk texture with expansion joints,
 * subtle per-slab variation, corner chips, and weathering stains.
 */
export function generateSidewalkTextureCanvas(
  config: RoadGenerationConfig
): HTMLCanvasElement | null {
  const slab = Math.max(10, Math.min(44, Math.round(config.sidewalkSlabSizePx)));
  const count = Math.max(4, Math.round(192 / slab));
  const size = slab * count;

  const canvas = makeOffscreenCanvas(size, size);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rng = createSeededRng(config.seed + 777);

  // Fine mineral concrete grain first
  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let i = 0; i < data.length; i += 4) {
    const n = (rng() - 0.5) * 14;
    data[i] = clampByte(118 + n);
    data[i + 1] = clampByte(123 + n);
    data[i + 2] = clampByte(130 + n);
    data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  // Rectangular concrete slabs with individual tonal jitter & 2.5D top-left sunlit lip
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      const sx = col * slab;
      const sy = row * slab;
      const toneJitter = Math.round((rng() - 0.5) * 14);
      const warmTint = Math.round((rng() - 0.5) * 5);

      ctx.fillStyle = `rgba(${clampByte(122 + toneJitter + warmTint)}, ${clampByte(127 + toneJitter + warmTint * 0.5)}, ${clampByte(133 + toneJitter)}, 0.72)`;
      ctx.fillRect(sx + 1, sy + 1, slab - 2, slab - 2);

      // Subtle concrete top-left sunlight edge & bottom-right joint shadow
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(sx + 1, sy + 1, slab - 2, 1);
      ctx.fillRect(sx + 1, sy + 1, 1, slab - 2);

      // Occasional faint stain or corner scuff on slab
      if (rng() < 0.28 * (0.3 + config.stainDensity)) {
        const cx = sx + slab * (0.25 + rng() * 0.5);
        const cy = sy + slab * (0.25 + rng() * 0.5);
        const rad = slab * (0.25 + rng() * 0.3);
        const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, rad);
        g.addColorStop(0, 'rgba(30, 35, 42, 0.14)');
        g.addColorStop(1, 'rgba(30, 35, 42, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Expansion joints grid (crisp dark concrete grooves)
  ctx.strokeStyle = 'rgba(36, 41, 49, 0.56)';
  ctx.lineWidth = 1.25;
  for (let i = 0; i <= count; i++) {
    const pos = i * slab + 0.5;
    ctx.beginPath();
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, size);
    ctx.moveTo(0, pos);
    ctx.lineTo(size, pos);
    ctx.stroke();
  }

  return canvas;
}

/**
 * Generates decorative cobblestone/brick paver texture for pedestrian plazas & walkways.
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
  ctx.fillStyle = '#5c626d';
  ctx.fillRect(0, 0, size, size);

  const bw = 16;
  const bh = 8;
  let row = 0;
  for (let y = 0; y < size; y += bh) {
    const offset = (row % 2) * (bw * 0.5);
    for (let x = -bw; x < size + bw; x += bw) {
      const shade = Math.round((rng() - 0.5) * 16);
      const warm = rng() < 0.25 ? 8 : 0;
      ctx.fillStyle = `rgb(${clampByte(106 + shade + warm)}, ${clampByte(110 + shade + warm * 0.4)}, ${clampByte(118 + shade)})`;
      ctx.fillRect(x + offset + 0.8, y + 0.8, bw - 1.6, bh - 1.6);
    }
    row++;
  }

  return canvas;
}
