import type {
  TimePeriodId,
  WeatherPresetConfig,
  WeatherType,
} from './EnvironmentTypes';

export const WEATHER_PRESETS: Record<WeatherType, WeatherPresetConfig> = {
  sunny: {
    id: 'sunny',
    label: 'Ensolarado',
    probability: 0.28,
    minDurationSec: 95,
    maxDurationSec: 210,
    transitionSec: 16,
    rainIntensity: 0,
    fogDensity: 0,
    cloudCoverage: 0.08,
    windSpeed: 0.16,
    stormIntensity: 0,
    lightDampening: 0,
    nextStates: [
      { next: 'partly_cloudy', weight: 0.72 },
      { next: 'light_fog', weight: 0.14 },
      { next: 'sunny', weight: 0.14 },
    ],
  },
  partly_cloudy: {
    id: 'partly_cloudy',
    label: 'Parcialmente Nublado',
    probability: 0.24,
    minDurationSec: 80,
    maxDurationSec: 170,
    transitionSec: 15,
    rainIntensity: 0,
    fogDensity: 0.04,
    cloudCoverage: 0.42,
    windSpeed: 0.28,
    stormIntensity: 0,
    lightDampening: 0.12,
    nextStates: [
      { next: 'sunny', weight: 0.45 },
      { next: 'cloudy', weight: 0.45 },
      { next: 'light_fog', weight: 0.1 },
    ],
  },
  cloudy: {
    id: 'cloudy',
    label: 'Nublado',
    probability: 0.16,
    minDurationSec: 70,
    maxDurationSec: 150,
    transitionSec: 16,
    rainIntensity: 0,
    fogDensity: 0.1,
    cloudCoverage: 0.82,
    windSpeed: 0.4,
    stormIntensity: 0,
    lightDampening: 0.28,
    nextStates: [
      { next: 'light_rain', weight: 0.48 },
      { next: 'partly_cloudy', weight: 0.34 },
      { next: 'light_fog', weight: 0.18 },
    ],
  },
  light_rain: {
    id: 'light_rain',
    label: 'Chuva Fraca',
    probability: 0.11,
    minDurationSec: 55,
    maxDurationSec: 120,
    transitionSec: 14,
    rainIntensity: 0.28,
    fogDensity: 0.16,
    cloudCoverage: 0.85,
    windSpeed: 0.42,
    stormIntensity: 0,
    lightDampening: 0.35,
    nextStates: [
      { next: 'moderate_rain', weight: 0.45 },
      { next: 'cloudy', weight: 0.4 },
      { next: 'light_fog', weight: 0.15 },
    ],
  },
  moderate_rain: {
    id: 'moderate_rain',
    label: 'Chuva Moderada',
    probability: 0.08,
    minDurationSec: 50,
    maxDurationSec: 110,
    transitionSec: 13,
    rainIntensity: 0.58,
    fogDensity: 0.25,
    cloudCoverage: 0.92,
    windSpeed: 0.58,
    stormIntensity: 0.12,
    lightDampening: 0.48,
    nextStates: [
      { next: 'heavy_rain', weight: 0.38 },
      { next: 'light_rain', weight: 0.45 },
      { next: 'storm', weight: 0.17 },
    ],
  },
  heavy_rain: {
    id: 'heavy_rain',
    label: 'Chuva Forte',
    probability: 0.05,
    minDurationSec: 45,
    maxDurationSec: 95,
    transitionSec: 12,
    rainIntensity: 0.86,
    fogDensity: 0.34,
    cloudCoverage: 0.97,
    windSpeed: 0.76,
    stormIntensity: 0.38,
    lightDampening: 0.6,
    nextStates: [
      { next: 'storm', weight: 0.4 },
      { next: 'moderate_rain', weight: 0.45 },
      { next: 'light_rain', weight: 0.15 },
    ],
  },
  light_fog: {
    id: 'light_fog',
    label: 'Neblina Leve',
    probability: 0.04,
    minDurationSec: 55,
    maxDurationSec: 120,
    transitionSec: 18,
    rainIntensity: 0,
    fogDensity: 0.42,
    cloudCoverage: 0.46,
    windSpeed: 0.12,
    stormIntensity: 0,
    lightDampening: 0.2,
    nextStates: [
      { next: 'dense_fog', weight: 0.28 },
      { next: 'partly_cloudy', weight: 0.45 },
      { next: 'sunny', weight: 0.27 },
    ],
  },
  dense_fog: {
    id: 'dense_fog',
    label: 'Neblina Densa',
    probability: 0.02,
    minDurationSec: 45,
    maxDurationSec: 95,
    transitionSec: 18,
    rainIntensity: 0,
    fogDensity: 0.84,
    cloudCoverage: 0.65,
    windSpeed: 0.09,
    stormIntensity: 0,
    lightDampening: 0.34,
    nextStates: [
      { next: 'light_fog', weight: 0.68 },
      { next: 'cloudy', weight: 0.32 },
    ],
  },
  storm: {
    id: 'storm',
    label: 'Tempestade',
    probability: 0.02,
    minDurationSec: 40,
    maxDurationSec: 90,
    transitionSec: 12,
    rainIntensity: 1.0,
    fogDensity: 0.42,
    cloudCoverage: 1.0,
    windSpeed: 0.95,
    stormIntensity: 1.0,
    lightDampening: 0.74,
    nextStates: [
      { next: 'heavy_rain', weight: 0.65 },
      { next: 'moderate_rain', weight: 0.35 },
    ],
  },
};

