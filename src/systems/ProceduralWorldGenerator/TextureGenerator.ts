import * as THREE from 'three';
import type { ProceduralMaterialKind } from './ProceduralWorldTypes';

export interface ProceduralTextureSet {
  map: THREE.Texture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  aoMap: THREE.DataTexture;
  metalnessMap?: THREE.DataTexture;
}

export function createSeededRng(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  let h = (px * 374761393 + py * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/**
 * Tileable 2D value noise in normalized UV [0..1] space with periodic boundary wrap.
 */
export function tileableValueNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);

  const a = hash2Periodic(ix, iy, period, seed);
  const b = hash2Periodic(ix + 1, iy, period, seed);
  const c = hash2Periodic(ix, iy + 1, period, seed);
  const d = hash2Periodic(ix + 1, iy + 1, period, seed);

  const ab = a + (b - a) * fx;
  const cd = c + (d - c) * fx;
  return ab + (cd - ab) * fy;
}

export function tileableFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += tileableValueNoise(u, v, freq, seed + i * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return norm > 0 ? sum / norm : 0.5;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

/**
 * Procedural seamless PBR texture generator:
 * Produces Base Color (sRGB), Normal Map, Roughness Map, Ambient Occlusion (AO) Map,
 * and optional Metalness Map for architectural facades.
 */
export class ProceduralTextureGenerator {
  private cache = new Map<string, ProceduralTextureSet>();
  private anisotropy = 8;

  setMaxAnisotropy(maxAniso: number): void {
    this.anisotropy = Math.max(1, Math.min(16, maxAniso));
    this.cache.forEach((set) => {
      set.map.anisotropy = this.anisotropy;
      set.map.needsUpdate = true;
    });
  }

  getTextureSet(kind: ProceduralMaterialKind, seed = 101, size = 512): ProceduralTextureSet {
    const key = `${kind}:${seed}:${size}`;
    const existing = this.cache.get(key);
    if (existing) return existing;

    const total = size * size;
    const heightField = new Float32Array(total);
    const roughField = new Float32Array(total);
    const aoField = new Float32Array(total);
    const metalField = kind === 'facade' ? new Float32Array(total) : null;
    const rgba = new Uint8ClampedArray(total * 4);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = y * size + x;
        const p = idx * 4;
        const nLow = tileableFbm(u, v, 4, 3, seed);
        const nMid = tileableFbm(u, v, 12, 3, seed + 313);
        const nFine = tileableValueNoise(u, v, 36, seed + 701);
        const nMicro = tileableValueNoise(u, v, 72, seed + 1201);

        let r = 180;
        let g = 180;
        let b = 180;
        let h = 0.5;
        let rough = 0.78;
        let ao = 1.0;
        let metal = 0.0;

        switch (kind) {
          case 'asphalt': {
            const grain = nMicro * 0.4 + nFine * 0.35 + nMid * 0.25;
            const speckle = nMicro > 0.84 ? 24 : nMicro < 0.14 ? -14 : 0;
            const base = 42 + grain * 28 + speckle;
            r = base;
            g = base + 2;
            b = base + 5;
            h = grain * 0.52 + (nMicro > 0.82 ? 0.24 : 0);
            rough = 0.86 - grain * 0.16;
            ao = 0.78 + grain * 0.22;
            break;
          }
          case 'parking': {
            const grain = nFine * 0.45 + nMid * 0.4 + nLow * 0.15;
            const lineMask = u < 0.04 || u > 0.96 ? 1 : 0;
            if (lineMask) {
              r = 224;
              g = 184;
              b = 54;
              h = 0.62;
              rough = 0.62;
              ao = 0.95;
            } else {
              const base = 54 + grain * 26;
              r = base;
              g = base + 3;
              b = base + 6;
              h = grain * 0.44;
              rough = 0.84;
              ao = 0.82 + grain * 0.18;
            }
            break;
          }
          case 'concrete': {
            const slabU = Math.abs(((u * 2) % 1) - 0.5) > 0.484;
            const slabV = Math.abs(((v * 2) % 1) - 0.5) > 0.484;
            const seam = slabU || slabV;
            const tieHole =
              Math.abs(((u * 2) % 1) - 0.2) < 0.022 && Math.abs(((v * 2) % 1) - 0.25) < 0.022;
            const stain = (nLow - 0.5) * 30 + (nMid - 0.5) * 20 + (nFine - 0.5) * 14;
            const base = (seam ? 112 : tieHole ? 94 : 168) + stain;
            r = base;
            g = base + 1;
            b = base + 2;
            h = seam ? 0.14 : tieHole ? 0.1 : 0.54 + stain * 0.008;
            rough = seam ? 0.96 : 0.78 + (nMid - 0.5) * 0.14;
            ao = seam ? 0.5 : tieHole ? 0.44 : 0.85 + nLow * 0.15;
            break;
          }
          case 'sidewalk': {
            // Interlocking Brazilian concrete pavers (bloquetes)
            const cols = 8;
            const rows = 12;
            const rIdx = Math.floor(v * rows);
            const tu = ((u * cols + (rIdx % 2) * 0.5) % 1 + 1) % 1;
            const tv = (v * rows) % 1;
            const tileIdx = Math.floor(u * cols + rIdx * 0.5) + rIdx * cols;
            const tileShift = (hash2Periodic(tileIdx, 1, 64, seed) - 0.5) * 20;
            const grout = tu < 0.06 || tv < 0.075 || tu > 0.94 || tv > 0.925;
            const bevel = tu < 0.11 || tv < 0.13 ? 10 : 0;
            const base = grout ? 98 : 178 + tileShift + bevel + (nFine - 0.5) * 14;
            r = base + 4;
            g = base + 1;
            b = base - 4;
            h = grout ? 0.1 : 0.68 + bevel * 0.01 + (nFine - 0.5) * 0.12;
            rough = grout ? 0.96 : 0.74;
            ao = grout ? 0.46 : 0.86 + (nFine - 0.5) * 0.12;
            break;
          }
          case 'grass': {
            // Layered leaf-cluster & turf detail so tree canopies and lawns look dense and organic
            const clusterA = tileableValueNoise(u, v, 14, seed + 41);
            const clusterB = tileableValueNoise(u + 0.07, v - 0.05, 28, seed + 89);
            const leafPattern = Math.sin(u * Math.PI * 2 * 16 + nLow * 5) * Math.cos(v * Math.PI * 2 * 16 + nMid * 5);
            const canopyLight = clusterA * 0.45 + clusterB * 0.35 + (leafPattern * 0.5 + 0.5) * 0.2;
            const vein = (nMicro - 0.5) * 24 + (nFine - 0.5) * 18;
            const sunTip = canopyLight > 0.68 ? (canopyLight - 0.68) * 95 : 0;
            r = 46 + canopyLight * 52 + vein * 0.45 + sunTip * 0.8;
            g = 86 + canopyLight * 74 + vein + sunTip;
            b = 26 + canopyLight * 28 + vein * 0.25;
            h = 0.24 + canopyLight * 0.56 + nMicro * 0.2;
            rough = 0.84 - canopyLight * 0.14;
            ao = 0.58 + canopyLight * 0.42;
            break;
          }
          case 'dirt': {
            const clump = nLow * 0.5 + nMid * 0.35 + nFine * 0.15;
            const pebble = nMicro > 0.85 ? 26 : 0;
            r = 114 + clump * 42 + pebble;
            g = 80 + clump * 30 + pebble * 0.8;
            b = 52 + clump * 22 + pebble * 0.6;
            h = clump * 0.62 + (pebble > 0 ? 0.25 : 0);
            rough = 0.92;
            ao = 0.74 + clump * 0.26;
            break;
          }
          case 'stone': {
            const cellU = u * 4 + (Math.floor(v * 4) % 2) * 0.5;
            const cu = ((cellU % 1) + 1) % 1;
            const cv = (v * 4) % 1;
            const mortar = cu < 0.075 || cv < 0.085;
            const tint = hash2Periodic(Math.floor(cellU), Math.floor(v * 4), 16, seed) * 30;
            const base = mortar ? 82 : 128 + tint + (nMid - 0.5) * 28;
            r = base + 5;
            g = base + 2;
            b = base - 2;
            h = mortar ? 0.1 : 0.74 + (nMid - 0.5) * 0.24;
            rough = mortar ? 0.96 : 0.8;
            ao = mortar ? 0.44 : 0.82 + nMid * 0.18;
            break;
          }
          case 'wall': {
            // Brazilian architectural stucco / reboco with crisp micro-trowel relief & natural base shading
            const plaster = (nLow - 0.5) * 14 + (nMid - 0.5) * 14 + (nFine - 0.5) * 10 + (nMicro - 0.5) * 9;
            const dripNoise = tileableValueNoise(u, 0.2, 16, seed + 555);
            const dampHeight = 0.12 + dripNoise * 0.08;
            const grime = v < dampHeight ? (1 - v / dampHeight) * 38 : 0;
            const base = 240 + plaster - grime;
            r = base;
            g = base - grime * 0.05;
            b = base - 3 - grime * 0.1;
            h = 0.5 + (nMid - 0.5) * 0.24 + (nMicro - 0.5) * 0.2;
            rough = 0.82 + (grime > 0 ? 0.08 : 0);
            ao = v < dampHeight ? 0.78 + (v / dampHeight) * 0.2 : 0.96;
            break;
          }
          case 'roof': {
            // Deeply sculpted overlapping Brazilian ceramic barrel tiles (telha colonial / romana)
            const ribs = 10;
            const rows = 8;
            const ribPhase = (u * ribs) % 1;
            const ribWave = Math.sin(ribPhase * Math.PI);
            const rv = (v * rows) % 1;
            const rowLip = rv < 0.15;
            const ribShadow = Math.min(ribPhase, 1 - ribPhase) < 0.08;
            const overlapShade = rowLip ? -46 : (1 - rv) * 18;
            const moss = nLow > 0.76 && nMid > 0.64 ? -22 : 0;
            const tileShift = (hash2Periodic(Math.floor(u * ribs), Math.floor(v * rows), 32, seed) - 0.5) * 22;
            const shade = 196 + ribWave * 48 + (nLow - 0.5) * 18 + overlapShade + tileShift + moss - (ribShadow ? 18 : 0);
            r = shade;
            g = shade * 0.94 + (moss < 0 ? 12 : 0);
            b = shade * 0.89;
            h = 0.22 + ribWave * 0.62 + (rowLip ? -0.26 : rv * 0.14);
            rough = 0.66 + (1 - ribWave) * 0.18 + (moss < 0 ? 0.14 : 0);
            ao = rowLip ? 0.38 : ribShadow ? 0.52 : 0.68 + ribWave * 0.32;
            break;
          }
          case 'brick': {
            const cols = 4;
            const rows = 8;
            const rowIdx = Math.floor(v * rows);
            const bu = ((u * cols + (rowIdx % 2) * 0.5) % 1 + 1) % 1;
            const bv = (v * rows) % 1;
            const mortar = bu < 0.065 || bv < 0.11;
            if (mortar) {
              const mNoise = (nFine - 0.5) * 18;
              r = 178 + mNoise;
              g = 172 + mNoise;
              b = 160 + mNoise;
              h = 0.12;
              rough = 0.95;
              ao = 0.48;
            } else {
              const vary = hash2Periodic(Math.floor(u * cols + rowIdx * 0.5), rowIdx, 32, seed);
              const grain = (nMicro - 0.5) * 22;
              r = 160 + vary * 48 + grain;
              g = 72 + vary * 28 + grain * 0.6;
              b = 50 + vary * 20 + grain * 0.5;
              h = 0.76 + (nMid - 0.5) * 0.2;
              rough = 0.84;
              ao = 0.82 + vary * 0.18;
            }
            break;
          }
          case 'wood': {
            const planks = 6;
            const pu = (u * planks) % 1;
            const plankId = Math.floor(u * planks);
            const warp = (nLow - 0.5) * 16 + (nMid - 0.5) * 8;
            const grain = Math.sin(v * 34 + warp + plankId * 3.7) * 0.5 + 0.5;
            const groove = pu < 0.065 || Math.abs(Math.sin(u * Math.PI * 12 + nLow * 3)) < 0.06;
            const tone = (hash2Periodic(plankId, 3, 32, seed) - 0.5) * 28;
            const base = groove ? 54 : 140 + tone + grain * 30;
            r = base;
            g = base * 0.72;
            b = base * 0.46;
            h = groove ? 0.1 : 0.58 + grain * 0.28;
            rough = groove ? 0.96 : 0.74;
            ao = groove ? 0.42 : 0.78 + grain * 0.22;
            break;
          }
          case 'facade': {
            const panesX = 4;
            const panesY = 4;
            const fu = (u * panesX) % 1;
            const fv = (v * panesY) % 1;
            const mullion = fu < 0.08 || fv < 0.095 || fu > 0.92 || fv > 0.905;
            const spandrel = fv < 0.23 && !mullion;
            if (mullion) {
              const frame = 188 + (nMid - 0.5) * 14;
              r = frame;
              g = frame + 5;
              b = frame + 10;
              h = 0.86;
              rough = 0.32;
              ao = 0.88;
              metal = 0.84;
            } else if (spandrel) {
              r = 40 + nLow * 16;
              g = 52 + nLow * 16;
              b = 68 + nLow * 18;
              h = 0.46;
              rough = 0.5;
              ao = 0.72;
              metal = 0.38;
            } else {
              const paneIdx = Math.floor(u * panesX) + Math.floor(v * panesY) * panesX;
              const blindMask = hash2Periodic(paneIdx, 7, 32, seed) > 0.52 && fv > 0.62 ? 1 : 0;
              const skyGrad = 0.45 + (1 - fv) * 0.45 + (nLow - 0.5) * 0.14;
              r = 62 + skyGrad * 58 + blindMask * 26;
              g = 112 + skyGrad * 68 + blindMask * 24;
              b = 156 + skyGrad * 76 + blindMask * 16;
              h = 0.2;
              rough = 0.08;
              ao = 0.92;
              metal = 0.72;
            }
            break;
          }
        }

        rgba[p] = clampByte(r);
        rgba[p + 1] = clampByte(g);
        rgba[p + 2] = clampByte(b);
        rgba[p + 3] = 255;
        heightField[idx] = h;
        roughField[idx] = rough;
        aoField[idx] = ao;
        if (metalField) metalField[idx] = metal;
      }
    }

    let map: THREE.Texture;
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const img = ctx.createImageData(size, size);
        img.data.set(rgba);
        ctx.putImageData(img, 0, 0);
      }
      const cTex = new THREE.CanvasTexture(canvas);
      cTex.colorSpace = THREE.SRGBColorSpace;
      map = cTex;
    } else {
      const dTex = new THREE.DataTexture(new Uint8Array(rgba), size, size, THREE.RGBAFormat);
      dTex.colorSpace = THREE.SRGBColorSpace;
      dTex.needsUpdate = true;
      map = dTex;
    }

    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = this.anisotropy;

    const normalBytes = new Uint8Array(total * 4);
    const roughBytes = new Uint8Array(total * 4);
    const aoBytes = new Uint8Array(total * 4);
    const metalBytes = metalField ? new Uint8Array(total * 4) : null;
    const strength =
      kind === 'roof' || kind === 'stone' || kind === 'brick'
        ? 3.8
        : kind === 'wood' || kind === 'grass'
          ? 2.9
          : 2.1;

    for (let y = 0; y < size; y++) {
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size;
        const xp = (x + 1) % size;
        const idx = y * size + x;
        const p = idx * 4;

        const dx = (heightField[y * size + xp] - heightField[y * size + xm]) * strength;
        const dy = (heightField[yp * size + x] - heightField[ym * size + x]) * strength;
        const invLen = 1 / Math.sqrt(dx * dx + dy * dy + 1);
        const nx = -dx * invLen;
        const ny = -dy * invLen;
        const nz = invLen;

        normalBytes[p] = clampByte((nx * 0.5 + 0.5) * 255);
        normalBytes[p + 1] = clampByte((ny * 0.5 + 0.5) * 255);
        normalBytes[p + 2] = clampByte((nz * 0.5 + 0.5) * 255);
        normalBytes[p + 3] = 255;

        const rv = clampByte(roughField[idx] * 255);
        roughBytes[p] = rv;
        roughBytes[p + 1] = rv;
        roughBytes[p + 2] = rv;
        roughBytes[p + 3] = 255;

        const av = clampByte(aoField[idx] * 255);
        aoBytes[p] = av;
        aoBytes[p + 1] = av;
        aoBytes[p + 2] = av;
        aoBytes[p + 3] = 255;

        if (metalBytes && metalField) {
          const mv = clampByte(metalField[idx] * 255);
          metalBytes[p] = mv;
          metalBytes[p + 1] = mv;
          metalBytes[p + 2] = mv;
          metalBytes[p + 3] = 255;
        }
      }
    }

    const normalMap = new THREE.DataTexture(normalBytes, size, size, THREE.RGBAFormat);
    normalMap.wrapS = THREE.RepeatWrapping;
    normalMap.wrapT = THREE.RepeatWrapping;
    normalMap.colorSpace = THREE.NoColorSpace;
    normalMap.needsUpdate = true;

    const roughnessMap = new THREE.DataTexture(roughBytes, size, size, THREE.RGBAFormat);
    roughnessMap.wrapS = THREE.RepeatWrapping;
    roughnessMap.wrapT = THREE.RepeatWrapping;
    roughnessMap.colorSpace = THREE.NoColorSpace;
    roughnessMap.needsUpdate = true;

    const aoMap = new THREE.DataTexture(aoBytes, size, size, THREE.RGBAFormat);
    aoMap.wrapS = THREE.RepeatWrapping;
    aoMap.wrapT = THREE.RepeatWrapping;
    aoMap.colorSpace = THREE.NoColorSpace;
    aoMap.needsUpdate = true;

    let metalnessMap: THREE.DataTexture | undefined;
    if (metalBytes) {
      metalnessMap = new THREE.DataTexture(metalBytes, size, size, THREE.RGBAFormat);
      metalnessMap.wrapS = THREE.RepeatWrapping;
      metalnessMap.wrapT = THREE.RepeatWrapping;
      metalnessMap.colorSpace = THREE.NoColorSpace;
      metalnessMap.needsUpdate = true;
    }

    const set: ProceduralTextureSet = { map, normalMap, roughnessMap, aoMap, metalnessMap };
    this.cache.set(key, set);
    return set;
  }

  disposeAll(): void {
    this.cache.forEach((set) => {
      set.map.dispose();
      set.normalMap.dispose();
      set.roughnessMap.dispose();
      set.aoMap.dispose();
      set.metalnessMap?.dispose();
    });
    this.cache.clear();
  }
}

export const proceduralTextureGenerator = new ProceduralTextureGenerator();
