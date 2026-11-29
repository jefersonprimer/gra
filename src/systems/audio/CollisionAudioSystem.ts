import type { WeaponId } from '../../engine/core/Types';
import { AUDIO_ASSETS, audioAssetLoader } from './AudioAssetCatalog';
import type { SpatialAudioEngine } from './SpatialAudioEngine';

export class CollisionAudioSystem {
  private engine: SpatialAudioEngine;
  private preloaded = false;

  constructor(engine: SpatialAudioEngine) {
    this.engine = engine;
  }

  private ensurePreload(): void {
    if (this.preloaded) return;
    const ctx = this.engine.getContext();
    if (!ctx) return;
    this.preloaded = true;
    audioAssetLoader.preloadCategory(ctx, 'collisions');
  }

  playVehicleCollision(x: number, y: number, intensity = 0.65, includeGlass = false): void {
    this.ensurePreload();
    const clamped = Math.max(0.15, Math.min(1.2, intensity));
    const heavy = clamped > 0.55;
    const url = heavy ? AUDIO_ASSETS.collisions.crash_heavy : AUDIO_ASSETS.collisions.crash_light;

    this.engine.playSpatialAssetOrFallback(
      url,
      {
        x,
        y,
        zHeight: 6,
        bus: 'sfx',
        priority: heavy ? 'critical' : 'high',
        volume: Math.min(0.95, 0.35 + clamped * 0.55),
        pitchJitter: 0.08,
        refDistance: 105,
        maxDistance: 920,
        dedupeKey: `crash_${Math.round(x / 40)}_${Math.round(y / 40)}`,
        dedupeMs: 110,
      },
      (ctx, dest, _g, t0) => {
        const noise = this.engine.getPinkNoiseBuffer(0.32);
        if (!noise) return { stop: () => {} };
        const src = ctx.createBufferSource();
        src.buffer = noise;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(220 + clamped * 680, t0);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.32 * clamped, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.3);
        src.connect(lp).connect(g).connect(dest);
        src.start(t0);
        return { stop: () => { try { src.stop(); } catch {} }, durationSec: 0.32 };
      }
    );

