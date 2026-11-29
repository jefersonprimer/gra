import type Phaser from 'phaser';
import type { VehicleEntity } from '../../entities/vehicle/VehicleEntity';
import type { VehicleWeatherModifiers } from './EnvironmentTypes';

const TEX_HEADLIGHT = 'env_headlight_cone';
const TEX_TAILLIGHT = 'env_taillight_glow';
const MAX_VEHICLE_EFFECTS = 30;
const BLEND_MODE_ADD = 1; // Phaser.BlendModes.ADD

/**
 * Handles vehicle weather & time interactions:
 * - Automatic headlights & taillights at night or dense fog / storms
 * - Animated windshield wipers scaling with rain intensity
 * - Reduced max speed, reduced lateral grip, and longer braking distances on wet roads
 */
export class VehicleWeatherSystem {
  private scene: Phaser.Scene | null = null;
  private headlightPool: Phaser.GameObjects.Image[] = [];
  private taillightPool: Phaser.GameObjects.Image[] = [];
  private wiperGraphics: Phaser.GameObjects.Graphics | null = null;
  private wiperPhase = 0;

  static computeModifiers(params: {
    rainIntensity: number;
    wetness: number;
    fogDensity: number;
    vehicleHeadlightFactor: number;
  }): VehicleWeatherModifiers {
    const rain = Math.max(0, Math.min(1, params.rainIntensity));
    const wet = Math.max(0, Math.min(1, params.wetness));
    const fog = Math.max(0, Math.min(1, params.fogDensity));
    const surfaceSlip = Math.max(wet * 0.85, rain);

    return {
      maxSpeedMult: 1 - rain * 0.16 - fog * 0.12,
      brakingMult: 1 - surfaceSlip * 0.38, // Lower braking decel = longer stopping distance
      gripMult: 1 - surfaceSlip * 0.42, // Wetter asphalt reduces lateral cornering grip
      headlightsOn: params.vehicleHeadlightFactor > 0.25,
      wiperSpeedHz: rain > 0.04 ? 1.1 + rain * 2.2 : 0,
      wetReflectionAlpha: wet * params.vehicleHeadlightFactor,
    };
  }

  attachScene(scene: Phaser.Scene): void {
    this.detachScene();
    this.scene = scene;
    this.ensureTextures(scene);

    for (let i = 0; i < MAX_VEHICLE_EFFECTS; i++) {
      const hl = scene.add
        .image(0, 0, TEX_HEADLIGHT)
        .setOrigin(0.08, 0.5)
        .setDepth(11)
        .setBlendMode(BLEND_MODE_ADD)
        .setVisible(false);
      const tl = scene.add
        .image(0, 0, TEX_TAILLIGHT)
        .setOrigin(0.5, 0.5)
        .setDepth(11)
        .setBlendMode(BLEND_MODE_ADD)
        .setVisible(false);
      this.headlightPool.push(hl);
      this.taillightPool.push(tl);
    }

    this.wiperGraphics = scene.add.graphics().setDepth(13);
  }

