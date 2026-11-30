import Phaser from 'phaser';
import { eventBus } from '../../engine/core/EventBus';
import type { Rect, Vec2 } from '../../engine/core/Types';
import type { PedestrianEntity } from '../../entities/pedestrian/PedestrianEntity';
import { VehicleEntity } from '../../entities/vehicle/VehicleEntity';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import { getDistrictAt } from '../../world/maps/CityGenerator';
import type { RegionManager } from '../../world/RegionManager';
import type { CharacterRenderState } from '../characters/CharacterTypes';
import type { PedestrianSystem } from '../pedestrians/PedestrianSystem';
import type { RoadGraph } from '../traffic/RoadGraph';
import type { TrafficLightSystem } from '../traffic/TrafficLightSystem';
import { VEHICLE_CATALOG } from '../vehicles/VehicleCatalog';
import { worldEnvironment } from '../WorldEnvironment/WorldEnvironmentManager';
import { AmbulanceService } from './AmbulanceService';
import { EmergencyBaseRegistry } from './EmergencyBaseRegistry';
import { EmergencyNavHelper } from './EmergencyNavHelper';
import type {
  EmergencyHudIncidentSummary,
  EmergencyHudSnapshot,
  EmergencyIncident,
  EmergencyIncidentState,
  EmergencyIncidentType,
  EmergencyPriority,
  EmergencyServiceKind,
  EmergencyUnit,
  EmergencyUpdateResult,
  FireTier,
  WaterJetVisual,
} from './EmergencyTypes';
import { FireSimulationSystem } from './FireSimulationSystem';
import { FirefighterService } from './FirefighterService';
import { PoliceEmergencyService } from './PoliceEmergencyService';
import { SpontaneousIncidentSystem, type SpontaneousIncidentKind } from './SpontaneousIncidentSystem';

export interface EmergencyManagerOptions {
  scene: Phaser.Scene;
  map: CityMapData;
  roadGraph: RoadGraph;
  trafficLights: TrafficLightSystem;
  regionManager?: RegionManager;
  lookupStreetName?: (x: number, y: number) => string | null;
  onPlayEmergencyRadio?: () => void;
  onPlayPoliceRadio?: (urgent?: boolean) => void;
  onPlayPoliceHalt?: (x: number, y: number) => void;
  onPlayerHospitalRecovered?: () => void;
}

const PRIORITY_BASE_SCORE: Record<EmergencyPriority, number> = {
  low: 25,
  medium: 50,
  high: 80,
  critical: 120,
};

export class EmergencyManager {
  private scene: Phaser.Scene;
  private map: CityMapData;
  private roadGraph: RoadGraph;
  private lookupStreetName: (x: number, y: number) => string | null;
  private onPlayEmergencyRadio?: () => void;
  private onPlayPoliceRadio?: (urgent?: boolean) => void;
  private onPlayPoliceHalt?: (x: number, y: number) => void;
  private onPlayerHospitalRecovered?: () => void;

  readonly bases: EmergencyBaseRegistry;
  readonly nav: EmergencyNavHelper;
  readonly fires = new FireSimulationSystem();
  readonly ambulanceSvc = new AmbulanceService();
  readonly fireSvc = new FirefighterService();
  readonly policeSvc = new PoliceEmergencyService();
  readonly spontaneousSvc = new SpontaneousIncidentSystem();

  private incidents = new Map<string, EmergencyIncident>();
  private recentClosed: EmergencyIncident[] = [];
  private units: EmergencyUnit[] = [];
  private worldTimeSec = 0;
  private nextIncidentSeq = 1;
  private nextUnitSeq = 1;
  private waterJets: WaterJetVisual[] = [];
  private snapshotEmitAccum = 0;
  private globalBlockedEdges = new Set<string>();

  constructor(opts: EmergencyManagerOptions) {
    this.scene = opts.scene;
    this.map = opts.map;
    this.roadGraph = opts.roadGraph;
    this.lookupStreetName = opts.lookupStreetName ?? (() => null);
    this.onPlayEmergencyRadio = opts.onPlayEmergencyRadio;
    this.onPlayPoliceRadio = opts.onPlayPoliceRadio;
    this.onPlayPoliceHalt = opts.onPlayPoliceHalt;
    this.onPlayerHospitalRecovered = opts.onPlayerHospitalRecovered;

    const queryWalls = (x: number, y: number, r: number): Rect[] =>
      opts.regionManager ? opts.regionManager.queryNearbySolidBuildings(x, y, r) : [];

    this.bases = new EmergencyBaseRegistry(this.map);
    this.nav = new EmergencyNavHelper(
      this.roadGraph,
      opts.trafficLights,
      this.map.width,
      this.map.height,
      queryWalls
    );
  }

  getVehicles(): VehicleEntity[] {
    return this.units.map((u) => u.vehicle);
  }

  getUnits(): EmergencyUnit[] {
    return this.units;
  }

  getIncidents(): EmergencyIncident[] {
    return Array.from(this.incidents.values());
  }

  getActiveIncidents(): EmergencyIncident[] {
    return Array.from(this.incidents.values()).filter((i) => i.state !== 'closed');
  }

  getIncident(id: string): EmergencyIncident | undefined {
    return this.incidents.get(id);
  }

  getAvoidZonesForPedestrians(): Array<{ x: number; y: number; radius: number }> {
    const zones: Array<{ x: number; y: number; radius: number }> = [];
    for (const fire of this.fires.getActiveFires()) {
      zones.push({ x: fire.x, y: fire.y, radius: Math.max(68, fire.spreadRadius) });
    }
    return zones;
  }

