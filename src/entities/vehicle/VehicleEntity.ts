import Phaser from 'phaser';
import { pickVehicleColor, type VehicleSpec } from '../../systems/vehicles/VehicleCatalog';
import {
  CIVILIAN_ARCHETYPE_IDS,
  MOTO_RIDER_ARCHETYPE_IDS,
} from '../../systems/characters/CharacterCatalog';
import type { CharacterRenderState } from '../../systems/characters/CharacterTypes';
import type { VehicleRenderState } from '../../systems/vehicles/VehicleRenderer3D';
import { proceduralWorldGenerator } from '../../systems/ProceduralWorldGenerator/ProceduralWorldGenerator';
import { worldEnvironment } from '../../systems/WorldEnvironment/WorldEnvironmentManager';

export type VehicleOccupant =
  | 'none'
  | 'player'
  | 'civilian'
  | 'police'
  | 'firefighter'
  | 'paramedic'
  | 'mission_target';

export type HeadlightMode = 'auto' | 'on' | 'off';

export interface VehicleControlInput {
  throttle: number; // -1 (reverse/brake) to +1 (accelerate)
  steer: number; // -1 (left) to +1 (right)
  handbrake: boolean;
}

export interface CollisionCircle {
  x: number;
  y: number;
  r: number;
}

export class VehicleEntity {
  readonly id: string;
  readonly spec: VehicleSpec;
  readonly paintColor: string;
  readonly sprite: Phaser.GameObjects.Image;
  private sirenOverlay: Phaser.GameObjects.Rectangle | null = null;
  private damageSmokeTimer = 0;

  x: number;
  y: number;
  angle: number;
  trailerAngle: number;
  vx = 0;
  vy = 0;
  health: number;
  fuelLiters: number;
  destroyed = false;
  occupant: VehicleOccupant = 'none';
  driverArchetypeId: string | null = null;
  sirenActive = false;
  sirenFlashTime = 0;
  headlightsMode: HeadlightMode = 'auto';
  isBraking = false;
  missionTag: string | null = null;

  constructor(
    scene: Phaser.Scene,
    id: string,
    spec: VehicleSpec,
    x: number,
    y: number,
    angle: number,
    occupant: VehicleOccupant = 'none',
    paintColorOverride?: string
  ) {
    this.id = id;
    this.spec = spec;
    this.paintColor = paintColorOverride ?? pickVehicleColor(spec);
    this.x = x;
    this.y = y;
    this.angle = angle;
    this.trailerAngle = angle;
    this.health = spec.maxHealth;
    this.fuelLiters = spec.fuelTankLiters * (0.55 + Math.random() * 0.4);
    this.occupant = occupant;
    this.driverArchetypeId = this.pickDefaultDriverArchetype(occupant);

    const use3D = proceduralWorldGenerator.isViewportMounted();
    this.sprite = scene.add
      .image(x, y, `veh_${spec.id}`)
      .setDepth(12)
      .setRotation(angle)
      .setVisible(!use3D);

    if (spec.hasLightbar) {
      this.sirenOverlay = scene.add
        .rectangle(x, y, 8, spec.width * 0.65, 0xef4444, 0)
        .setDepth(13)
        .setRotation(angle)
        .setVisible(!use3D);
    }
  }

  get speed(): number {
    return Math.hypot(this.vx, this.vy);
  }

  get collisionRadius(): number {
    return Math.min(
      this.spec.width * 0.66,
      Math.max(this.spec.width * 0.52, this.spec.length * 0.32)
    );
  }

  getCollisionCircles(): CollisionCircle[] {
    const r = Math.max(6, this.spec.width * 0.48);
    if (this.spec.isArticulated) {
      const cosT = Math.cos(this.angle);
      const sinT = Math.sin(this.angle);
      const hitchX = this.x + cosT * 22;
      const hitchY = this.y + sinT * 22;
      const cosTr = Math.cos(this.trailerAngle);
      const sinTr = Math.sin(this.trailerAngle);
      return [
        { x: this.x + cosT * 36, y: this.y + sinT * 36, r },
        { x: hitchX - cosTr * 26, y: hitchY - sinTr * 26, r },
        { x: hitchX - cosTr * 56, y: hitchY - sinTr * 56, r },
      ];
    }

    if (this.spec.length >= 64) {
      const cos = Math.cos(this.angle);
      const sin = Math.sin(this.angle);
      const off = this.spec.length * 0.28;
      return [
        { x: this.x + cos * off, y: this.y + sin * off, r },
        { x: this.x - cos * off, y: this.y - sin * off, r },
      ];
    }

    return [{ x: this.x, y: this.y, r: this.collisionRadius }];
  }

