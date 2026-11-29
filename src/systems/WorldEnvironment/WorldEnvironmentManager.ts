import type Phaser from 'phaser';
import { eventBus } from '../../engine/core/EventBus';
import type { PedestrianEntity } from '../../entities/pedestrian/PedestrianEntity';
import type { VehicleEntity } from '../../entities/vehicle/VehicleEntity';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import { proceduralWorldGenerator } from '../ProceduralWorldGenerator/ProceduralWorldGenerator';
import { AmbientAudioSystem, type AmbientAudioExternalHooks } from './AmbientAudioSystem';
import { DayNightCycle } from './DayNightCycle';
import type {
  EnvironmentControlMode,
  EnvironmentHudSnapshot,
  EnvironmentSettings,
  TimeScheduleConfig,
  TimeSpeedMultiplier,
  VehicleWeatherModifiers,
  WeatherPresetConfig,
  WeatherType,
  WorldEnvironmentState,
} from './EnvironmentTypes';
import { LightingSystem } from './LightingSystem';
import { NPCWeatherSystem, type NpcWeatherBehavior } from './NPCWeatherSystem';
import { StormSystem } from './StormSystem';
import { StreetLightSystem } from './StreetLightSystem';
import { TimeSystem } from './TimeSystem';
import { VehicleWeatherSystem } from './VehicleWeatherSystem';
import { WeatherSystem } from './WeatherSystem';
import { WetSurfaceSystem } from './WetSurfaceSystem';

export interface WorldEnvironmentUpdateContext {
  scene?: Phaser.Scene;
  vehicles?: VehicleEntity[];
  pedestrians?: PedestrianEntity[];
  applyVisuals?: boolean;
}

/**
 * Central coordinator for the GTA-inspired Time, Day/Night Cycle,
 * Dynamic Lighting, Weather, Wet Asphalt, Vehicle/NPC interactions, and Ambient Audio.
 */
export class WorldEnvironmentManager {
  readonly timeSystem = new TimeSystem();
  readonly dayNightCycle = new DayNightCycle();
  readonly weatherSystem = new WeatherSystem('sunny');
  readonly stormSystem = new StormSystem();
  readonly lightingSystem = new LightingSystem();
  readonly streetLightSystem = new StreetLightSystem();
  readonly wetSurfaceSystem = new WetSurfaceSystem();
  readonly vehicleWeatherSystem = new VehicleWeatherSystem();
  readonly npcWeatherSystem = new NPCWeatherSystem();
  readonly ambientAudioSystem = new AmbientAudioSystem();

  private mode: EnvironmentControlMode = 'auto';
  private settings: EnvironmentSettings = {
    enableEffects: true,
    enableLightning: true,
    enableWetSurface: true,
    enableFog: true,
    enableClouds: true,
    enableAudio: true,
    lightingIntensityScale: 1.0,
    rainIntensityOverride: null,
    fogDensityOverride: null,
    windSpeedOverride: null,
    cloudCoverageOverride: null,
  };

  private state: WorldEnvironmentState;
  private vehicleModifiers: VehicleWeatherModifiers;
  private npcBehavior: NpcWeatherBehavior;
  private eventEmitAccum = 0;

  constructor() {
    this.state = this.computeState(0);
    this.vehicleModifiers = VehicleWeatherSystem.computeModifiers({
      rainIntensity: this.state.weather.rainIntensity,
      wetness: this.state.weather.wetness,
      fogDensity: this.state.weather.fogDensity,
      vehicleHeadlightFactor: this.state.lights.vehicleHeadlightFactor,
    });
    this.npcBehavior = NPCWeatherSystem.computeBehavior(
      this.state.weather.rainIntensity,
      this.state.weather.stormIntensity,
      this.state.lighting.nightFactor
    );
  }

  attachScene(scene: Phaser.Scene, map: CityMapData): void {
    this.streetLightSystem.attachScene(scene, map);
    this.wetSurfaceSystem.attachScene(scene, map);
    this.vehicleWeatherSystem.attachScene(scene);
    this.npcWeatherSystem.attachScene(scene);
    proceduralWorldGenerator.applyEnvironmentState(this.state);
  }

  detachScene(): void {
    this.streetLightSystem.detachScene();
    this.wetSurfaceSystem.detachScene();
    this.vehicleWeatherSystem.detachScene();
    this.npcWeatherSystem.detachScene();
  }

  unlockAudio(): void {
    this.ambientAudioSystem.unlock();
  }

  registerAudioHooks(hooks: AmbientAudioExternalHooks): void {
    this.ambientAudioSystem.registerAudioHooks(hooks);
  }

