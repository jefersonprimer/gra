import type { BuildingArchetype } from '../ProceduralWorldGenerator/ProceduralWorldTypes';

export type AudioBusId =
  | 'sfx'
  | 'vehicles'
  | 'environment'
  | 'characters'
  | 'music'
  | 'sirens';

export type AudioSettingChannel = 'master' | AudioBusId;

export interface AudioSettingsState {
  master: number; // 0..1
  sfx: number;
  vehicles: number;
  environment: number;
  characters: number;
  music: number;
  sirens: number;
  muted: Record<AudioSettingChannel, boolean>;
}

export type SurfaceType =
  | 'asphalt'
  | 'sidewalk'
  | 'grass'
  | 'dirt'
  | 'concrete'
  | 'interior';

export type EnvironmentZoneId =
  | 'residential'
  | 'commercial'
  | 'avenue'
  | 'park';

export interface EnvironmentZoneWeights {
  residential: number;
  commercial: number;
  avenue: number;
  park: number;
  dominant: EnvironmentZoneId;
}

export type InteriorSize = 'small' | 'large';

export interface InteriorState {
  inside: boolean;
  buildingId: string | null;
  label: string | null;
  size: InteriorSize;
  archetype: BuildingArchetype | null;
  entranceX: number;
  entranceY: number;
}

export type SoundPriority = 'critical' | 'high' | 'medium' | 'low';

export interface AudioListenerState {
  x: number;
  y: number;
  zHeight: number;
  vx: number;
  vy: number;
  headingRad: number;
  cameraCenterX: number;
  cameraCenterY: number;
  zoom: number;
}

export interface SpatialPlayOptions {
  x: number;
  y: number;
  zHeight?: number;
  bus: AudioBusId;
  priority?: SoundPriority;
  volume?: number;
  pitch?: number;
  pitchJitter?: number;
  refDistance?: number;
  maxDistance?: number;
  rolloffFactor?: number;
  occlude?: boolean;
  /** Optional key to prevent duplicate bursts within dedupeMs */
  dedupeKey?: string;
  dedupeMs?: number;
  /** Bypass interior wall lowpass (e.g., indoor footsteps/UI/door) */
  indoorSource?: boolean;
}

export type VehicleAudioProfileId =
  | 'popular'
  | 'sport'
  | 'pickup'
  | 'truck'
  | 'bus'
  | 'moto'
  | 'police'
  | 'ambulance'
  | 'fire';
