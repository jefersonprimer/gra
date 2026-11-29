import Phaser from 'phaser';
import type { Rect } from '../../engine/core/Types';
import { resolveCharacterArchetype } from '../../systems/characters/CharacterCatalog';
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
} from '../../systems/characters/CharacterTypes';
import { proceduralWorldGenerator } from '../../systems/ProceduralWorldGenerator/ProceduralWorldGenerator';

export type PedestrianBehaviorState =
  | 'Walking'
  | 'WindowShopping'
  | 'Chatting'
  | 'WaitingLight'
  | 'Crossing'
  | 'Avoiding'
  | 'Fleeing'
  | 'Reacting'
  | 'Waving'
  | 'Crouching'
  | 'KnockedDown'
  | 'GettingUp'
  | 'Dead';

export type PedestrianPersonality = 'commuter' | 'shopper' | 'stroller' | 'social';

export class PedestrianEntity {
  readonly id: string;
  readonly sprite: Phaser.GameObjects.Image;
  readonly variant: string;
  readonly archetypeId: string;
  readonly radius = 9;
  readonly personality: PedestrianPersonality;
  readonly baseWalkSpeed: number;

  x: number;
  y: number;
  vx = 0;
  vy = 0;
  angle = 0;
  health = 35;
  alive = true;

  state: PedestrianBehaviorState = 'Walking';
  routeNodeIds: string[] = [];
  routeIndex = 0;

  pauseTimer = 0;
  lookAngle = 0;
  chatCooldown = 0;
  chatPartnerId: string | null = null;
  fleeTimer = 0;
  fleeFromX = 0;
  fleeFromY = 0;
  reactTimer = 0;
  subAnimTimer = 0;
  aiTickOffset = Math.random() * 0.12;
  placedId?: string;
  fixedGuard = false;
  spawnOrigin?: { x: number; y: number };
  spawnAngle = 0;
  protectedByEmergency = false;
  emergencyRole: 'civilian' | 'brawler' | 'mugger' | 'thief' | 'vandal' | 'shooter' | 'patient' = 'civilian';
  arrested = false;
  readonly physics: CharacterPhysicsState = createCharacterPhysicsState();

  private animTimer = Math.random() * 4;
  private hitFlashTimer = 0;