export const WEATHER_ORDER: WeatherType[] = [
  'sunny',
  'partly_cloudy',
  'cloudy',
  'light_rain',
  'moderate_rain',
  'heavy_rain',
  'light_fog',
  'dense_fog',
  'storm',
];

function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class WeatherSystem {
  private presets: Record<WeatherType, WeatherPresetConfig>;
  private current: WeatherType = 'sunny';
  private target: WeatherType = 'sunny';
  private transitionProgress = 1;
  private transitionDurationSec = 14;
  private nextChangeInSec = 120;

  // Smoothly interpolated live parameters
  private rainIntensity = 0;
  private fogDensity = 0;
  private windSpeed = 0.16;
  private windAngleRad = 0.42;
  private cloudCoverage = 0.08;
  private stormIntensity = 0;
  private wetness = 0;

  private fromValues = {
    rain: 0,
    fog: 0,
    cloud: 0.08,
    wind: 0.16,
    storm: 0,
  };
  private windDriftTimer = 0;

  constructor(initialWeather: WeatherType = 'sunny') {
    // Deep clone presets so runtime probability/duration adjustments are safe
    this.presets = JSON.parse(JSON.stringify(WEATHER_PRESETS)) as Record<
      WeatherType,
      WeatherPresetConfig
    >;
    this.applyImmediate(initialWeather);
  }

  configurePreset(id: WeatherType, patch: Partial<WeatherPresetConfig>): void {
    this.presets[id] = { ...this.presets[id], ...patch };
  }

  getPreset(id: WeatherType): WeatherPresetConfig {
    return this.presets[id];
  }

  applyImmediate(weather: WeatherType): void {
    const p = this.presets[weather];
    this.current = weather;
    this.target = weather;
    this.transitionProgress = 1;
    this.rainIntensity = p.rainIntensity;
    this.fogDensity = p.fogDensity;
    this.cloudCoverage = p.cloudCoverage;
    this.windSpeed = p.windSpeed;
    this.stormIntensity = p.stormIntensity;
    this.fromValues = {
      rain: p.rainIntensity,
      fog: p.fogDensity,
      cloud: p.cloudCoverage,
      wind: p.windSpeed,
      storm: p.stormIntensity,
    };
    this.nextChangeInSec = this.pickDuration(p);
  }

  transitionTo(weather: WeatherType, transitionSec?: number): void {
    if (this.target === weather && this.transitionProgress >= 0.99) return;
    const p = this.presets[weather];
    this.fromValues = {
      rain: this.rainIntensity,
      fog: this.fogDensity,
      cloud: this.cloudCoverage,
      wind: this.windSpeed,
      storm: this.stormIntensity,
    };
    this.target = weather;
    this.transitionProgress = 0;
    this.transitionDurationSec = Math.max(1.2, transitionSec ?? p.transitionSec);
    this.nextChangeInSec = this.pickDuration(p);
  }

  update(
    dt: number,
    autoEnabled: boolean,
    period: TimePeriodId,
    nightFactor: number,
    overrides?: {
      rain?: number | null;
      fog?: number | null;
      wind?: number | null;
      cloud?: number | null;
    }
  ): void {
    // Meander wind direction gently
    this.windDriftTimer += dt;
    this.windAngleRad += Math.sin(this.windDriftTimer * 0.14) * dt * 0.04;

    if (this.transitionProgress < 1) {
      this.transitionProgress = Math.min(
        1,
        this.transitionProgress + dt / Math.max(0.5, this.transitionDurationSec)
      );
      const t = smoothstep01(this.transitionProgress);
      const tgt = this.presets[this.target];
      this.rainIntensity = lerp(this.fromValues.rain, tgt.rainIntensity, t);
      this.fogDensity = lerp(this.fromValues.fog, tgt.fogDensity, t);
      this.cloudCoverage = lerp(this.fromValues.cloud, tgt.cloudCoverage, t);
      this.windSpeed = lerp(this.fromValues.wind, tgt.windSpeed, t);
      this.stormIntensity = lerp(this.fromValues.storm, tgt.stormIntensity, t);

      if (this.transitionProgress >= 1) {
        this.current = this.target;
      }
    } else if (autoEnabled) {
      this.nextChangeInSec -= dt;
      if (this.nextChangeInSec <= 0) {
        const next = this.pickNextWeather(period);
        this.transitionTo(next);
      }
    }

    // Apply developer overrides if set
    const effectiveRain = overrides?.rain ?? this.rainIntensity;
    const effectiveFog = overrides?.fog ?? this.fogDensity;
    const effectiveWind = overrides?.wind ?? this.windSpeed;
    const effectiveCloud = overrides?.cloud ?? this.cloudCoverage;

    this.rainIntensity = effectiveRain;
    this.fogDensity = effectiveFog;
    this.windSpeed = effectiveWind;
    this.cloudCoverage = effectiveCloud;

    // Road wetness accumulates during rain and dries gradually after rain stops
    if (effectiveRain > 0.03) {
      const buildRate = 0.03 + effectiveRain * 0.095; // ~10-25s to fully soak
      this.wetness = Math.min(1, this.wetness + buildRate * dt);
    } else {
      const sunDryBonus = (1 - nightFactor) * (1 - effectiveCloud * 0.7) * 0.015;
      const dryRate = 0.014 + sunDryBonus;
      this.wetness = Math.max(0, this.wetness - dryRate * dt);
    }
  }

  setWetness(value: number): void {
    this.wetness = Math.max(0, Math.min(1, value));
  }

  private pickDuration(preset: WeatherPresetConfig): number {
    return (
      preset.minDurationSec +
      Math.random() * Math.max(1, preset.maxDurationSec - preset.minDurationSec)
    );
  }

  private pickNextWeather(period: TimePeriodId): WeatherType {
    const currPreset = this.presets[this.current];
    const isCoolMorning = period === 'madrugada' || period === 'amanhecer';

    const weighted = currPreset.nextStates.map((rule) => {
      const p = this.presets[rule.next];
      let w = rule.weight * Math.max(0.05, p.probability * 4);
      // Fog is more likely during madrugada & amanhecer
      if ((rule.next === 'light_fog' || rule.next === 'dense_fog') && isCoolMorning) {
        w *= 2.8;
      }
      if ((rule.next === 'light_fog' || rule.next === 'dense_fog') && period === 'meio_dia') {
        w *= 0.25;
      }
      return { next: rule.next, w };
    });

    const total = weighted.reduce((sum, item) => sum + item.w, 0);
    let roll = Math.random() * Math.max(0.0001, total);
    for (const item of weighted) {
      roll -= item.w;
      if (roll <= 0) return item.next;
    }
    return currPreset.nextStates[0]?.next ?? 'partly_cloudy';
  }

  getSnapshot(lightningFlash = 0) {
    const activePreset = this.presets[this.target];
    return {
      current: this.current,
      target: this.target,
      label: activePreset.label,
      transitionProgress: this.transitionProgress,
      nextChangeInSec: Math.max(0, Math.round(this.nextChangeInSec)),
      rainIntensity: this.rainIntensity,
      fogDensity: this.fogDensity,
      windSpeed: this.windSpeed,
      windAngleRad: this.windAngleRad,
      cloudCoverage: this.cloudCoverage,
      stormIntensity: this.stormIntensity,
      wetness: this.wetness,
      lightningFlash,
    };
  }
}
