import Phaser from 'phaser';
import type { Vec2 } from '../../engine/core/Types';
import { resolveCircleVsRects } from '../../engine/physics/CollisionResolver';
import {
  computeWallAvoidanceSteer,
  hasLineOfSight,
  isPointInVisionCone,
  type WallQueryFn,
} from '../../systems/police/LineOfSight';

export type EnforcerRole = 'police' | 'gang';
export type PoliceOfficerState = 'patrol' | 'foot_pursuit' | 'search_alley' | 'roadblock_guard' | 'arresting';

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
  private stuckTimer = 0;
  private sidestepDir = Math.random() > 0.5 ? 1 : -1;
  private animTimer = 0;

  constructor(
    scene: Phaser.Scene,
    id: string,
    role: EnforcerRole,
    x: number,
    y: number,
    health = 60
  ) {
    this.id = id;
    this.role = role;
    this.x = x;
    this.y = y;
    this.health = health;
    const prefix = role === 'police' ? 'police' : 'gang';
    this.sprite = scene.add.image(x, y, `char_${prefix}_0`).setDepth(16);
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
    if (!this.alive) return;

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
    if (!this.alive) return false;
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
    if (!this.alive) return;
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

    // Avoid walking straight into walls using whisker raycasts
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

      // Resolve collision against solid buildings cleanly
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
      // Scan side-to-side when searching or guarding
      if (this.state === 'search_alley' || this.state === 'roadblock_guard') {
        this.angle = desiredAngle + Math.sin(this.animTimer * 0.8 + Number(this.id.replace(/\D/g, '') || 1)) * 0.45;
      } else {
        this.angle = desiredAngle;
      }
    }

    // Only fire if officer actually has unobstructed line of sight, lethal force is authorized, and suspect isn't surrendering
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
    const frame = Math.floor(this.animTimer) % 4;
    const prefix = this.role === 'police' ? 'police' : 'gang';
    this.sprite.setPosition(this.x, this.y);
    this.sprite.setRotation(this.angle);
    this.sprite.setTexture(`char_${prefix}_${frame}`);
  }

  damage(amount: number): boolean {
    if (!this.alive) return false;
    this.health -= amount;
    this.sprite.setTint(0xff4444);
    this.sprite.scene.time.delayedCall(70, () => {
      if (this.alive && this.sprite.active) this.sprite.clearTint();
    });
    if (this.health <= 0) {
      this.alive = false;
      this.sprite.setTint(0x52525b);
      this.sprite.setAlpha(0.5);
      this.sprite.setDepth(6);
      return true;
    }
    return false;
  }

  destroy(): void {
    this.sprite.destroy();
  }
}