  update(
    dt: number,
    vehicles: VehicleEntity[],
    headlightFactor: number,
    rainIntensity: number,
    camX: number,
    camY: number,
    viewW: number,
    viewH: number
  ): void {
    if (!this.scene || !this.wiperGraphics) return;

    const showWipers = rainIntensity > 0.05;
    if (showWipers) {
      const freq = 1.1 + rainIntensity * 2.3;
      this.wiperPhase += dt * freq * Math.PI * 2;
    }

    this.wiperGraphics.clear();
    if (showWipers) {
      this.wiperGraphics.lineStyle(1.4, 0x0f172a, 0.85);
    }

    const halfW = viewW * 0.62;
    const halfH = viewH * 0.62;
    let used = 0;

    for (let i = 0; i < vehicles.length && used < MAX_VEHICLE_EFFECTS; i++) {
      const v = vehicles[i];
      if (v.destroyed) continue;
      const isOccupied = v.occupant !== 'none';
      if (!isOccupied && v.headlightsMode !== 'on') continue;
      if (Math.abs(v.x - camX) > halfW || Math.abs(v.y - camY) > halfH) continue;

      const cos = Math.cos(v.angle);
      const sin = Math.sin(v.angle);
      const halfLen = v.spec.length * 0.5;
      const lightsActive = v.areHeadlightsOn(headlightFactor);
      const effectiveConeStrength = v.headlightsMode === 'on' ? Math.max(0.72, headlightFactor) : headlightFactor;

      // Headlights & Taillights
      if (lightsActive && effectiveConeStrength > 0.06) {
        const hl = this.headlightPool[used];
        hl.setPosition(v.x + cos * (halfLen - 2), v.y + sin * (halfLen - 2));
        hl.setRotation(v.angle);
        const coneWidthScale =
          v.spec.category === 'motocicleta' ? 0.55 : (v.spec.width / 22) * 0.92;
        hl.setScale(0.85 + effectiveConeStrength * 0.25, coneWidthScale);
        hl.setAlpha(Math.min(0.66, effectiveConeStrength * 0.64));
        hl.setVisible(true);

        const tl = this.taillightPool[used];
        tl.setPosition(v.x - cos * (halfLen + 1), v.y - sin * (halfLen + 1));
        tl.setRotation(v.angle);
        tl.setScale(0.75, v.spec.category === 'motocicleta' ? 0.45 : v.spec.width / 22);
        const brakingBoost = v.isBraking || v.speed < 25 ? 1.25 : 0.85;
        tl.setAlpha(Math.min(0.68, effectiveConeStrength * 0.48 * brakingBoost));
        tl.setVisible(true);
      } else {
        this.headlightPool[used].setVisible(false);
        this.taillightPool[used].setVisible(false);
      }

      // Animated windshield wipers when raining
      if (showWipers) {
        const rightX = -sin;
        const rightY = cos;
        const windshieldDist = v.spec.length * 0.14;
        const bladeLen = Math.max(5, v.spec.width * 0.26);
        const sweep = Math.sin(this.wiperPhase + i * 0.7) * 0.68;

        for (const side of [-0.24, 0.24]) {
          const baseX = v.x + cos * windshieldDist + rightX * (v.spec.width * side);
          const baseY = v.y + sin * windshieldDist + rightY * (v.spec.width * side);
          const bladeAngle = v.angle + 0.3 + sweep;
          const tipX = baseX + Math.cos(bladeAngle) * bladeLen;
          const tipY = baseY + Math.sin(bladeAngle) * bladeLen;
          this.wiperGraphics.beginPath();
          this.wiperGraphics.moveTo(baseX, baseY);
          this.wiperGraphics.lineTo(tipX, tipY);
          this.wiperGraphics.strokePath();
        }
      }

      used++;
    }

    for (let i = used; i < this.headlightPool.length; i++) {
      this.headlightPool[i].setVisible(false);
      this.taillightPool[i].setVisible(false);
    }
  }

  private ensureTextures(scene: Phaser.Scene): void {
    if (!scene.textures.exists(TEX_HEADLIGHT)) {
      const w = 160;
      const h = 88;
      const tex = scene.textures.createCanvas(TEX_HEADLIGHT, w, h);
      if (tex) {
        const ctx = tex.getContext();
        const grad = ctx.createLinearGradient(0, h * 0.5, w, h * 0.5);
        grad.addColorStop(0, 'rgba(255, 251, 220, 0.75)');
        grad.addColorStop(0.45, 'rgba(254, 249, 195, 0.28)');
        grad.addColorStop(1, 'rgba(254, 249, 195, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(0, h * 0.34);
        ctx.lineTo(w, h * 0.04);
        ctx.lineTo(w, h * 0.96);
        ctx.lineTo(0, h * 0.66);
        ctx.closePath();
        ctx.fill();
        tex.refresh();
      }
    }

    if (!scene.textures.exists(TEX_TAILLIGHT)) {
      const size = 40;
      const tex = scene.textures.createCanvas(TEX_TAILLIGHT, size, size);
      if (tex) {
        const ctx = tex.getContext();
        for (const cy of [10, 30]) {
          const g = ctx.createRadialGradient(size * 0.5, cy, 1, size * 0.5, cy, 11);
          g.addColorStop(0, 'rgba(255, 65, 65, 0.95)');
          g.addColorStop(0.5, 'rgba(239, 68, 68, 0.42)');
          g.addColorStop(1, 'rgba(239, 68, 68, 0)');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, size, size);
        }
        tex.refresh();
      }
    }
  }

  detachScene(): void {
    for (const h of this.headlightPool) h.destroy();
    for (const t of this.taillightPool) t.destroy();
    this.headlightPool = [];
    this.taillightPool = [];
    this.wiperGraphics?.destroy();
    this.wiperGraphics = null;
    this.scene = null;
  }
}
