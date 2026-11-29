import type Phaser from 'phaser';
import type { PedestrianEntity } from '../../entities/pedestrian/PedestrianEntity';
import { proceduralWorldGenerator } from '../ProceduralWorldGenerator/ProceduralWorldGenerator';

const TEX_UMBRELLA = 'env_umbrella';
const MAX_UMBRELLA_POOL = 34;
const UMBRELLA_PALETTE = [0xef4444, 0x3b82f6, 0x10b981, 0xf59e0b, 0xa855f7, 0xf8fafc, 0xec4899];

function hashPedId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) {
    h = (h * 31 + id.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

export interface NpcWeatherBehavior {
  crowdDensityFactor: number; // 0.3 .. 1.0
  walkSpeedMult: number; // 1.0 .. 1.25
  skipIdlePauses: boolean;
}

/**
 * Coordinates NPC pedestrian responses to rain, storms, and time of day:
 * - Procedural umbrellas carried during rain
 * - Faster hurrying speed & skipping leisurely window-shopping/chatting in rain
 * - Reduced street pedestrian density in heavy rain / storms / late madrugada
 * - Thunder startle reactions
 */
export class NPCWeatherSystem {
  private scene: Phaser.Scene | null = null;
  private umbrellaPool: Phaser.GameObjects.Image[] = [];

  static computeBehavior(
    rainIntensity: number,
    stormIntensity: number,
    nightFactor: number
  ): NpcWeatherBehavior {
    const rain = Math.max(0, Math.min(1, rainIntensity));
    const storm = Math.max(0, Math.min(1, stormIntensity));
    const weatherDrop = rain * 0.45 + storm * 0.28;
    const nightDrop = nightFactor * 0.25;
    const crowdDensityFactor = Math.max(0.28, 1 - weatherDrop - nightDrop);
    const walkSpeedMult = 1 + rain * 0.18 + storm * 0.14;
    return {
      crowdDensityFactor,
      walkSpeedMult,
      skipIdlePauses: rain > 0.16 || storm > 0.2,
    };
  }

  attachScene(scene: Phaser.Scene): void {
    this.detachScene();
    this.scene = scene;
    this.ensureUmbrellaTexture(scene);

    for (let i = 0; i < MAX_UMBRELLA_POOL; i++) {
      const sp = scene.add
        .image(0, 0, TEX_UMBRELLA)
        .setDepth(15)
        .setVisible(false);
      this.umbrellaPool.push(sp);
    }
  }

  update(
    pedestrians: PedestrianEntity[],
    rainIntensity: number,
    camX: number,
    camY: number,
    viewW: number,
    viewH: number
  ): void {
    if (!this.scene) return;
    if (rainIntensity < 0.14 || proceduralWorldGenerator.isViewportMounted()) {
      for (const u of this.umbrellaPool) u.setVisible(false);
      return;
    }

    const halfW = viewW * 0.6;
    const halfH = viewH * 0.6;
    let used = 0;

    for (let i = 0; i < pedestrians.length && used < this.umbrellaPool.length; i++) {
      const p = pedestrians[i];
      if (!p.alive || p.fleeTimer > 0) continue;
      if (Math.abs(p.x - camX) > halfW || Math.abs(p.y - camY) > halfH) continue;

      const h = hashPedId(p.id);
      // ~75% of pedestrians carry umbrellas when raining
      if (h % 4 === 0) continue;

      const sp = this.umbrellaPool[used++];
      sp.setPosition(p.x + Math.cos(p.angle) * 2, p.y + Math.sin(p.angle) * 2);
      sp.setRotation(p.angle);
      sp.setTint(UMBRELLA_PALETTE[h % UMBRELLA_PALETTE.length]);
      sp.setVisible(true);
    }

    for (let i = used; i < this.umbrellaPool.length; i++) {
      this.umbrellaPool[i].setVisible(false);
    }
  }

  onThunderStrike(pedestrians: PedestrianEntity[], distanceMeters: number): void {
    if (distanceMeters > 750) return;
    for (let i = 0; i < pedestrians.length; i++) {
      const p = pedestrians[i];
      if (!p.alive || p.fleeTimer > 0) continue;
      if (Math.random() < 0.25) {
        p.reactToEvent(p.x + (Math.random() - 0.5) * 120, p.y - 100, 1.1);
      }
    }
  }

  private ensureUmbrellaTexture(scene: Phaser.Scene): void {
    if (scene.textures.exists(TEX_UMBRELLA)) return;
    const size = 28;
    const tex = scene.textures.createCanvas(TEX_UMBRELLA, size, size);
    if (!tex) return;
    const ctx = tex.getContext();
    const cx = size * 0.5;
    // Soft drop shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.26)';
    ctx.beginPath();
    ctx.arc(cx + 1.5, cx + 1.5, 10.5, 0, Math.PI * 2);
    ctx.fill();

    // Canopy base (white so Phaser tint gives crisp vibrant colors)
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx, cx, 10, 0, Math.PI * 2);
    ctx.fill();

    // Rib lines
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';
    ctx.lineWidth = 1;
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cx);
      ctx.lineTo(cx + Math.cos(a) * 10, cx + Math.sin(a) * 10);
      ctx.stroke();
    }

    // Center tip
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(cx, cx, 1.8, 0, Math.PI * 2);
    ctx.fill();
    tex.refresh();
  }

  detachScene(): void {
    for (const u of this.umbrellaPool) u.destroy();
    this.umbrellaPool = [];
    this.scene = null;
  }
}
