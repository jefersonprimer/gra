import type { PedestrianEntity } from '../../entities/pedestrian/PedestrianEntity';
import type { VehicleEntity } from '../../entities/vehicle/VehicleEntity';
import type { PedestrianSystem } from '../pedestrians/PedestrianSystem';
import type { EmergencyNavHelper } from './EmergencyNavHelper';
import type {
  EmergencyIncident,
  EmergencyResponderActor,
  EmergencyUnit,
  PlayerDownedStatus,
} from './EmergencyTypes';

export interface AmbulanceContext {
  dt: number;
  playerX: number;
  playerY: number;
  playerDowned: boolean;
  allVehicles: VehicleEntity[];
  pedSys: PedestrianSystem;
  nav: EmergencyNavHelper;
  onIncidentResolved: (incidentId: string, summary: string) => void;
  onPlayerHospitalRecovered: () => void;
  onEmergencyRadio?: () => void;
}

export class AmbulanceService {
  private playerDownedIncidentId: string | null = null;
  private playerDownedElapsed = 0;
  private readonly maxRescueTimeoutSec = 18;

  startPlayerDownedRescue(incidentId: string): void {
    this.playerDownedIncidentId = incidentId;
    this.playerDownedElapsed = 0;
  }

  clearPlayerDowned(): void {
    this.playerDownedIncidentId = null;
    this.playerDownedElapsed = 0;
  }

  isPlayerRescueActive(): boolean {
    return this.playerDownedIncidentId !== null;
  }

  getPlayerDownedStatus(
    units: EmergencyUnit[],
    incidents: Map<string, EmergencyIncident>
  ): PlayerDownedStatus | null {
    if (!this.playerDownedIncidentId) return null;
    const inc = incidents.get(this.playerDownedIncidentId);
    const assignedUnit = units.find(
      (u) => u.kind === 'ambulance' && u.assignedIncidentId === this.playerDownedIncidentId
    );

    let stateLabel = 'Chamando SAMU 192...';
    let etaSec: number | null = null;
    if (assignedUnit) {
      const dist = Math.hypot(
        assignedUnit.vehicle.x - (inc?.x ?? assignedUnit.targetPos.x),
        assignedUnit.vehicle.y - (inc?.y ?? assignedUnit.targetPos.y)
      );
      if (assignedUnit.phase === 'en_route' || assignedUnit.phase === 'parking') {
        stateLabel = 'Ambulância 192 a caminho';
        etaSec = Math.max(1, Math.round(dist / 160));
      } else if (assignedUnit.phase === 'on_scene' || assignedUnit.phase === 'treating') {
        stateLabel = 'Paramédicos prestando socorro';
        etaSec = Math.max(1, Math.ceil(assignedUnit.phaseTimer));
      } else if (assignedUnit.phase === 'transporting') {
        stateLabel = 'Transportando para o Hospital';
        etaSec = Math.max(1, Math.round(assignedUnit.phaseTimer));
      }
    } else if (inc?.state === 'awaiting_dispatch') {
      stateLabel = 'Aguardando ambulância disponível (192)';
    }

    return {
      active: true,
      incidentId: this.playerDownedIncidentId,
      stateLabel,
      unitCallsign: assignedUnit?.callsign ?? null,
      etaSec,
      elapsedSec: this.playerDownedElapsed,
      maxTimeoutSec: this.maxRescueTimeoutSec,
    };
  }

  stepPlayerRescueTimeout(dt: number): boolean {
    if (!this.playerDownedIncidentId) return false;
    this.playerDownedElapsed += dt;
    return this.playerDownedElapsed >= this.maxRescueTimeoutSec;
  }

  spawnCrew(unit: EmergencyUnit): void {
    const sideAngle = unit.vehicle.angle + Math.PI * 0.5;
    const baseDist = unit.vehicle.spec.width * 0.7 + 10;
    const rx = unit.vehicle.x + Math.cos(sideAngle) * baseDist;
    const ry = unit.vehicle.y + Math.sin(sideAngle) * baseDist;
    const lx = unit.vehicle.x - Math.cos(sideAngle) * baseDist;
    const ly = unit.vehicle.y - Math.sin(sideAngle) * baseDist;

    const crew: EmergencyResponderActor[] = [
      {
        id: `${unit.id}_paramedic_1`,
        unitId: unit.id,
        kind: 'ambulance',
        archetypeId: 'prof_paramedic',
        x: rx,
        y: ry,
        angle: unit.vehicle.angle,
        animId: 'walk',
        weaponProp: 'none',
        targetX: unit.targetPos.x,
        targetY: unit.targetPos.y,
        carryingVictim: false,
      },
      {
        id: `${unit.id}_paramedic_2`,
        unitId: unit.id,
        kind: 'ambulance',
        archetypeId: 'prof_paramedic',
        x: lx,
        y: ly,
        angle: unit.vehicle.angle,
        animId: 'walk',
        weaponProp: 'none',
        targetX: unit.targetPos.x,
        targetY: unit.targetPos.y,
        carryingVictim: false,
      },
    ];
    unit.responders = crew;
  }

