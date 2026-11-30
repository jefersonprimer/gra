import * as THREE from 'three';

export type VehiclePaintArchetype =
  | 'hatch'
  | 'pickup'
  | 'van'
  | 'truck_cab'
  | 'bus'
  | 'police_patrol'
  | 'police_suv'
  | 'samu'
  | 'bombeiros';

export interface VehiclePbrTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export interface VehicleEmissiveTextureSet {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
}

function createCanvas2D(
  w: number,
  h: number
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | null;
  if (
    !ctx ||
    typeof ctx.beginPath !== 'function' ||
    typeof ctx.arc !== 'function' ||
    typeof ctx.stroke !== 'function' ||
    typeof ctx.createLinearGradient !== 'function' ||
    typeof ctx.createRadialGradient !== 'function'
  ) {
    return null;
  }
  return { canvas, ctx };
}

function makeCanvasTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  anisotropy = 6,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  tex.wrapS = repeatX > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeatY > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  if (repeatX !== 1 || repeatY !== 1) {
    tex.repeat.set(repeatX, repeatY);
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Converts a grayscale height canvas (0..255) into a tangent-space normal map CanvasTexture.
 */
function buildNormalFromHeightCanvas(
  heightCanvas: HTMLCanvasElement,
  strength = 2.4
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const hCtx = heightCanvas.getContext('2d')!;
  const src = hCtx.getImageData(0, 0, w, h).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d')!;
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  const sample = (x: number, y: number): number => {
    const cx = Math.max(0, Math.min(w - 1, x));
    const cy = Math.max(0, Math.min(h - 1, y));
    return src[(cy * w + cx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const t = sample(x, y - 1);
      const b = sample(x, y + 1);

      const dx = (l - r) * strength;
      const dy = (t - b) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);
  return makeCanvasTexture(outCanvas, false, 4);
}

function drawMetallicFlake(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  alpha = 0.045
): void {
  let s = seed >>> 0;
  const rand = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
  const count = Math.floor((w * h) / 14);
  for (let i = 0; i < count; i++) {
    const x = Math.floor(rand() * w);
    const y = Math.floor(rand() * h);
    const bright = rand() > 0.48 ? 255 : 210;
    ctx.fillStyle = `rgba(${bright},${bright},${bright},${alpha})`;
    ctx.fillRect(x, y, 1, 1);
  }
}

class VehicleTextureFactoryService {
  private pbrCache = new Map<string, VehiclePbrTextureSet>();
  private texCache = new Map<string, THREE.CanvasTexture>();
  private emissiveCache = new Map<string, VehicleEmissiveTextureSet>();

  /**
   * Body shell detail texture aligned to lofted hull UV:
   * - U = 0.5 is top centerline, 0.24..0.76 is hood/deck/top, 0.06..0.24 right side, 0.76..0.94 left side
   * - V = 1 (canvas top y=0) is FRONT nose, V = 0 (canvas bottom y=H) is REAR bumper.
   * For standard civilian paint, albedo stays neutral white (255) on clean sheet metal so Three.js material.color
   * tints cleanly while dark panel shut-lines, door handles, trim, and rocker AO render realistically.
   */
  getBodyShellTextures(archetype: VehiclePaintArchetype): VehiclePbrTextureSet | null {
    const key = `body_${archetype}`;
    const existing = this.pbrCache.get(key);
    if (existing) return existing;

    const size = 512;
    const albedoPair = createCanvas2D(size, size);
    const heightPair = createCanvas2D(size, size);
    const roughPair = createCanvas2D(size, size);
    if (!albedoPair || !heightPair || !roughPair) return null;

    const { canvas: aCanvas, ctx: a } = albedoPair;
    const { canvas: hCanvas, ctx: h } = heightPair;
    const { canvas: rCanvas, ctx: r } = roughPair;

    // Base clean painted metallic sheet metal
    a.fillStyle = '#fbfcfd';
    a.fillRect(0, 0, size, size);
    h.fillStyle = 'rgb(160,160,160)';
    h.fillRect(0, 0, size, size);
    r.fillStyle = 'rgb(42,42,42)'; // glossy clearcoat (~0.16 roughness)
    r.fillRect(0, 0, size, size);

    // Subtle metallic pearl flake grain
    drawMetallicFlake(a, size, size, 1337, 0.045);

    // Underbody & lower rocker/skirt AO darkening near u=0..0.11 and u=0.89..1.0
    const leftRocker = a.createLinearGradient(0, 0, size * 0.13, 0);
    leftRocker.addColorStop(0, 'rgba(30,34,42,0.88)');
    leftRocker.addColorStop(0.55, 'rgba(55,62,74,0.42)');
    leftRocker.addColorStop(1, 'rgba(255,255,255,0)');
    a.fillStyle = leftRocker;
    a.fillRect(0, 0, size * 0.14, size);

    const rightRocker = a.createLinearGradient(size, 0, size * 0.87, 0);
    rightRocker.addColorStop(0, 'rgba(30,34,42,0.88)');
    rightRocker.addColorStop(0.55, 'rgba(55,62,74,0.42)');
    rightRocker.addColorStop(1, 'rgba(255,255,255,0)');
    a.fillStyle = rightRocker;
    a.fillRect(size * 0.86, 0, size * 0.14, size);

    // Subtle rocker roughness increase (road matte skirt)
    r.fillStyle = 'rgb(155,155,155)';
    r.fillRect(0, 0, size * 0.095, size);
    r.fillRect(size * 0.905, 0, size * 0.095, size);

    // Front lower splitter & rear diffuser subtle AO band
    const frontAo = a.createLinearGradient(0, 0, 0, size * 0.065);
    frontAo.addColorStop(0, 'rgba(25,28,34,0.72)');
    frontAo.addColorStop(1, 'rgba(255,255,255,0)');
    a.fillStyle = frontAo;
    a.fillRect(0, 0, size, size * 0.07);

    const rearAo = a.createLinearGradient(0, size, 0, size * 0.935);
    rearAo.addColorStop(0, 'rgba(25,28,34,0.72)');
    rearAo.addColorStop(1, 'rgba(255,255,255,0)');
    a.fillStyle = rearAo;
    a.fillRect(0, size * 0.93, size, size * 0.07);

    // Liveries for Police / SAMU / Bombeiros (rendered ON white base or tinted base)
    if (archetype === 'police_patrol' || archetype === 'police_suv') {
      // Brigada Militar RS tactical dark navy/royal blue & gold/red livery bands
      const isSuv = archetype === 'police_suv';
      a.fillStyle = isSuv ? '#243044' : '#f4f6f9';
      a.fillRect(size * 0.08, 0, size * 0.84, size);

      // Side Royal Blue tactical door band + diagonal slash
      for (const side of [-1, 1]) {
        const cx = side < 0 ? size * 0.17 : size * 0.83;
        a.fillStyle = '#1d3b8b';
        a.fillRect(cx - size * 0.055, size * 0.14, size * 0.11, size * 0.64);
        // Gold & red Brigada Militar pinstripes
        a.fillStyle = '#eab308';
        a.fillRect(cx - size * 0.058, size * 0.14, size * 0.012, size * 0.64);
        a.fillStyle = '#dc2626';
        a.fillRect(cx + size * 0.048, size * 0.14, size * 0.01, size * 0.64);
      }

      // Hood crest & bold red/gold emblem
      a.fillStyle = '#1e3a8a';
      a.fillRect(size * 0.34, size * 0.05, size * 0.32, size * 0.11);
      a.fillStyle = '#eab308';
      a.fillRect(size * 0.34, size * 0.155, size * 0.32, size * 0.014);
      a.fillStyle = '#dc2626';
      a.beginPath();
      a.arc(size * 0.5, size * 0.105, 18, 0, Math.PI * 2);
      a.fill();
      a.fillStyle = '#facc15';
      a.beginPath();
      a.arc(size * 0.5, size * 0.105, 9, 0, Math.PI * 2);
      a.fill();

      // Rear high-visibility safety chevron strip
      a.fillStyle = '#eab308';
      a.fillRect(size * 0.25, size * 0.90, size * 0.5, size * 0.035);
    } else if (archetype === 'samu') {
      // SAMU 192 vibrant red-orange wave stripes along sides & hood emblem
      a.fillStyle = '#f8fafc';
      a.fillRect(size * 0.08, 0, size * 0.84, size);

      for (const side of [-1, 1]) {
        const sx = side < 0 ? size * 0.14 : size * 0.78;
        a.fillStyle = '#dc2626';
        a.fillRect(sx, size * 0.16, size * 0.07, size * 0.72);
        a.fillStyle = '#f97316';
        a.fillRect(side < 0 ? sx + size * 0.07 : sx - size * 0.035, size * 0.16, size * 0.035, size * 0.72);
      }

      // Hood SAMU 192 badge
      a.fillStyle = '#dc2626';
      a.fillRect(size * 0.39, size * 0.07, size * 0.22, size * 0.065);
      a.fillStyle = '#f97316';
      a.fillRect(size * 0.36, size * 0.145, size * 0.28, size * 0.018);

      // Rear chevron red/yellow
      a.fillStyle = '#dc2626';
      a.fillRect(size * 0.24, size * 0.89, size * 0.52, size * 0.04);
      a.fillStyle = '#facc15';
      for (let i = 0; i < 8; i++) {
        a.fillRect(size * (0.26 + i * 0.065), size * 0.895, size * 0.03, size * 0.03);
      }
    } else if (archetype === 'bombeiros') {
      // CBMRS yellow high-vis reflective side & rear stripes
      a.fillStyle = '#facc15';
      a.fillRect(size * 0.15, size * 0.14, size * 0.035, size * 0.74);
      a.fillRect(size * 0.815, size * 0.14, size * 0.035, size * 0.74);
      a.fillStyle = '#f8fafc';
      a.fillRect(size * 0.185, size * 0.14, size * 0.018, size * 0.74);
      a.fillRect(size * 0.797, size * 0.14, size * 0.018, size * 0.74);
    }

    // === AUTOMOTIVE PANEL SHUT-LINES, HOOD BULGE & DOOR DETAILS ===
    const drawShutLine = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      lineW = 2.4,
      darkness = 0.48
    ) => {
      a.strokeStyle = `rgba(22,26,32,${darkness})`;
      a.lineWidth = lineW;
      a.beginPath();
      a.moveTo(x1, y1);
      a.lineTo(x2, y2);
      a.stroke();

      h.strokeStyle = 'rgb(70,70,70)';
      h.lineWidth = lineW + 1;
      h.beginPath();
      h.moveTo(x1, y1);
      h.lineTo(x2, y2);
      h.stroke();

      r.strokeStyle = 'rgb(200,200,200)';
      r.lineWidth = lineW + 1;
      r.beginPath();
      r.moveTo(x1, y1);
      r.lineTo(x2, y2);
      r.stroke();
    };

    if (archetype === 'hatch' || archetype === 'pickup' || archetype === 'police_patrol' || archetype === 'police_suv') {
      // Sculpted hood shut-line outline (top canvas y = 0.04..0.31, u = 0.28..0.72)
      a.strokeStyle = 'rgba(20,24,30,0.46)';
      a.lineWidth = 2.6;
      a.beginPath();
      a.moveTo(size * 0.29, size * 0.30);
      a.quadraticCurveTo(size * 0.30, size * 0.09, size * 0.37, size * 0.055);
      a.lineTo(size * 0.63, size * 0.055);
      a.quadraticCurveTo(size * 0.70, size * 0.09, size * 0.71, size * 0.30);
      a.stroke();

      h.strokeStyle = 'rgb(72,72,72)';
      h.lineWidth = 3.2;
      h.beginPath();
      h.moveTo(size * 0.29, size * 0.30);
      h.quadraticCurveTo(size * 0.30, size * 0.09, size * 0.37, size * 0.055);
      h.lineTo(size * 0.63, size * 0.055);
      h.quadraticCurveTo(size * 0.70, size * 0.09, size * 0.71, size * 0.30);
      h.stroke();

      // Subtle stamped V-crease power bulge on hood (highlights sheet metal curvature!)
      for (const s of [-1, 1]) {
        const hx0 = size * (0.5 + s * 0.11);
        const hx1 = size * (0.5 + s * 0.075);
        const grad = a.createLinearGradient(hx0 - 8, 0, hx0 + 8, 0);
        grad.addColorStop(0, 'rgba(255,255,255,0)');
        grad.addColorStop(0.5, 'rgba(30,36,46,0.12)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        a.strokeStyle = grad;
        a.lineWidth = 6;
        a.beginPath();
        a.moveTo(hx0, size * 0.28);
        a.lineTo(hx1, size * 0.08);
        a.stroke();

        h.strokeStyle = 'rgb(195,195,195)';
        h.lineWidth = 5;
        h.beginPath();
        h.moveTo(hx0, size * 0.28);
        h.lineTo(hx1, size * 0.08);
        h.stroke();
      }

      // Front bumper crease & rear bumper/tailgate shut-line
      drawShutLine(size * 0.14, size * 0.11, size * 0.27, size * 0.08, 2.0, 0.35);
      drawShutLine(size * 0.86, size * 0.11, size * 0.73, size * 0.08, 2.0, 0.35);
      drawShutLine(size * 0.14, size * 0.89, size * 0.86, size * 0.89, 2.4, 0.45);

      // Door shut-lines & handles along left/right side panels (u = 0.12..0.24 and 0.76..0.88)
      const doorYs = archetype === 'pickup' ? [0.33, 0.56, 0.68] : [0.32, 0.54, 0.74];
      for (const dy of doorYs) {
        drawShutLine(size * 0.11, size * dy, size * 0.255, size * dy, 2.2, 0.5);
        drawShutLine(size * 0.745, size * dy, size * 0.89, size * dy, 2.2, 0.5);
      }

      // Character shoulder crease & lower body molding line along sides
      drawShutLine(size * 0.22, size * 0.16, size * 0.22, size * 0.85, 1.8, 0.24);
      drawShutLine(size * 0.78, size * 0.16, size * 0.78, size * 0.85, 1.8, 0.24);

      // Door handles (dark metallic pull bars on front & rear doors)
      const handleYs = archetype === 'pickup' ? [0.49] : [0.49, 0.69];
      for (const hy of handleYs) {
        for (const hx of [size * 0.215, size * 0.785]) {
          a.fillStyle = 'rgba(28,32,38,0.85)';
          a.fillRect(hx - 4, size * hy - 9, 8, 18);
          h.fillStyle = 'rgb(215,215,215)';
          h.fillRect(hx - 4, size * hy - 9, 8, 18);
        }
      }

      // Fuel filler flap on driver/right rear quarter
      a.strokeStyle = 'rgba(20,24,30,0.52)';
      a.lineWidth = 1.8;
      a.beginPath();
      a.arc(size * 0.81, size * 0.81, 8, 0, Math.PI * 2);
      a.stroke();

      // Wheel arch shadow lips (front & rear axles)
      for (const wy of [0.22, 0.78]) {
        for (const side of [0, 1]) {
          const cx = side === 0 ? size * 0.095 : size * 0.905;
          const archGrad = a.createRadialGradient(cx, size * wy, 8, cx, size * wy, 36);
          archGrad.addColorStop(0, 'rgba(18,22,28,0.72)');
          archGrad.addColorStop(0.65, 'rgba(25,30,36,0.28)');
          archGrad.addColorStop(1, 'rgba(255,255,255,0)');
          a.fillStyle = archGrad;
          a.beginPath();
          a.arc(cx, size * wy, 36, 0, Math.PI * 2);
          a.fill();
        }
      }
    } else if (archetype === 'van' || archetype === 'samu' || archetype === 'bus') {
      // Sliding door / luggage bay panel seams
      const seams = archetype === 'bus' ? [0.16, 0.30, 0.44, 0.58, 0.72, 0.86] : [0.24, 0.36, 0.62, 0.88];
      for (const sy of seams) {
        drawShutLine(size * 0.10, size * sy, size * 0.26, size * sy, 2.0, 0.42);
        drawShutLine(size * 0.74, size * sy, size * 0.90, size * sy, 2.0, 0.42);
      }
      // Sliding door track channel
      drawShutLine(size * 0.19, size * 0.36, size * 0.19, size * 0.78, 2.2, 0.38);
      drawShutLine(size * 0.81, size * 0.36, size * 0.81, size * 0.78, 2.2, 0.38);
      // Rear 50/50 split door centerline seam on vans
      if (archetype !== 'bus') {
        drawShutLine(size * 0.5, size * 0.88, size * 0.5, size * 0.99, 2.6, 0.55);
      }
    } else if (archetype === 'truck_cab' || archetype === 'bombeiros') {
      // Cab front grille panel seam & corner aero wind deflectors
      drawShutLine(size * 0.28, size * 0.14, size * 0.72, size * 0.14, 2.4, 0.45);
      drawShutLine(size * 0.14, size * 0.48, size * 0.25, size * 0.48, 2.4, 0.45);
      drawShutLine(size * 0.75, size * 0.48, size * 0.86, size * 0.48, 2.4, 0.45);
      for (const hx of [size * 0.19, size * 0.81]) {
        a.fillStyle = 'rgba(22,26,32,0.85)';
        a.fillRect(hx - 4, size * 0.32, 8, 16);
      }
    }

    const set: VehiclePbrTextureSet = {
      map: makeCanvasTexture(aCanvas, true, 6),
      normalMap: buildNormalFromHeightCanvas(hCanvas, 2.2),
      roughnessMap: makeCanvasTexture(rCanvas, false, 4),
    };
    this.pbrCache.set(key, set);
    return set;
  }

  /**
   * Sculpted car roof panel texture with longitudinal drip-channel grooves, metallic micro-flake,
   * center contour shading, and rear spoiler lip crease.
   */
  getRoofTextures(withRailsTexture = true): VehiclePbrTextureSet | null {
    const key = `roof_${withRailsTexture ? 'rails' : 'plain'}`;
    const existing = this.pbrCache.get(key);
    if (existing) return existing;

    const size = 256;
    const albedoPair = createCanvas2D(size, size);
    const heightPair = createCanvas2D(size, size);
    const roughPair = createCanvas2D(size, size);
    if (!albedoPair || !heightPair || !roughPair) return null;

    const { canvas: aCanvas, ctx: a } = albedoPair;
    const { canvas: hCanvas, ctx: h } = heightPair;
    const { canvas: rCanvas, ctx: r } = roughPair;

    a.fillStyle = '#fafafa';
    a.fillRect(0, 0, size, size);
    h.fillStyle = 'rgb(165,165,165)';
    h.fillRect(0, 0, size, size);
    r.fillStyle = 'rgb(40,40,40)';
    r.fillRect(0, 0, size, size);

    drawMetallicFlake(a, size, size, 9912, 0.045);

    // Gentle side edge curvature shading so roof doesn't look flat
    const edgeShade = a.createLinearGradient(0, 0, size, 0);
    edgeShade.addColorStop(0, 'rgba(32,38,48,0.34)');
    edgeShade.addColorStop(0.14, 'rgba(255,255,255,0)');
    edgeShade.addColorStop(0.5, 'rgba(255,255,255,0.04)');
    edgeShade.addColorStop(0.86, 'rgba(255,255,255,0)');
    edgeShade.addColorStop(1, 'rgba(32,38,48,0.34)');
    a.fillStyle = edgeShade;
    a.fillRect(0, 0, size, size);

    if (withRailsTexture) {
      // Longitudinal roof drip channels at x = 0.16 and 0.84
      for (const rx of [size * 0.16, size * 0.84]) {
        a.fillStyle = 'rgba(30,34,42,0.72)';
        a.fillRect(rx - 4, 8, 8, size - 16);
        h.fillStyle = 'rgb(90,90,90)';
        h.fillRect(rx - 4, 8, 8, size - 16);
        r.fillStyle = 'rgb(145,145,145)';
        r.fillRect(rx - 4, 8, 8, size - 16);
      }
      // Subtle center roof spine ridge (matching sporty hatchback silhouette in reference!)
      h.fillStyle = 'rgb(185,185,185)';
      h.fillRect(size * 0.495, 16, 3, size - 32);
    }

    // Rear hatch gap & windshield header rubber seal
    a.fillStyle = 'rgba(20,24,30,0.65)';
    a.fillRect(0, 0, size, 5);
    a.fillRect(0, size - 6, size, 6);

    const set: VehiclePbrTextureSet = {
      map: makeCanvasTexture(aCanvas, true, 6),
      normalMap: buildNormalFromHeightCanvas(hCanvas, 2.0),
      roughnessMap: makeCanvasTexture(rCanvas, false, 4),
    };
    this.pbrCache.set(key, set);
    return set;
  }

  /**
   * Automotive tinted glass texture with ceramic frit dot-matrix border, sky gradient sheen,
   * and twin wiper blades parked along the lower cowl edge.
   */
  getGlassTexture(): THREE.CanvasTexture | null {
    const key = 'glass_auto';
    const existing = this.texCache.get(key);
    if (existing) return existing;

    const size = 256;
    const pair = createCanvas2D(size, size);
    if (!pair) return null;
    const { canvas, ctx } = pair;

    // Smoked blue-slate automotive glass gradient with natural sky reflection band
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#0a121d');
    grad.addColorStop(0.28, '#16283d');
    grad.addColorStop(0.45, '#254261');
    grad.addColorStop(0.62, '#132233');
    grad.addColorStop(1, '#080e16');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Diagonal glossy reflection streak across windshield/windows
    const sheen = ctx.createLinearGradient(size * 0.15, 0, size * 0.72, size * 0.85);
    sheen.addColorStop(0, 'rgba(180,215,255,0)');
    sheen.addColorStop(0.48, 'rgba(190,224,255,0.22)');
    sheen.addColorStop(0.55, 'rgba(220,240,255,0.30)');
    sheen.addColorStop(0.65, 'rgba(180,215,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, size, size);

    // Black ceramic frit border around edges
    ctx.strokeStyle = '#05070b';
    ctx.lineWidth = 14;
    ctx.strokeRect(4, 4, size - 8, size - 8);

    // Dotted frit gradient inside border
    ctx.fillStyle = 'rgba(5,7,11,0.55)';
    for (let x = 14; x < size - 14; x += 6) {
      ctx.fillRect(x, 12, 3, 3);
      ctx.fillRect(x, size - 15, 3, 3);
    }

    // Subtle B-pillar / window mullion divider vertical bars
    ctx.fillStyle = '#070a10';
    ctx.fillRect(size * 0.22, 0, 8, size);
    ctx.fillRect(size * 0.78 - 8, 0, 8, size);

    // Windshield wipers near front cowl (top edge = v=1)
    ctx.strokeStyle = '#0b0e14';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(size * 0.28, 18);
    ctx.lineTo(size * 0.49, 13);
    ctx.moveTo(size * 0.53, 18);
    ctx.lineTo(size * 0.72, 13);
    ctx.stroke();

    const tex = makeCanvasTexture(canvas, true, 6);
    this.texCache.set(key, tex);
    return tex;
  }

  /**
   * 5-twin-spoke machined alloy wheel face with visible slotted brake disc & dark inner barrel.
   */
  getWheelCapTexture(isHeavy = false): THREE.CanvasTexture | null {
    const key = `wheel_cap_${isHeavy ? 'heavy' : 'alloy'}`;
    const existing = this.texCache.get(key);
    if (existing) return existing;

    const size = 256;
    const pair = createCanvas2D(size, size);
    if (!pair) return null;
    const { canvas, ctx } = pair;
    const cx = size * 0.5;
    const cy = size * 0.5;

    // Dark gunmetal wheel barrel & ventilated brake rotor backing
    ctx.fillStyle = '#14181f';
    ctx.fillRect(0, 0, size, size);

    const rotorGrad = ctx.createRadialGradient(cx, cy, 24, cx, cy, 94);
    rotorGrad.addColorStop(0, '#2a303a');
    rotorGrad.addColorStop(0.45, '#525b68');
    rotorGrad.addColorStop(0.85, '#3b424d');
    rotorGrad.addColorStop(1, '#181c22');
    ctx.fillStyle = rotorGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, 98, 0, Math.PI * 2);
    ctx.fill();

    // Red/copper brake caliper peek on civilian alloy wheels
    if (!isHeavy) {
      ctx.fillStyle = '#991b1b';
      ctx.beginPath();
      ctx.arc(cx + 42, cy - 26, 22, 0, Math.PI * 2);
      ctx.fill();
    }

    // Outer machined aluminum rim lip
    ctx.strokeStyle = isHeavy ? '#aeb7c4' : '#e2e8f0';
    ctx.lineWidth = isHeavy ? 18 : 14;
    ctx.beginPath();
    ctx.arc(cx, cy, 114, 0, Math.PI * 2);
    ctx.stroke();

    if (isHeavy) {
      // Heavy truck steel/aluminum wheel with 8 cooling holes + 10 lug nuts
      ctx.fillStyle = '#c4cdd9';
      ctx.beginPath();
      ctx.arc(cx, cy, 104, 0, Math.PI * 2);
      ctx.fill();

      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        ctx.fillStyle = '#181c24';
        ctx.beginPath();
        ctx.arc(cx + Math.cos(ang) * 74, cy + Math.sin(ang) * 74, 15, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#525d6d';
      ctx.beginPath();
      ctx.arc(cx, cy, 36, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 10; i++) {
        const ang = (i / 10) * Math.PI * 2;
        ctx.fillStyle = '#e2e8f0';
        ctx.beginPath();
        ctx.arc(cx + Math.cos(ang) * 46, cy + Math.sin(ang) * 46, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // 5 twin Y-spokes machined alloy wheel
      for (let i = 0; i < 5; i++) {
        const baseA = (i / 5) * Math.PI * 2;
        for (const offset of [-0.14, 0.14]) {
          const a1 = baseA + offset * 0.45;
          const a2 = baseA + offset * 1.45;
          ctx.strokeStyle = '#d8e0ea';
          ctx.lineWidth = 11;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a1) * 28, cy + Math.sin(a1) * 28);
          ctx.lineTo(cx + Math.cos(a2) * 108, cy + Math.sin(a2) * 108);
          ctx.stroke();

          ctx.strokeStyle = '#8b95a5';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a1) * 28, cy + Math.sin(a1) * 28);
          ctx.lineTo(cx + Math.cos(a2) * 108, cy + Math.sin(a2) * 108);
          ctx.stroke();
        }
      }

      // Center cap & 5 chrome lug bolts
      ctx.fillStyle = '#1e242d';
      ctx.beginPath();
      ctx.arc(cx, cy, 31, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 3;
      ctx.stroke();

      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + 0.31;
        ctx.fillStyle = '#e5e7eb';
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * 19, cy + Math.sin(a) * 19, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const tex = makeCanvasTexture(canvas, true, 6);
    this.texCache.set(key, tex);
    return tex;
  }

  /**
   * Tire tread cylinder texture + normal map + roughness map.
   */
  getTireTreadTextures(): VehiclePbrTextureSet | null {
    const key = 'tire_tread';
    const existing = this.pbrCache.get(key);
    if (existing) return existing;

    const w = 256;
    const h = 128;
    const albedoPair = createCanvas2D(w, h);
    const heightPair = createCanvas2D(w, h);
    const roughPair = createCanvas2D(w, h);
    if (!albedoPair || !heightPair || !roughPair) return null;

    const { canvas: aCanvas, ctx: a } = albedoPair;
    const { canvas: hCanvas, ctx: hc } = heightPair;
    const { canvas: rCanvas, ctx: r } = roughPair;

    a.fillStyle = '#181c22';
    a.fillRect(0, 0, w, h);
    hc.fillStyle = 'rgb(185,185,185)';
    hc.fillRect(0, 0, w, h);
    r.fillStyle = 'rgb(218,218,218)';
    r.fillRect(0, 0, w, h);

    // Longitudinal water grooves
    for (const y of [28, 54, 74, 100]) {
      a.fillStyle = '#090b0f';
      a.fillRect(0, y - 3, w, 6);
      hc.fillStyle = 'rgb(70,70,70)';
      hc.fillRect(0, y - 3, w, 6);
    }

    // Angled tread sipes around circumference
    a.strokeStyle = '#0b0e12';
    a.lineWidth = 4;
    hc.strokeStyle = 'rgb(80,80,80)';
    hc.lineWidth = 4;
    for (let x = 0; x < w; x += 16) {
      a.beginPath();
      a.moveTo(x, 4);
      a.lineTo(x + 9, 52);
      a.moveTo(x + 8, 76);
      a.lineTo(x + 17, h - 4);
      a.stroke();

      hc.beginPath();
      hc.moveTo(x, 4);
      hc.lineTo(x + 9, 52);
      hc.moveTo(x + 8, 76);
      hc.lineTo(x + 17, h - 4);
      hc.stroke();
    }

    const set: VehiclePbrTextureSet = {
      map: makeCanvasTexture(aCanvas, true, 4, 3, 1),
      normalMap: buildNormalFromHeightCanvas(hCanvas, 2.8),
      roughnessMap: makeCanvasTexture(rCanvas, false, 4, 3, 1),
    };
    this.pbrCache.set(key, set);
    return set;
  }

  /**
   * Multi-projector LED headlight lens + emissive DRL strip map.
   */
  getHeadlightTextures(): VehicleEmissiveTextureSet | null {
    const key = 'headlight_led';
    const existing = this.emissiveCache.get(key);
    if (existing) return existing;

    const w = 256;
    const h = 128;
    const aPair = createCanvas2D(w, h);
    const ePair = createCanvas2D(w, h);
    if (!aPair || !ePair) return null;

    const { canvas: aCan, ctx: a } = aPair;
    const { canvas: eCan, ctx: e } = ePair;

    a.fillStyle = '#18202c';
    a.fillRect(0, 0, w, h);
    e.fillStyle = '#000000';
    e.fillRect(0, 0, w, h);

    // Chrome inner reflector border
    a.strokeStyle = '#cbd5e1';
    a.lineWidth = 7;
    a.strokeRect(6, 6, w - 12, h - 12);

    // Two projector bowls
    for (const px of [88, 172]) {
      const g = a.createRadialGradient(px, 60, 6, px, 60, 32);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.55, '#dbeafe');
      g.addColorStop(0.85, '#64748b');
      g.addColorStop(1, '#1e293b');
      a.fillStyle = g;
      a.beginPath();
      a.arc(px, 60, 32, 0, Math.PI * 2);
      a.fill();

      const eg = e.createRadialGradient(px, 60, 4, px, 60, 30);
      eg.addColorStop(0, '#ffffff');
      eg.addColorStop(0.65, '#fef3c7');
      eg.addColorStop(1, '#000000');
      e.fillStyle = eg;
      e.beginPath();
      e.arc(px, 60, 30, 0, Math.PI * 2);
      e.fill();
    }

    // Sweeping LED DRL signature along bottom & outer corner
    a.strokeStyle = '#f8fafc';
    a.lineWidth = 9;
    a.beginPath();
    a.moveTo(18, 28);
    a.lineTo(18, 102);
    a.lineTo(234, 102);
    a.stroke();

    e.strokeStyle = '#fffbeb';
    e.lineWidth = 9;
    e.beginPath();
    e.moveTo(18, 28);
    e.lineTo(18, 102);
    e.lineTo(234, 102);
    e.stroke();

    // Amber turn signal corner
    a.fillStyle = '#f59e0b';
    a.fillRect(216, 18, 24, 52);
    e.fillStyle = '#92400e';
    e.fillRect(218, 20, 20, 48);

    const set: VehicleEmissiveTextureSet = {
      map: makeCanvasTexture(aCan, true, 4),
      emissiveMap: makeCanvasTexture(eCan, true, 4),
    };
    this.emissiveCache.set(key, set);
    return set;
  }

  /**
   * Sculpted C-bar LED taillight cluster texture + emissive mask.
   */
  getTaillightTextures(): VehicleEmissiveTextureSet | null {
    const key = 'taillight_led';
    const existing = this.emissiveCache.get(key);
    if (existing) return existing;

    const w = 256;
    const h = 128;
    const aPair = createCanvas2D(w, h);
    const ePair = createCanvas2D(w, h);
    if (!aPair || !ePair) return null;

    const { canvas: aCan, ctx: a } = aPair;
    const { canvas: eCan, ctx: e } = ePair;

    a.fillStyle = '#450a0a';
    a.fillRect(0, 0, w, h);
    e.fillStyle = '#000000';
    e.fillRect(0, 0, w, h);

    // Outer smoked red housing frame
    a.strokeStyle = '#7f1d1d';
    a.lineWidth = 8;
    a.strokeRect(4, 4, w - 8, h - 8);

    // LED red C-signature bar + inner brake bars
    a.strokeStyle = '#ef4444';
    a.lineWidth = 14;
    a.beginPath();
    a.moveTo(228, 22);
    a.lineTo(22, 22);
    a.lineTo(22, 106);
    a.lineTo(228, 106);
    a.stroke();

    e.strokeStyle = '#ff2a2a';
    e.lineWidth = 14;
    e.beginPath();
    e.moveTo(228, 22);
    e.lineTo(22, 22);
    e.lineTo(22, 106);
    e.lineTo(228, 106);
    e.stroke();

    // Inner brake diode matrix
    a.fillStyle = '#dc2626';
    e.fillStyle = '#ff1f1f';
    for (let x = 52; x <= 148; x += 24) {
      a.fillRect(x, 44, 16, 40);
      e.fillRect(x, 44, 16, 40);
    }

    // Clear reverse bar & amber indicator
    a.fillStyle = '#e2e8f0';
    a.fillRect(172, 46, 56, 18);
    a.fillStyle = '#f59e0b';
    a.fillRect(172, 68, 56, 16);

    const set: VehicleEmissiveTextureSet = {
      map: makeCanvasTexture(aCan, true, 4),
      emissiveMap: makeCanvasTexture(eCan, true, 4),
    };
    this.emissiveCache.set(key, set);
    return set;
  }

  /**
   * Perforated honeycomb automotive front grille + chrome accent slats.
   */
  getGrilleTextures(): VehiclePbrTextureSet | null {
    const key = 'grille_honeycomb';
    const existing = this.pbrCache.get(key);
    if (existing) return existing;

    const w = 256;
    const h = 128;
    const aPair = createCanvas2D(w, h);
    const hPair = createCanvas2D(w, h);
    const rPair = createCanvas2D(w, h);
    if (!aPair || !hPair || !rPair) return null;

    const { canvas: aCan, ctx: a } = aPair;
    const { canvas: hCan, ctx: hc } = hPair;
    const { canvas: rCan, ctx: r } = rPair;

    a.fillStyle = '#0c0f14';
    a.fillRect(0, 0, w, h);
    hc.fillStyle = 'rgb(75,75,75)';
    hc.fillRect(0, 0, w, h);
    r.fillStyle = 'rgb(185,185,185)';
    r.fillRect(0, 0, w, h);

    // Honeycomb mesh pattern
    a.strokeStyle = '#252b36';
    a.lineWidth = 3;
    hc.strokeStyle = 'rgb(195,195,195)';
    hc.lineWidth = 3;
    for (let y = 8; y < h; y += 16) {
      for (let x = 8; x < w; x += 20) {
        const ox = (Math.floor(y / 16) % 2) * 10;
        a.strokeRect(x + ox, y, 12, 10);
        hc.strokeRect(x + ox, y, 12, 10);
      }
    }

    // Sleek horizontal chrome/satin bar & central emblem oval
    a.fillStyle = '#d1d9e4';
    a.fillRect(6, h * 0.45, w - 12, 12);
    hc.fillStyle = 'rgb(240,240,240)';
    hc.fillRect(6, h * 0.45, w - 12, 12);
    r.fillStyle = 'rgb(36,36,36)';
    r.fillRect(6, h * 0.45, w - 12, 12);

    a.fillStyle = '#e2e8f0';
    a.beginPath();
    a.arc(w * 0.5, h * 0.5, 22, 0, Math.PI * 2);
    a.fill();
    a.fillStyle = '#1e293b';
    a.beginPath();
    a.arc(w * 0.5, h * 0.5, 16, 0, Math.PI * 2);
    a.fill();

    const set: VehiclePbrTextureSet = {
      map: makeCanvasTexture(aCan, true, 4),
      normalMap: buildNormalFromHeightCanvas(hCan, 2.4),
      roughnessMap: makeCanvasTexture(rCan, false, 4),
    };
    this.pbrCache.set(key, set);
    return set;
  }

  /**
   * Mercosul Brazil license plate texture.
   */
  getLicensePlateTexture(): THREE.CanvasTexture | null {
    const key = 'plate_mercosul';
    const existing = this.texCache.get(key);
    if (existing) return existing;

    const w = 192;
    const h = 64;
    const pair = createCanvas2D(w, h);
    if (!pair) return null;
    const { canvas, ctx } = pair;

    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, w, h);

    // Mercosul blue top band
    ctx.fillStyle = '#1d4ed8';
    ctx.fillRect(4, 4, w - 8, 15);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(14, 8, 22, 7);

    // Outer dark border
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, w - 4, h - 4);

    // Stamped alphanumeric blocks
    ctx.fillStyle = '#0f172a';
    const blocks = [18, 40, 62, 92, 114, 136, 158];
    for (let i = 0; i < blocks.length; i++) {
      ctx.fillRect(blocks[i], 26, 14, 28);
      if (i % 2 === 0) {
        ctx.fillStyle = '#f1f5f9';
        ctx.fillRect(blocks[i] + 4, 33, 6, 14);
        ctx.fillStyle = '#0f172a';
      }
    }

    const tex = makeCanvasTexture(canvas, true, 4);
    this.texCache.set(key, tex);
    return tex;
  }

  /**
   * Corrugated ribbed metal siding + rivets + lower DOT conspicuity tape for Baú & Carreta trailers.
   */
  getCargoBoxTextures(): VehiclePbrTextureSet | null {
    const key = 'cargo_corrugated';
    const existing = this.pbrCache.get(key);
    if (existing) return existing;

    const size = 512;
    const aPair = createCanvas2D(size, size);
    const hPair = createCanvas2D(size, size);
    const rPair = createCanvas2D(size, size);
    if (!aPair || !hPair || !rPair) return null;

    const { canvas: aCan, ctx: a } = aPair;
    const { canvas: hCan, ctx: h } = hPair;
    const { canvas: rCan, ctx: r } = rPair;

    a.fillStyle = '#eef2f6';
    a.fillRect(0, 0, size, size);
    h.fillStyle = 'rgb(145,145,145)';
    h.fillRect(0, 0, size, size);
    r.fillStyle = 'rgb(112,112,112)';
    r.fillRect(0, 0, size, size);

    // Vertical corrugated aluminum ribs
    for (let x = 0; x < size; x += 16) {
      const g = a.createLinearGradient(x, 0, x + 16, 0);
      g.addColorStop(0, 'rgba(180,190,202,0.55)');
      g.addColorStop(0.25, 'rgba(255,255,255,0.2)');
      g.addColorStop(0.5, 'rgba(215,222,232,0.45)');
      g.addColorStop(0.85, 'rgba(145,156,172,0.45)');
      g.addColorStop(1, 'rgba(180,190,202,0.55)');
      a.fillStyle = g;
      a.fillRect(x, 0, 16, size);

      h.fillStyle = 'rgb(205,205,205)';
      h.fillRect(x + 2, 0, 6, size);
      h.fillStyle = 'rgb(95,95,95)';
      h.fillRect(x + 10, 0, 5, size);

      // Rivet dots top & bottom
      a.fillStyle = '#94a3b8';
      a.fillRect(x + 4, 14, 3, 3);
      a.fillRect(x + 4, size - 28, 3, 3);
    }

    // Bottom scuff rail + red/white reflective conspicuity tape
    a.fillStyle = '#cbd5e1';
    a.fillRect(0, size - 36, size, 36);
    for (let x = 0; x < size; x += 32) {
      a.fillStyle = (x / 32) % 2 === 0 ? '#dc2626' : '#f8fafc';
      a.fillRect(x, size - 22, 28, 8);
    }

    // Top aluminum header extrusion
    a.fillStyle = '#cbd5e1';
    a.fillRect(0, 0, size, 18);

    const set: VehiclePbrTextureSet = {
      map: makeCanvasTexture(aCan, true, 6),
      normalMap: buildNormalFromHeightCanvas(hCan, 2.5),
      roughnessMap: makeCanvasTexture(rCan, false, 4),
    };
    this.pbrCache.set(key, set);
    return set;
  }

  /**
   * Fire truck metallic roll-up shutter equipment lockers texture.
   */
  getFireShutterTextures(): VehiclePbrTextureSet | null {
    const key = 'fire_shutter';
    const existing = this.pbrCache.get(key);
    if (existing) return existing;

    const size = 256;
    const aPair = createCanvas2D(size, size);
    const hPair = createCanvas2D(size, size);
    const rPair = createCanvas2D(size, size);
    if (!aPair || !hPair || !rPair) return null;

    const { canvas: aCan, ctx: a } = aPair;
    const { canvas: hCan, ctx: h } = hPair;
    const { canvas: rCan, ctx: r } = rPair;

    a.fillStyle = '#cbd5e1';
    a.fillRect(0, 0, size, size);
    h.fillStyle = 'rgb(150,150,150)';
    h.fillRect(0, 0, size, size);
    r.fillStyle = 'rgb(75,75,75)';
    r.fillRect(0, 0, size, size);

    // Horizontal aluminum shutter slats
    for (let y = 0; y < size; y += 12) {
      a.fillStyle = '#94a3b8';
      a.fillRect(0, y, size, 3);
      a.fillStyle = '#e2e8f0';
      a.fillRect(0, y + 3, size, 6);
      h.fillStyle = 'rgb(85,85,85)';
      h.fillRect(0, y, size, 3);
      h.fillStyle = 'rgb(205,205,205)';
      h.fillRect(0, y + 3, size, 7);
    }

    // Vertical bay dividers
    for (const bx of [size * 0.33, size * 0.66]) {
      a.fillStyle = '#b91c1c';
      a.fillRect(bx - 5, 0, 10, size);
      h.fillStyle = 'rgb(230,230,230)';
      h.fillRect(bx - 5, 0, 10, size);
    }

    const set: VehiclePbrTextureSet = {
      map: makeCanvasTexture(aCan, true, 4),
      normalMap: buildNormalFromHeightCanvas(hCan, 2.5),
      roughnessMap: makeCanvasTexture(rCan, false, 4),
    };
    this.pbrCache.set(key, set);
    return set;
  }

  /**
   * Bus framed individual side windows + mullions texture.
   */
  getBusWindowsTexture(): THREE.CanvasTexture | null {
    const key = 'bus_windows';
    const existing = this.texCache.get(key);
    if (existing) return existing;

    const w = 512;
    const h = 128;
    const pair = createCanvas2D(w, h);
    if (!pair) return null;
    const { canvas, ctx } = pair;

    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#0a121d');
    bg.addColorStop(0.35, '#193048');
    bg.addColorStop(0.55, '#254566');
    bg.addColorStop(1, '#090f18');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Individual window mullions / pillars
    ctx.fillStyle = '#06080d';
    ctx.fillRect(0, 0, w, 12);
    ctx.fillRect(0, h - 12, w, 12);
    for (let x = 0; x <= w; x += 64) {
      ctx.fillRect(x - 4, 0, 8, h);
    }
    // Upper sliding transom bar
    ctx.fillStyle = 'rgba(10,14,20,0.75)';
    ctx.fillRect(0, h * 0.28, w, 4);

    const tex = makeCanvasTexture(canvas, true, 6);
    this.texCache.set(key, tex);
    return tex;
  }

  /**
   * Dump truck gravel/earth load texture.
   */
  getGravelTexture(): THREE.CanvasTexture | null {
    const key = 'gravel_load';
    const existing = this.texCache.get(key);
    if (existing) return existing;

    const size = 256;
    const pair = createCanvas2D(size, size);
    if (!pair) return null;
    const { canvas, ctx } = pair;

    ctx.fillStyle = '#6e675f';
    ctx.fillRect(0, 0, size, size);
    let s = 4421;
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0xffffffff;
    };
    const tones = ['#57534e', '#78716c', '#8c847a', '#44403c', '#a8a29e'];
    for (let i = 0; i < 2400; i++) {
      ctx.fillStyle = tones[Math.floor(rand() * tones.length)];
      const r = 1.5 + rand() * 3.5;
      ctx.fillRect(rand() * size, rand() * size, r, r);
    }

    const tex = makeCanvasTexture(canvas, true, 4);
    this.texCache.set(key, tex);
    return tex;
  }

  disposeAll(): void {
    this.pbrCache.forEach((set) => {
      set.map.dispose();
      set.normalMap.dispose();
      set.roughnessMap.dispose();
    });
    this.pbrCache.clear();

    this.texCache.forEach((t) => t.dispose());
    this.texCache.clear();

    this.emissiveCache.forEach((e) => {
      e.map.dispose();
      e.emissiveMap.dispose();
    });
    this.emissiveCache.clear();
  }
}

export const vehicleTextureFactory = new VehicleTextureFactoryService();
