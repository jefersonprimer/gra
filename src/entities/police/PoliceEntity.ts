import Phaser from 'phaser';
import type { Rect, Vec2 } from '../../engine/core/Types';
import { resolveCircleVsRects } from '../../engine/physics/CollisionResolver';
import {
  applyCombatImpact,
  applyVehicleCollisionImpact,
  createCharacterPhysicsState,
  resolveImpactAnimation,
  stepCharacterPhysics,
} from '../../systems/characters/CharacterPhysics';
import type {
  CharacterAnimId,
  CharacterPhysicsState,
  CharacterRenderState,
  CharacterWeaponProp,
} from '../../systems/characters/CharacterTypes';
import {
  computeWallAvoidanceSteer,
  hasLineOfSight,
  isPointInVisionCone,
  type WallQueryFn,
} from '../../systems/police/LineOfSight';
import { proceduralWorldGenerator } from '../../systems/ProceduralWorldGenerator/ProceduralWorldGenerator';

export type EnforcerRole = 'police' | 'gang';
export type PoliceOfficerState =
  | 'patrol'
  | 'foot_pursuit'
  | 'search_alley'
  | 'roadblock_guard'
  | 'arresting';

export interface OfficerTacticalInput {
  dt: number;
  targetPos: Vec2;
  hasVisualTarget: boolean;
  canSeePlayer: boolean;
  allowsLethalForce: boolean;
  playerSurrendering: boolean;
  worldWidth: number;
  worldHeight: number;
  queryWalls: WallQueryFn;
  onFire: (fromX: number, fromY: number, angle: number) => void;
}

export class PoliceEntity {
  readonly id: string;
  readonly role: EnforcerRole;
  readonly archetypeId: string;
  readonly sprite: Phaser.GameObjects.Image;
  readonly radius = 10;

  x: number;
  y: number;
  vx = 0;
  vy = 0;
  angle = 0;
  health: number;
  alive = true;
  fireCooldown = 0.5;
  state: PoliceOfficerState = 'foot_pursuit';
  searchWaypoints: Vec2[] = [];
  searchIndex = 0;
  roadblockAnchor: Vec2 | null = null;
  aiTickOffset = Math.random() * 0.12;
  readonly physics: CharacterPhysicsState = createCharacterPhysicsState();

  private stuckTimer = 0;
  private sidestepDir = Math.random() > 0.5 ? 1 : -1;
  private animTimer = 0;
  private hitFlashTimer = 0;
  private aimAnimTimer = 0;

  constructor(
    scene: Phaser.Scene,
    id: string,
    role: EnforcerRole,
    x: number,
    y: number,
    health = 60,
    archetypeId?: string
  ) {
    this.id = id;
    this.role = role;
    this.archetypeId =
      archetypeId ?? (role === 'police' ? 'prof_police_patrol' : 'gang');
    this.x = x;
    this.y = y;
    this.health = health;
    const prefix = role === 'police' ? 'police' : 'gang';
    this.sprite = scene.add.image(x, y, `char_${prefix}_0`).setDepth(16);
    if (proceduralWorldGenerator.isViewportMounted()) {
      this.sprite.setVisible(false);
    }
  }

  get isIncapacitated(): boolean {
    return (
      !this.alive ||
      this.physics.impactState === 'airborne' ||
      this.physics.impactState === 'knocked_down' ||
      this.physics.impactState === 'getting_up' ||
      this.physics.impactState === 'dead'
    );
  }

  stepPhysics(
    dt: number,
    worldWidth: number,
    worldHeight: number,
    queryWalls?: (x: number, y: number, r: number) => Rect[]
  ): void {
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
      if (this.hitFlashTimer <= 0 && this.alive && this.sprite.active) {
        this.sprite.clearTint();
      }
    }
    if (this.aimAnimTimer > 0) {
      this.aimAnimTimer = Math.max(0, this.aimAnimTimer - dt);
    }

