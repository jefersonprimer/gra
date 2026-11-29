import * as THREE from 'three';
import type { ProceduralMaterialKind } from './ProceduralWorldTypes';

export interface ProceduralTextureSet {
  map: THREE.Texture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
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
 * Procedural seamless CanvasTexture + Normal/Roughness DataTexture generator.
 * Guarantees seamless tiling without external image assets.
 */
export class ProceduralTextureGenerator {
  private cache = new Map<string, ProceduralTextureSet>();

  getTextureSet(kind: ProceduralMaterialKind, seed = 101, size = 128): ProceduralTextureSet {
    const key = `${kind}:${seed}:${size}`;
    const existing = this.cache.get(key);
    if (existing) return existing;

    const heightField = new Float32Array(size * size);
    const roughField = new Float32Array(size * size);
    const rgba = new Uint8ClampedArray(size * size * 4);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = y * size + x;
        const p = idx * 4;
        const nLow = tileableFbm(u, v, 4, 3, seed);
        const nMid = tileableFbm(u, v, 12, 3, seed + 313);
        const nFine = tileableValueNoise(u, v, 32, seed + 701);

        let r = 180;
        let g = 180;
        let b = 180;
        let h = 0.5;
        let rough = 0.78;

        switch (kind) {
          case 'asphalt': {
            const grain = nFine * 0.5 + nMid * 0.35 + nLow * 0.15;
            const speckle = nFine > 0.82 ? 18 : nFine < 0.14 ? -14 : 0;
            const base = 42 + grain * 26 + speckle;
            r = base;
            g = base + 2;
            b = base + 6;
            h = grain * 0.45 + (nFine > 0.8 ? 0.2 : 0);
            rough = 0.86 - grain * 0.14;
            break;
          }
          case 'parking': {
            const grain = nFine * 0.45 + nMid * 0.4 + nLow * 0.15;
            const lineMask = u < 0.05 || u > 0.95 ? 1 : 0;
            if (lineMask) {
              r = 212;
              g = 175;
              b = 58;
              h = 0.6;
              rough = 0.65;
            } else {
              const base = 54 + grain * 24;
              r = base;
              g = base + 3;
              b = base + 7;
              h = grain * 0.4;
              rough = 0.84;
            }
            break;
          }
          case 'concrete': {
            const slabU = Math.abs(((u * 2) % 1) - 0.5) > 0.485;
            const slabV = Math.abs(((v * 2) % 1) - 0.5) > 0.485;
            const seam = slabU || slabV ? -26 : 0;
            const stain = (nLow - 0.5) * 28 + (nMid - 0.5) * 18 + (nFine - 0.5) * 10;
            const base = 154 + stain + seam;
            r = base;
            g = base + 2;
            b = base + 4;
            h = 0.5 + stain * 0.008 + (seam < 0 ? -0.25 : 0);
            rough = seam < 0 ? 0.95 : 0.82 + (nMid - 0.5) * 0.12;
            break;
          }
          case 'sidewalk': {
            // Brazilian cobblestone / concrete paver tiles (lajota/paver)
            const tiles = 6;
            const tu = (u * tiles) % 1;
            const tv = (v * tiles) % 1;
            const tileIdx = Math.floor(u * tiles) + Math.floor(v * tiles) * tiles;
            const tileShift = (hash2Periodic(tileIdx, 1, 64, seed) - 0.5) * 16;
            const grout = tu < 0.06 || tv < 0.06 || tu > 0.94 || tv > 0.94;
            const base = grout ? 92 : 146 + tileShift + (nFine - 0.5) * 14;
            r = base + 2;
            g = base + 1;
            b = base - 2;
            h = grout ? 0.15 : 0.65 + (nFine - 0.5) * 0.12;
            rough = grout ? 0.95 : 0.78;
            break;
          }
          case 'grass': {
            const patch = nLow * 0.55 + nMid * 0.3 + nFine * 0.15;
            const blade = (nFine - 0.5) * 24;
            r = 52 + patch * 34 + blade * 0.5;
            g = 96 + patch * 52 + blade;
            b = 42 + patch * 22 + blade * 0.3;
            h = 0.35 + patch * 0.4 + nFine * 0.25;
            rough = 0.9 - patch * 0.1;
            break;
          }
          case 'dirt': {
            const clump = nLow * 0.5 + nMid * 0.35 + nFine * 0.15;
            const pebble = nFine > 0.86 ? 20 : 0;
            r = 108 + clump * 40 + pebble;
            g = 78 + clump * 30 + pebble * 0.8;
            b = 52 + clump * 22 + pebble * 0.6;
            h = clump * 0.6 + (pebble > 0 ? 0.25 : 0);
            rough = 0.92;
            break;
          }
          case 'stone': {
            const cellU = u * 4 + (Math.floor(v * 4) % 2) * 0.5;
            const cu = ((cellU % 1) + 1) % 1;
            const cv = (v * 4) % 1;
            const mortar = cu < 0.08 || cv < 0.09;
            const tint = hash2Periodic(Math.floor(cellU), Math.floor(v * 4), 16, seed) * 26;
            const base = mortar ? 88 : 122 + tint + (nMid - 0.5) * 24;
            r = base + 4;
            g = base + 2;
            b = base - 2;
            h = mortar ? 0.12 : 0.68 + (nMid - 0.5) * 0.22;
            rough = mortar ? 0.96 : 0.84;
            break;
          }
          case 'wall': {
            // Painted stucco / reboco texture (white-ish neutral so material.color tints cleanly)
            const plaster = (nLow - 0.5) * 14 + (nMid - 0.5) * 12 + (nFine - 0.5) * 8;
            const grime = v < 0.12 ? (0.12 - v) * 90 : 0; // subtle base weathering
            const base = 236 + plaster - grime;
            r = base;
            g = base;
            b = base - 2;
            h = 0.5 + (nMid - 0.5) * 0.2 + (nFine - 0.5) * 0.15;
            rough = 0.86;
            break;
          }
          case 'roof': {
            // Brazilian ceramic roof tiles (telha colonial / romana)
            const ribs = 8;
            const rows = 5;
            const wave = Math.sin(u * Math.PI * 2 * ribs) * 0.5 + 0.5;
            const rowEdge = (v * rows) % 1 < 0.1 ? -28 : 0;
            const shade = 205 + wave * 40 + (nLow - 0.5) * 22 + rowEdge;
            r = shade;
            g = shade * 0.95;
            b = shade * 0.92;
            h = 0.35 + wave * 0.5 + (rowEdge < 0 ? -0.2 : 0);
            rough = 0.72 + (1 - wave) * 0.14;
            break;
          }
          case 'brick': {
            const cols = 4;
            const rows = 8;
            const rowIdx = Math.floor(v * rows);
            const bu = ((u * cols + (rowIdx % 2) * 0.5) % 1 + 1) % 1;
            const bv = (v * rows) % 1;
            const mortar = bu < 0.07 || bv < 0.12;
            if (mortar) {
              r = 178;
              g = 172;
              b = 162;
              h = 0.15;
              rough = 0.95;
            } else {
              const vary = hash2Periodic(Math.floor(u * cols + rowIdx * 0.5), rowIdx, 32, seed);
              const grain = (nFine - 0.5) * 16;
              r = 162 + vary * 44 + grain;
              g = 76 + vary * 24 + grain * 0.6;
              b = 54 + vary * 18 + grain * 0.5;
              h = 0.72 + (nMid - 0.5) * 0.15;
              rough = 0.86;
            }
            break;
          }
          case 'wood': {
            const planks = 5;
            const pu = (u * planks) % 1;
            const plankId = Math.floor(u * planks);
            const grain = Math.sin(v * 28 + nLow * 10 + plankId * 3) * 0.5 + 0.5;
            const gap = pu < 0.05;
            const tone = (hash2Periodic(plankId, 3, 32, seed) - 0.5) * 24;
            const base = gap ? 58 : 138 + tone + grain * 26;
            r = base;
            g = base * 0.74;
            b = base * 0.48;
            h = gap ? 0.1 : 0.55 + grain * 0.2;
            rough = gap ? 0.95 : 0.74;
            break;
          }
          case 'facade': {
            // Architectural glass/concrete curtain grid
            const panesX = 4;
            const panesY = 4;
            const fu = (u * panesX) % 1;
            const fv = (v * panesY) % 1;
            const mullion = fu < 0.1 || fv < 0.12 || fu > 0.9 || fv > 0.88;
            if (mullion) {
              const frame = 205 + (nMid - 0.5) * 16;
              r = frame;
              g = frame + 4;
              b = frame + 8;
              h = 0.8;
              rough = 0.55;
            } else {
              const skyGrad = 0.5 + (1 - fv) * 0.35 + (nLow - 0.5) * 0.2;
              r = 72 + skyGrad * 46;
              g = 112 + skyGrad * 58;
              b = 148 + skyGrad * 68;
              h = 0.22;
              rough = 0.16;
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
      }
    }

    // Build albedo texture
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
    map.anisotropy = 4;

    // Build normal map from tileable finite differences of heightField
    const normalBytes = new Uint8Array(size * size * 4);
    const roughBytes = new Uint8Array(size * size * 4);
    const strength = kind === 'roof' || kind === 'stone' || kind === 'brick' ? 3.0 : 1.8;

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

    const set: ProceduralTextureSet = { map, normalMap, roughnessMap };
    this.cache.set(key, set);
    return set;
  }

  disposeAll(): void {
    this.cache.forEach((set) => {
      set.map.dispose();
      set.normalMap.dispose();
      set.roughnessMap.dispose();
    });
    this.cache.clear();
  }
}

export const proceduralTextureGenerator = new ProceduralTextureGenerator();
