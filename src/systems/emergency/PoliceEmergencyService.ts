import type { PedestrianEntity } from '../../entities/pedestrian/PedestrianEntity';
import type { VehicleEntity } from '../../entities/vehicle/VehicleEntity';
import type { PedestrianSystem } from '../pedestrians/PedestrianSystem';
import type { EmergencyNavHelper } from './EmergencyNavHelper';
import type { EmergencyIncident, EmergencyUnit } from './EmergencyTypes';

export interface ActiveNpcCrimeCase {
  incidentId: string;
  kind: 'fight' | 'mugging' | 'theft' | 'vandalism' | 'shooting' | 'hit_and_run';
  suspectIds: string[];
  victimId?: string;
  suspectVehicleId?: string;
  phase: 'active' | 'resisting' | 'detained' | 'resolved';
  timer: number;
  x: number;
  y: number;
}

export class PoliceEmergencyService {
  private cases = new Map<string, ActiveNpcCrimeCase>();

  registerCase(c: ActiveNpcCrimeCase): void {
    this.cases.set(c.incidentId, c);
  }

  getCase(incidentId: string): ActiveNpcCrimeCase | undefined {
    return this.cases.get(incidentId);
  }

  removeCase(incidentId: string): void {
    this.cases.delete(incidentId);
  }

  /**
   * Simulates live NPC-on-NPC fights & street crimes before and during police intervention.
   */
  stepActiveCrimeCases(
    dt: number,
    pedSys: PedestrianSystem,
    allVehicles: VehicleEntity[],
    nav: EmergencyNavHelper,
    onCreateMedicalIfNeeded: (x: number, y: number, pedId: string) => void
  ): void {
    const peds = pedSys.getAll();

    for (const [, crimeCase] of this.cases) {
      if (crimeCase.phase === 'resolved' || crimeCase.phase === 'detained') continue;
      crimeCase.timer += dt;

      // Update brawlers / suspects motion & animations
      const suspects = crimeCase.suspectIds
        .map((id) => peds.find((p) => p.id === id))
        .filter((p): p is PedestrianEntity => Boolean(p && p.alive));

      if (suspects.length === 0) {
        crimeCase.phase = 'resolved';
        continue;
      }

      if (crimeCase.kind === 'fight' && suspects.length >= 2) {
        const a = suspects[0];
        const b = suspects[1];
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        if (d > 26) {
          nav.stepFootResponder(
            dt,
            {
              id: a.id,
              unitId: 'fight',
              kind: 'police',
              archetypeId: a.archetypeId,
              x: a.x,
              y: a.y,
              angle: a.angle,
              animId: 'walk',
              weaponProp: 'none',
              targetX: b.x,
              targetY: b.y,
              carryingVictim: false,
            },
            b.x,
            b.y,
            72,
            allVehicles,
            22
          );
        }
        a.lookAngle = Math.atan2(b.y - a.y, b.x - a.x);
        b.lookAngle = Math.atan2(a.y - b.y, a.x - b.x);
        a.angle = a.lookAngle;
        b.angle = b.lookAngle;
        a.state = Math.sin(crimeCase.timer * 5) > 0.2 ? 'Crouching' : 'Reacting';
        b.state = Math.cos(crimeCase.timer * 5) > 0.2 ? 'Crouching' : 'Reacting';
        crimeCase.x = (a.x + b.x) * 0.5;
        crimeCase.y = (a.y + b.y) * 0.5;

        // Periodic light punch damage; if someone collapses, summon 192
        if (Math.floor((crimeCase.timer - dt) * 0.8) < Math.floor(crimeCase.timer * 0.8)) {
          if (b.damage(6)) {
            b.protectedByEmergency = true;
            onCreateMedicalIfNeeded(b.x, b.y, b.id);
          }
        }
      } else if (crimeCase.kind === 'mugging' || crimeCase.kind === 'vandalism' || crimeCase.kind === 'theft') {
        const suspect = suspects[0];
        // Suspect flees away from crime scene after committing act
        if (crimeCase.timer > 2.0) {
          const fleeAng = Math.atan2(suspect.y - crimeCase.y, suspect.x - crimeCase.x) || 0.4;
          const runTargetX = suspect.x + Math.cos(fleeAng) * 140;
          const runTargetY = suspect.y + Math.sin(fleeAng) * 140;
          const proxy = {
            id: suspect.id,
            unitId: 'suspect',
            kind: 'police' as const,
            archetypeId: suspect.archetypeId,
            x: suspect.x,
            y: suspect.y,
            angle: suspect.angle,
            animId: 'run' as const,
            weaponProp: 'none' as const,
            targetX: runTargetX,
            targetY: runTargetY,
            carryingVictim: false,
          };
          nav.stepFootResponder(dt, proxy, runTargetX, runTargetY, 96, allVehicles, 8);
          suspect.x = proxy.x;
          suspect.y = proxy.y;
          suspect.angle = proxy.angle;
          suspect.vx = Math.cos(proxy.angle) * 96;
          suspect.vy = Math.sin(proxy.angle) * 96;
          suspect.state = 'Fleeing';
          suspect.sprite?.setPosition?.(suspect.x, suspect.y);
          crimeCase.x = suspect.x;
          crimeCase.y = suspect.y;
        }
      }
    }
  }

