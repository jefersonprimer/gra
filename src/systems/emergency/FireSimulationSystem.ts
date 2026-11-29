import type { CityMapData } from '../../world/districts/DistrictTypes';
import type { FireInstance, FireTier } from './EmergencyTypes';

export class FireSimulationSystem {
  private fires: FireInstance[] = [];
  private nextId = 1;

  createFire(params: {
    incidentId: string;
    x: number;
    y: number;
    tier: FireTier;
    sourceKind: FireInstance['sourceKind'];
    vehicleId?: string;
    buildingId?: string;
  }): FireInstance {
    const tierDefaults: Record<
      FireTier,
      { intensity: number; maxIntensity: number; temp: number; spreadRadius: number; requiredWater: number }
    > = {
      small: { intensity: 0.45, maxIntensity: 0.65, temp: 420, spreadRadius: 55, requiredWater: 3.2 },
      medium: { intensity: 0.72, maxIntensity: 0.88, temp: 680, spreadRadius: 88, requiredWater: 5.5 },
      large: { intensity: 0.9, maxIntensity: 1.0, temp: 890, spreadRadius: 125, requiredWater: 8.5 },
      critical: { intensity: 1.0, maxIntensity: 1.0, temp: 1080, spreadRadius: 165, requiredWater: 11.5 },
    };
    const cfg = tierDefaults[params.tier];

    const fire: FireInstance = {
      id: `fire_${this.nextId++}`,
      incidentId: params.incidentId,
      x: params.x,
      y: params.y,
      tier: params.tier,
      intensity: cfg.intensity,
      maxIntensity: cfg.maxIntensity,
      temperatureC: cfg.temp,
      smokeLevel: Math.min(1, cfg.intensity * 0.9),
      spreadRadius: cfg.spreadRadius,
      spreadTimer: params.tier === 'critical' ? 14 : params.tier === 'large' ? 19 : 26,
      waterApplied: 0,
      requiredWater: cfg.requiredWater,
      extinguished: false,
      sourceKind: params.sourceKind,
      vehicleId: params.vehicleId,
      buildingId: params.buildingId,
      ageSec: 0,
    };
    this.fires.push(fire);
    return fire;
  }

  getFireById(id: string): FireInstance | undefined {
    return this.fires.find((f) => f.id === id);
  }

  getActiveFires(): FireInstance[] {
    return this.fires.filter((f) => !f.extinguished);
  }

  getAllFires(): FireInstance[] {
    return this.fires;
  }

  applyWater(fireId: string, dt: number, waterRate = 1.15): boolean {
    const f = this.fires.find((item) => item.id === fireId);
    if (!f || f.extinguished) return false;

    f.waterApplied += waterRate * dt;
    const progress = Math.min(1, f.waterApplied / f.requiredWater);
    f.intensity = Math.max(0, f.maxIntensity * (1 - progress));
    f.temperatureC = Math.max(45, Math.round(f.temperatureC - 165 * dt));
    f.smokeLevel = Math.max(0.12, f.intensity * 0.85);

    if (progress >= 1 || f.intensity <= 0.03) {
      f.intensity = 0;
      f.smokeLevel = 0.08;
      f.temperatureC = 42;
      f.extinguished = true;
      return true;
    }
    return false;
  }

  update(
    dt: number,
    map: CityMapData
  ): Array<{ parentFireId: string; x: number; y: number; buildingId?: string }> {
    const spreadTargets: Array<{ parentFireId: string; x: number; y: number; buildingId?: string }> = [];

    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i];
      f.ageSec += dt;

      if (f.extinguished) {
        f.smokeLevel = Math.max(0, f.smokeLevel - dt * 0.14);
        if (f.smokeLevel <= 0.01 && f.ageSec > 8) {
          this.fires.splice(i, 1);
        }
        continue;
      }

      // Natural intensity growth if no water has been applied recently
      if (f.waterApplied < 0.25 && f.intensity < f.maxIntensity) {
        f.intensity = Math.min(f.maxIntensity, f.intensity + dt * 0.035);
      }

      // Building/vehicle spread check for larger blazes
      if ((f.tier === 'large' || f.tier === 'critical') && f.intensity > 0.55) {
        f.spreadTimer -= dt;
        if (f.spreadTimer <= 0) {
          f.spreadTimer = 24;
          const nearby = this.findSpreadTargetBuilding(f, map);
          if (nearby) {
            spreadTargets.push({
              parentFireId: f.id,
              x: nearby.x,
              y: nearby.y,
              buildingId: nearby.id,
            });
          }
        }
      }

      // Vehicle wrecks naturally cool down after a long time if far or unattended (prevents infinite map clutter)
      if (f.sourceKind === 'vehicle' && f.ageSec > 95) {
        f.extinguished = true;
        f.intensity = 0;
      }
    }

    return spreadTargets;
  }

  private findSpreadTargetBuilding(
    fire: FireInstance,
    map: CityMapData
  ): { id: string; x: number; y: number } | null {
    const proc = map.proceduralWorld?.buildings ?? [];
    for (let i = 0; i < proc.length; i++) {
      const b = proc[i];
      if (b.id === fire.buildingId) continue;
      const d = Math.hypot(b.x - fire.x, b.y - fire.y);
      if (d <= fire.spreadRadius + 40) {
        const alreadyBurning = this.fires.some(
          (other) => !other.extinguished && Math.hypot(other.x - b.x, other.y - b.y) < 65
        );
        if (!alreadyBurning) {
          return { id: b.id, x: b.x, y: b.y };
        }
      }
    }
    return null;
  }

  clearAll(): void {
    this.fires = [];
  }
}
