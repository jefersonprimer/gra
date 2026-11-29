import type { VehicleEntity } from '../../entities/vehicle/VehicleEntity';
import type { EmergencyNavHelper } from './EmergencyNavHelper';
import type { FireSimulationSystem } from './FireSimulationSystem';
import type {
  EmergencyIncident,
  EmergencyResponderActor,
  EmergencyUnit,
  WaterJetVisual,
} from './EmergencyTypes';

export class FirefighterService {
  spawnCrew(unit: EmergencyUnit, fireX: number, fireY: number): void {
    const sideAngle = unit.vehicle.angle + Math.PI * 0.5;
    const baseDist = unit.vehicle.spec.width * 0.72 + 12;

    unit.responders = [0, 1, 2].map((idx) => {
      const sign = idx === 1 ? -1 : 1;
      const along = idx === 2 ? -18 : 8;
      const fx =
        unit.vehicle.x +
        Math.cos(unit.vehicle.angle) * along +
        Math.cos(sideAngle) * sign * baseDist;
      const fy =
        unit.vehicle.y +
        Math.sin(unit.vehicle.angle) * along +
        Math.sin(sideAngle) * sign * baseDist;
      return {
        id: `${unit.id}_ff_${idx + 1}`,
        unitId: unit.id,
        kind: 'fire',
        archetypeId: 'prof_firefighter',
        x: fx,
        y: fy,
        angle: Math.atan2(fireY - fy, fireX - fx),
        animId: 'walk',
        weaponProp: 'none',
        targetX: fireX,
        targetY: fireY,
        carryingVictim: false,
      };
    });
  }

  updateUnitOnScene(
    dt: number,
    unit: EmergencyUnit,
    incident: EmergencyIncident,
    fireSys: FireSimulationSystem,
    nav: EmergencyNavHelper,
    allVehicles: VehicleEntity[],
    waterJetsOut: WaterJetVisual[],
    onFireExtinguished: (incident: EmergencyIncident, fireX: number, fireY: number) => void
  ): 'working' | 'finished' {
    const fire = incident.fireId ? fireSys.getFireById(incident.fireId) : undefined;
    const targetX = fire ? fire.x : incident.x;
    const targetY = fire ? fire.y : incident.y;

    if (!fire || fire.extinguished) {
      unit.responders = [];
      unit.vehicle.sirenActive = false;
      onFireExtinguished(incident, targetX, targetY);
      return 'finished';
    }

    if (unit.responders.length === 0) {
      this.spawnCrew(unit, targetX, targetY);
    }

    // Position 3 firefighters in a safe semicircular hose arc 56px away from blaze
    const standDist = Math.max(48, Math.min(72, fire.spreadRadius * 0.65));
    const baseAngle = Math.atan2(unit.vehicle.y - targetY, unit.vehicle.x - targetX);
    let hosesActive = 0;

    for (let i = 0; i < unit.responders.length; i++) {
      const ff = unit.responders[i];
      const arcOffset = (i - 1) * 0.55;
      const stanceX = targetX + Math.cos(baseAngle + arcOffset) * standDist;
      const stanceY = targetY + Math.sin(baseAngle + arcOffset) * standDist;

      const inPosition = nav.stepFootResponder(dt, ff, stanceX, stanceY, 82, allVehicles, 14);
      const aimAngle = Math.atan2(targetY - ff.y, targetX - ff.x);
      ff.angle = aimAngle;

      if (inPosition || Math.hypot(targetX - ff.x, targetY - ff.y) < standDist + 24) {
        ff.animId = 'aim_rifle'; // two-handed hose nozzle aiming stance
        hosesActive++;
        waterJetsOut.push({
          id: `${ff.id}_jet`,
          fromX: ff.x + Math.cos(aimAngle) * 12,
          fromY: ff.y + Math.sin(aimAngle) * 12,
          toX: targetX + (i - 1) * 6,
          toY: targetY + (i - 1) * 6,
          intensity: Math.max(0.4, fire.intensity),
        });
      } else {
        ff.animId = 'run';
      }
    }

    if (hosesActive > 0) {
      const extinguishedNow = fireSys.applyWater(fire.id, dt, hosesActive * 0.62);
      if (extinguishedNow) {
        unit.responders = [];
        unit.vehicle.sirenActive = false;
        onFireExtinguished(incident, fire.x, fire.y);
        return 'finished';
      }
    }

    return 'working';
  }
}
