export type TimePeriodId =
  | 'madrugada'
  | 'amanhecer'
  | 'manha'
  | 'meio_dia'
  | 'tarde'
  | 'por_do_sol'
  | 'anoitecer'
  | 'noite';

export type TimeSpeedMultiplier = 1 | 2 | 5 | 10 | 30 | 60;

export type WeatherType =
  | 'sunny'
  | 'partly_cloudy'
  | 'cloudy'
  | 'light_rain'
  | 'moderate_rain'
  | 'heavy_rain'
  | 'light_fog'
  | 'dense_fog'
  | 'storm';

export type EnvironmentControlMode = 'auto' | 'manual';

export interface TimeScheduleConfig {
  /** 04:30 (270 min) — first dawn glow begins */
  firstLightMinutes: number;
  /** 06:00 (360 min) — sunrise / amanhecer */
  dawnMinutes: number;
  /** 08:00 (480 min) — morning / manhã */
  morningMinutes: number;
  /** 12:00 (720 min) — solar noon / meio-dia */
  noonMinutes: number;
  /** 15:00 (900 min) — afternoon / tarde */
  afternoonMinutes: number;
  /** 17:30 (1050 min) — sunset / pôr do sol */
  sunsetMinutes: number;
  /** 19:00 (1140 min) — dusk / anoitecer */
  duskMinutes: number;
  /** 21:00 (1260 min) — night / noite */
  nightMinutes: number;
  /** 00:00 (0 min) — midnight / madrugada */
  midnightMinutes: number;
}

export interface WeatherTransitionRule {
  next: WeatherType;
  weight: number;
}

export interface WeatherPresetConfig {
  id: WeatherType;
  label: string;
  /** Relative selection probability for automatic weather shifts */
  probability: number;
  /** Minimum real-time seconds before automatic shift */
  minDurationSec: number;
  /** Maximum real-time seconds before automatic shift */
  maxDurationSec: number;
  /** Preferred transition duration when easing into this weather */
  transitionSec: number;
  rainIntensity: number; // 0..1
  fogDensity: number; // 0..1
  cloudCoverage: number; // 0..1
  windSpeed: number; // 0..1
  stormIntensity: number; // 0..1
  lightDampening: number; // 0..1 (reduces sunlight)
  nextStates: WeatherTransitionRule[];
}

export interface RgbColor {
  r: number; // 0..255
  g: number; // 0..255
  b: number; // 0..255
}

export interface LightingSnapshot {
  globalIntensity: number; // 0..1.2
  ambientColorHex: number;
  ambientIntensity: number;
  hemiSkyColorHex: number;
  hemiGroundColorHex: number;
  hemiIntensity: number;
  sunColorHex: number;
  sunIntensity: number;
  sunDirection: { x: number; y: number; z: number };
  moonIntensity: number;
  moonDirection: { x: number; y: number; z: number };
  shadowOpacity: number;
  skyColorHex: number;
  horizonTintHex: number;
  horizonTintAlpha: number;
  nightTintHex: number;
  nightTintAlpha: number;
  starVisibility: number; // 0..1
  nightFactor: number; // 0..1 (1 = full night, 0 = full day)
  sunsetFactor: number; // 0..1
  dawnFactor: number; // 0..1
  exposure: number;
}

export interface EnvironmentSettings {
  enableEffects: boolean;
  enableLightning: boolean;
  enableWetSurface: boolean;
  enableFog: boolean;
  enableClouds: boolean;
  enableAudio: boolean;
  lightingIntensityScale: number; // 0.3 .. 1.8
  /** Null means driven by weather system; number 0..1 overrides directly */
  rainIntensityOverride: number | null;
  fogDensityOverride: number | null;
  windSpeedOverride: number | null;
  cloudCoverageOverride: number | null;
}

export interface WorldEnvironmentState {
  mode: EnvironmentControlMode;
  time: {
    minutesOfDay: number; // 0..1440
    hours: number;
    minutes: number;
    formatted: string; // HH:MM
    dayCount: number;
    period: TimePeriodId;
    periodLabel: string;
    paused: boolean;
    speedMultiplier: TimeSpeedMultiplier;
    baseMinutesPerRealSec: number;
  };
  weather: {
    current: WeatherType;
    target: WeatherType;
    label: string;
    transitionProgress: number; // 0..1
    nextChangeInSec: number;
    rainIntensity: number; // 0..1
    fogDensity: number; // 0..1
    windSpeed: number; // 0..1
    windAngleRad: number;
    cloudCoverage: number; // 0..1
    stormIntensity: number; // 0..1
    wetness: number; // 0..1
    lightningFlash: number; // 0..1 instantaneous
  };
  lighting: LightingSnapshot;
  lights: {
    streetLightFactor: number; // 0..1
    buildingWindowFactor: number; // 0..1
    commercialSignFactor: number; // 0..1
    vehicleHeadlightFactor: number; // 0..1
  };
  settings: EnvironmentSettings;
}

export interface EnvironmentHudSnapshot {
  mode: EnvironmentControlMode;
  formattedTime: string;
  hours: number;
  minutes: number;
  dayCount: number;
  period: TimePeriodId;
  periodLabel: string;
  paused: boolean;
  speedMultiplier: TimeSpeedMultiplier;
  weather: WeatherType;
  weatherTarget: WeatherType;
  weatherLabel: string;
  rainIntensity: number;
  fogDensity: number;
  windSpeed: number;
  cloudCoverage: number;
  stormIntensity: number;
  wetness: number;
  nightFactor: number;
  streetLightFactor: number;
  settings: EnvironmentSettings;
}

export interface VehicleWeatherModifiers {
  maxSpeedMult: number;
  brakingMult: number;
  gripMult: number;
  headlightsOn: boolean;
  wiperSpeedHz: number;
  wetReflectionAlpha: number;
}