  spawnCrew(unit: EmergencyUnit, targetX: number, targetY: number): void {
    const sideAngle = unit.vehicle.angle + Math.PI * 0.5;
    const baseDist = unit.vehicle.spec.width * 0.72 + 10;
    unit.responders = [0, 1].map((idx) => {
      const sign = idx === 0 ? 1 : -1;
      const rx = unit.vehicle.x + Math.cos(sideAngle) * sign * baseDist;
      const ry = unit.vehicle.y + Math.sin(sideAngle) * sign * baseDist;
      return {
        id: `${unit.id}_cop_${idx + 1}`,
        unitId: unit.id,
        kind: 'police',
        archetypeId: idx === 0 ? 'prof_police_patrol' : 'prof_police_tactical',
        x: rx,
        y: ry,
        angle: Math.atan2(targetY - ry, targetX - rx),
        animId: 'run',
        weaponProp: 'pistol',
        targetX,
        targetY,
        carryingVictim: false,
      };
    });
  }

  updateUnitOnScene(
    dt: number,
    unit: EmergencyUnit,
    incident: EmergencyIncident,
    pedSys: PedestrianSystem,
    nav: EmergencyNavHelper,
    allVehicles: VehicleEntity[],
    onPlayHalt: (x: number, y: number) => void,
    onCaseClosed: (incidentId: string, summary: string) => void
  ): 'working' | 'finished' {
    const crimeCase = this.cases.get(incident.id);
    const peds = pedSys.getAll();
    const primarySuspect = crimeCase
      ? peds.find((p) => crimeCase.suspectIds.includes(p.id) && p.alive)
      : undefined;

    const tgtX = primarySuspect ? primarySuspect.x : crimeCase?.x ?? incident.x;
    const tgtY = primarySuspect ? primarySuspect.y : crimeCase?.y ?? incident.y;
    incident.x = tgtX;
    incident.y = tgtY;

    if (unit.responders.length === 0) {
      this.spawnCrew(unit, tgtX, tgtY);
      onPlayHalt(tgtX, tgtY);
    }

    if (unit.phase === 'on_scene') {
      let officersClose = true;
      for (let i = 0; i < unit.responders.length; i++) {
        const cop = unit.responders[i];
        const sideOffset = (i === 0 ? 1 : -1) * 20;
        const arrived = nav.stepFootResponder(
          dt,
          cop,
          tgtX + sideOffset,
          tgtY + 14,
          122,
          allVehicles,
          24
        );
        cop.animId = arrived ? 'aim_pistol' : 'run';
        if (!arrived) officersClose = false;
      }

      if (officersClose || unit.phaseTimer <= 0) {
        unit.phase = 'intervening';
        unit.phaseTimer = 3.5;
        if (primarySuspect) {
          primarySuspect.arrested = true;
          primarySuspect.vx = 0;
          primarySuspect.vy = 0;
        }
        if (crimeCase) crimeCase.phase = 'detained';
      } else {
        unit.phaseTimer = Math.max(0, unit.phaseTimer - dt);
      }
      return 'working';
    }

    if (unit.phase === 'intervening') {
      unit.phaseTimer -= dt;
      for (const cop of unit.responders) {
        cop.angle = Math.atan2(tgtY - cop.y, tgtX - cop.x);
        cop.animId = 'aim_pistol';
      }

      if (unit.phaseTimer <= 0) {
        if (crimeCase) {
          for (const sid of crimeCase.suspectIds) {
            const sp = peds.find((p) => p.id === sid);
            if (sp) {
              if (crimeCase.kind === 'fight' && sid !== crimeCase.suspectIds[0]) {
                // Non-primary brawler warned and released
                sp.protectedByEmergency = false;
                sp.emergencyRole = 'civilian';
                sp.arrested = false;
              } else {
                // Primary suspect detained & escorted into cruiser
                pedSys.removePedestrianById(sid);
              }
            }
          }
          crimeCase.phase = 'resolved';
          this.cases.delete(incident.id);
        }
        unit.responders = [];
        unit.vehicle.sirenActive = false;
        onCaseClosed(incident.id, 'Polícia 190 conteve a ocorrência e conduziu o envolvido.');
        return 'finished';
      }
    }

    return 'working';
  }

  clearAll(): void {
    this.cases.clear();
  }
}