  update(dt: number, ctx: WorldEnvironmentUpdateContext = {}): WorldEnvironmentState {
    const safeDt = Math.min(0.1, Math.max(0, dt));

    // 1. Advance internal game clock (auto vs manual only controls automatic weather + dev overrides;
    // time itself obeys pause & speed multiplier)
    this.timeSystem.update(safeDt);
    const timeSnap = this.timeSystem.getSnapshot();

    // 2. Estimate preliminary night factor & update dynamic weather
    const prelimLighting = this.dayNightCycle.evaluate(
      timeSnap.minutesOfDay,
      this.timeSystem.getSchedule()
    );
    this.weatherSystem.update(
      safeDt,
      this.mode === 'auto',
      timeSnap.period,
      prelimLighting.nightFactor,
      {
        rain: this.settings.rainIntensityOverride,
        fog: this.settings.fogDensityOverride,
        wind: this.settings.windSpeedOverride,
        cloud: this.settings.cloudCoverageOverride,
      }
    );

    const effectiveStorm =
      this.settings.rainIntensityOverride !== null &&
      this.settings.rainIntensityOverride > 0.85 &&
      this.weatherSystem.getSnapshot().stormIntensity < 0.25
        ? 0.45
        : this.weatherSystem.getSnapshot().stormIntensity;

    // 3. Storm lightning & delayed thunder
    const peds = ctx.pedestrians ?? [];
    const flash = this.stormSystem.update(
      safeDt,
      effectiveStorm,
      this.settings.enableEffects && this.settings.enableLightning,
      (ev) => {
        this.ambientAudioSystem.playThunder(
          ev.distanceMeters,
          this.settings.enableAudio
        );
        if (peds.length > 0) {
          this.npcWeatherSystem.onThunderStrike(peds, ev.distanceMeters);
        }
      }
    );

    // 4. Compute full unified state
    this.state = this.computeState(flash);
    this.vehicleModifiers = VehicleWeatherSystem.computeModifiers({
      rainIntensity: this.state.weather.rainIntensity,
      wetness: this.state.weather.wetness,
      fogDensity: this.state.weather.fogDensity,
      vehicleHeadlightFactor: this.state.lights.vehicleHeadlightFactor,
    });
    this.npcBehavior = NPCWeatherSystem.computeBehavior(
      this.state.weather.rainIntensity,
      this.state.weather.stormIntensity,
      this.state.lighting.nightFactor
    );

    // 5. Apply visual & audio subsystems when running inside browser scene
    if (ctx.applyVisuals !== false) {
      this.lightingSystem.applyToProceduralWorld(
        this.state.lighting,
        flash,
        () => proceduralWorldGenerator.applyEnvironmentState(this.state)
      );

      this.ambientAudioSystem.update(safeDt, {
        enabled: this.settings.enableAudio,
        rainIntensity: this.state.weather.rainIntensity,
        windSpeed: this.state.weather.windSpeed,
        stormIntensity: this.state.weather.stormIntensity,
        nightFactor: this.state.lighting.nightFactor,
        period: this.state.time.period,
      });

      const scene = ctx.scene;
      if (scene?.cameras?.main) {
        const cam = scene.cameras.main;
        const wv = cam.worldView;
        const cx = wv.centerX;
        const cy = wv.centerY;
        const vw = wv.width;
        const vh = wv.height;
        const vehicles = ctx.vehicles ?? [];

        this.streetLightSystem.update(
          this.state.lights,
          flash,
          cx,
          cy,
          vw,
          vh
        );
        this.wetSurfaceSystem.update(
          this.state.weather.wetness,
          this.settings.enableEffects && this.settings.enableWetSurface,
          this.state.lights.streetLightFactor,
          this.state.lights.vehicleHeadlightFactor,
          vehicles,
          cam
        );
        this.vehicleWeatherSystem.update(
          safeDt,
          vehicles,
          this.state.lights.vehicleHeadlightFactor,
          this.settings.enableEffects ? this.state.weather.rainIntensity : 0,
          cx,
          cy,
          vw,
          vh
        );
        this.npcWeatherSystem.update(
          peds,
          this.settings.enableEffects ? this.state.weather.rainIntensity : 0,
          cx,
          cy,
          vw,
          vh
        );
      }
    }

    // 6. Emit throttled state updates (~10Hz) for React HUD & Developer Panel
    this.eventEmitAccum += safeDt;
    if (this.eventEmitAccum >= 0.1) {
      this.eventEmitAccum = 0;
      eventBus.emit('environment_updated', this.getHudSnapshot());
    }

    return this.state;
  }

  private computeState(lightningFlash: number): WorldEnvironmentState {
    const timeSnap = this.timeSystem.getSnapshot();
    const schedule = this.timeSystem.getSchedule();
    const weatherSnap = this.weatherSystem.getSnapshot(lightningFlash);
    const lighting = this.dayNightCycle.evaluate(timeSnap.minutesOfDay, schedule, {
      cloudCoverage: weatherSnap.cloudCoverage,
      rainIntensity: weatherSnap.rainIntensity,
      stormIntensity: weatherSnap.stormIntensity,
      fogDensity: weatherSnap.fogDensity,
      lightningFlash,
      lightingIntensityScale: this.settings.lightingIntensityScale,
    });
    const lights = StreetLightSystem.computeLightFactors(
      timeSnap.minutesOfDay,
      schedule,
      {
        fogDensity: weatherSnap.fogDensity,
        stormIntensity: weatherSnap.stormIntensity,
        cloudCoverage: weatherSnap.cloudCoverage,
      }
    );

    return {
      mode: this.mode,
      time: timeSnap,
      weather: weatherSnap,
      lighting,
      lights,
      settings: { ...this.settings },
    };
  }

