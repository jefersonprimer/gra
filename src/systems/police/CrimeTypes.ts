import type { Vec2 } from '../../engine/core/Types';

export type CrimeType =
  | 'assault_npc'
  | 'vehicle_theft'
  | 'hit_and_run'
  | 'weapon_discharge'
  | 'murder_npc'
  | 'attack_police'
  | 'robbery_establishment'
  | 'vehicle_destruction'
  | 'evading_stop';

export interface CrimeConfig {
  type: CrimeType;
  label: string;
  severity: 1 | 2 | 3 | 4 | 5 | 6;
  heat: number;
  minStars: number;
  acousticRadius: number;
  radioCode: string;
}

export const CRIME_CONFIGS: Record<CrimeType, CrimeConfig> = {
  assault_npc: {
    type: 'assault_npc',
    label: 'Agressão a Civil',
    severity: 1,
    heat: 42,
    minStars: 1,
    acousticRadius: 85,
    radioCode: '10-10',
  },
  weapon_discharge: {
    type: 'weapon_discharge',
    label: 'Disparo de Arma de Fogo',
    severity: 2,
    heat: 34,
    minStars: 1,
    acousticRadius: 340,
    radioCode: '10-71',
  },
  vehicle_theft: {
    type: 'vehicle_theft',
    label: 'Furto/Roubo de Veículo',
    severity: 2,
    heat: 68,
    minStars: 1,
    acousticRadius: 120,
    radioCode: '10-60',
  },
  evading_stop: {
    type: 'evading_stop',
    label: 'Fuga de Abordagem Policial',
    severity: 2,
    heat: 75,
    minStars: 2,
    acousticRadius: 150,
    radioCode: '10-80',
  },
  hit_and_run: {
    type: 'hit_and_run',
    label: 'Atropelamento',
    severity: 3,
    heat: 88,
    minStars: 2,
    acousticRadius: 190,
    radioCode: '10-50',
  },
  robbery_establishment: {
    type: 'robbery_establishment',
    label: 'Assalto a Estabelecimento',
    severity: 3,
    heat: 130,
    minStars: 2,
    acousticRadius: 180,
    radioCode: '10-90',
  },
  murder_npc: {
    type: 'murder_npc',
    label: 'Homicídio',
    severity: 4,
    heat: 115,
    minStars: 2,
    acousticRadius: 160,
    radioCode: '10-54',
  },
  vehicle_destruction: {
    type: 'vehicle_destruction',
    label: 'Destruição/Explosão de Veículo',
    severity: 4,
    heat: 125,
    minStars: 3,
    acousticRadius: 420,
    radioCode: '10-70',
  },
  attack_police: {
    type: 'attack_police',
    label: 'Ataque contra Policial',
    severity: 5,
    heat: 145,
    minStars: 3,
    acousticRadius: 240,
    radioCode: '10-99',
  },
};

export type WantedPhase = 'NONE' | 'PURSUIT' | 'SEARCH' | 'EVADED';

export type PoliceTacticalRole =
  | 'patrol'
  | 'pursuit'
  | 'interceptor'
  | 'roadblock'
  | 'search'
  | 'foot_pursuit';

export interface CrimeEvent {
  type: CrimeType;
  x: number;
  y: number;
  suspectInVehicle: boolean;
  vehicleId: string | null;
  vehicleName: string | null;
  targetName?: string | null;
  timestampSec: number;
}

export type DetectionSource = 'police' | 'witness' | 'camera';

export interface WitnessReport {
  id: string;
  source: DetectionSource;
  reporterId: string;
  crimeType: CrimeType;
  location: Vec2;
  suspectIdentified: boolean;
  vehicleId: string | null;
  vehicleName: string | null;
  streetName: string | null;
  reportedAtSec: number;
}

export interface PendingWitnessCall {
  id: string;
  pedId: string;
  crimeType: CrimeType;
  location: Vec2;
  vehicleId: string | null;
  vehicleName: string | null;
  remainingSec: number;
}

export interface SecurityCameraNode {
  id: string;
  x: number;
  y: number;
  angle: number;
  fovRad: number;
  range: number;
  label: string;
}

export interface EstablishmentTarget {
  id: string;
  name: string;
  category: 'bank' | 'supermarket' | 'shop' | 'pharmacy' | 'gas_station';
  x: number;
  y: number;
  rewardMin: number;
  rewardMax: number;
  cooldownSec: number;
}