    if (includeGlass && clamped > 0.62) {
      this.engine.playSpatialAssetOrFallback(AUDIO_ASSETS.collisions.glass_break, {
        x,
        y,
        zHeight: 7,
        bus: 'sfx',
        priority: 'medium',
        volume: Math.min(0.65, clamped * 0.55),
        pitchJitter: 0.1,
        maxDistance: 580,
        dedupeKey: 'glass_break',
        dedupeMs: 260,
      });
    }
  }

  playWorldImpact(x: number, y: number, label: string | undefined, speed: number): void {
    this.ensurePreload();
    const intensity = Math.max(0.2, Math.min(1, (speed - 65) / 280));
    const lower = (label ?? '').toLowerCase();
    const isPoleOrMetal =
      lower.includes('streetlight') ||
      lower.includes('traffic_') ||
      lower.includes('street_sign') ||
      lower.includes('hydrant') ||
      lower.includes('power_box') ||
      lower.includes('gate') ||
      lower.includes('fence');

    if (isPoleOrMetal) {
      this.engine.playSpatialAssetOrFallback(AUDIO_ASSETS.collisions.pole_hit, {
        x,
        y,
        zHeight: 8,
        bus: 'sfx',
        priority: 'high',
        volume: 0.45 + intensity * 0.4,
        pitchJitter: 0.12,
        maxDistance: 720,
        dedupeKey: 'pole_hit',
        dedupeMs: 140,
      });
    } else {
      this.playVehicleCollision(x, y, intensity, intensity > 0.72);
    }
  }

  playPedestrianImpact(x: number, y: number, speed: number, indoorSource = false): void {
    this.ensurePreload();
    const intensity = Math.max(0.25, Math.min(1.0, speed / 220));
    this.engine.playSpatialAssetOrFallback(AUDIO_ASSETS.collisions.ped_impact, {
      x,
      y,
      zHeight: 6,
      bus: 'sfx',
      priority: 'high',
      volume: 0.4 + intensity * 0.45,
      pitchJitter: 0.1,
      maxDistance: 560,
      indoorSource,
      dedupeKey: `ped_hit_${Math.round(x / 30)}_${Math.round(y / 30)}`,
      dedupeMs: 110,
    });
  }

  playWeaponFire3D(weapon: WeaponId, x: number, y: number, indoorSource = false): void {
    this.ensurePreload();
    const isFists = weapon === 'fists';
    this.engine.playSpatialAssetOrFallback(
      null,
      {
        x,
        y,
        zHeight: 9,
        bus: 'sfx',
        priority: 'high',
        volume: weapon === 'shotgun' ? 0.95 : weapon === 'pistol' ? 0.75 : 0.68,
        refDistance: 120,
        maxDistance: isFists ? 280 : 1050,
        indoorSource,
      },
      (ctx, dest, _g, t0) => {
        if (isFists) {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(165, t0);
          osc.frequency.exponentialRampToValueAtTime(52, t0 + 0.08);
          g.gain.setValueAtTime(0.22, t0);
          g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.09);
          osc.connect(g).connect(dest);
          osc.start(t0);
          osc.stop(t0 + 0.095);
          return { stop: () => { try { osc.stop(); } catch {} }, durationSec: 0.1 };
        }

        const dur = weapon === 'shotgun' ? 0.25 : weapon === 'pistol' ? 0.13 : 0.09;
        const noise = this.engine.getWhiteNoiseBuffer(dur);
        if (!noise) return { stop: () => {} };
        const src = ctx.createBufferSource();
        src.buffer = noise;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(weapon === 'shotgun' ? 680 : weapon === 'pistol' ? 1200 : 1600, t0);
        bp.Q.value = weapon === 'shotgun' ? 0.7 : 1.1;
        const g = ctx.createGain();
        g.gain.setValueAtTime(weapon === 'shotgun' ? 0.36 : weapon === 'pistol' ? 0.24 : 0.18, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
        src.connect(bp).connect(g).connect(dest);
        src.start(t0);
        return { stop: () => { try { src.stop(); } catch {} }, durationSec: dur + 0.02 };
      }
    );
  }

  playBulletSpark(x: number, y: number, isMetal = false): void {
    this.engine.playSpatialAssetOrFallback(
      null,
      {
        x,
        y,
        zHeight: 7,
        bus: 'sfx',
        priority: 'medium',
        volume: 0.36,
        maxDistance: 520,
        dedupeKey: `spark_${Math.round(x / 35)}_${Math.round(y / 35)}`,
        dedupeMs: 75,
      },
      (ctx, dest, _g, t0) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = isMetal ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(isMetal ? 2600 : 980, t0);
        osc.frequency.exponentialRampToValueAtTime(isMetal ? 1100 : 280, t0 + 0.07);
        g.gain.setValueAtTime(0.11, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.075);
        osc.connect(g).connect(dest);
        osc.start(t0);
        osc.stop(t0 + 0.08);
        return { stop: () => { try { osc.stop(); } catch {} }, durationSec: 0.09 };
      }
    );
  }

  playExplosion3D(x: number, y: number): void {
    this.ensurePreload();
    this.engine.playSpatialAssetOrFallback(
      AUDIO_ASSETS.collisions.explosion,
      {
        x,
        y,
        zHeight: 14,
        bus: 'sfx',
        priority: 'critical',
        volume: 1.0,
        refDistance: 170,
        maxDistance: 1450,
        rolloffFactor: 0.85,
      },
      (ctx, dest, _g, t0) => {
        const noise = this.engine.getPinkNoiseBuffer(0.75);
        if (!noise) return { stop: () => {} };
        const src = ctx.createBufferSource();
        src.buffer = noise;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(740, t0);
        lp.frequency.exponentialRampToValueAtTime(75, t0 + 0.72);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.55, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.75);
        src.connect(lp).connect(g).connect(dest);
        src.start(t0);

        const sub = ctx.createOscillator();
        const sg = ctx.createGain();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(105, t0);
        sub.frequency.exponentialRampToValueAtTime(28, t0 + 0.55);
        sg.gain.setValueAtTime(0.45, t0);
        sg.gain.exponentialRampToValueAtTime(0.001, t0 + 0.55);
        sub.connect(sg).connect(dest);
        sub.start(t0);
        sub.stop(t0 + 0.56);
        return {
          stop: () => {
            try {
              src.stop();
              sub.stop();
            } catch {}
          },
          durationSec: 0.78,
        };
      }
    );
  }
}