  private refreshImmediate(): void {
    this.state = this.computeState(this.stormSystem.getFlashIntensity());
    this.vehicleModifiers = VehicleWeatherSystem.computeModifiers({
      rainIntensity: this.state.weather.rainIntensity,
      wetness: this.state.weather.wetness,
      fogDensity: this.state.weather.fogDensity,
      vehicleHeadlightFactor: this.state.lights.vehicleHeadlightFactor,
    });
    this.npcBehavior = NPCWeatherSystem.computeBehavior(
      this.state.weather.rainIntensity,
      this.state.weather.stormIntensity,
      this.state.lighting.nightFactor
    );
    proceduralWorldGenerator.applyEnvironmentState(this.state);
    eventBus.emit('environment_updated', this.getHudSnapshot());
  }

  // ===== Public Control & Debug API =====

  getState(): WorldEnvironmentState {
    return this.state;
  }

  getHudSnapshot(): EnvironmentHudSnapshot {
    const s = this.state;
    return {
      mode: s.mode,
      formattedTime: s.time.formatted,
      hours: s.time.hours,
      minutes: s.time.minutes,
      dayCount: s.time.dayCount,
      period: s.time.period,
      periodLabel: s.time.periodLabel,
      paused: s.time.paused,
      speedMultiplier: s.time.speedMultiplier,
      weather: s.weather.current,
      weatherTarget: s.weather.target,
      weatherLabel: s.weather.label,
      rainIntensity: s.weather.rainIntensity,
      fogDensity: s.weather.fogDensity,
      windSpeed: s.weather.windSpeed,
      cloudCoverage: s.weather.cloudCoverage,
      stormIntensity: s.weather.stormIntensity,
      wetness: s.weather.wetness,
      nightFactor: s.lighting.nightFactor,
      streetLightFactor: s.lights.streetLightFactor,
      settings: { ...s.settings },
    };
  }

  getVehiclePhysicsModifiers(): VehicleWeatherModifiers {
    return this.vehicleModifiers;
  }

  getNpcWeatherBehavior(): NpcWeatherBehavior {
    return this.npcBehavior;
  }

  setMode(mode: EnvironmentControlMode): void {
    this.mode = mode;
    if (mode === 'auto') {
      this.settings.rainIntensityOverride = null;
      this.settings.fogDensityOverride = null;
      this.settings.windSpeedOverride = null;
      this.settings.cloudCoverageOverride = null;
    }
    this.refreshImmediate();
  }

  setTime(hours: number, minutes = 0): void {
    this.timeSystem.setTime(hours, minutes);
    this.refreshImmediate();
  }

  stepTimeMinutes(deltaMinutes: number): void {
    this.timeSystem.stepMinutes(deltaMinutes);
    this.refreshImmediate();
  }

  setTimePaused(paused: boolean): void {
    this.timeSystem.setPaused(paused);
    this.refreshImmediate();
  }

  setTimeSpeedMultiplier(mult: TimeSpeedMultiplier): void {
    this.timeSystem.setSpeedMultiplier(mult);
    this.refreshImmediate();
  }

  setWeather(weather: WeatherType, immediate = false): void {
    if (immediate) {
      this.weatherSystem.applyImmediate(weather);
      if (weather === 'light_rain' || weather === 'moderate_rain' || weather === 'heavy_rain' || weather === 'storm') {
        this.weatherSystem.setWetness(Math.max(this.state.weather.wetness, 0.72));
      }
    } else {
      this.weatherSystem.transitionTo(weather);
    }
    this.refreshImmediate();
  }

  triggerLightningNow(): void {
    this.stormSystem.triggerStrike(undefined, 1.0);
    this.refreshImmediate();
  }

  updateSettings(patch: Partial<EnvironmentSettings>): void {
    this.settings = { ...this.settings, ...patch };
    if (
      patch.rainIntensityOverride !== undefined ||
      patch.fogDensityOverride !== undefined ||
      patch.windSpeedOverride !== undefined ||
      patch.cloudCoverageOverride !== undefined
    ) {
      // Apply overrides immediately into weather snapshot
      const timeSnap = this.timeSystem.getSnapshot();
      this.weatherSystem.update(0, false, timeSnap.period, this.state.lighting.nightFactor, {
        rain: this.settings.rainIntensityOverride,
        fog: this.settings.fogDensityOverride,
        wind: this.settings.windSpeedOverride,
        cloud: this.settings.cloudCoverageOverride,
      });
    }
    this.refreshImmediate();
  }

  configureTimeSchedule(patch: Partial<TimeScheduleConfig>): void {
    this.timeSystem.configureSchedule(patch);
    this.refreshImmediate();
  }

  configureWeatherPreset(id: WeatherType, patch: Partial<WeatherPresetConfig>): void {
    this.weatherSystem.configurePreset(id, patch);
    this.refreshImmediate();
  }
}

export const worldEnvironment = new WorldEnvironmentManager();
