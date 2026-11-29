import type Phaser from 'phaser';
import type { VehicleEntity } from '../../entities/vehicle/VehicleEntity';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import { proceduralMaterialLibrary } from '../ProceduralWorldGenerator/MaterialLibrary';

const TEX_WET_PUDDLES = 'env_wet_puddles';
const TEX_WET_STREAK = 'env_wet_streak';
const MAX_REFLECTION_STREAKS = 36;
const BLEND_MODE_ADD = 1; // Phaser.BlendModes.ADD

interface AnchorLight {
  x: number;
  y: number;
}

/**
 * Renders wet asphalt sheen, world-locked puddles, and specular reflections
 * from streetlights & vehicle headlights when roads are wet.
 */
export class WetSurfaceSystem {
  private scene: Phaser.Scene | null = null;
  private puddleLayer: Phaser.GameObjects.TileSprite | null = null;
  private streakPool: Phaser.GameObjects.Image[] = [];
  private streetLampAnchors: AnchorLight[] = [];

  attachScene(scene: Phaser.Scene, map: CityMapData): void {
    this.detachScene();
    this.scene = scene;
    this.ensureTextures(scene);

    this.puddleLayer = scene.add
      .tileSprite(0, 0, 1280, 720, TEX_WET_PUDDLES)
      .setOrigin(0, 0)
      .setDepth(2)
      .setAlpha(0)
      .setVisible(false);

    this.streetLampAnchors = [];
    for (const u of map.proceduralWorld?.urbanObjects ?? []) {
      if (u.kind === 'streetlight') {
        this.streetLampAnchors.push({
          x: u.x + Math.cos(u.rotation) * 6.5,
          y: u.y + Math.sin(u.rotation) * 6.5,
        });
      }
    }

    for (let i = 0; i < MAX_REFLECTION_STREAKS; i++) {
      const sp = scene.add
        .image(0, 0, TEX_WET_STREAK)
        .setDepth(3)
        .setBlendMode(BLEND_MODE_ADD)
        .setVisible(false);
      this.streakPool.push(sp);
    }
  }

  update(
    wetness: number,
    enabled: boolean,
    streetLightFactor: number,
    headlightFactor: number,
    vehicles: VehicleEntity[],
    cam: Phaser.Cameras.Scene2D.Camera
  ): void {
    proceduralMaterialLibrary.setSurfaceWetness(enabled ? wetness : 0);

    if (!this.scene || !this.puddleLayer) return;
    if (!enabled || wetness <= 0.02) {
      this.puddleLayer.setVisible(false);
      for (const s of this.streakPool) s.setVisible(false);
      return;
    }

    const wv = cam.worldView;
    this.puddleLayer
      .setPosition(wv.x, wv.y)
      .setSize(wv.width + 4, wv.height + 4)
      .setTilePosition(wv.x, wv.y)
      .setAlpha(Math.min(0.62, wetness * 0.58))
      .setVisible(true);

    // Specular wet reflections under streetlamps & vehicle headlights
    let used = 0;
    if (wetness > 0.1) {
      const cx = wv.centerX;
      const cy = wv.centerY;
      const halfW = wv.width * 0.58;
      const halfH = wv.height * 0.58;

      if (streetLightFactor > 0.08) {
        for (let i = 0; i < this.streetLampAnchors.length && used < 20; i++) {
          const lp = this.streetLampAnchors[i];
          if (Math.abs(lp.x - cx) > halfW || Math.abs(lp.y - cy) > halfH) continue;
          const sp = this.streakPool[used++];
          sp.setPosition(lp.x, lp.y + 6);
          sp.setRotation(0);
          sp.setScale(0.95, 1.35);
          sp.setTint(0xfde68a);
          sp.setAlpha(wetness * streetLightFactor * 0.34);
          sp.setVisible(true);
        }
      }

      if (headlightFactor > 0.1) {
        for (let i = 0; i < vehicles.length && used < this.streakPool.length; i++) {
          const v = vehicles[i];
          if (v.destroyed || v.occupant === 'none') continue;
          if (Math.abs(v.x - cx) > halfW || Math.abs(v.y - cy) > halfH) continue;
          const fx = v.x + Math.cos(v.angle) * (v.spec.length * 0.95);
          const fy = v.y + Math.sin(v.angle) * (v.spec.length * 0.95);
          const sp = this.streakPool[used++];
          sp.setPosition(fx, fy);
          sp.setRotation(v.angle + Math.PI / 2);
          sp.setScale(0.85, 1.75);
          sp.setTint(0xe0f2fe);
          sp.setAlpha(wetness * headlightFactor * 0.32);
          sp.setVisible(true);
        }
      }
    }

    for (let i = used; i < this.streakPool.length; i++) {
      this.streakPool[i].setVisible(false);
    }
  }

  private ensureTextures(scene: Phaser.Scene): void {
    if (!scene.textures.exists(TEX_WET_PUDDLES)) {
      const size = 256;
      const tex = scene.textures.createCanvas(TEX_WET_PUDDLES, size, size);
      if (tex) {
        const ctx = tex.getContext();
        // Subtle damp asphalt darkening
        ctx.fillStyle = 'rgba(10, 18, 32, 0.24)';
        ctx.fillRect(0, 0, size, size);

        // Deterministic organic puddles & glossy highlights
        const puddles = [
          { x: 42, y: 54, rx: 28, ry: 16, rot: 0.25 },
          { x: 168, y: 44, rx: 22, ry: 14, rot: -0.4 },
          { x: 98, y: 148, rx: 34, ry: 18, rot: 0.1 },
          { x: 205, y: 175, rx: 26, ry: 15, rot: 0.55 },
          { x: 48, y: 215, rx: 20, ry: 12, rot: -0.2 },
        ];
        for (const p of puddles) {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          const g = ctx.createRadialGradient(0, 0, 2, 0, 0, p.rx);
          g.addColorStop(0, 'rgba(148, 197, 255, 0.26)');
          g.addColorStop(0.55, 'rgba(30, 58, 95, 0.22)');
          g.addColorStop(1, 'rgba(15, 23, 42, 0)');
          ctx.fillStyle = g;
          ctx.scale(1, p.ry / p.rx);
          ctx.beginPath();
          ctx.arc(0, 0, p.rx, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        tex.refresh();
      }
    }

    if (!scene.textures.exists(TEX_WET_STREAK)) {
      const w = 64;
      const h = 96;
      const tex = scene.textures.createCanvas(TEX_WET_STREAK, w, h);
      if (tex) {
        const ctx = tex.getContext();
        const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, 2, w * 0.5, h * 0.5, h * 0.48);
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
        grad.addColorStop(0.45, 'rgba(191, 219, 254, 0.36)');
        grad.addColorStop(1, 'rgba(191, 219, 254, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
        tex.refresh();
      }
    }
  }

  detachScene(): void {
    this.puddleLayer?.destroy();
    this.puddleLayer = null;
    for (const s of this.streakPool) s.destroy();
    this.streakPool = [];
    this.streetLampAnchors = [];
    this.scene = null;
  }
}