    const pos = { x: this.x, y: this.y };
    stepCharacterPhysics(
      this.physics,
      dt,
      pos,
      this.radius,
      worldWidth,
      worldHeight,
      queryWalls
    );
    this.x = pos.x;
    this.y = pos.y;

    const show2D = !proceduralWorldGenerator.isViewportMounted();
    this.sprite.setVisible(show2D);
    if (show2D) {
      this.sprite.setPosition(this.x, this.y);
      this.sprite.setRotation(this.angle);
    }
  }

  /**
   * Backward-compatible AI used by MissionSystem gang enemies.
   */
  updateAI(
    dt: number,
    targetX: number,
    targetY: number,
    worldWidth: number,
    worldHeight: number,
    onFire: (fromX: number, fromY: number, angle: number) => void
  ): void {
    this.stepPhysics(dt, worldWidth, worldHeight);
    if (!this.alive || this.isIncapacitated) return;

    const dx = targetX - this.x;
    const dy = targetY - this.y;
    const dist = Math.hypot(dx, dy) || 1;
    this.angle = Math.atan2(dy, dx);

    const stopDist = this.role === 'police' ? 140 : 125;
    const speed = this.role === 'police' ? 142 : 128;
    let moving = false;

    if (dist > stopDist) {
      this.vx = (dx / dist) * speed;
      this.vy = (dy / dist) * speed;
      this.x = Phaser.Math.Clamp(this.x + this.vx * dt, 20, worldWidth - 20);
      this.y = Phaser.Math.Clamp(this.y + this.vy * dt, 20, worldHeight - 20);
      moving = true;
    } else {
      this.vx = 0;
      this.vy = 0;
    }

    this.fireCooldown -= dt;
    if (dist < 330 && this.fireCooldown <= 0) {
      this.fireCooldown =
        this.role === 'police' ? 0.65 + Math.random() * 0.35 : 0.75 + Math.random() * 0.4;
      this.aimAnimTimer = 0.85;
      const spread = (Math.random() - 0.5) * 0.14;
      onFire(
        this.x + Math.cos(this.angle) * 12,
        this.y + Math.sin(this.angle) * 12,
        this.angle + spread
      );
    }

    this.syncSprite(dt, moving);
  }

  /**
   * Checks whether this officer spots the player using an occluded FOV cone.
   */
  canSpotPoint(
    tx: number,
    ty: number,
    queryWalls: WallQueryFn,
    range = 410,
    fovRad = (130 * Math.PI) / 180
  ): boolean {
    if (!this.alive || this.isIncapacitated) return false;
    return isPointInVisionCone(
      this.x,
      this.y,
      this.angle,
      fovRad,
      range,
      tx,
      ty,
      queryWalls,
      58
    );
  }

  /**
   * Tactical police AI respecting building collisions, line-of-sight, alley sweeps, and non-lethal arrest stance.
   */
  updateTacticalAI(input: OfficerTacticalInput): void {
    const {
      dt,
      targetPos,
      hasVisualTarget,
      canSeePlayer,
      allowsLethalForce,
      playerSurrendering,
      worldWidth,
      worldHeight,
      queryWalls,
      onFire,
    } = input;

    this.stepPhysics(dt, worldWidth, worldHeight, queryWalls);
    if (!this.alive || this.isIncapacitated) return;

    let goalX = targetPos.x;
    let goalY = targetPos.y;

    if (this.state === 'search_alley' && this.searchWaypoints.length > 0) {
      const wp = this.searchWaypoints[this.searchIndex % this.searchWaypoints.length];
      goalX = wp.x;
      goalY = wp.y;
      if (Math.hypot(goalX - this.x, goalY - this.y) < 28) {
        this.searchIndex = (this.searchIndex + 1) % this.searchWaypoints.length;
      }
    } else if (this.state === 'roadblock_guard' && this.roadblockAnchor && !canSeePlayer) {
      goalX = this.roadblockAnchor.x;
      goalY = this.roadblockAnchor.y;
    }

    const dx = goalX - this.x;
    const dy = goalY - this.y;
    const dist = Math.hypot(dx, dy) || 1;
    const desiredAngle = Math.atan2(dy, dx);

    const wallAvoid = computeWallAvoidanceSteer(this.x, this.y, desiredAngle, 46, queryWalls);
    const moveAngle = desiredAngle + wallAvoid.steerBias * 1.15;

    const wantApproachDist =
      this.state === 'roadblock_guard' && !canSeePlayer
        ? 18
        : !allowsLethalForce || playerSurrendering
          ? 28
          : hasVisualTarget
            ? 125
            : 26;

    const speed =
      this.state === 'foot_pursuit' || this.state === 'arresting'
        ? 152
        : this.state === 'search_alley'
          ? 108
          : 118;

    let moving = false;
    if (dist > wantApproachDist) {
      let mx = Math.cos(moveAngle) * speed;
      let my = Math.sin(moveAngle) * speed;
      if (wallAvoid.blockedCenter && this.stuckTimer > 0.45) {
        const perp = moveAngle + (Math.PI / 2) * this.sidestepDir;
        mx = Math.cos(perp) * speed;
        my = Math.sin(perp) * speed;
      }

      const prevX = this.x;
      const prevY = this.y;
      this.vx = mx;
      this.vy = my;
      this.x = Phaser.Math.Clamp(this.x + mx * dt, 20, worldWidth - 20);
      this.y = Phaser.Math.Clamp(this.y + my * dt, 20, worldHeight - 20);

      const walls = queryWalls(this.x, this.y, 44);
      const col = resolveCircleVsRects(this.x, this.y, this.radius, walls);
      if (col.collided) {
        this.x += col.pushX;
        this.y += col.pushY;
      }

      const movedDist = Math.hypot(this.x - prevX, this.y - prevY);
      if (movedDist < speed * dt * 0.25) {
        this.stuckTimer += dt;
        if (this.stuckTimer > 1.2) {
          this.sidestepDir *= -1;
          this.stuckTimer = 0.5;
          if (this.state === 'search_alley' && this.searchWaypoints.length > 1) {
            this.searchIndex = (this.searchIndex + 1) % this.searchWaypoints.length;
          }
        }
      } else {
        this.stuckTimer = Math.max(0, this.stuckTimer - dt * 2);
      }

      this.angle = Math.atan2(this.y - prevY || dy, this.x - prevX || dx);
      moving = true;
    } else {
      this.vx = 0;
      this.vy = 0;
      if (this.state === 'search_alley' || this.state === 'roadblock_guard') {
        this.angle =
          desiredAngle +
          Math.sin(this.animTimer * 0.8 + Number(this.id.replace(/\D/g, '') || 1)) * 0.45;
      } else {
        this.angle = desiredAngle;
      }
    }

    if (canSeePlayer && (allowsLethalForce || this.state === 'arresting')) {
      this.aimAnimTimer = Math.max(this.aimAnimTimer, 0.4);
    }

    this.fireCooldown -= dt;
    if (
      canSeePlayer &&
      allowsLethalForce &&
      !playerSurrendering &&
      dist < 330 &&
      this.fireCooldown <= 0 &&
      hasLineOfSight(this.x, this.y, targetPos.x, targetPos.y, queryWalls)
    ) {
      this.angle = desiredAngle;
      this.fireCooldown = 0.65 + Math.random() * 0.35;
      this.aimAnimTimer = 0.95;
      const spread = (Math.random() - 0.5) * 0.14;
      onFire(
        this.x + Math.cos(this.angle) * 12,
        this.y + Math.sin(this.angle) * 12,
        this.angle + spread
      );
    }

    this.syncSprite(dt, moving);
  }

  private syncSprite(dt: number, moving: boolean): void {
    if (moving) {
      this.animTimer += dt * 10;
    } else {
      this.animTimer = 0;
    }
    const show2D = !proceduralWorldGenerator.isViewportMounted();
    this.sprite.setVisible(show2D);
    if (show2D) {
      const frame = Math.floor(this.animTimer) % 4;
      const prefix = this.role === 'police' ? 'police' : 'gang';
      this.sprite.setPosition(this.x, this.y);
      this.sprite.setRotation(this.angle);
      this.sprite.setTexture(`char_${prefix}_${frame}`);
    }
  }

  damage(amount: number): boolean {
    if (!this.alive) return false;
    this.health -= amount;
    this.hitFlashTimer = 0.12;
    this.sprite.setTint(0xff4444);
    this.sprite.scene?.time?.delayedCall(70, () => {
      if (this.alive && this.sprite.active) this.sprite.clearTint();
    });
    if (this.health <= 0) {
      this.alive = false;
      this.vx = 0;
      this.vy = 0;
      this.physics.impactState = 'dead';
      if (this.physics.hasPlayedDeathAnim) {
        this.physics.stateTimer = 0;
      }
      this.sprite.setTint(0x52525b);
      this.sprite.setAlpha(0.5);
      this.sprite.setDepth(6);
      return true;
    }
    return false;
  }

  applyVehicleImpact(
    dirX: number,
    dirY: number,
    impactSpeed: number,
    vehicleMass: number,
    damage: number
  ): { justKilled: boolean; wasImpactAccepted: boolean } {
    const wasAlive = this.alive;
    const justKilled = wasAlive && damage > 0 ? this.damage(damage) : false;
    const wasImpactAccepted = applyVehicleCollisionImpact(
      this.physics,
      this.angle,
      dirX,
      dirY,
      impactSpeed,
      vehicleMass,
      this.alive,
      this.health
    );
    return { justKilled, wasImpactAccepted };
  }

  applyCombatImpact(
    dirX: number,
    dirY: number,
    damage: number,
    isExplosion = false
  ): boolean {
    const justKilled = this.damage(damage);
    applyCombatImpact(
      this.physics,
      this.angle,
      dirX,
      dirY,
      damage,
      this.alive,
      isExplosion
    );
    return justKilled;
  }

  toRenderState(): CharacterRenderState {
    const isTactical = this.archetypeId === 'prof_police_tactical';
    const weaponProp: CharacterWeaponProp = isTactical ? 'smg' : 'pistol';
    let animId: CharacterAnimId = 'idle';
    let animTimeScale = 1.0;

    const impactAnim = resolveImpactAnimation(this.physics);
    if (impactAnim) {
      animId = impactAnim.animId;
      animTimeScale = impactAnim.timeScale;
    } else {
      const speed = Math.hypot(this.vx, this.vy);
      if (speed > 8) {
        if (speed > 120 || this.state === 'foot_pursuit') {
          animId = 'run';
          animTimeScale = Math.max(0.95, speed / 145);
        } else {
          animId = this.role === 'police' ? 'police_patrol' : 'walk';
          animTimeScale = Math.max(0.85, speed / 100);
        }
      } else if (this.aimAnimTimer > 0 || this.state === 'arresting') {
        animId = isTactical ? 'aim_rifle' : 'aim_pistol';
      } else if (this.state === 'search_alley' || this.state === 'roadblock_guard') {
        animId = 'look_around';
      } else if (this.state === 'patrol') {
        animId = 'police_patrol';
      } else {
        animId = this.role === 'police' ? 'aim_pistol' : 'idle';
      }
    }

    return {
      id: this.id,
      archetypeId: this.archetypeId,
      x: this.x,
      y: this.y,
      zHeight: this.physics.zHeight,
      angle: this.angle,
      animId,
      animTimeScale,
      alive: this.alive,
      weaponProp: this.alive ? weaponProp : 'none',
      carryUmbrella: false,
      umbrellaColor: 0x0f172a,
      hitFlash: this.hitFlashTimer > 0,
      ragdollPitch: this.physics.ragdollPitch,
      ragdollRoll: this.physics.ragdollRoll,
      ragdollYawOffset: this.physics.ragdollYawOffset,
      impactState: this.physics.impactState,
    };
  }

  destroy(): void {
    this.sprite.destroy();
  }
}
