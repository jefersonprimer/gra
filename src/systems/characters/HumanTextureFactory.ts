import * as THREE from 'three';
import type { CharacterFabricPattern } from './CharacterTypes';

function canDraw2DCanvas(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const c = document.createElement('canvas');
    const ctx = c.getContext?.('2d') as CanvasRenderingContext2D | null;
    return Boolean(ctx && typeof ctx.createLinearGradient === 'function' && typeof ctx.arc === 'function');
  } catch {
    return false;
  }
}

class HumanTextureFactoryService {
  private textureCache = new Map<string, THREE.CanvasTexture>();
  private maxAnisotropy = 4;

  setMaxAnisotropy(aniso: number): void {
    this.maxAnisotropy = Math.max(1, aniso);
  }

  getFabricTexture(
    baseColor: string,
    accentColor: string,
    pattern: CharacterFabricPattern
  ): THREE.CanvasTexture | null {
    if (pattern === 'solid' || !canDraw2DCanvas()) return null;
    const key = `fab_${pattern}_${baseColor}_${accentColor}`;
    const existing = this.textureCache.get(key);
    if (existing) return existing;

    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = baseColor;
    ctx.fillRect(0, 0, size, size);

    if (pattern === 'denim') {
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      for (let y = 0; y < size; y += 2) {
        for (let x = (y % 4 === 0 ? 0 : 1); x < size; x += 4) {
          ctx.fillRect(x, y, 2, 1);
        }
      }
      ctx.fillStyle = 'rgba(0,0,0,0.09)';
      for (let y = 1; y < size; y += 3) {
        ctx.fillRect(0, y, size, 1);
      }
    } else if (pattern === 'plaid') {
      ctx.fillStyle = accentColor;
      ctx.globalAlpha = 0.28;
      for (let i = 0; i < size; i += 24) {
        ctx.fillRect(i, 0, 7, size);
        ctx.fillRect(0, i, size, 7);
      }
      ctx.fillStyle = '#09090b';
      ctx.globalAlpha = 0.22;
      for (let i = 12; i < size; i += 24) {
        ctx.fillRect(i, 0, 3, size);
        ctx.fillRect(0, i, size, 3);
      }
      ctx.globalAlpha = 1;
    } else if (pattern === 'sport_stripe') {
      ctx.fillStyle = accentColor;
      ctx.fillRect(0, size * 0.44, size, 12);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(0, size * 0.39, size, 3);
      ctx.fillRect(0, size * 0.56, size, 3);
    } else if (pattern === 'reflective_band') {
      ctx.fillStyle = accentColor;
      ctx.fillRect(0, size * 0.65, size, 16);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, size * 0.69, size, 8);
    } else if (pattern === 'tactical_molle') {
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      for (let y = 10; y < size; y += 16) {
        ctx.fillRect(0, y, size, 4);
      }
      ctx.fillStyle = accentColor;
      for (let y = 14; y < size; y += 16) {
        for (let x = 4; x < size; x += 20) {
          ctx.fillRect(x, y - 6, 12, 8);
        }
      }
    } else if (pattern === 'knit') {
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1.5;
      for (let y = 0; y < size; y += 8) {
        for (let x = 0; x < size; x += 8) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + 4, y + 6);
          ctx.lineTo(x + 8, y);
          ctx.stroke();
        }
      }
    } else if (pattern === 'pinstripe') {
      ctx.fillStyle = 'rgba(255,255,255,0.13)';
      for (let x = 0; x < size; x += 10) {
        ctx.fillRect(x, 0, 1.5, size);
      }
    } else if (pattern === 'leather') {
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      for (let i = 0; i < 180; i++) {
        const px = (i * 47) % size;
        const py = (i * 83) % size;
        ctx.fillRect(px, py, 2, 2);
      }
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(0, 12, size, 4);
    } else if (pattern === 'paramedic_cross') {
      ctx.fillStyle = accentColor;
      ctx.fillRect(0, size * 0.68, size, 12);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(size * 0.44, size * 0.25, 14, 34);
      ctx.fillRect(size * 0.33, size * 0.36, 36, 12);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = this.maxAnisotropy;
    tex.needsUpdate = true;
    this.textureCache.set(key, tex);
    return tex;
  }

  getSkinTexture(skinColor: string): THREE.CanvasTexture | null {
    if (!canDraw2DCanvas()) return null;
    const key = `skin_${skinColor}`;
    const existing = this.textureCache.get(key);
    if (existing) return existing;

    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = skinColor;
    ctx.fillRect(0, 0, size, size);

    // Subtle warm cheek & nose undertone gradient + micro skin variation
    const grad = ctx.createRadialGradient(size * 0.5, size * 0.45, 4, size * 0.5, size * 0.5, size * 0.5);
    grad.addColorStop(0, 'rgba(255, 220, 200, 0.10)');
    grad.addColorStop(1, 'rgba(90, 40, 25, 0.12)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAnisotropy;
    tex.needsUpdate = true;
    this.textureCache.set(key, tex);
    return tex;
  }

  getHairTexture(hairColor: string): THREE.CanvasTexture | null {
    if (!canDraw2DCanvas()) return null;
    const key = `hair_${hairColor}`;
    const existing = this.textureCache.get(key);
    if (existing) return existing;

    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = hairColor;
    ctx.fillRect(0, 0, size, size);

    ctx.fillStyle = 'rgba(255,255,255,0.09)';
    for (let x = 0; x < size; x += 3) {
      ctx.fillRect(x, 0, 1, size);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.14)';
    for (let x = 1; x < size; x += 5) {
      ctx.fillRect(x, 0, 1, size);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = this.maxAnisotropy;
    tex.needsUpdate = true;
    this.textureCache.set(key, tex);
    return tex;
  }

  disposeAll(): void {
    this.textureCache.forEach((tex) => tex.dispose());
    this.textureCache.clear();
  }
}

export const humanTextureFactory = new HumanTextureFactoryService();
