import Phaser from 'phaser';
import type { VehicleSpec } from '../../systems/vehicles/VehicleCatalog';
import { worldEnvironment } from '../../systems/WorldEnvironment/WorldEnvironmentManager';

export type VehicleOccupant = 'none' | 'player' | 'civilian' | 'police' | 'mission_target';

export interface VehicleControlInput {
  throttle: number; // -1 (reverse/brake) to +1 (accelerate)
  steer: number; // -1 (left) to +1 (right)
  handbrake: boolean;
}

export class VehicleEntity {
  readonly id: string;
  readonly spec: VehicleSpec;
  readonly sprite: Phaser.GameObjects.Image;
  private sirenOverlay: Phaser.GameObjects.Rectangle | null = null;
  private damageSmokeTimer = 0;

  x: number;
  y: number;
  angle: number;
  vx = 0;
  vy = 0;
  health: number;
  destroyed = false;
  occupant: VehicleOccupant = 'none';
  sirenActive = false;
  sirenFlashTime = 0;
  missionTag: string | null = null;

  constructor(
    scene: Phaser.Scene,
    id: string,
    spec: VehicleSpec,
    x: number,
    y: number,
    angle: number,
    occupant: VehicleOccupant = 'none'
  ) {
    this.id = id;
    this.spec = spec;
    this.x = x;
    this.y = y;
    this.angle = angle;
    this.health = spec.maxHealth;
    this.occupant = occupant;

    this.sprite = scene.add
      .image(x, y, `veh_${spec.id}`)
      .setDepth(12)
      .setRotation(angle);

    if (spec.hasLightbar) {
      this.sirenOverlay = scene.add
        .rectangle(x, y, 8, spec.width * 0.65, 0xef4444, 0)
        .setDepth(13)
        .setRotation(angle);
    }
  }

  get speed(): number {
    return Math.hypot(this.vx, this.vy);
  }

  get collisionRadius(): number {
    return Math.max(this.spec.width * 0.56, this.spec.length * 0.34);
  }

  updatePhysics(
    dt: number,
    input: VehicleControlInput,
    worldWidth: number,
    worldHeight: number,
    spawnSmoke?: (x: number, y: number, isFire: boolean) => void
  ): void {
    if (this.destroyed) {
      this.vx *= Math.pow(0.05, dt);
      this.vy *= Math.pow(0.05, dt);
      this.syncVisuals(dt);
      return;
    }

    const cos = Math.cos(this.angle);
    const sin = Math.sin(this.angle);

    // Project velocity onto vehicle forward & lateral axes
    let forwardVel = this.vx * cos + this.vy * sin;
    let lateralVel = -this.vx * sin + this.vy * cos;

    const weatherMod = worldEnvironment.getVehiclePhysicsModifiers();
    const effectiveMaxSpeed = this.spec.maxSpeed * weatherMod.maxSpeedMult;
    const effectiveBraking = this.spec.braking * weatherMod.brakingMult;
    const effectiveGripBase = this.spec.grip * weatherMod.gripMult;

    // Acceleration / Braking / Reverse
    if (input.throttle > 0) {
      forwardVel += this.spec.acceleration * input.throttle * dt;
    } else if (input.throttle < 0) {
      if (forwardVel > 20) {
        forwardVel -= effectiveBraking * Math.abs(input.throttle) * dt;
      } else {
        forwardVel -= this.spec.acceleration * 0.65 * Math.abs(input.throttle) * dt;
      }
    } else {
      // Natural rolling drag
      forwardVel *= Math.pow(0.28, dt);
      if (Math.abs(forwardVel) < 4) forwardVel = 0;
    }

    if (input.handbrake) {
      forwardVel *= Math.pow(0.08, dt);
    }

    forwardVel = Phaser.Math.Clamp(forwardVel, -this.spec.reverseSpeed, effectiveMaxSpeed);

    // Steering scales with speed and reverses when backing up
    const speedFactor = Phaser.Math.Clamp(Math.abs(forwardVel) / 110, 0, 1);
    const dirSign = forwardVel >= -5 ? 1 : -1;
    if (Math.abs(input.steer) > 0.01 && speedFactor > 0.05) {
      this.angle += input.steer * this.spec.turnRate * speedFactor * dirSign * dt;
    }

    // Lateral tire grip (lower grip during handbrake or wet roads)
    const effectiveGrip = input.handbrake ? effectiveGripBase * 0.25 : effectiveGripBase;
    lateralVel *= Math.exp(-effectiveGrip * dt);

    const nCos = Math.cos(this.angle);
    const nSin = Math.sin(this.angle);
    this.vx = nCos * forwardVel - nSin * lateralVel;
    this.vy = nSin * forwardVel + nCos * lateralVel;

    this.x = Phaser.Math.Clamp(this.x + this.vx * dt, 24, worldWidth - 24);
    this.y = Phaser.Math.Clamp(this.y + this.vy * dt, 24, worldHeight - 24);

    // Damage smoke when below 45% HP
    if (spawnSmoke && this.health < this.spec.maxHealth * 0.45) {
      this.damageSmokeTimer -= dt;
      if (this.damageSmokeTimer <= 0) {
        this.damageSmokeTimer = this.health < this.spec.maxHealth * 0.2 ? 0.06 : 0.14;
        const hoodX = this.x + nCos * (this.spec.length * 0.32);
        const hoodY = this.y + nSin * (this.spec.length * 0.32);
        spawnSmoke(hoodX, hoodY, this.health < this.spec.maxHealth * 0.22);
      }
    }

    this.syncVisuals(dt);
  }

  syncVisuals(dt: number): void {
    this.sprite.setPosition(this.x, this.y);
    this.sprite.setRotation(this.angle);

    if (this.destroyed) {
      this.sprite.setTint(0x27272a);
    }

    if (this.sirenOverlay) {
      if (this.sirenActive && !this.destroyed) {
        this.sirenFlashTime += dt * 10;
        const isRed = Math.floor(this.sirenFlashTime) % 2 === 0;
        this.sirenOverlay.setFillStyle(isRed ? 0xef4444 : 0x3b82f6, 0.85);
        this.sirenOverlay.setPosition(
          this.x + Math.cos(this.angle) * 2,
          this.y + Math.sin(this.angle) * 2
        );
        this.sirenOverlay.setRotation(this.angle);
      } else {
        this.sirenOverlay.setFillStyle(0xef4444, 0);
      }
    }
  }

  applyDamage(amount: number): boolean {
    if (this.destroyed) return false;
    this.health = Math.max(0, this.health - amount);
    this.sprite.setTint(0xffa5a5);
    this.sprite.scene.time.delayedCall(60, () => {
      if (!this.destroyed && this.sprite.active) {
        this.sprite.clearTint();
      }
    });
    if (this.health <= 0) {
      this.destroyed = true;
      this.occupant = 'none';
      this.sirenActive = false;
      this.sprite.setTint(0x27272a);
      return true;
    }
    return false;
  }

  destroy(): void {
    this.sprite.destroy();
    this.sirenOverlay?.destroy();
  }
}
