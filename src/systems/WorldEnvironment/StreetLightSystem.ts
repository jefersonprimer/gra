import type Phaser from 'phaser';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import { proceduralMaterialLibrary } from '../ProceduralWorldGenerator/MaterialLibrary';
import type { TimeScheduleConfig } from './EnvironmentTypes';

export interface LightFactors {
  streetLightFactor: number;
  buildingWindowFactor: number;
  commercialSignFactor: number;
  vehicleHeadlightFactor: number;
}

interface GlowPoint {
  x: number;
  y: number;
  scale: number;
  kind: 'street' | 'gas' | 'sign';
}

const MAX_GLOW_POOL = 52;
const TEX_STREET_GLOW = 'env_streetlight_glow';
const BLEND_MODE_ADD = 1; // Phaser.BlendModes.ADD

function smoothstepRange(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Automatic night lighting controller:
 * - Gradually ramps ON during dusk (anoitecer) and OFF during dawn (amanhecer)
 * - Drives shared 3D emissive materials (streetlights, lit windows, signs, gas canopies)
 * - Manages pooled additive ground light pools in Phaser without extra PointLights
 */
export class StreetLightSystem {
  private scene: Phaser.Scene | null = null;
  private glowPool: Phaser.GameObjects.Image[] = [];
  private lightPoints: GlowPoint[] = [];

  static computeLightFactors(
    minutesOfDay: number,
    schedule: TimeScheduleConfig,
    opts: { fogDensity: number; stormIntensity: number; cloudCoverage: number }
  ): LightFactors {
    const m = ((minutesOfDay % 1440) + 1440) % 1440;

    // Dusk ramp ON: 17:45 -> 19:15 (around sunsetMinutes..duskMinutes)
    const duskStart = schedule.sunsetMinutes + 10;
    const duskEnd = schedule.duskMinutes + 15;
    // Dawn ramp OFF: 05:10 -> 06:30
    const dawnOffStart = schedule.firstLightMinutes + 35;
    const dawnOffEnd = schedule.dawnMinutes + 30;

    let nightCurve = 0;
    if (m >= duskStart) {
      nightCurve = smoothstepRange(duskStart, duskEnd, m);
    } else if (m <= dawnOffEnd) {
      nightCurve = 1 - smoothstepRange(dawnOffStart, dawnOffEnd, m);
    }

    const badWeatherBoost = Math.min(
      0.85,
      opts.stormIntensity * 0.65 + Math.max(0, opts.fogDensity - 0.32) * 0.9
    );

    const streetLightFactor = Math.max(nightCurve, badWeatherBoost * 0.6);
    const commercialSignFactor = Math.max(nightCurve, badWeatherBoost * 0.72);
    // Lit building windows stay bright through evening & taper gently late in madrugada
    const lateNightWindowMod =
      m >= 60 && m < schedule.firstLightMinutes ? 0.68 : 1.0;
    const buildingWindowFactor =
      Math.max(nightCurve, badWeatherBoost * 0.55) * lateNightWindowMod;

    // Vehicle headlights turn on earlier in twilight and strongly in fog/storms
    const vehicleHeadlightFactor = Math.max(
      nightCurve,
      opts.fogDensity > 0.35 ? Math.min(1, (opts.fogDensity - 0.2) * 1.3) : 0,
      opts.stormIntensity * 0.95
    );

    return {
      streetLightFactor,
      buildingWindowFactor,
      commercialSignFactor,
      vehicleHeadlightFactor,
    };
  }

  attachScene(scene: Phaser.Scene, map: CityMapData): void {
    this.detachScene();
    this.scene = scene;
    this.ensureGlowTexture(scene);

    // Collect static streetlamp & commercial illumination anchors once per map
    this.lightPoints = [];
    for (const u of map.proceduralWorld?.urbanObjects ?? []) {
      if (u.kind === 'streetlight') {
        const lampX = u.x + Math.cos(u.rotation) * 6.5;
        const lampY = u.y + Math.sin(u.rotation) * 6.5;
        this.lightPoints.push({ x: lampX, y: lampY, scale: 1.05, kind: 'street' });
      }
    }
    for (const pump of map.gasPumps) {
      this.lightPoints.push({ x: pump.x, y: pump.y, scale: 1.45, kind: 'gas' });
    }
    for (const b of map.proceduralWorld?.buildings ?? []) {
      if (b.category === 'commercial' || b.archetype === 'hospital' || b.archetype === 'police_station') {
        this.lightPoints.push({
          x: b.x + Math.sin(b.rotation) * (b.d * 0.52),
          y: b.y + Math.cos(b.rotation) * (b.d * 0.52),
          scale: 1.25,
          kind: 'sign',
        });
      }
    }

    for (let i = 0; i < MAX_GLOW_POOL; i++) {
      const sp = scene.add
        .image(0, 0, TEX_STREET_GLOW)
        .setDepth(4)
        .setBlendMode(BLEND_MODE_ADD)
        .setVisible(false);
      this.glowPool.push(sp);
    }
  }

  update(
    factors: LightFactors,
    lightningFlash: number,
    camX: number,
    camY: number,
    viewW: number,
    viewH: number
  ): void {
    // 1. Update shared Three.js materials (O(1))
    proceduralMaterialLibrary.setNightLightFactors(
      factors.streetLightFactor,
      factors.buildingWindowFactor,
      factors.commercialSignFactor
    );

    // 2. Update pooled Phaser additive light pools on roads/sidewalks
    if (!this.scene || this.glowPool.length === 0) return;

    const baseAlpha = Math.max(0, factors.streetLightFactor * 0.42 - lightningFlash * 0.12);
    if (baseAlpha < 0.025) {
      for (const sp of this.glowPool) sp.setVisible(false);
      return;
    }

    const halfW = viewW * 0.62;
    const halfH = viewH * 0.62;
    let used = 0;

    for (let i = 0; i < this.lightPoints.length && used < this.glowPool.length; i++) {
      const pt = this.lightPoints[i];
      if (Math.abs(pt.x - camX) > halfW || Math.abs(pt.y - camY) > halfH) continue;
      const sp = this.glowPool[used++];
      sp.setPosition(pt.x, pt.y);
      sp.setScale(pt.scale * (0.9 + factors.streetLightFactor * 0.25));
      if (pt.kind === 'gas') {
        sp.setTint(0xfef3c7);
        sp.setAlpha(baseAlpha * 1.1);
      } else if (pt.kind === 'sign') {
        sp.setTint(0xfde68a);
        sp.setAlpha(baseAlpha * 0.72 * factors.commercialSignFactor);
      } else {
        sp.setTint(0xfbbf24);
        sp.setAlpha(baseAlpha);
      }
      sp.setVisible(true);
    }

    for (let i = used; i < this.glowPool.length; i++) {
      this.glowPool[i].setVisible(false);
    }
  }

  private ensureGlowTexture(scene: Phaser.Scene): void {
    if (scene.textures.exists(TEX_STREET_GLOW)) return;
    const size = 128;
    const canvasTex = scene.textures.createCanvas(TEX_STREET_GLOW, size, size);
    if (!canvasTex) return;
    const ctx = canvasTex.getContext();
    const cx = size * 0.5;
    const grad = ctx.createRadialGradient(cx, cx, 2, cx, cx, cx);
    grad.addColorStop(0, 'rgba(255, 244, 200, 0.95)');
    grad.addColorStop(0.32, 'rgba(251, 191, 36, 0.45)');
    grad.addColorStop(0.7, 'rgba(245, 158, 11, 0.12)');
    grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    canvasTex.refresh();
  }

  detachScene(): void {
    for (const sp of this.glowPool) sp.destroy();
    this.glowPool = [];
    this.lightPoints = [];
    this.scene = null;
  }
}
