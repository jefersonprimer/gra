import Phaser from 'phaser';
import type { Rect, WeaponId, WeaponInventorySlot } from '../../engine/core/Types';
import {
  applyCombatImpact,
  applyVehicleCollisionImpact,
  createCharacterPhysicsState,
  resetCharacterPhysicsState,
  resolveImpactAnimation,
  stepCharacterPhysics,
} from '../../systems/characters/CharacterPhysics';
import type {
  CharacterAnimId,
  CharacterPhysicsState,
  CharacterRenderState,
  CharacterWeaponProp,
} from '../../systems/characters/CharacterTypes';
import { proceduralWorldGenerator } from '../../systems/ProceduralWorldGenerator/ProceduralWorldGenerator';
import type { VehicleEntity } from '../vehicle/VehicleEntity';

export interface PlayerFootOptions {
  sprintHeld?: boolean;
  jumpJustPressed?: boolean;
  aimAtCursor?: boolean;
  queryWalls?: (x: number, y: number, radius: number) => Rect[];
}

function mapWeaponToProp(id: WeaponId): CharacterWeaponProp {
  if (id === 'pistol' || id === 'smg' || id === 'shotgun') {
    return id;
  }
  return 'none';
}

export class PlayerEntity {
  readonly id = 'player';
  readonly archetypeId = 'player';
  readonly sprite: Phaser.GameObjects.Image;
  x: number;
  y: number;
  vx = 0;
  vy = 0;
  angle = 0;
  readonly radius = 10;
  readonly walkSpeed = 195;
  readonly sprintSpeed = 285;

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
  readonly physics: CharacterPhysicsState = createCharacterPhysicsState();

  isSprinting = false;
  isJumping = false;
  surrendering = false;
  private turnRate = 0;
  private actionAnim: 'enter_vehicle' | 'exit_vehicle' | 'melee_punch' | null = null;
  private actionTimer = 0;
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

  triggerActionAnim(
    anim: 'enter_vehicle' | 'exit_vehicle' | 'melee_punch',
    duration = 0.42
  ): void {
    this.actionAnim = anim;
    this.actionTimer = duration;
  }

  resetPhysics(): void {
    resetCharacterPhysicsState(this.physics);
    this.isSprinting = false;
    this.isJumping = false;
    this.surrendering = false;
    this.actionAnim = null;
    this.actionTimer = 0;
    this.turnRate = 0;
    this.hitFlashTimer = 0;
  }

  updateOnFoot(
    dt: number,
    moveX: number,
    moveY: number,
    aimWorldX: number,
    aimWorldY: number,
    worldWidth: number,
    worldHeight: number,
    options?: PlayerFootOptions
  ): boolean {
    if (this.actionTimer > 0) {
      this.actionTimer = Math.max(0, this.actionTimer - dt);
      if (this.actionTimer <= 0) {
        this.actionAnim = null;
      }
    }

    const pos = { x: this.x, y: this.y };
    stepCharacterPhysics(
      this.physics,
      dt,
      pos,
      this.radius,
      worldWidth,
      worldHeight,
      options?.queryWalls
    );
    this.x = pos.x;
    this.y = pos.y;

    const lockedByFall =
      this.physics.impactState === 'airborne' ||
      this.physics.impactState === 'knocked_down' ||
      this.physics.impactState === 'getting_up' ||
      this.physics.impactState === 'dead';

    let moving = false;
    if (!lockedByFall) {
      const sprintHeld = Boolean(options?.sprintHeld);
      const jumpJustPressed = Boolean(options?.jumpJustPressed);

      const hasMove = Math.abs(moveX) > 0.05 || Math.abs(moveY) > 0.05;
      this.isSprinting = hasMove && sprintHeld && this.health >= 25;
      const moveSpeed = this.isSprinting
        ? this.sprintSpeed
        : this.health < 35
          ? this.walkSpeed * 0.72
          : this.walkSpeed;

      this.vx = moveX * moveSpeed;
      this.vy = moveY * moveSpeed;

      this.x = Phaser.Math.Clamp(this.x + this.vx * dt, 20, worldWidth - 20);
      this.y = Phaser.Math.Clamp(this.y + this.vy * dt, 20, worldHeight - 20);

      if (jumpJustPressed && this.physics.zHeight <= 0.1 && this.physics.impactState === 'none') {
        this.physics.vz = 158;
        this.physics.zHeight = 0.5;
        this.isJumping = true;
      }

      const prevAngle = this.angle;
      const aimAtCursor = Boolean(options?.aimAtCursor);
      if (aimAtCursor) {
        const dx = aimWorldX - this.x;
        const dy = aimWorldY - this.y;
        if (dx * dx + dy * dy > 0.0001) {
          this.angle = Math.atan2(dy, dx);
        }
      } else if (hasMove) {
        const moveTargetAngle = Math.atan2(moveY, moveX);
        this.angle = Phaser.Math.Angle.RotateTo(
          prevAngle,
          moveTargetAngle,
          Math.min(Math.PI, 16 * dt)
        );
      }
      const diff = Phaser.Math.Angle.Wrap(this.angle - prevAngle);
      this.turnRate = dt > 0.001 ? diff / dt : 0;

      moving = hasMove;
    } else {
      this.isSprinting = false;
      this.vx = this.physics.knockVx;
      this.vy = this.physics.knockVy;
      this.turnRate = 0;
    }

    if (this.isJumping && this.physics.zHeight <= 0.05 && this.physics.vz <= 0) {
      this.isJumping = false;
    }

    if (moving) {
      this.animTimer += dt * (this.isSprinting ? 14 : 11);
      this.animFrame = Math.floor(this.animTimer) % 4;
    } else {
      this.animFrame = 0;
    }

    const show2DSprite = !proceduralWorldGenerator.isViewportMounted();
    this.sprite.setVisible(show2DSprite);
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
    this.physics.zHeight = 0;
    this.physics.vz = 0;
    this.isJumping = false;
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

  applyVehicleImpact(
    dirX: number,
    dirY: number,
    impactSpeed: number,
    vehicleMass: number,
    damage: number
  ): boolean {
    const dead = damage > 0 ? this.applyDamage(damage) : this.health <= 0;
    applyVehicleCollisionImpact(
      this.physics,
      this.angle,
      dirX,
      dirY,
      impactSpeed,
      vehicleMass,
      !dead,
      this.health
    );
    return dead;
  }

  applyCombatImpact(
    dirX: number,
    dirY: number,
    damage: number,
    isExplosion = false
  ): boolean {
    const dead = this.applyDamage(damage);
    applyCombatImpact(this.physics, this.angle, dirX, dirY, damage, !dead, isExplosion);
    return dead;
  }

  private tickFlash(dt: number): void {
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer -= dt;
      if (this.hitFlashTimer <= 0) {
        this.sprite.clearTint();
      }
    }
  }