export interface SearchZone {
  center: Vec2;
  radius: number;
  startedAtSec: number;
  durationSec: number;
  remainingSec: number;
}

export interface DispatchIncident {
  id: string;
  crimeType: CrimeType;
  severity: number;
  label: string;
  radioCode: string;
  location: Vec2;
  streetName: string | null;
  suspectIdentified: boolean;
  lastKnownVehicleId: string | null;
  lastKnownVehicleName: string | null;
  witnessCount: number;
  assignedUnits: string[];
  status: 'ACTIVE_PURSUIT' | 'SEARCHING' | 'RESOLVED';
  createdAtSec: number;
  updatedAtSec: number;
}

export interface PoliceRadioMessage {
  id: string;
  sender: string;
  text: string;
  tone: 'dispatch' | 'pursuit' | 'search' | 'alert' | 'clear';
  timestampSec: number;
}

export interface StarLevelProfile {
  stars: number;
  heatThreshold: number;
  desiredCruisers: number;
  desiredOfficers: number;
  roadblockCount: number;
  searchRadius: number;
  searchDurationSec: number;
  pursuitSpeedMult: number;
  aggression: number; // 0.3 .. 1.0
  allowsLethalForce: boolean;
  coordinationLabel: string;
}

export const STAR_LEVEL_PROFILES: Record<number, StarLevelProfile> = {
  1: {
    stars: 1,
    heatThreshold: 1,
    desiredCruisers: 2,
    desiredOfficers: 2,
    roadblockCount: 0,
    searchRadius: 310,
    searchDurationSec: 12,
    pursuitSpeedMult: 0.78,
    aggression: 0.35,
    allowsLethalForce: false,
    coordinationLabel: 'Patrulha Local',
  },
  2: {
    stars: 2,
    heatThreshold: 95,
    desiredCruisers: 3,
    desiredOfficers: 3,
    roadblockCount: 0,
    searchRadius: 430,
    searchDurationSec: 16,
    pursuitSpeedMult: 0.88,
    aggression: 0.55,
    allowsLethalForce: true,
    coordinationLabel: 'Perseguição Coordenada',
  },
  3: {
    stars: 3,
    heatThreshold: 195,
    desiredCruisers: 4,
    desiredOfficers: 5,
    roadblockCount: 1,
    searchRadius: 560,
    searchDurationSec: 21,
    pursuitSpeedMult: 0.96,
    aggression: 0.72,
    allowsLethalForce: true,
    coordinationLabel: 'Interceptação & Bloqueio',
  },
  4: {
    stars: 4,
    heatThreshold: 310,
    desiredCruisers: 5,
    desiredOfficers: 6,
    roadblockCount: 2,
    searchRadius: 700,
    searchDurationSec: 26,
    pursuitSpeedMult: 1.04,
    aggression: 0.85,
    allowsLethalForce: true,
    coordinationLabel: 'Força Tática Regional',
  },
  5: {
    stars: 5,
    heatThreshold: 435,
    desiredCruisers: 6,
    desiredOfficers: 8,
    roadblockCount: 2,
    searchRadius: 860,
    searchDurationSec: 32,
    pursuitSpeedMult: 1.12,
    aggression: 0.94,
    allowsLethalForce: true,
    coordinationLabel: 'Cerco Tático Pesado',
  },
  6: {
    stars: 6,
    heatThreshold: 575,
    desiredCruisers: 7,
    desiredOfficers: 10,
    roadblockCount: 3,
    searchRadius: 1040,
    searchDurationSec: 38,
    pursuitSpeedMult: 1.2,
    aggression: 1.0,
    allowsLethalForce: true,
    coordinationLabel: 'Alerta Máximo Urbano',
  },
};

export interface PoliceHudSnapshot {
  wantedLevel: number;
  maxStars: 6;
  phase: WantedPhase;
  hasVisualContact: boolean;
  timeSinceVisualContactSec: number;
  lastKnownPos: Vec2 | null;
  lastKnownVehicleName: string | null;
  searchZone: SearchZone | null;
  activeCruiserCount: number;
  activeOfficerCount: number;
  roadblockPositions: Vec2[];
  pendingWitnessCalls: number;
  surrenderOrdered: boolean;
  arrestProgress: number; // 0..1
  activeIncident: {
    label: string;
    radioCode: string;
    streetName: string | null;
    severity: number;
  } | null;
  radioFeed: PoliceRadioMessage[];
  nearbyRobberyPrompt: string | null;
}