  constructor(
    scene: Phaser.Scene,
    id: string,
    variant: string,
    x: number,
    y: number,
    personality?: PedestrianPersonality
  ) {
    this.id = id;
    this.variant = variant;
    this.archetypeId = resolveCharacterArchetype(variant).id;
    this.x = x;
    this.y = y;

    const personalities: PedestrianPersonality[] = ['commuter', 'shopper', 'stroller', 'social'];
    this.personality =
      personality ?? personalities[Math.floor(Math.random() * personalities.length)];

    this.baseWalkSpeed =
      this.personality === 'commuter'
        ? 58 + Math.random() * 14
        : this.personality === 'stroller'
          ? 38 + Math.random() * 10
          : 46 + Math.random() * 14;

    const texKey = scene.textures?.exists?.(`char_${variant}_0`)
      ? `char_${variant}_0`
      : 'char_ped_0_0';
    this.sprite = scene.add.image(x, y, texKey).setDepth(14);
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

  scareFrom(sourceX: number, sourceY: number, duration = 4.5): void {
    if (this.isIncapacitated) return;
    this.fleeTimer = Math.max(this.fleeTimer, duration);
    this.fleeFromX = sourceX;
    this.fleeFromY = sourceY;
    this.pauseTimer = 0;
    this.subAnimTimer = 0;
    this.chatPartnerId = null;
    this.state = 'Fleeing';
  }

  reactToEvent(sourceX: number, sourceY: number, duration = 2.0): void {
    if (this.isIncapacitated || this.fleeTimer > 0) return;
    this.reactTimer = Math.max(this.reactTimer, duration);
    this.lookAngle = Math.atan2(sourceY - this.y, sourceX - this.x);
    this.state = 'Reacting';
  }

  triggerCrouchReact(sourceX: number, sourceY: number, duration = 1.4): void {
    if (this.isIncapacitated || this.fleeTimer > 0) return;
    this.subAnimTimer = Math.max(this.subAnimTimer, duration);
    this.lookAngle = Math.atan2(sourceY - this.y, sourceX - this.x);
    this.state = 'Crouching';
  }

  triggerWave(targetX: number, targetY: number, duration = 1.3): void {
    if (this.isIncapacitated || this.fleeTimer > 0) return;
    this.subAnimTimer = Math.max(this.subAnimTimer, duration);
    this.lookAngle = Math.atan2(targetY - this.y, targetX - this.x);
    this.state = 'Waving';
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

    if (!this.alive) {
      this.state = 'Dead';
    } else if (
      this.physics.impactState === 'airborne' ||
      this.physics.impactState === 'knocked_down'
    ) {
      this.state = 'KnockedDown';
    } else if (this.physics.impactState === 'getting_up') {
      this.state = 'GettingUp';
    } else if (
      this.state === 'KnockedDown' ||
      this.state === 'GettingUp'
    ) {
      this.state = 'Walking';
    }

    const show2D = !proceduralWorldGenerator.isViewportMounted();
    this.sprite.setVisible(show2D);
    if (show2D) {
      this.sprite.setPosition(this.x, this.y);
      this.sprite.setRotation(this.angle);
    }
  }

  applyMotion(
    dt: number,
    vx: number,
    vy: number,
    worldWidth: number,
    worldHeight: number,
    facingAngle?: number
  ): void {
    if (!this.alive || this.isIncapacitated) return;
    this.vx = vx;
    this.vy = vy;
    this.x = Phaser.Math.Clamp(this.x + vx * dt, 16, worldWidth - 16);
    this.y = Phaser.Math.Clamp(this.y + vy * dt, 16, worldHeight - 16);

    const speed = Math.hypot(vx, vy);
    if (speed > 4) {
      this.angle = Math.atan2(vy, vx);
      this.animTimer += dt * (speed > 100 ? 13 : speed > 62 ? 9 : 6.5);
    } else {
      if (facingAngle !== undefined) {
        this.angle = facingAngle;
      }
      this.animTimer = 0;
    }

    const show2D = !proceduralWorldGenerator.isViewportMounted();
    this.sprite.setVisible(show2D);
    if (show2D) {
      const frame = speed > 4 ? Math.floor(this.animTimer) % 4 : 0;
      const key = `char_${this.variant}_${frame}`;
      this.sprite.setPosition(this.x, this.y);
      this.sprite.setRotation(this.angle);
      if (this.sprite.scene?.textures?.exists?.(key)) {
        this.sprite.setTexture(key);
      }
    }
  }

  damage(amount: number): boolean {
    if (!this.alive) return false;
    this.health -= amount;
    this.hitFlashTimer = 0.11;
    this.sprite.setTint(0xff4444);
    this.sprite.scene?.time?.delayedCall(70, () => {
      if (this.alive && this.sprite.active) this.sprite.clearTint();
    });
    if (this.health <= 0) {
      this.alive = false;
      this.state = 'Dead';
      this.vx = 0;
      this.vy = 0;
      this.physics.impactState = 'dead';
      if (this.physics.stateTimer < 0 || this.physics.hasPlayedDeathAnim) {
        this.physics.stateTimer = 0;
      }
      this.sprite.setTint(0x7f1d1d);
      this.sprite.setAlpha(0.55);
      this.sprite.setDepth(6);
      return true;
    }
    return false;
  }

  reviveOrTreat(restoreHealth = 35): void {
    this.alive = true;
    this.health = restoreHealth;
    this.vx = 0;
    this.vy = 0;
    this.arrested = false;
    this.protectedByEmergency = false;
    this.emergencyRole = 'civilian';
    this.physics.impactState = 'none';
    this.physics.stateTimer = 0;
    this.physics.zHeight = 0;
    this.physics.vz = 0;
    this.physics.ragdollPitch = 0;
    this.physics.ragdollRoll = 0;
    this.physics.ragdollYawOffset = 0;
    this.physics.hasPlayedDeathAnim = false;
    this.state = 'Walking';
    this.sprite?.clearTint?.();
    this.sprite?.setAlpha?.(1);
    this.sprite?.setDepth?.(14);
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
    if (this.alive && (this.physics.impactState === 'airborne' || this.physics.impactState === 'knocked_down')) {
      this.state = 'KnockedDown';
    }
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

  toRenderState(carryUmbrella = false, umbrellaColor = 0x3b82f6): CharacterRenderState {
    let animId: CharacterAnimId = 'idle';
    let animTimeScale = 1.0;

    const impactAnim = resolveImpactAnimation(this.physics);
    if (impactAnim) {
      animId = impactAnim.animId;
      animTimeScale = impactAnim.timeScale;
    } else if (this.state === 'Waving') {
      animId = 'wave';
    } else if (this.state === 'Crouching') {
      animId = 'crouch_react';
    } else if (this.state === 'Reacting') {
      animId = this.reactTimer > 1.3 ? 'crouch_react' : 'look_around';
    } else if (this.state === 'Chatting') {
      animId = 'talk';
    } else if (this.state === 'WindowShopping') {
      animId = 'look_around';
    } else if (this.arrested) {
      animId = 'surrender';
    } else if (this.state === 'WaitingLight') {
      animId = 'idle';
    } else if (this.state === 'Fleeing') {
      animId = 'run';
      animTimeScale = 1.15;
    } else {
      const speed = Math.hypot(this.vx, this.vy);
      if (speed > 4) {
        if (speed > 92) {
          animId = 'run';
          animTimeScale = Math.max(0.95, speed / 130);
        } else if (this.health < 16) {
          animId = 'injured_walk';
        } else {
          animId = 'walk';
          animTimeScale = Math.max(0.75, speed / 62);
        }
      } else {
        animId = this.health < 16 ? 'injured_idle' : 'idle';
      }
    }

    const canCarryUmbrella =
      carryUmbrella &&
      this.alive &&
      this.fleeTimer <= 0 &&
      this.physics.impactState === 'none';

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
      weaponProp: 'none',
      carryUmbrella: canCarryUmbrella,
      umbrellaColor,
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
