import { eventBus } from '../../engine/core/EventBus';
import type { WeaponId } from '../../engine/core/Types';
import type { PedestrianEntity } from '../../entities/pedestrian/PedestrianEntity';
import type { PlayerEntity } from '../../entities/player/PlayerEntity';
import type { PoliceEntity } from '../../entities/police/PoliceEntity';
import type { VehicleEntity } from '../../entities/vehicle/VehicleEntity';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import type { WallQueryFn } from '../police/LineOfSight';
import type {
  BuildingArchetype,
  InteractiveAccessPoint,
} from '../ProceduralWorldGenerator/ProceduralWorldTypes';
import type { VehicleSpec } from '../vehicles/VehicleCatalog';
import type { TimePeriodId } from '../WorldEnvironment/EnvironmentTypes';
import { AUDIO_ASSETS, audioAssetLoader } from './AudioAssetCatalog';
import { audioSettings } from './AudioSettings';
import type {
  AudioListenerState,
  EnvironmentZoneWeights,
  InteriorSize,
  InteriorState,
  SurfaceType,
} from './AudioTypes';
import { CharacterAudioSystem } from './CharacterAudioSystem';
import { CollisionAudioSystem } from './CollisionAudioSystem';
import { detectSurfaceAt, EnvironmentSoundscape } from './EnvironmentSoundscape';
import { SpatialAudioEngine } from './SpatialAudioEngine';
import { VehicleAudioSystem } from './VehicleAudioSystem';

export function resolveInteriorSize(archetype: BuildingArchetype): InteriorSize {
  switch (archetype) {
    case 'hospital':
    case 'market':
    case 'warehouse':
    case 'police_station':
    case 'fire_station':
    case 'prison':
    case 'school':
    case 'city_hall':
    case 'commercial_tower':
    case 'office_building':
    case 'apartment_block':
    case 'mixed_midrise':
    case 'dealership':
      return 'large';
    default:
      return 'small';
  }
}

export interface SoundWorldUpdateInput {
  dt: number;
  player: PlayerEntity;
  vehicles: VehicleEntity[];
  pedestrians: PedestrianEntity[];
  officers: PoliceEntity[];
  map: CityMapData | null;
  wallQuery?: WallQueryFn | null;
  cameraCenterX: number;
  cameraCenterY: number;
  zoom: number;
  rainIntensity: number;
  windSpeed: number;
  stormIntensity: number;
  nightFactor: number;
  wetness: number;
  period: TimePeriodId;
  isPlaying: boolean;
  isPaused: boolean;
}

class SoundManager3DService {
  readonly engine = new SpatialAudioEngine();
  readonly environment = new EnvironmentSoundscape(this.engine);
  readonly vehicles = new VehicleAudioSystem(this.engine);
  readonly characters = new CharacterAudioSystem(this.engine);
  readonly collisions = new CollisionAudioSystem(this.engine);

  private interior: InteriorState = {
    inside: false,
    buildingId: null,
    label: null,
    size: 'small',
    archetype: null,
    entranceX: 0,
    entranceY: 0,
  };

  private gestureHooksInstalled = false;
  private isPaused = false;
  private lastMapRef: CityMapData | null = null;
  private lastFrameHasEnvironmentFeed = false;

  constructor() {
    eventBus.on('audio_settings_changed', () => {
      this.engine.syncSettings(this.isPaused);
    });
    this.installFirstGestureUnlock();
  }

  private installFirstGestureUnlock(): void {
    if (
      this.gestureHooksInstalled ||
      typeof window === 'undefined' ||
      typeof window.addEventListener !== 'function'
    ) {
      return;
    }
    this.gestureHooksInstalled = true;
    const onGesture = () => {
      this.unlock();
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
      window.removeEventListener('touchstart', onGesture);
    };
    window.addEventListener('pointerdown', onGesture, { passive: true });
    window.addEventListener('keydown', onGesture, { passive: true });
    window.addEventListener('touchstart', onGesture, { passive: true });
  }

  unlock(): void {
    const ctx = this.engine.unlock();
    if (ctx) {
      this.engine.syncSettings(this.isPaused);
      this.engine.setInteriorAcoustics(this.interior.inside, this.interior.size);
      audioAssetLoader.preloadCategory(ctx, 'ui');
    }
  }

  isContextActive(): boolean {
    return this.engine.getContext() !== null;
  }

  getInteriorState(): InteriorState {
    return { ...this.interior };
  }

  getZoneWeights(): EnvironmentZoneWeights {
    return this.environment.getLastZoneWeights();
  }

  getSurfaceAt(x: number, y: number, map: CityMapData | null = this.lastMapRef): SurfaceType {
    return detectSurfaceAt(x, y, map, this.interior.inside);
  }

