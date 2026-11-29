import Phaser from 'phaser';
import type { WeaponId, WeaponInventorySlot } from '../../engine/core/Types';
import type { VehicleEntity } from '../vehicle/VehicleEntity';

export class PlayerEntity {
  readonly sprite: Phaser.GameObjects.Image;
  x: number;
  y: number;
  vx = 0;
  vy = 0;
  angle = 0;
  readonly radius = 10;
  readonly walkSpeed = 195;

  health = 100;
  maxHealth = 100;
  armor = 0;
  money = 500;

  weapons: WeaponInventorySlot[] = [
    { id: 'fists', ammo: -1 },
    { id: 'pistol', ammo: 48 },
  ];
  activeWeaponIndex = 1;

  currentVehicle: VehicleEntity | null = null;
  private animTimer = 0;
  private animFrame = 0;
  private hitFlashTimer = 0;

  constructor(scene: Phaser.Scene, x: number, y: number) {
    this.x = x;
    this.y = y;
    this.sprite = scene.add.image(x, y, 'char_player_0').setDepth(20);
  }

  get activeWeapon(): WeaponInventorySlot {
    return this.weapons[this.activeWeaponIndex] ?? this.weapons[0];
  }

  cycleWeapon(delta: number): WeaponInventorySlot {
    const len = this.weapons.length;
    this.activeWeaponIndex = (this.activeWeaponIndex + delta + len) % len;
    return this.activeWeapon;
  }

  giveWeapon(id: WeaponId, ammo: number): void {
    const existing = this.weapons.find((w) => w.id === id);
    if (existing) {
      if (existing.ammo >= 0) {
        existing.ammo += ammo;
      }
      this.activeWeaponIndex = this.weapons.indexOf(existing);
    } else {
      this.weapons.push({ id, ammo });
      this.activeWeaponIndex = this.weapons.length - 1;
    }
  }

  updateOnFoot(
    dt: number,
    moveX: number,
    moveY: number,
    aimWorldX: number,
    aimWorldY: number,
    worldWidth: number,
    worldHeight: number
  ): boolean {
    this.vx = moveX * this.walkSpeed;
    this.vy = moveY * this.walkSpeed;

    this.x = Phaser.Math.Clamp(this.x + this.vx * dt, 20, worldWidth - 20);
    this.y = Phaser.Math.Clamp(this.y + this.vy * dt, 20, worldHeight - 20);

    this.angle = Math.atan2(aimWorldY - this.y, aimWorldX - this.x);

    const moving = Math.abs(moveX) > 0.05 || Math.abs(moveY) > 0.05;
    if (moving) {
      this.animTimer += dt * 11;
      this.animFrame = Math.floor(this.animTimer) % 4;
    } else {
      this.animFrame = 0;
    }

    this.sprite.setVisible(true);
    this.sprite.setPosition(this.x, this.y);
    this.sprite.setRotation(this.angle);
    this.sprite.setTexture(`char_player_${this.animFrame}`);

    this.tickFlash(dt);
    return moving;
  }

  syncInVehicle(): void {
    if (!this.currentVehicle) return;
    this.x = this.currentVehicle.x;
    this.y = this.currentVehicle.y;
    this.vx = this.currentVehicle.vx;
    this.vy = this.currentVehicle.vy;
    this.angle = this.currentVehicle.angle;
    this.sprite.setVisible(false);
  }

  applyDamage(amount: number): boolean {
    let remaining = amount;
    if (this.armor > 0) {
      const absorbed = Math.min(this.armor, remaining * 0.7);
      this.armor = Math.max(0, this.armor - absorbed);
      remaining -= absorbed;
    }
    this.health = Math.max(0, this.health - remaining);
    this.hitFlashTimer = 0.14;
    this.sprite.setTint(0xff4444);
    return this.health <= 0;
  }

  private tickFlash(dt: number): void {
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer -= dt;
      if (this.hitFlashTimer <= 0) {
        this.sprite.clearTint();
      }
    }
  }
}
