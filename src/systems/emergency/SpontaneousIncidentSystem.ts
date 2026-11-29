import type { PedestrianEntity } from '../../entities/pedestrian/PedestrianEntity';
import type { VehicleEntity } from '../../entities/vehicle/VehicleEntity';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import { getDistrictAt } from '../../world/maps/CityGenerator';
import { worldEnvironment } from '../WorldEnvironment/WorldEnvironmentManager';
import type { FireTier } from './EmergencyTypes';

export type SpontaneousIncidentKind =
  | 'npc_fight'
  | 'medical_collapse'
  | 'vehicle_fire'
  | 'npc_mugging'
  | 'traffic_collision';

export interface SpontaneousTriggerEvent {
  kind: SpontaneousIncidentKind;
  x: number;
  y: number;
  pedA?: PedestrianEntity;
  pedB?: PedestrianEntity;
  vehicle?: VehicleEntity;
  fireTier?: FireTier;
}

export class SpontaneousIncidentSystem {
  enabled = true;
  private cooldownSec = 22;

  reset(initialDelaySec = 24): void {
    this.cooldownSec = initialDelaySec;
  }

  update(
    dt: number,
    playerX: number,
    playerY: number,
    map: CityMapData,
    pedestrians: PedestrianEntity[],
    civilianVehicles: VehicleEntity[],
    activeIncidentCount: number
  ): SpontaneousTriggerEvent | null {
    if (!this.enabled) return null;
    if (activeIncidentCount >= 4) return null;

    this.cooldownSec -= dt;
    if (this.cooldownSec > 0) return null;

    // Natural spacing (28s..48s depending on urban density & time of day)
    const env = worldEnvironment.getState();
    const nightMul = env.lighting.nightFactor > 0.5 ? 1.25 : 1.0;
    this.cooldownSec = (28 + Math.random() * 20) * nightMul;

    const district = getDistrictAt(playerX, playerY, map).id;

    // Gather eligible pedestrians and vehicles in mid-ring around player (140..720px)
    const localPeds = pedestrians.filter(
      (p) =>
        p.alive &&
        !p.isIncapacitated &&
        !p.protectedByEmergency &&
        !p.placedId &&
        p.emergencyRole === 'civilian' &&
        Math.hypot(p.x - playerX, p.y - playerY) >= 140 &&
        Math.hypot(p.x - playerX, p.y - playerY) <= 720
    );

    const localVehs = civilianVehicles.filter(
      (v) =>
        !v.destroyed &&
        v.occupant === 'civilian' &&
        Math.hypot(v.x - playerX, v.y - playerY) >= 160 &&
        Math.hypot(v.x - playerX, v.y - playerY) <= 740
    );

    const roll = Math.random();

    // 1. Two nearby civilians escalate into an argument -> brawl
    if (localPeds.length >= 2 && (roll < 0.28 || (district === 'commercial' && roll < 0.36))) {
      const a = localPeds[Math.floor(Math.random() * localPeds.length)];
      let partner: PedestrianEntity | undefined;
      for (const b of localPeds) {
        if (b.id !== a.id && Math.hypot(b.x - a.x, b.y - a.y) < 160) {
          partner = b;
          break;
        }
      }
      if (partner) {
        return {
          kind: 'npc_fight',
          x: (a.x + partner.x) * 0.5,
          y: (a.y + partner.y) * 0.5,
          pedA: a,
          pedB: partner,
        };
      }
    }

    // 2. Street mugging (higher chance at night or commercial/harbor)
    if (localPeds.length >= 2 && roll >= 0.28 && roll < 0.52) {
      const mugger = localPeds[Math.floor(Math.random() * localPeds.length)];
      const victim = localPeds.find(
        (p) => p.id !== mugger.id && Math.hypot(p.x - mugger.x, p.y - mugger.y) < 150
      );
      if (victim) {
        return {
          kind: 'npc_mugging',
          x: victim.x,
          y: victim.y,
          pedA: mugger,
          pedB: victim,
        };
      }
    }

    // 3. Sudden NPC medical collapse
    if (localPeds.length >= 1 && roll >= 0.52 && roll < 0.74) {
      const patient = localPeds[Math.floor(Math.random() * localPeds.length)];
      return {
        kind: 'medical_collapse',
        x: patient.x,
        y: patient.y,
        pedA: patient,
      };
    }

    // 4. Mechanical vehicle fire / overheat
    if (localVehs.length >= 1 && roll >= 0.74) {
      const veh = localVehs[Math.floor(Math.random() * localVehs.length)];
      return {
        kind: 'vehicle_fire',
        x: veh.x,
        y: veh.y,
        vehicle: veh,
        fireTier: veh.spec.length > 70 ? 'medium' : 'small',
      };
    }

    return null;
  }
}