  toRenderState(carryUmbrella = false, umbrellaColor = 0x1e293b): CharacterRenderState | null {
    if (this.currentVehicle) {
      // Show rider seated visibly on motorcycles; hide inside enclosed cars/trucks
      if (this.currentVehicle.spec.id === 'honda_cg_160_titan') {
        return {
          id: this.id,
          archetypeId: this.archetypeId,
          x: this.currentVehicle.x - Math.cos(this.currentVehicle.angle) * 4.4,
          y: this.currentVehicle.y - Math.sin(this.currentVehicle.angle) * 4.4,
          zHeight: 1.35,
          angle: this.currentVehicle.angle,
          animId: 'sit',
          animTimeScale: 1.0,
          alive: this.health > 0,
          weaponProp: 'none',
          carryUmbrella: false,
          umbrellaColor,
          hitFlash: this.hitFlashTimer > 0,
          ragdollPitch: 0,
          ragdollRoll: 0,
          ragdollYawOffset: 0,
          impactState: 'none',
        };
      }
      return null;
    }

    let animId: CharacterAnimId = 'idle';
    let animTimeScale = 1.0;

    const impactAnim = resolveImpactAnimation(this.physics);
    if (impactAnim) {
      animId = impactAnim.animId;
      animTimeScale = impactAnim.timeScale;
    } else if (this.surrendering) {
      animId = 'surrender';
    } else if (this.actionAnim) {
      animId = this.actionAnim;
      animTimeScale = 1.1;
    } else if (this.physics.zHeight > 1.2) {
      animId = this.physics.vz >= -25 ? 'jump' : 'fall';
    } else {
      const speed = Math.hypot(this.vx, this.vy);
      if (speed > 20) {
        if (this.isSprinting) {
          animId = 'run';
          animTimeScale = 1.12;
        } else if (this.health < 35) {
          animId = 'injured_walk';
        } else {
          animId = 'walk';
          animTimeScale = Math.max(0.85, speed / 150);
        }
      } else if (Math.abs(this.turnRate) > 2.4) {
        animId = this.turnRate > 0 ? 'turn_right' : 'turn_left';
      } else {
        const w = this.activeWeapon.id;
        if (w === 'pistol') {
          animId = 'aim_pistol';
        } else if (w === 'smg' || w === 'shotgun') {
          animId = 'aim_rifle';
        } else if (this.health < 35) {
          animId = 'injured_idle';
        } else {
          animId = 'idle';
        }
      }
    }

    const hideUmbrella =
      animId.startsWith('aim_') ||
      animId === 'melee_punch' ||
      animId === 'surrender' ||
      this.physics.impactState !== 'none';

    return {
      id: this.id,
      archetypeId: this.archetypeId,
      x: this.x,
      y: this.y,
      zHeight: this.physics.zHeight,
      angle: this.angle,
      animId,
      animTimeScale,
      alive: this.health > 0,
      weaponProp: mapWeaponToProp(this.activeWeapon.id),
      carryUmbrella: carryUmbrella && !hideUmbrella,
      umbrellaColor,
      hitFlash: this.hitFlashTimer > 0,
      ragdollPitch: this.physics.ragdollPitch,
      ragdollRoll: this.physics.ragdollRoll,
      ragdollYawOffset: this.physics.ragdollYawOffset,
      impactState: this.physics.impactState,
    };
  }
}