  getActiveVoiceCount(): number {
    return this.engine.getActiveVoiceCount();
  }

  hasActiveFrameFeed(): boolean {
    return this.lastFrameHasEnvironmentFeed;
  }

  enterInterior(ap: InteractiveAccessPoint): void {
    const size = resolveInteriorSize(ap.archetype);
    this.interior = {
      inside: true,
      buildingId: ap.buildingId,
      label: ap.label,
      size,
      archetype: ap.archetype,
      entranceX: ap.x,
      entranceY: ap.y,
    };
    this.engine.setInteriorAcoustics(true, size);
    this.engine.playSpatialAssetOrFallback(AUDIO_ASSETS.interiors.door_enter, {
      x: ap.x,
      y: ap.y,
      zHeight: 6,
      bus: 'sfx',
      priority: 'high',
      volume: 0.7,
      indoorSource: true,
    });
    if (
      ap.archetype === 'shop' ||
      ap.archetype === 'market' ||
      ap.archetype === 'pharmacy' ||
      ap.archetype === 'restaurant'
    ) {
      this.engine.playSpatialAssetOrFallback(AUDIO_ASSETS.buildings.shop_bell, {
        x: ap.x,
        y: ap.y,
        zHeight: 12,
        bus: 'sfx',
        priority: 'medium',
        volume: 0.55,
        indoorSource: true,
      });
    }
    eventBus.emit('interior_state_changed', this.getInteriorState());
  }

  exitInterior(silent = false): void {
    if (!this.interior.inside) return;
    const ex = this.interior.entranceX;
    const ey = this.interior.entranceY;
    this.interior = {
      inside: false,
      buildingId: null,
      label: null,
      size: 'small',
      archetype: null,
      entranceX: 0,
      entranceY: 0,
    };
    this.engine.setInteriorAcoustics(false, 'small');
    if (!silent) {
      this.engine.playSpatialAssetOrFallback(AUDIO_ASSETS.interiors.door_exit, {
        x: ex,
        y: ey,
        zHeight: 6,
        bus: 'sfx',
        priority: 'high',
        volume: 0.65,
        indoorSource: true,
      });
    }
    eventBus.emit('interior_state_changed', this.getInteriorState());
  }

  toggleInteriorAt(ap: InteractiveAccessPoint): boolean {
    if (this.interior.inside && this.interior.buildingId === ap.buildingId) {
      this.exitInterior(false);
      return false;
    }
    this.enterInterior(ap);
    return true;
  }

  update(input: SoundWorldUpdateInput): void {
    this.lastMapRef = input.map;
    this.lastFrameHasEnvironmentFeed = true;
    if (this.isPaused !== input.isPaused) {
      this.isPaused = input.isPaused;
      this.engine.syncSettings(this.isPaused);
    }
    this.engine.setWallQuery(input.wallQuery ?? null);

    // Auto-exit interior when player enters a vehicle or moves away from the building portal
    if (this.interior.inside) {
      const distEntrance = Math.hypot(
        input.player.x - this.interior.entranceX,
        input.player.y - this.interior.entranceY
      );
      if (input.player.currentVehicle || distEntrance > 98) {
        this.exitInterior(false);
      }
    }

    const listenerX = input.isPlaying ? input.player.x : input.cameraCenterX;
    const listenerY = input.isPlaying ? input.player.y : input.cameraCenterY;
    const listener: AudioListenerState = {
      x: listenerX,
      y: listenerY,
      zHeight: input.isPlaying ? input.player.physics.zHeight : 32,
      vx: input.isPlaying ? input.player.vx : 0,
      vy: input.isPlaying ? input.player.vy : 0,
      headingRad: input.isPlaying ? input.player.angle : -Math.PI / 2,
      cameraCenterX: input.cameraCenterX,
      cameraCenterY: input.cameraCenterY,
      zoom: input.zoom,
    };
    this.engine.updateListener(listener);

    let nearbyVehicleCount = 0;
    for (let i = 0; i < input.vehicles.length; i++) {
      const v = input.vehicles[i];
      if (!v.destroyed && Math.hypot(v.x - listenerX, v.y - listenerY) < 420) {
        nearbyVehicleCount++;
      }
    }

    this.environment.update(input.dt, {
      listenerX,
      listenerY,
      map: input.map,
      rainIntensity: input.rainIntensity,
      windSpeed: input.windSpeed,
      stormIntensity: input.stormIntensity,
      nightFactor: input.nightFactor,
      period: input.period,
      nearbyVehicleCount,
      insideInterior: this.interior.inside,
      interiorSize: this.interior.size,
      isPlaying: input.isPlaying && !input.isPaused,
    });

    this.vehicles.update(
      input.dt,
      input.vehicles,
      listener,
      this.interior.inside,
      input.wetness,
      input.wallQuery
    );

    this.characters.update(
      input.dt,
      input.player,
      input.pedestrians,
      input.officers,
      input.map,
      listener,
      this.interior.inside,
      input.wetness,
      input.isPlaying && !input.isPaused
    );
  }