  updateUnitOnScene(
    unit: EmergencyUnit,
    incident: EmergencyIncident,
    ctx: AmbulanceContext
  ): 'stay_on_scene' | 'transport_hospital' | 'completed' {
    const { dt, pedSys, nav, allVehicles } = ctx;

    // Locate target victim (player or pedestrian)
    let victimPos = { x: incident.x, y: incident.y };
    let targetPed: PedestrianEntity | undefined;
    const isPlayerIncident = incident.type === 'player_downed';

    if (isPlayerIncident) {
      victimPos = { x: ctx.playerX, y: ctx.playerY };
    } else {
      const peds = pedSys.getAll();
      for (const eid of incident.involvedEntityIds) {
        const found = peds.find((p) => p.id === eid);
        if (found) {
          targetPed = found;
          victimPos = { x: found.x, y: found.y };
          found.protectedByEmergency = true;
          break;
        }
      }
      if (!targetPed) {
        // Check closest incapacitated/dead pedestrian near scene
        for (const p of peds) {
          if ((!p.alive || p.isIncapacitated) && Math.hypot(p.x - incident.x, p.y - incident.y) < 110) {
            targetPed = p;
            victimPos = { x: p.x, y: p.y };
            p.protectedByEmergency = true;
            incident.involvedEntityIds.push(p.id);
            break;
          }
        }
      }
    }

    if (unit.responders.length === 0) {
      this.spawnCrew(unit);
    }

    if (unit.phase === 'on_scene') {
      // Walk paramedics toward victim avoiding obstacles
      let bothClose = true;
      for (let i = 0; i < unit.responders.length; i++) {
        const actor = unit.responders[i];
        const offsetAng = i === 0 ? 0.6 : -0.6;
        const tx = victimPos.x + Math.cos(offsetAng) * 16;
        const ty = victimPos.y + Math.sin(offsetAng) * 16;
        const arrived = nav.stepFootResponder(dt, actor, tx, ty, 78, allVehicles, 16);
        actor.animId = arrived ? 'crouch_react' : 'walk';
        if (!arrived) bothClose = false;
      }

      if (bothClose || unit.phaseTimer <= 0) {
        unit.phase = 'treating';
        unit.phaseTimer = 3.2;
      } else {
        unit.phaseTimer = Math.max(0, unit.phaseTimer - dt);
      }
      return 'stay_on_scene';
    }

    if (unit.phase === 'treating') {
      unit.phaseTimer -= dt;
      for (const actor of unit.responders) {
        actor.angle = Math.atan2(victimPos.y - actor.y, victimPos.x - actor.x);
        actor.animId = 'crouch_react';
      }

      if (unit.phaseTimer <= 0) {
        // Load victim onto ambulance and begin transport (or stabilize minor injury)
        if (targetPed) {
          pedSys.removePedestrianById(targetPed.id);
          unit.carriedPedIds.push(targetPed.id);
        }
        if (isPlayerIncident) {
          unit.carryingPlayer = true;
        }

        // Walk paramedics back into ambulance rear doors
        unit.phase = 'transporting';
        unit.phaseTimer = isPlayerIncident ? 4.5 : 18.0;
        unit.responders = [];
        unit.vehicle.sirenActive = true;
        const hosp = unit.hospitalPos ?? unit.targetPos;
        unit.nodePath = nav.planRoute(unit.vehicle.x, unit.vehicle.y, hosp.x, hosp.y, unit.blockedEdgeKeys);
        unit.pathIndex = 1;
        return 'transport_hospital';
      }
      return 'stay_on_scene';
    }

    if (unit.phase === 'transporting') {
      if (isPlayerIncident) {
        unit.phaseTimer -= dt;
        const hosp = unit.hospitalPos ?? unit.targetPos;
        const distHosp = Math.hypot(hosp.x - unit.vehicle.x, hosp.y - unit.vehicle.y);
        if (distHosp < 130 || unit.phaseTimer <= 0) {
          this.clearPlayerDowned();
          unit.carryingPlayer = false;
          unit.vehicle.sirenActive = false;
          ctx.onIncidentResolved(incident.id, 'Paciente estabilizado e entregue no hospital.');
          ctx.onPlayerHospitalRecovered();
          return 'completed';
        }
      }
    }

    return 'stay_on_scene';
  }
}
