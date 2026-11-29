import Phaser from 'phaser';
import type { WeaponId } from '../../engine/core/Types';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  damage: number;
  cooldownSec: number;
  pellets: number;
  spreadRad: number;
  bulletSpeed: number;
  range: number;
  automatic: boolean;
}

export const WEAPON_DEFS: Record<WeaponId, WeaponDef> = {
  fists: {
    id: 'fists',
    name: 'Punhos',
    damage: 18,
    cooldownSec: 0.34,
    pellets: 1,
    spreadRad: 0.2,
    bulletSpeed: 0,
    range: 34,
    automatic: false,
  },
  pistol: {
    id: 'pistol',
    name: 'Pistola 9mm',
    damage: 26,
    cooldownSec: 0.25,
    pellets: 1,
    spreadRad: 0.04,
    bulletSpeed: 880,
    range: 480,
    automatic: false,
  },
  smg: {
    id: 'smg',
    name: 'Submetralhadora',
    damage: 18,
    cooldownSec: 0.095,
    pellets: 1,
    spreadRad: 0.09,
    bulletSpeed: 940,
    range: 460,
    automatic: true,
  },
  shotgun: {
    id: 'shotgun',
    name: 'Escopeta 12',
    damage: 20,
    cooldownSec: 0.65,
    pellets: 5,
    spreadRad: 0.28,
    bulletSpeed: 820,
    range: 290,
    automatic: false,
  },
};

export interface BulletInstance {
  sprite: Phaser.GameObjects.Image;
  x: number;
  y: number;
  vx: number;
  vy: number;
  damage: number;
  traveled: number;
  maxRange: number;
  owner: 'player' | 'enemy';
  active: boolean;
}

export class WeaponSystem {
  private scene: Phaser.Scene;
  private bullets: BulletInstance[] = [];
  private fireCooldown = 0;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
  }

  tickCooldown(dt: number): void {
    if (this.fireCooldown > 0) {
      this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    }
  }

  canPlayerFire(weaponId: WeaponId, justPressed: boolean, held: boolean): boolean {
    if (this.fireCooldown > 0) return false;
    const def = WEAPON_DEFS[weaponId];
    return def.automatic ? held : justPressed;
  }

  firePlayerWeapon(
    weaponId: WeaponId,
    originX: number,
    originY: number,
    angle: number
  ): WeaponDef {
    const def = WEAPON_DEFS[weaponId];
    this.fireCooldown = def.cooldownSec;

    if (def.bulletSpeed > 0) {
      const muzzleX = originX + Math.cos(angle) * 14;
      const muzzleY = originY + Math.sin(angle) * 14;
      for (let i = 0; i < def.pellets; i++) {
        const a = angle + (Math.random() - 0.5) * def.spreadRad;
        this.spawnBullet(muzzleX, muzzleY, a, def.bulletSpeed, def.damage, def.range, 'player');
      }
      this.spawnMuzzleFlash(muzzleX, muzzleY);
    }

    return def;
  }

  fireEnemyBullet(originX: number, originY: number, angle: number, damage = 10): void {
    this.spawnBullet(originX, originY, angle, 640, damage, 420, 'enemy');
    this.spawnMuzzleFlash(originX, originY);
  }

  private spawnMuzzleFlash(x: number, y: number): void {
    const flash = this.scene.add.circle(x, y, 6, 0xfef08a, 0.9).setDepth(22);
    this.scene.tweens.add({
      targets: flash,
      alpha: 0,
      scale: 1.8,
      duration: 60,
      onComplete: () => flash.destroy(),
    });
  }

  private spawnBullet(
    x: number,
    y: number,
    angle: number,
    speed: number,
    damage: number,
    range: number,
    owner: 'player' | 'enemy'
  ): void {
    let b = this.bullets.find((item) => !item.active);
    if (!b) {
      const sprite = this.scene.add.image(x, y, 'fx_bullet').setDepth(21);
      b = {
        sprite,
        x,
        y,
        vx: 0,
        vy: 0,
        damage,
        traveled: 0,
        maxRange: range,
        owner,
        active: true,
      };
      this.bullets.push(b);
    }
    b.active = true;
    b.x = x;
    b.y = y;
    b.vx = Math.cos(angle) * speed;
    b.vy = Math.sin(angle) * speed;
    b.damage = damage;
    b.traveled = 0;
    b.maxRange = range;
    b.owner = owner;
    b.sprite.setPosition(x, y).setRotation(angle).setVisible(true);
    b.sprite.setTint(owner === 'enemy' ? 0xf87171 : 0xfde047);
  }

  getActiveBullets(): BulletInstance[] {
    return this.bullets;
  }

  deactivateBullet(b: BulletInstance): void {
    b.active = false;
    b.sprite.setVisible(false);
  }

  updateBullets(dt: number, worldWidth: number, worldHeight: number): void {
    for (let i = 0; i < this.bullets.length; i++) {
      const b = this.bullets[i];
      if (!b.active) continue;
      const stepX = b.vx * dt;
      const stepY = b.vy * dt;
      b.x += stepX;
      b.y += stepY;
      b.traveled += Math.hypot(stepX, stepY);
      b.sprite.setPosition(b.x, b.y);

      if (
        b.traveled >= b.maxRange ||
        b.x < 0 ||
        b.y < 0 ||
        b.x > worldWidth ||
        b.y > worldHeight
      ) {
        this.deactivateBullet(b);
      }
    }
  }

  clearAll(): void {
    for (const b of this.bullets) {
      this.deactivateBullet(b);
    }
  }
}
