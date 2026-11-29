export interface ThunderEvent {
  distanceMeters: number;
  intensity: number; // 0.35 .. 1.0
}

interface PendingThunder {
  delaySec: number;
  distanceMeters: number;
  intensity: number;
}

/**
 * Simulates storm lightning multi-pulse flashes and speed-of-sound delayed thunder.
 */
export class StormSystem {
  private cooldownSec = 4;
  private activeFlashTime = -1;
  private activeFlashDuration = 0.36;
  private activeFlashPeak = 0;
  private pendingThunders: PendingThunder[] = [];
  private lightningFlash = 0;

  update(
    dt: number,
    stormIntensity: number,
    enableLightning: boolean,
    onThunder?: (ev: ThunderEvent) => void
  ): number {
    // 1. Progress pending speed-of-sound delayed thunder queue
    for (let i = this.pendingThunders.length - 1; i >= 0; i--) {
      const p = this.pendingThunders[i];
      p.delaySec -= dt;
      if (p.delaySec <= 0) {
        this.pendingThunders.splice(i, 1);
        onThunder?.({ distanceMeters: p.distanceMeters, intensity: p.intensity });
      }
    }

    // 2. Evaluate active lightning flash envelope (double flicker like real bolts)
    if (this.activeFlashTime >= 0) {
      this.activeFlashTime += dt;
      const u = this.activeFlashTime / Math.max(0.08, this.activeFlashDuration);
      if (u >= 1) {
        this.activeFlashTime = -1;
        this.lightningFlash = 0;
      } else {
        const pulse1 = Math.exp(-Math.pow((u - 0.14) / 0.09, 2));
        const pulse2 = 0.82 * Math.exp(-Math.pow((u - 0.48) / 0.12, 2));
        const tail = 0.25 * (1 - u);
        this.lightningFlash = Math.min(1, (pulse1 + pulse2 + tail) * this.activeFlashPeak);
      }
    } else {
      this.lightningFlash = 0;
    }

    // 3. Schedule next lightning strike when storm is active
    if (!enableLightning || stormIntensity < 0.14) {
      this.cooldownSec = Math.min(this.cooldownSec, 3.5);
      return this.lightningFlash;
    }

    this.cooldownSec -= dt;
    if (this.cooldownSec <= 0) {
      this.triggerStrike(undefined, stormIntensity);
      const minGap = 2.6 + (1 - stormIntensity) * 9.0;
      const maxGap = 6.5 + (1 - stormIntensity) * 14.0;
      this.cooldownSec = minGap + Math.random() * (maxGap - minGap);
    }

    return this.lightningFlash;
  }

  triggerStrike(distanceMeters?: number, strengthScale = 1): void {
    const dist =
      distanceMeters ?? Math.round(240 + Math.random() * 1750);
    const closeness = Math.max(0.25, 1 - dist / 2200);
    this.activeFlashTime = 0;
    this.activeFlashDuration = 0.28 + Math.random() * 0.18;
    this.activeFlashPeak = Math.min(1, (0.55 + closeness * 0.45) * Math.max(0.5, strengthScale));

    // Speed of sound ~ 343 m/s (clamped slightly for snappy gameplay pacing)
    const soundDelay = Math.max(0.25, Math.min(5.8, dist / 343));
    this.pendingThunders.push({
      delaySec: soundDelay,
      distanceMeters: dist,
      intensity: Math.min(1, 0.35 + closeness * 0.65),
    });
  }

  getFlashIntensity(): number {
    return this.lightningFlash;
  }

  reset(): void {
    this.activeFlashTime = -1;
    this.lightningFlash = 0;
    this.pendingThunders = [];
    this.cooldownSec = 3.5;
  }
}
