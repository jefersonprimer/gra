import type { Vec2 } from '../../engine/core/Types';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import type { EmergencyBaseStation, EmergencyServiceKind } from './EmergencyTypes';

export class EmergencyBaseRegistry {
  private bases: EmergencyBaseStation[] = [];
  private activeUnitsByBase = new Map<string, Set<string>>();

  constructor(map: CityMapData) {
    this.rebuildFromMap(map);
  }

  rebuildFromMap(map: CityMapData): void {
    this.bases = [];
    this.activeUnitsByBase.clear();

    const addBase = (
      kind: EmergencyServiceKind,
      name: string,
      pos: Vec2,
      maxUnits: number,
      staffCount: number
    ) => {
      // Avoid duplicates closer than 180px of the same kind
      const dup = this.bases.some(
        (b) => b.kind === kind && Math.hypot(b.pos.x - pos.x, b.pos.y - pos.y) < 180
      );
      if (dup) return;
      const id = `base_${kind}_${this.bases.length + 1}`;
      this.bases.push({
        id,
        kind,
        name,
        pos: { x: pos.x, y: pos.y },
        maxUnits,
        availableUnits: maxUnits,
        staffCount,
      });
      this.activeUnitsByBase.set(id, new Set());
    };

    // Primary map anchors
    addBase('ambulance', 'Hospital Municipal (SAMU 192)', map.hospitalPos, 3, 12);
    addBase('police', 'Delegacia Central (190)', map.policeStationPos, 4, 16);
    const fireAnchor: Vec2 = map.fireStationPos ?? {
      x: Math.max(80, Math.min(map.width - 80, Math.round((map.policeStationPos.x + map.width * 0.65) * 0.5))),
      y: Math.max(80, Math.min(map.height - 80, Math.round((map.hospitalPos.y + map.height * 0.45) * 0.5))),
    };
    addBase('fire', 'Corpo de Bombeiros (193)', fireAnchor, 3, 14);

    // Additional procedural public buildings if present
    const procBuildings = map.proceduralWorld?.buildings ?? [];
    for (let i = 0; i < procBuildings.length; i++) {
      const b = procBuildings[i];
      if (b.archetype === 'hospital') {
        addBase('ambulance', b.label || 'Pronto Socorro 192', { x: b.x, y: b.y }, 2, 8);
      } else if (b.archetype === 'fire_station') {
        addBase('fire', b.label || 'Quartel Bombeiros 193', { x: b.x, y: b.y }, 2, 10);
      } else if (b.archetype === 'police_station') {
        addBase('police', b.label || 'Posto Policial 190', { x: b.x, y: b.y }, 2, 10);
      }
    }
  }

  getBases(kind?: EmergencyServiceKind): EmergencyBaseStation[] {
    const list = kind ? this.bases.filter((b) => b.kind === kind) : this.bases;
    return list.map((b) => ({
      ...b,
      pos: { ...b.pos },
    }));
  }

  findNearestAvailableBase(kind: EmergencyServiceKind, x: number, y: number): EmergencyBaseStation | null {
    let best: EmergencyBaseStation | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < this.bases.length; i++) {
      const b = this.bases[i];
      if (b.kind !== kind || b.availableUnits <= 0) continue;
      const d = Math.hypot(b.pos.x - x, b.pos.y - y);
      if (d < bestDist) {
        bestDist = d;
        best = b;
      }
    }
    return best;
  }

  findNearestBaseAny(kind: EmergencyServiceKind, x: number, y: number): EmergencyBaseStation | null {
    let best: EmergencyBaseStation | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < this.bases.length; i++) {
      const b = this.bases[i];
      if (b.kind !== kind) continue;
      const d = Math.hypot(b.pos.x - x, b.pos.y - y);
      if (d < bestDist) {
        bestDist = d;
        best = b;
      }
    }
    return best;
  }

  reserveUnit(baseId: string, unitId: string): boolean {
    const base = this.bases.find((b) => b.id === baseId);
    if (!base || base.availableUnits <= 0) return false;
    const set = this.activeUnitsByBase.get(baseId);
    if (set) {
      set.add(unitId);
      base.availableUnits = Math.max(0, base.maxUnits - set.size);
    } else {
      base.availableUnits = Math.max(0, base.availableUnits - 1);
    }
    return true;
  }

  releaseUnit(baseId: string, unitId: string): void {
    const base = this.bases.find((b) => b.id === baseId);
    if (!base) return;
    const set = this.activeUnitsByBase.get(baseId);
    if (set) {
      set.delete(unitId);
      base.availableUnits = Math.min(base.maxUnits, Math.max(0, base.maxUnits - set.size));
    } else {
      base.availableUnits = Math.min(base.maxUnits, base.availableUnits + 1);
    }
  }

  getTotalAvailableUnits(kind: EmergencyServiceKind): number {
    let sum = 0;
    for (let i = 0; i < this.bases.length; i++) {
      if (this.bases[i].kind === kind) sum += this.bases[i].availableUnits;
    }
    return sum;
  }
}