  playThunder(distanceMeters: number, stormIntensity = 0.7): void {
    this.environment.playThunder3D(distanceMeters, stormIntensity);
  }

  playShot3D(weapon: WeaponId, x: number, y: number): void {
    this.collisions.playWeaponFire3D(weapon, x, y, this.interior.inside);
  }

  playVehicleCrash3D(x: number, y: number, intensity: number, includeGlass = false): void {
    this.collisions.playVehicleCollision(x, y, intensity, includeGlass);
  }

  playWorldImpact3D(x: number, y: number, label: string | undefined, speed: number): void {
    this.collisions.playWorldImpact(x, y, label, speed);
  }

  playPedestrianHit3D(x: number, y: number, speed: number): void {
    this.collisions.playPedestrianImpact(x, y, speed, this.interior.inside);
  }

  playBulletSpark3D(x: number, y: number, isMetal = false): void {
    this.collisions.playBulletSpark(x, y, isMetal);
  }

  playExplosion3D(x: number, y: number): void {
    this.collisions.playExplosion3D(x, y);
  }

  playHorn(spec: VehicleSpec, x: number, y: number, vx = 0, vy = 0): void {
    this.vehicles.playHorn(spec, x, y, vx, vy);
  }

  playIgnitionStart(spec: VehicleSpec, x: number, y: number): void {
    this.vehicles.playIgnitionStart(spec, x, y);
  }

  playIgnitionStop(spec: VehicleSpec, x: number, y: number): void {
    this.vehicles.playIgnitionStop(spec, x, y);
  }

  playVehicleDoor(kind: 'open' | 'close', x: number, y: number): void {
    this.vehicles.playVehicleDoor(kind, x, y);
  }

  playSuspensionBump(x: number, y: number, intensity = 0.6): void {
    this.vehicles.playSuspensionBump(x, y, intensity);
  }

  playPoliceRadio(urgent = false): void {
    this.vehicles.playPoliceRadioDispatch(urgent);
  }

  playEmergencyRadio(): void {
    this.vehicles.playEmergencyRadio();
  }

  playPoliceHalt(x: number, y: number): void {
    this.characters.playPoliceHalt(x, y);
  }

  playUiSound(
    kind: 'pickup' | 'mission_complete' | 'mission_fail' | 'busted' | 'menu_click'
  ): void {
    const url = AUDIO_ASSETS.ui[kind];
    this.engine.playUiAssetOrFallback(url, 'sfx', 0.65, (ctx, dest, t0) => {
      if (kind === 'pickup') {
        [587.33, 880].forEach((f, idx) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, t0 + idx * 0.06);
          g.gain.setValueAtTime(0.18, t0 + idx * 0.06);
          g.gain.exponentialRampToValueAtTime(0.001, t0 + idx * 0.06 + 0.12);
          osc.connect(g).connect(dest);
          osc.start(t0 + idx * 0.06);
          osc.stop(t0 + idx * 0.06 + 0.13);
        });
      } else if (kind === 'mission_complete') {
        [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(f, t0 + idx * 0.09);
          g.gain.setValueAtTime(0.2, t0 + idx * 0.09);
          g.gain.exponentialRampToValueAtTime(0.001, t0 + idx * 0.09 + 0.25);
          osc.connect(g).connect(dest);
          osc.start(t0 + idx * 0.09);
          osc.stop(t0 + idx * 0.09 + 0.26);
        });
      } else if (kind === 'mission_fail' || kind === 'busted') {
        const freqs = kind === 'busted' ? [392, 349.23, 293.66, 220] : [311.13, 277.18, 220];
        freqs.forEach((f, idx) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(f, t0 + idx * 0.12);
          g.gain.setValueAtTime(0.18, t0 + idx * 0.12);
          g.gain.exponentialRampToValueAtTime(0.001, t0 + idx * 0.12 + 0.25);
          osc.connect(g).connect(dest);
          osc.start(t0 + idx * 0.12);
          osc.stop(t0 + idx * 0.12 + 0.26);
        });
      } else {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(760, t0);
        g.gain.setValueAtTime(0.1, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.04);
        osc.connect(g).connect(dest);
        osc.start(t0);
        osc.stop(t0 + 0.045);
      }
    });
  }

  dispose(): void {
    this.vehicles.dispose();
    this.environment.dispose();
    this.engine.dispose();
    this.lastFrameHasEnvironmentFeed = false;
  }
}

export const soundManager3D = new SoundManager3DService();