  getResponderRenderStates(): CharacterRenderState[] {
    const out: CharacterRenderState[] = [];
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (u.vehicle.destroyed || u.vehicle.occupant === 'player') continue;
      for (let j = 0; j < u.responders.length; j++) {
        const r = u.responders[j];
        out.push({
          id: r.id,
          archetypeId: r.archetypeId,
          x: r.x,
          y: r.y,
          zHeight: 0,
          angle: r.angle,
          animId: r.animId,
          animTimeScale: 1,
          alive: true,
          weaponProp: r.weaponProp,
          carryUmbrella: false,
          umbrellaColor: 0xef4444,
          hitFlash: false,
          ragdollPitch: 0,
          ragdollRoll: 0,
          ragdollYawOffset: 0,
          impactState: 'none',
        });
      }
    }
    return out;
  }

  hasDismountedRespondersForVehicle(vehicleId: string): boolean {
    const unit = this.units.find((u) => u.vehicle.id === vehicleId);
    return !!unit && unit.responders.length > 0;
  }

  markRoadEdgeBlocked(fromNodeId: string, toNodeId: string): void {
    this.globalBlockedEdges.add(`${fromNodeId}->${toNodeId}`);
    for (const unit of this.units) {
      unit.blockedEdgeKeys.add(`${fromNodeId}->${toNodeId}`);
      if (unit.phase === 'en_route' || unit.phase === 'returning' || unit.phase === 'transporting') {
        const goal =
          unit.phase === 'transporting'
            ? (unit.hospitalPos ?? unit.targetPos)
            : unit.targetPos;
        const newPath = this.nav.planRoute(
          unit.vehicle.x,
          unit.vehicle.y,
          goal.x,
          goal.y,
          unit.blockedEdgeKeys
        );
        if (newPath.length >= 2) {
          unit.nodePath = newPath;
          unit.pathIndex = 1;
          unit.detourCount++;
        }
      }
    }
  }

  clearBlockedRoadEdges(): void {
    this.globalBlockedEdges.clear();
  }

  // ===== Incident Reporting Entry Points =====

  reportPlayerDowned(
    x: number,
    y: number,
    allVehicles: VehicleEntity[]
  ): EmergencyIncident {
    const existing = Array.from(this.incidents.values()).find(
      (i) => i.type === 'player_downed' && i.state !== 'closed' && i.state !== 'resolved'
    );
    if (existing) return existing;

    const inc = this.createIncident({
      type: 'player_downed',
      category: 'ambulance',
      priority: 'critical',
      x,
      y,
      involvedEntityIds: ['player'],
      requiredServices: ['ambulance'],
      description: 'Jogador gravemente ferido — Socorro SAMU 192 urgente',
      isPlayerRelated: true,
      casualtyCount: 1,
    });
    this.ambulanceSvc.startPlayerDownedRescue(inc.id);
    this.tryDispatchForIncident(inc, allVehicles);
    return inc;
  }

  forceFinishPlayerRescue(): void {
    for (const inc of this.incidents.values()) {
      if (inc.type === 'player_downed' && inc.state !== 'closed') {
        this.resolveIncident(inc.id, 'Resgate médico concluído (transporte direto ao hospital).');
      }
    }
    this.ambulanceSvc.clearPlayerDowned();
    for (const u of this.units) {
      if (u.carryingPlayer) {
        u.carryingPlayer = false;
        u.responders = [];
        this.beginReturnToBase(u);
      }
    }
    this.onPlayerHospitalRecovered?.();
  }

  reportMedicalIncident(
    x: number,
    y: number,
    allVehicles: VehicleEntity[],
    params?: {
      type?: EmergencyIncidentType;
      victimId?: string;
      pedestrian?: PedestrianEntity;
      priority?: EmergencyPriority;
      casualtyCount?: number;
      description?: string;
    }
  ): EmergencyIncident | null {
    if (params?.pedestrian) {
      params.pedestrian.protectedByEmergency = true;
      params.pedestrian.emergencyRole = 'patient';
    }
    const type =
      params?.type ??
      (params?.pedestrian && !params.pedestrian.alive ? 'npc_death' : 'npc_critical_injury');

    const dup = this.findDuplicateIncident(x, y, 'ambulance', params?.victimId);
    if (dup) {
      if (params?.victimId && !dup.involvedEntityIds.includes(params.victimId)) {
        dup.involvedEntityIds.push(params.victimId);
        dup.casualtyCount++;
        if (dup.casualtyCount > 2) {
          dup.requiredUnitsPerService.ambulance = 2;
          this.tryDispatchForIncident(dup, allVehicles);
        }
      }
      return dup;
    }

    const inc = this.createIncident({
      type,
      category: 'ambulance',
      priority: params?.priority ?? (type === 'npc_death' || type === 'explosion_casualty' ? 'high' : 'medium'),
      x,
      y,
      involvedEntityIds: params?.victimId ? [params.victimId] : [],
      requiredServices: ['ambulance'],
      description:
        params?.description ??
        (type === 'npc_death' ? 'Vítima em óbito na via — SAMU 192' : 'Pessoa ferida necessitando atendimento'),
      casualtyCount: params?.casualtyCount ?? 1,
    });

    if (inc.casualtyCount > 2) {
      inc.requiredUnitsPerService.ambulance = 2;
    }

    this.tryDispatchForIncident(inc, allVehicles);
    return inc;
  }

  reportFireIncident(
    x: number,
    y: number,
    allVehicles: VehicleEntity[],
    params?: {
      tier?: FireTier;
      sourceKind?: 'vehicle' | 'building' | 'establishment' | 'explosion';
      vehicleId?: string;
      buildingId?: string;
      withPoliceSupport?: boolean;
      description?: string;
    }
  ): EmergencyIncident {
    const dup = this.findDuplicateIncident(x, y, 'fire', params?.vehicleId ?? params?.buildingId);
    if (dup) return dup;

    const tier: FireTier = params?.tier ?? (params?.sourceKind === 'explosion' ? 'large' : 'medium');
    const priority: EmergencyPriority =
      tier === 'critical' ? 'critical' : tier === 'large' ? 'high' : 'medium';
    const services: EmergencyServiceKind[] =
      params?.withPoliceSupport || tier === 'large' || tier === 'critical'
        ? ['fire', 'police']
        : ['fire'];

    const inc = this.createIncident({
      type:
        params?.sourceKind === 'building'
          ? 'building_fire'
          : params?.sourceKind === 'establishment'
            ? 'establishment_fire'
            : params?.sourceKind === 'explosion'
              ? 'explosion_fire'
              : 'vehicle_fire',
      category: 'fire',
      priority,
      x,
      y,
      involvedEntityIds: params?.vehicleId
        ? [params.vehicleId]
        : params?.buildingId
          ? [params.buildingId]
          : [],
      requiredServices: services,
      description:
        params?.description ??
        (tier === 'critical' || tier === 'large'
          ? 'Incêndio de grandes proporções — Bombeiros 193'
          : 'Incêndio em veículo/via — Bombeiros 193'),
    });

    if (tier === 'large' || tier === 'critical') {
      inc.requiredUnitsPerService.fire = 2;
    }

    const fire = this.fires.createFire({
      incidentId: inc.id,
      x,
      y,
      tier,
      sourceKind: params?.sourceKind ?? 'vehicle',
      vehicleId: params?.vehicleId,
      buildingId: params?.buildingId,
    });
    inc.fireId = fire.id;

    this.tryDispatchForIncident(inc, allVehicles);
    return inc;
  }

  reportExplosionIncident(
    x: number,
    y: number,
    allVehicles: VehicleEntity[],
    casualties: PedestrianEntity[],
    vehicleId?: string
  ): EmergencyIncident {
    const fireInc = this.reportFireIncident(x, y, allVehicles, {
      tier: casualties.length >= 2 ? 'critical' : 'large',
      sourceKind: 'explosion',
      vehicleId,
      withPoliceSupport: true,
      description: 'Explosão urbana com risco de propagação',
    });

    if (casualties.length > 0) {
      for (const p of casualties) {
        p.protectedByEmergency = true;
        p.emergencyRole = 'patient';
      }
      this.reportMedicalIncident(x, y, allVehicles, {
        type: 'explosion_casualty',
        victimId: casualties[0].id,
        pedestrian: casualties[0],
        priority: 'critical',
        casualtyCount: casualties.length,
        description: `Vítimas de explosão (${casualties.length}) — SAMU 192`,
      });
    }

    return fireInc;
  }

  reportNpcCrimeIncident(params: {
    kind: 'fight' | 'mugging' | 'theft' | 'vandalism' | 'shooting' | 'hit_and_run';
    x: number;
    y: number;
    suspects: PedestrianEntity[];
    victim?: PedestrianEntity;
    allVehicles: VehicleEntity[];
    description?: string;
  }): EmergencyIncident {
    const typeMap: Record<typeof params.kind, EmergencyIncidentType> = {
      fight: 'npc_fight',
      mugging: 'npc_mugging',
      theft: 'npc_vehicle_theft',
      vandalism: 'npc_vandalism',
      shooting: 'npc_shooting',
      hit_and_run: 'hit_and_run_flee',
    };
    const incType = typeMap[params.kind];
    const dup = this.findDuplicateIncident(params.x, params.y, 'police', params.suspects[0]?.id);
    if (dup) return dup;

    const suspectIds: string[] = [];
    for (const s of params.suspects) {
      s.protectedByEmergency = true;
      s.emergencyRole =
        params.kind === 'fight'
          ? 'brawler'
          : params.kind === 'mugging'
            ? 'mugger'
            : params.kind === 'theft'
              ? 'thief'
              : params.kind === 'vandalism'
                ? 'vandal'
                : 'shooter';
      suspectIds.push(s.id);
    }

    const inc = this.createIncident({
      type: incType,
      category: 'police',
      priority: params.kind === 'shooting' || params.kind === 'hit_and_run' ? 'high' : 'medium',
      x: params.x,
      y: params.y,
      involvedEntityIds: suspectIds,
      requiredServices: ['police'],
      description:
        params.description ??
        (params.kind === 'fight'
          ? 'Briga entre civis reportada ao 190'
          : params.kind === 'mugging'
            ? 'Assalto a pedestre reportado por testemunhas'
            : params.kind === 'theft'
              ? 'Furto de veículo em andamento'
              : 'Ocorrência policial urbana — 190'),
    });

    this.policeSvc.registerCase({
      incidentId: inc.id,
      kind: params.kind,
      suspectIds,
      victimId: params.victim?.id,
      phase: 'active',
      timer: 0,
      x: params.x,
      y: params.y,
    });

    this.tryDispatchForIncident(inc, params.allVehicles);
    return inc;
  }

  /**
   * Registers player-triggered crimes in the central EmergencyManager dispatch registry
   * while actual player pursuit & stars remain managed by PoliceSystem.
   */
  reportPlayerCrimeIncident(
    crimeLabel: string,
    x: number,
    y: number,
    stars: number
  ): EmergencyIncident {
    const existing = Array.from(this.incidents.values()).find(
      (i) => i.type === 'player_crime' && i.state !== 'closed' && i.state !== 'resolved'
    );
    if (existing) {
      existing.x = x;
      existing.y = y;
      existing.priority = stars >= 3 ? 'critical' : 'high';
      existing.priorityScore = PRIORITY_BASE_SCORE[existing.priority];
      existing.description = `${crimeLabel} (Nível ${stars} ★)`;
      return existing;
    }

    const inc = this.createIncident({
      type: 'player_crime',
      category: 'police',
      priority: stars >= 3 ? 'critical' : 'high',
      x,
      y,
      involvedEntityIds: ['player'],
      requiredServices: ['police'],
      description: `${crimeLabel} (Nível ${stars} ★)`,
      isPlayerRelated: true,
    });
    inc.state = 'en_route';
    inc.dispatchedAtSec = this.worldTimeSec;
    inc.responseTimeSec = 0;
    inc.dispatchedServices.push('police');
    return inc;
  }

  syncPlayerWantedStatus(wantedLevel: number): void {
    if (wantedLevel <= 0) {
      for (const inc of this.incidents.values()) {
        if (inc.type === 'player_crime' && inc.state !== 'closed') {
          this.resolveIncident(inc.id, 'Ocorrência policial encerrada após evasão/resolução.');
        }
      }
    }
  }

  triggerSpontaneousEventNow(
    kind: SpontaneousIncidentKind,
    playerX: number,
    playerY: number,
    pedSys: PedestrianSystem,
    allVehicles: VehicleEntity[]
  ): EmergencyIncident | null {
    const peds = pedSys.getAll().filter(
      (p) => p.alive && !p.isIncapacitated && !p.protectedByEmergency && Math.hypot(p.x - playerX, p.y - playerY) < 700
    );
    const civVehs = allVehicles.filter(
      (v) => !v.destroyed && v.occupant === 'civilian' && Math.hypot(v.x - playerX, v.y - playerY) < 700
    );

    if (kind === 'npc_fight' && peds.length >= 2) {
      return this.reportNpcCrimeIncident({
        kind: 'fight',
        x: (peds[0].x + peds[1].x) * 0.5,
        y: (peds[0].y + peds[1].y) * 0.5,
        suspects: [peds[0], peds[1]],
        allVehicles,
      });
    }
    if (kind === 'npc_mugging' && peds.length >= 2) {
      return this.reportNpcCrimeIncident({
        kind: 'mugging',
        x: peds[1].x,
        y: peds[1].y,
        suspects: [peds[0]],
        victim: peds[1],
        allVehicles,
      });
    }
    if (kind === 'medical_collapse' && peds.length >= 1) {
      const target = peds[0];
      target.damage(100);
      return this.reportMedicalIncident(target.x, target.y, allVehicles, {
        type: 'medical_collapse',
        victimId: target.id,
        pedestrian: target,
        description: 'Emergência clínica súbita — SAMU 192',
      });
    }
    if (kind === 'vehicle_fire') {
      const v = civVehs[0];
      const fx = v ? v.x : Math.min(this.map.width - 100, playerX + 210);
      const fy = v ? v.y : playerY + 40;
      if (v) v.applyDamage(85);
      return this.reportFireIncident(fx, fy, allVehicles, {
        tier: 'medium',
        sourceKind: 'vehicle',
        vehicleId: v?.id,
      });
    }
    if (kind === 'traffic_collision' && civVehs.length >= 1) {
      const v = civVehs[0];
      v.applyDamage(75);
      return this.reportMedicalIncident(v.x, v.y, allVehicles, {
        type: 'vehicle_crash_casualty',
        priority: 'high',
        description: 'Colisão grave de trânsito — Resgate 192',
      });
    }
    return null;
  }

  // ===== Main Update Tick =====

  update(
    dt: number,
    playerX: number,
    playerY: number,
    allVehicles: VehicleEntity[],
    pedSys: PedestrianSystem,
    playerDowned = false
  ): EmergencyUpdateResult {
    this.worldTimeSec += dt;
    this.waterJets = [];
    let newIncidentCount = 0;
    let playerHospitalRecovered = false;

    // 1. Step fire simulation & check spread
    const spreadTargets = this.fires.update(dt, this.map);
    for (const sp of spreadTargets) {
      const newInc = this.reportFireIncident(sp.x, sp.y, allVehicles, {
        tier: 'large',
        sourceKind: 'building',
        buildingId: sp.buildingId,
        withPoliceSupport: true,
        description: 'Propagação de incêndio em edificação',
      });
      if (newInc) newIncidentCount++;
    }

    // 2. Step autonomous NPC crimes / brawls
    this.policeSvc.stepActiveCrimeCases(dt, pedSys, allVehicles, this.nav, (mx, my, pid) => {
      const p = pedSys.getAll().find((x) => x.id === pid);
      this.reportMedicalIncident(mx, my, allVehicles, {
        type: 'npc_critical_injury',
        victimId: pid,
        pedestrian: p,
        description: 'Vítima de agressão em briga urbana',
      });
    });

    // 3. Spontaneous urban events
    const civVehs = allVehicles.filter((v) => v.occupant === 'civilian' && !v.destroyed);
    const spont = this.spontaneousSvc.update(
      dt,
      playerX,
      playerY,
      this.map,
      pedSys.getAll(),
      civVehs,
      this.getActiveIncidents().length
    );
    if (spont) {
      if (spont.kind === 'npc_fight' && spont.pedA && spont.pedB) {
        this.reportNpcCrimeIncident({
          kind: 'fight',
          x: spont.x,
          y: spont.y,
          suspects: [spont.pedA, spont.pedB],
          allVehicles,
        });
        newIncidentCount++;
      } else if (spont.kind === 'npc_mugging' && spont.pedA && spont.pedB) {
        this.reportNpcCrimeIncident({
          kind: 'mugging',
          x: spont.x,
          y: spont.y,
          suspects: [spont.pedA],
          victim: spont.pedB,
          allVehicles,
        });
        newIncidentCount++;
      } else if (spont.kind === 'medical_collapse' && spont.pedA) {
        spont.pedA.damage(100);
        this.reportMedicalIncident(spont.x, spont.y, allVehicles, {
          type: 'medical_collapse',
          victimId: spont.pedA.id,
          pedestrian: spont.pedA,
          description: 'Mal súbito em via pública — SAMU 192',
        });
        newIncidentCount++;
      } else if (spont.kind === 'vehicle_fire' && spont.vehicle) {
        spont.vehicle.applyDamage(80);
        this.reportFireIncident(spont.x, spont.y, allVehicles, {
          tier: spont.fireTier ?? 'small',
          sourceKind: 'vehicle',
          vehicleId: spont.vehicle.id,
        });
        newIncidentCount++;
      }
    }

    // 4. Player downed rescue timeout failsafe (guarantees zero soft-lock!)
    if (playerDowned && this.ambulanceSvc.stepPlayerRescueTimeout(dt)) {
      this.forceFinishPlayerRescue();
      playerHospitalRecovered = true;
    }

    // 5. Process queued/awaiting incidents ordered by dynamic priority
    this.processDispatchQueue(dt, allVehicles);

    // 6. Step all active Emergency Units & Responders
    let nearestEmergencySirenDist = Infinity;
    const combinedVehicles = [...allVehicles];
    for (const u of this.units) {
      if (!combinedVehicles.includes(u.vehicle)) combinedVehicles.push(u.vehicle);
    }

    for (let i = this.units.length - 1; i >= 0; i--) {
      const unit = this.units[i];
      const veh = unit.vehicle;

      // Release AI control if player hijacked or vehicle exploded
      if (veh.occupant === 'player' || veh.destroyed) {
        this.bases.releaseUnit(unit.baseId, unit.id);
        const incId = unit.assignedIncidentId;
        this.units.splice(i, 1);
        if (incId) {
          const inc = this.incidents.get(incId);
          if (inc && inc.state !== 'closed' && inc.state !== 'resolved') {
            inc.assignedUnitIds = inc.assignedUnitIds.filter((uid) => uid !== unit.id);
            inc.dispatchedServices = inc.dispatchedServices.filter((s) => s !== unit.kind);
            inc.state = 'awaiting_dispatch';
          }
        }
        continue;
      }

      if (veh.sirenActive) {
        const dPlayer = Math.hypot(veh.x - playerX, veh.y - playerY);
        if (dPlayer < nearestEmergencySirenDist) nearestEmergencySirenDist = dPlayer;
      }

      const inc = unit.assignedIncidentId ? this.incidents.get(unit.assignedIncidentId) : undefined;

      if (unit.phase === 'en_route' || unit.phase === 'parking') {
        if (!inc || inc.state === 'closed') {
          this.beginReturnToBase(unit);
          continue;
        }
        const parkDist = unit.kind === 'fire' ? 115 : unit.kind === 'police' ? 105 : 88;
        const goal = { x: inc.x, y: inc.y };
        const drive = this.nav.computeDrivingControls(dt, unit, goal, combinedVehicles, parkDist);
        veh.updatePhysics(dt, drive.controls, this.map.width, this.map.height);

        if (drive.arrived) {
          veh.vx *= 0.2;
          veh.vy *= 0.2;
          unit.phase = 'on_scene';
          unit.phaseTimer = 8.0;
          if (inc.arrivedAtSec === null) {
            inc.arrivedAtSec = this.worldTimeSec;
            inc.responseTimeSec = Number((this.worldTimeSec - inc.createdAtSec).toFixed(1));
          }
          this.transitionIncidentState(inc, 'on_scene');
        }
        continue;
      }

      if (unit.phase === 'transporting') {
        const hosp = unit.hospitalPos ?? this.map.hospitalPos;
        const drive = this.nav.computeDrivingControls(dt, unit, hosp, combinedVehicles, 115);
        veh.updatePhysics(dt, drive.controls, this.map.width, this.map.height);

        if (inc && inc.type === 'player_downed') {
          const status = this.ambulanceSvc.updateUnitOnScene(unit, inc, {
            dt,
            playerX,
            playerY,
            playerDowned,
            allVehicles: combinedVehicles,
            pedSys,
            nav: this.nav,
            onIncidentResolved: (id, sum) => this.resolveIncident(id, sum),
            onPlayerHospitalRecovered: () => {
              playerHospitalRecovered = true;
              this.onPlayerHospitalRecovered?.();
            },
          });
          if (status === 'completed') {
            this.beginReturnToBase(unit);
          }
        } else if (drive.arrived || Math.hypot(hosp.x - veh.x, hosp.y - veh.y) < 120) {
          unit.carryingPlayer = false;
          unit.carriedPedIds = [];
          veh.sirenActive = false;
          if (inc) {
            this.resolveIncident(inc.id, 'Paciente transportado com sucesso ao hospital.');
          }
          // Arrived at hospital base directly! Release unit cleanly.
          this.despawnReturnedUnit(i);
        }
        continue;
      }

      if (unit.phase === 'returning') {
        const base = this.bases.getBases(unit.kind).find((b) => b.id === unit.baseId);
        const homePos = base?.pos ?? this.getFallbackBasePos(unit.kind);
        const drive = this.nav.computeDrivingControls(dt, unit, homePos, combinedVehicles, 95);
        veh.updatePhysics(dt, drive.controls, this.map.width, this.map.height);

        const distHome = Math.hypot(homePos.x - veh.x, homePos.y - veh.y);
        const distPlayer = Math.hypot(veh.x - playerX, veh.y - playerY);
        if (drive.arrived || distHome < 105 || distPlayer > 1550) {
          this.despawnReturnedUnit(i);
        }
        continue;
      }

      // Active On-Scene Phases: on_scene / treating / extinguishing / intervening
      veh.updatePhysics(dt, { throttle: veh.speed > 5 ? -0.9 : 0, steer: 0, handbrake: true }, this.map.width, this.map.height);

      if (!inc || inc.state === 'closed') {
        unit.responders = [];
        this.beginReturnToBase(unit);
        continue;
      }

      if (inc.state === 'on_scene') {
        this.transitionIncidentState(inc, 'in_progress');
      }

      if (unit.kind === 'ambulance') {
        const res = this.ambulanceSvc.updateUnitOnScene(unit, inc, {
          dt,
          playerX,
          playerY,
          playerDowned,
          allVehicles: combinedVehicles,
          pedSys,
          nav: this.nav,
          onIncidentResolved: (id, sum) => this.resolveIncident(id, sum),
          onPlayerHospitalRecovered: () => {
            playerHospitalRecovered = true;
            this.onPlayerHospitalRecovered?.();
          },
        });
        if (res === 'completed') {
          this.beginReturnToBase(unit);
        }
      } else if (unit.kind === 'fire') {
        unit.phase = 'extinguishing';
        this.fireSvc.updateUnitOnScene(
          dt,
          unit,
          inc,
          this.fires,
          this.nav,
          combinedVehicles,
          this.waterJets,
          (resolvedInc, fx, fy) => {
            this.resolveIncident(resolvedInc.id, 'Incêndio completamente extinto pelos Bombeiros 193.');
            // Post-fire casualty sweep: summon 192 if any downed pedestrians nearby aren't covered yet
            for (const ped of pedSys.getAll()) {
              if ((!ped.alive || ped.isIncapacitated) && Math.hypot(ped.x - fx, ped.y - fy) < 120) {
                this.reportMedicalIncident(ped.x, ped.y, combinedVehicles, {
                  type: 'explosion_casualty',
                  victimId: ped.id,
                  pedestrian: ped,
                  priority: 'high',
                });
              }
            }
            this.beginReturnToBase(unit);
          }
        );
      } else if (unit.kind === 'police') {
        this.policeSvc.updateUnitOnScene(
          dt,
          unit,
          inc,
          pedSys,
          this.nav,
          combinedVehicles,
          (hx, hy) => this.onPlayPoliceHalt?.(hx, hy),
          (closedId, summary) => {
            this.resolveIncident(closedId, summary);
            this.beginReturnToBase(unit);
          }
        );
      }
    }

    // 7. Auto-close resolved incidents after short grace window
    for (const [id, inc] of this.incidents) {
      if (inc.state === 'resolved' && inc.resolvedAtSec !== null && this.worldTimeSec - inc.resolvedAtSec >= 4.0) {
        inc.state = 'closed';
        inc.closedAtSec = this.worldTimeSec;
        eventBus.emit('emergency_incident_updated', { ...inc });
        this.recentClosed.unshift({ ...inc });
        if (this.recentClosed.length > 15) this.recentClosed.length = 15;
        this.incidents.delete(id);
      }
    }

    this.snapshotEmitAccum += dt;
    if (this.snapshotEmitAccum >= 0.25) {
      this.snapshotEmitAccum = 0;
      eventBus.emit('emergency_snapshot_updated', this.getHudSnapshot());
    }

    return {
      nearestEmergencySirenDist,
      playerHospitalRecovered,
      activeFires: this.fires.getActiveFires(),
      waterJets: this.waterJets,
      newIncidentCount,
    };
  }

  // ===== Internal Dispatch Queue & Lifecycle =====

  private createIncident(params: {
    type: EmergencyIncidentType;
    category: EmergencyServiceKind;
    priority: EmergencyPriority;
    x: number;
    y: number;
    involvedEntityIds: string[];
    requiredServices: EmergencyServiceKind[];
    description: string;
    isPlayerRelated?: boolean;
    casualtyCount?: number;
  }): EmergencyIncident {
    const env = worldEnvironment.getHudSnapshot();
    const district = getDistrictAt(params.x, params.y, this.map);
    const id = `occ_${this.nextIncidentSeq++}`;

    const inc: EmergencyIncident = {
      id,
      type: params.type,
      category: params.category,
      priority: params.priority,
      priorityScore: PRIORITY_BASE_SCORE[params.priority],
      x: params.x,
      y: params.y,
      streetName: this.lookupStreetName(params.x, params.y),
      districtName: district.name,
      gameTimeLabel: env.formattedTime,
      dayCount: env.dayCount,
      involvedEntityIds: [...params.involvedEntityIds],
      requiredServices: [...params.requiredServices],
      dispatchedServices: [],
      assignedUnitIds: [],
      state: 'detected',
      createdAtSec: this.worldTimeSec,
      dispatchedAtSec: null,
      arrivedAtSec: null,
      resolvedAtSec: null,
      closedAtSec: null,
      responseTimeSec: null,
      description: params.description,
      isPlayerRelated: Boolean(params.isPlayerRelated),
      casualtyCount: params.casualtyCount ?? 0,
      requiredUnitsPerService: {},
    };
    this.incidents.set(id, inc);
    eventBus.emit('emergency_incident_updated', { ...inc });
    return inc;
  }

  private findDuplicateIncident(
    x: number,
    y: number,
    category: EmergencyServiceKind,
    entityId?: string
  ): EmergencyIncident | undefined {
    for (const inc of this.incidents.values()) {
      if (inc.state === 'closed' || inc.state === 'resolved') continue;
      if (inc.category !== category) continue;
      if (entityId && inc.involvedEntityIds.includes(entityId)) return inc;
      if (Math.hypot(inc.x - x, inc.y - y) < 88) return inc;
    }
    return undefined;
  }

  private hasIncompleteServiceDispatch(inc: EmergencyIncident): boolean {
    if (inc.state === 'resolved' || inc.state === 'closed') return false;
    for (const svc of inc.requiredServices) {
      if (inc.type === 'player_crime' && svc === 'police') continue;
      const needed = inc.requiredUnitsPerService[svc] ?? 1;
      const assignedForSvc = this.units.filter(
        (u) => u.assignedIncidentId === inc.id && u.kind === svc
      ).length;
      if (assignedForSvc < needed) return true;
    }
    return false;
  }

  private processDispatchQueue(dt: number, allVehicles: VehicleEntity[]): void {
    const waiting = Array.from(this.incidents.values()).filter(
      (i) =>
        i.state === 'detected' ||
        i.state === 'awaiting_dispatch' ||
        this.hasIncompleteServiceDispatch(i)
    );
    if (waiting.length === 0) return;

    // Escalate priority score over waiting time
    for (const inc of waiting) {
      if (inc.state === 'detected' || inc.state === 'awaiting_dispatch') {
        inc.priorityScore += dt * 1.6;
      }
    }

    waiting.sort((a, b) => b.priorityScore - a.priorityScore);
    for (const inc of waiting) {
      this.tryDispatchForIncident(inc, allVehicles);
    }
  }

  private tryDispatchForIncident(inc: EmergencyIncident, allVehicles: VehicleEntity[]): void {
    let anyDispatched = false;
    let allSatisfied = true;

    const combinedVehicles = [...allVehicles];
    for (const u of this.units) {
      if (!combinedVehicles.includes(u.vehicle)) combinedVehicles.push(u.vehicle);
    }

    for (const svc of inc.requiredServices) {
      // Skip spawning extra AI cruiser for player_crime since PoliceSystem drives player pursuit cruisers
      if (inc.type === 'player_crime' && svc === 'police') continue;

      const needed = inc.requiredUnitsPerService[svc] ?? 1;
      const alreadyForSvc = this.units.filter(
        (u) => u.assignedIncidentId === inc.id && u.kind === svc
      ).length;

      for (let slot = alreadyForSvc; slot < needed; slot++) {
        const unit = this.spawnUnitFromNearestBase(svc, inc, combinedVehicles);
        if (unit) {
          combinedVehicles.push(unit.vehicle);
          inc.assignedUnitIds.push(unit.id);
          if (!inc.dispatchedServices.includes(svc)) inc.dispatchedServices.push(svc);
          anyDispatched = true;
        } else {
          allSatisfied = false;
          break;
        }
      }
    }

    const primaryDispatched =
      inc.type === 'player_crime' || inc.dispatchedServices.includes(inc.category);

    if (anyDispatched) {
      if (inc.dispatchedAtSec === null) inc.dispatchedAtSec = this.worldTimeSec;
      if (inc.category === 'police') {
        this.onPlayPoliceRadio?.(inc.priority === 'high' || inc.priority === 'critical');
      } else {
        this.onPlayEmergencyRadio?.();
      }
    }

    if (primaryDispatched && (inc.state === 'detected' || inc.state === 'awaiting_dispatch')) {
      this.transitionIncidentState(inc, 'en_route');
    } else if (!primaryDispatched && !allSatisfied && inc.state === 'detected') {
      this.transitionIncidentState(inc, 'awaiting_dispatch');
    }
  }

  private spawnUnitFromNearestBase(
    kind: EmergencyServiceKind,
    inc: EmergencyIncident,
    allVehicles: VehicleEntity[]
  ): EmergencyUnit | null {
    const base = this.bases.findNearestAvailableBase(kind, inc.x, inc.y);
    if (!base) return null;

    const unitSeq = this.nextUnitSeq++;
    const unitId = `unit_${kind}_${unitSeq}`;
    if (!this.bases.reserveUnit(base.id, unitId)) return null;

    const spawn = this.nav.resolveBaseSpawn(base.pos, inc.x, inc.y, allVehicles);
    if (!spawn) {
      this.bases.releaseUnit(base.id, unitId);
      return null;
    }

    const spec =
      kind === 'fire'
        ? VEHICLE_CATALOG.caminhao_bombeiros
        : kind === 'ambulance'
          ? VEHICLE_CATALOG.ambulancia_samu
          : inc.priority === 'high' || inc.priority === 'critical'
            ? VEHICLE_CATALOG.viatura_trailblazer
            : VEHICLE_CATALOG.viatura_brigada_militar;
    const occupant =
      kind === 'fire' ? 'firefighter' : kind === 'ambulance' ? 'paramedic' : 'police';
    const prefix = kind === 'fire' ? 'ABT' : kind === 'ambulance' ? 'SAMU' : 'VTR';
    const callsign = `${prefix}-${String(unitSeq).padStart(2, '0')}`;

    const veh = new VehicleEntity(
      this.scene,
      unitId,
      spec,
      spawn.x,
      spawn.y,
      spawn.angle,
      occupant
    );
    veh.sirenActive = true;
    veh.headlightsMode = 'on';

    const blockedEdges = new Set<string>(this.globalBlockedEdges);
    const route = this.nav.planRoute(spawn.x, spawn.y, inc.x, inc.y, blockedEdges);
    const hospBase = this.bases.findNearestBaseAny('ambulance', inc.x, inc.y);

    const unit: EmergencyUnit = {
      id: unitId,
      callsign,
      kind,
      baseId: base.id,
      vehicle: veh,
      assignedIncidentId: inc.id,
      phase: 'en_route',
      targetPos: { x: inc.x, y: inc.y },
      hospitalPos: hospBase?.pos ?? this.map.hospitalPos,
      nodePath: route,
      pathIndex: 1,
      blockedEdgeKeys: blockedEdges,
      detourCount: 0,
      phaseTimer: 0,
      stuckTimer: 0,
      recoverTimer: 0,
      lastProgressPos: { x: spawn.x, y: spawn.y },
      progressCheckTimer: 0,
      responders: [],
      carryingPlayer: false,
      carriedPedIds: [],
    };
    this.units.push(unit);
    return unit;
  }

  private beginReturnToBase(unit: EmergencyUnit): void {
    const base = this.bases.getBases(unit.kind).find((b) => b.id === unit.baseId);
    const homePos = base?.pos ?? this.getFallbackBasePos(unit.kind);
    unit.assignedIncidentId = null;
    unit.phase = 'returning';
    unit.responders = [];
    unit.vehicle.sirenActive = false;
    unit.targetPos = { ...homePos };
    unit.nodePath = this.nav.planRoute(
      unit.vehicle.x,
      unit.vehicle.y,
      homePos.x,
      homePos.y,
      unit.blockedEdgeKeys
    );
    unit.pathIndex = 1;
  }

  private despawnReturnedUnit(unitIndex: number): void {
    const unit = this.units[unitIndex];
    if (!unit) return;
    this.bases.releaseUnit(unit.baseId, unit.id);
    unit.vehicle.destroy();
    this.units.splice(unitIndex, 1);
  }

  private getFallbackBasePos(kind: EmergencyServiceKind): Vec2 {
    if (kind === 'ambulance') return this.map.hospitalPos;
    if (kind === 'police') return this.map.policeStationPos;
    return this.map.fireStationPos ?? this.map.policeStationPos;
  }

  private resolveIncident(incidentId: string, summary: string): void {
    const inc = this.incidents.get(incidentId);
    if (!inc || inc.state === 'resolved' || inc.state === 'closed') return;
    inc.state = 'resolved';
    inc.resolvedAtSec = this.worldTimeSec;
    inc.resolutionSummary = summary;
    eventBus.emit('emergency_incident_updated', { ...inc });
  }

  private transitionIncidentState(inc: EmergencyIncident, next: EmergencyIncidentState): void {
    if (inc.state === next) return;
    inc.state = next;
    eventBus.emit('emergency_incident_updated', { ...inc });
  }

  // ===== HUD & Map Snapshot =====

  getHudSnapshot(): EmergencyHudSnapshot {
    const unitById = new Map(this.units.map((u) => [u.id, u]));
    const active = this.getActiveIncidents();
    let queuedCount = 0;

    const toSummary = (inc: EmergencyIncident): EmergencyHudIncidentSummary => {
      if (inc.state === 'detected' || inc.state === 'awaiting_dispatch') queuedCount++;
      const fire = inc.fireId ? this.fires.getFireById(inc.fireId) : undefined;
      return {
        id: inc.id,
        type: inc.type,
        category: inc.category,
        priority: inc.priority,
        state: inc.state,
        x: Math.round(inc.x),
        y: Math.round(inc.y),
        streetName: inc.streetName,
        districtName: inc.districtName,
        gameTimeLabel: inc.gameTimeLabel,
        requiredServices: [...inc.requiredServices],
        assignedUnitCallsigns: inc.assignedUnitIds
          .map((uid) => unitById.get(uid)?.callsign)
          .filter((cs): cs is string => Boolean(cs)),
        responseTimeSec: inc.responseTimeSec,
        ageSec: Math.round(this.worldTimeSec - inc.createdAtSec),
        description: inc.description,
        fireTier: fire?.tier,
        fireTempC: fire ? Math.round(fire.temperatureC) : undefined,
      };
    };

    return {
      activeIncidents: active.map(toSummary),
      queuedCount,
      recentClosed: this.recentClosed.slice(0, 8).map(toSummary),
      bases: this.bases.getBases(),
      activeUnitsCount: this.units.length,
      activeFiresCount: this.fires.getActiveFires().length,
      spontaneousEnabled: this.spontaneousSvc.enabled,
      playerDowned: this.ambulanceSvc.getPlayerDownedStatus(this.units, this.incidents),
    };
  }

  clearAll(): void {
    for (const u of this.units) {
      u.vehicle.destroy();
    }
    this.units = [];
    this.incidents.clear();
    this.recentClosed = [];
    this.fires.clearAll();
    this.policeSvc.clearAll();
    this.ambulanceSvc.clearPlayerDowned();
    this.spontaneousSvc.reset(24);
    this.bases.rebuildFromMap(this.map);
    this.waterJets = [];
    this.globalBlockedEdges.clear();
  }
}
