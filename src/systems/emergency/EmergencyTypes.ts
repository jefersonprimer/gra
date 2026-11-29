import type { Vec2 } from '../../engine/core/Types';
import type { VehicleEntity } from '../../entities/vehicle/VehicleEntity';
import type { CharacterAnimId } from '../characters/CharacterTypes';

export type EmergencyServiceKind = 'ambulance' | 'fire' | 'police';

export type EmergencyPriority = 'low' | 'medium' | 'high' | 'critical';

export type EmergencyIncidentState =
  | 'detected'
  | 'awaiting_dispatch'
  | 'unit_dispatched'
  | 'en_route'
  | 'on_scene'
  | 'in_progress'
  | 'resolved'
  | 'closed';

export type EmergencyIncidentType =
  | 'player_downed'
  | 'npc_death'
  | 'npc_critical_injury'
  | 'pedestrian_hit'
  | 'vehicle_crash_casualty'
  | 'explosion_casualty'
  | 'medical_collapse'
  | 'vehicle_fire'
  | 'building_fire'
  | 'establishment_fire'
  | 'explosion_fire'
  | 'npc_fight'
  | 'npc_mugging'
  | 'npc_vehicle_theft'
  | 'npc_vandalism'
  | 'npc_shooting'
  | 'hit_and_run_flee'
  | 'player_crime';

export type FireTier = 'small' | 'medium' | 'large' | 'critical';

export interface FireInstance {
  id: string;
  incidentId: string;
  x: number;
  y: number;
  tier: FireTier;
  intensity: number; // 0..1
  maxIntensity: number;
  temperatureC: number;
  smokeLevel: number; // 0..1
  spreadRadius: number;
  spreadTimer: number;
  waterApplied: number;
  requiredWater: number;
  extinguished: boolean;
  sourceKind: 'vehicle' | 'building' | 'establishment' | 'explosion';
  vehicleId?: string;
  buildingId?: string;
  ageSec: number;
}

export interface WaterJetVisual {
  id: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  intensity: number;
}

export interface EmergencyBaseStation {
  id: string;
  kind: EmergencyServiceKind;
  name: string;
  pos: Vec2;
  maxUnits: number;
  availableUnits: number;
  staffCount: number;
}

export type EmergencyUnitPhase =
  | 'en_route'
  | 'parking'
  | 'on_scene'
  | 'treating'
  | 'transporting'
  | 'extinguishing'
  | 'intervening'
  | 'returning';

export interface EmergencyResponderActor {
  id: string;
  unitId: string;
  kind: EmergencyServiceKind;
  archetypeId: string;
  x: number;
  y: number;
  angle: number;
  animId: CharacterAnimId;
  weaponProp: 'none' | 'pistol';
  targetX: number;
  targetY: number;
  carryingVictim: boolean;
}

export interface EmergencyUnit {
  id: string;
  callsign: string;
  kind: EmergencyServiceKind;
  baseId: string;
  vehicle: VehicleEntity;
  assignedIncidentId: string | null;
  phase: EmergencyUnitPhase;
  targetPos: Vec2;
  hospitalPos?: Vec2;
  nodePath: string[];
  pathIndex: number;
  blockedEdgeKeys: Set<string>;
  detourCount: number;
  phaseTimer: number;
  stuckTimer: number;
  recoverTimer: number;
  lastProgressPos: Vec2;
  progressCheckTimer: number;
  responders: EmergencyResponderActor[];
  carryingPlayer: boolean;
  carriedPedIds: string[];
}

export interface EmergencyIncident {
  id: string;
  type: EmergencyIncidentType;
  category: EmergencyServiceKind;
  priority: EmergencyPriority;
  priorityScore: number;
  x: number;
  y: number;
  streetName: string | null;
  districtName: string;
  gameTimeLabel: string;
  dayCount: number;
  involvedEntityIds: string[];
  requiredServices: EmergencyServiceKind[];
  dispatchedServices: EmergencyServiceKind[];
  assignedUnitIds: string[];
  state: EmergencyIncidentState;
  createdAtSec: number;
  dispatchedAtSec: number | null;
  arrivedAtSec: number | null;
  resolvedAtSec: number | null;
  closedAtSec: number | null;
  responseTimeSec: number | null;
  description: string;
  resolutionSummary?: string;
  isPlayerRelated: boolean;
  fireId?: string;
  casualtyCount: number;
  requiredUnitsPerService: Partial<Record<EmergencyServiceKind, number>>;
}

export interface PlayerDownedStatus {
  active: boolean;
  incidentId: string | null;
  stateLabel: string;
  unitCallsign: string | null;
  etaSec: number | null;
  elapsedSec: number;
  maxTimeoutSec: number;
}

export interface EmergencyHudIncidentSummary {
  id: string;
  type: EmergencyIncidentType;
  category: EmergencyServiceKind;
  priority: EmergencyPriority;
  state: EmergencyIncidentState;
  x: number;
  y: number;
  streetName: string | null;
  districtName: string;
  gameTimeLabel: string;
  requiredServices: EmergencyServiceKind[];
  assignedUnitCallsigns: string[];
  responseTimeSec: number | null;
  ageSec: number;
  description: string;
  fireTier?: FireTier;
  fireTempC?: number;
}

export interface EmergencyHudSnapshot {
  activeIncidents: EmergencyHudIncidentSummary[];
  queuedCount: number;
  recentClosed: EmergencyHudIncidentSummary[];
  bases: EmergencyBaseStation[];
  activeUnitsCount: number;
  activeFiresCount: number;
  spontaneousEnabled: boolean;
  playerDowned: PlayerDownedStatus | null;
}

export interface EmergencyUpdateResult {
  nearestEmergencySirenDist: number;
  playerHospitalRecovered: boolean;
  activeFires: FireInstance[];
  waterJets: WaterJetVisual[];
  newIncidentCount: number;
}