  toggleHeadlights(currentAutoFactor = 0): boolean {
    const currentlyOn = this.areHeadlightsOn(currentAutoFactor);
    this.headlightsMode = currentlyOn ? 'off' : 'on';
    return !currentlyOn;
  }

  areHeadlightsOn(autoFactor: number): boolean {
    if (this.destroyed) return false;
    if (this.headlightsMode === 'on') return true;
    if (this.headlightsMode === 'off') return false;
    return this.occupant !== 'none' && autoFactor > 0.25;
  }

  updatePhysics(
    dt: number,
    input: VehicleControlInput,
    worldWidth: number,
    worldHeight: number,
    spawnSmoke?: (x: number, y: number, isFire: boolean) => void
  ): void {
    if (this.destroyed) {
      this.isBraking = false;
      this.vx *= Math.pow(0.05, dt);
      this.vy *= Math.pow(0.05, dt);
      this.syncVisuals(dt);
      return;
    }

    const cos = Math.cos(this.angle);
    const sin = Math.sin(this.angle);

    let forwardVel = this.vx * cos + this.vy * sin;
    let lateralVel = -this.vx * sin + this.vy * cos;

    const weatherMod = worldEnvironment.getVehiclePhysicsModifiers();
    const effectiveMaxSpeed = this.spec.maxSpeed * weatherMod.maxSpeedMult;
    const effectiveBraking = this.spec.braking * weatherMod.brakingMult;
    const effectiveGripBase = this.spec.grip * weatherMod.gripMult;

    // Gentle realistic fuel consumption (reserves trickle power if tank hits 0 so player isn't trapped)
    const fuelMult = this.fuelLiters > 0.05 ? 1 : 0.38;

    this.isBraking = input.handbrake || (input.throttle < -0.05 && forwardVel > 15);

    if (input.throttle > 0) {
      forwardVel += this.spec.acceleration * fuelMult * input.throttle * dt;
    } else if (input.throttle < 0) {
      if (forwardVel > 20) {
        forwardVel -= effectiveBraking * Math.abs(input.throttle) * dt;
      } else {
        forwardVel -= this.spec.acceleration * 0.62 * fuelMult * Math.abs(input.throttle) * dt;
      }
    } else {
      forwardVel *= Math.pow(0.28, dt);
      if (Math.abs(forwardVel) < 4) forwardVel = 0;
    }

    if (input.handbrake) {
      forwardVel *= Math.pow(0.08, dt);
    }

    forwardVel = Phaser.Math.Clamp(
      forwardVel,
      -this.spec.reverseSpeed,
      effectiveMaxSpeed * fuelMult
    );

    const speedFactor = Phaser.Math.Clamp(Math.abs(forwardVel) / 100, 0, 1);
    const dirSign = forwardVel >= -5 ? 1 : -1;
    if (Math.abs(input.steer) > 0.01 && speedFactor > 0.04) {
      this.angle = Phaser.Math.Angle.Wrap(
        this.angle + input.steer * this.spec.turnRate * speedFactor * dirSign * dt
      );
    }

    if (this.spec.isArticulated) {
      const trailerLen = 56;
      const dTheta = (forwardVel / trailerLen) * Math.sin(this.angle - this.trailerAngle) * dt;
      const nextTrailer = Phaser.Math.Angle.Wrap(this.trailerAngle + dTheta);
      const rel = Phaser.Math.Clamp(Phaser.Math.Angle.Wrap(nextTrailer - this.angle), -0.96, 0.96);
      this.trailerAngle = Phaser.Math.Angle.Wrap(this.angle + rel);
    } else {
      this.trailerAngle = this.angle;
    }

    const effectiveGrip = input.handbrake ? effectiveGripBase * 0.25 : effectiveGripBase;
    lateralVel *= Math.exp(-effectiveGrip * dt);

    const nCos = Math.cos(this.angle);
    const nSin = Math.sin(this.angle);
    this.vx = nCos * forwardVel - nSin * lateralVel;
    this.vy = nSin * forwardVel + nCos * lateralVel;

    const prevX = this.x;
    const prevY = this.y;
    this.x = Phaser.Math.Clamp(this.x + this.vx * dt, 24, worldWidth - 24);
    this.y = Phaser.Math.Clamp(this.y + this.vy * dt, 24, worldHeight - 24);

    if (this.occupant === 'player' && this.fuelLiters > 0) {
      const distKm = Math.hypot(this.x - prevX, this.y - prevY) / 6000;
      const litersBurned = distKm / Math.max(1.5, this.spec.fuelConsumptionKmL);
      this.fuelLiters = Math.max(0, this.fuelLiters - litersBurned * 3.5);
    }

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
    const use3D = proceduralWorldGenerator.isViewportMounted();
    this.sprite.setVisible(!use3D);
    if (!use3D) {
      this.sprite.setPosition(this.x, this.y);
      this.sprite.setRotation(this.angle);
      if (this.destroyed) {
        this.sprite.setTint(0x27272a);
      }
    }

    if (this.sirenOverlay) {
      this.sirenOverlay.setVisible(!use3D);
      if (!use3D) {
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
  }

  pickDefaultDriverArchetype(occ: VehicleOccupant): string | null {
    if (occ === 'none' || occ === 'player') return null;
    if (occ === 'police') return 'prof_police_patrol';
    if (occ === 'firefighter') return 'prof_firefighter';
    if (occ === 'paramedic') return 'prof_paramedic';
    let h = 2166136261;
    for (let i = 0; i < this.id.length; i++) {
      h ^= this.id.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h);
    if (this.spec.category === 'motocicleta') {
      return MOTO_RIDER_ARCHETYPE_IDS[idx % MOTO_RIDER_ARCHETYPE_IDS.length];
    }
    if (this.spec.id === 'caminhao_cacamba' || this.spec.id === 'caminhao_bau' || this.spec.id === 'carreta') {
      return idx % 2 === 0 ? 'prof_urban_worker' : 'civ_worker_uniform';
    }
    return CIVILIAN_ARCHETYPE_IDS[idx % CIVILIAN_ARCHETYPE_IDS.length];
  }

  resolveDriverArchetypeId(occ: VehicleOccupant = this.occupant): string | null {
    if (occ === 'none' || occ === 'player') return null;
    if (!this.driverArchetypeId) {
      this.driverArchetypeId = this.pickDefaultDriverArchetype(occ);
    }
    return this.driverArchetypeId;
  }

  toRiderRenderState(): CharacterRenderState | null {
    if (
      this.destroyed ||
      this.spec.category !== 'motocicleta' ||
      this.occupant === 'none' ||
      this.occupant === 'player'
    ) {
      return null;
    }
    const archetypeId = this.resolveDriverArchetypeId(this.occupant) ?? 'moto_rider_red';
    return {
      id: `${this.id}_rider`,
      archetypeId,
      x: this.x - Math.cos(this.angle) * 4.4,
      y: this.y - Math.sin(this.angle) * 4.4,
      zHeight: 1.35,
      angle: this.angle,
      animId: 'sit',
      animTimeScale: 1.0,
      alive: true,
      weaponProp: 'none',
      carryUmbrella: false,
      umbrellaColor: 0x1e293b,
      hitFlash: false,
      ragdollPitch: 0,
      ragdollRoll: 0,
      ragdollYawOffset: 0,
      impactState: 'none',
    };
  }

  toRenderState(autoHeadlightFactor: number): VehicleRenderState {
    return {
      id: this.id,
      specId: this.spec.id,
      paintColor: this.paintColor,
      x: this.x,
      y: this.y,
      angle: this.angle,
      trailerAngle: this.trailerAngle,
      speed: this.speed,
      braking: this.isBraking || (this.occupant !== 'none' && this.speed < 12 && this.areHeadlightsOn(autoHeadlightFactor)),
      destroyed: this.destroyed,
      occupied: this.occupant !== 'none',
      headlightsOn: this.areHeadlightsOn(autoHeadlightFactor),
      sirenActive: this.sirenActive,
    };
  }

  applyDamage(amount: number): boolean {
    if (this.destroyed) return false;
    this.health = Math.max(0, this.health - amount);
    if (!proceduralWorldGenerator.isViewportMounted()) {
      this.sprite.setTint(0xffa5a5);
      this.sprite.scene.time.delayedCall(60, () => {
        if (!this.destroyed && this.sprite.active) {
          this.sprite.clearTint();
        }
      });
    }
    if (this.health <= 0) {
      this.destroyed = true;
      this.occupant = 'none';
      this.driverArchetypeId = null;
      this.sirenActive = false;
      this.isBraking = false;
      if (!proceduralWorldGenerator.isViewportMounted()) {
        this.sprite.setTint(0x27272a);
      }
      return true;
    }
    return false;
  }

  destroy(): void {
    this.sprite.destroy();
    this.sirenOverlay?.destroy();
  }
}
