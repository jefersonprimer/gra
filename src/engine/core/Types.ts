import type { EmergencyHudSnapshot, PlayerDownedStatus } from '../../systems/emergency/EmergencyTypes';
import type { GpsHudSnapshot } from '../../systems/gps/GpsTypes';
import type { PoliceHudSnapshot } from '../../systems/police/CrimeTypes';
import type { EnvironmentHudSnapshot } from '../../systems/WorldEnvironment/EnvironmentTypes';

export type AppMode = 'GAME' | 'EDITOR' | 'PLAYTEST' | 'CITY_VIEWER';

export type GameState =
  | 'LOADING'
  | 'TITLE_MENU'
  | 'PLAYING'
  | 'PAUSED'
  | 'MISSION_RESULT'
  | 'GAME_OVER'
  | 'EDITOR'
  | 'CITY_VIEWER';

export interface Vec2 {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type WeaponId = 'fists' | 'pistol' | 'smg' | 'shotgun';

export interface WeaponInventorySlot {
  id: WeaponId;
  ammo: number;
}

export interface PlayerStats {
  vehiclesStolen: number;
  missionsCompleted: number;
  crimesCommitted: number;
  policeEvaded: number;
  totalEarned: number;
}

export interface SaveData {
  version: number;
  money: number;
  health: number;
  armor: number;
  completedMissions: string[];
  weapons: WeaponInventorySlot[];
  activeWeapon: WeaponId;
  lastDistrictId: string;
  lastPosition: Vec2;
  stats: PlayerStats;
  savedAt: string;
}

export interface MinimapEntityDot {
  x: number;
  y: number;
  kind:
    | 'player'
    | 'police'
    | 'ambulance'
    | 'fire_truck'
    | 'incident_medical'
    | 'incident_fire'
    | 'incident_police'
    | 'roadblock'
    | 'last_known'
    | 'objective'
    | 'mission_start'
    | 'target_vehicle'
    | 'enemy'
    | 'gas_station';
}

export interface HudSnapshot {
  health: number;
  maxHealth: number;
  armor: number;
  money: number;
  wantedLevel: number;
  wantedCooldownRatio: number;
  isEvadingPolice: boolean;
  districtName: string;
  mapName?: string;
  mapWidth?: number;
  mapHeight?: number;
  mapRoadCenters?: number[];
  mapRoadLines?: Array<Array<[number, number]>>;
  isPlaytest?: boolean;
  activeWeapon: WeaponId;
  activeWeaponName: string;
  activeWeaponAmmo: number;
  inVehicle: boolean;
  vehicleName: string | null;
  vehicleHealthPct: number;
  vehicleSpeedKmh: number;
  vehicleFuelPct?: number;
  vehicleHeadlightsOn?: boolean;
  vehicleSirenOn?: boolean;
  vehicleHasSiren?: boolean;
  missionTitle: string | null;
  missionObjective: string | null;
  missionTimerSec: number | null;
  missionType: string | null;
  objectiveDirectionAngle: number | null;
  objectiveDistanceM: number | null;
  nearbyInteractPrompt: string | null;
  playerPos: Vec2;
  playerAngle: number;
  minimapDots: MinimapEntityDot[];
  activeRegionsCount: number;
  completedMissions: string[];
  availableMissions: Array<{
    id: string;
    title: string;
    typeLabel: string;
    reward: number;
    completed: boolean;
  }>;
  gps?: GpsHudSnapshot;
  police?: PoliceHudSnapshot;
  environment?: EnvironmentHudSnapshot;
  emergency?: EmergencyHudSnapshot;
  playerDowned?: PlayerDownedStatus | null;
}

export interface MissionResultPayload {
  status: 'completed' | 'failed';
  missionId: string;
  title: string;
  reason: string;
  reward: number;
}

export interface GameOverPayload {
  cause: 'wasted' | 'busted';
  hospitalFee: number;
  lostCash: number;
  fine?: number;
  impoundedVehicleName?: string | null;
  stationName?: string;
}
