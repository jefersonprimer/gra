import type { Vec2 } from '../../engine/core/Types';
import type { PedestrianEntity } from '../../entities/pedestrian/PedestrianEntity';
import type { PoliceEntity } from '../../entities/police/PoliceEntity';
import type { VehicleEntity } from '../../entities/vehicle/VehicleEntity';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import {
  CRIME_CONFIGS,
  type CrimeEvent,
  type EstablishmentTarget,
  type PendingWitnessCall,
  type SecurityCameraNode,
  type WitnessReport,
} from './CrimeTypes';
import { hasLineOfSight, isPointInVisionCone, type WallQueryFn } from './LineOfSight';

export interface CrimeEvaluationResult {
  detectedImmediately: boolean;
  pendingWitnessCount: number;
  immediateReports: WitnessReport[];
  witnessedByPedIds: string[];
}

export class WitnessSystem {
  private map: CityMapData;
  private cameras: SecurityCameraNode[] = [];
  private establishments: EstablishmentTarget[] = [];
  private pendingCalls: PendingWitnessCall[] = [];
  private nextReportId = 1;
  private lookupStreet?: (x: number, y: number) => string | null;

  constructor(map: CityMapData, lookupStreet?: (x: number, y: number) => string | null) {
    this.map = map;
    this.lookupStreet = lookupStreet;
    this.buildCamerasAndEstablishments();
  }

  private buildCamerasAndEstablishments(): void {
    this.cameras = [];
    this.establishments = [];
    let camId = 1;
    let estId = 1;

    const addCamera = (x: number, y: number, angle: number, label: string, range = 235) => {
      if (this.cameras.some((c) => Math.hypot(c.x - x, c.y - y) < 85)) return;
      this.cameras.push({
        id: `cam_${camId++}`,
        x,
        y,
        angle,
        fovRad: (105 * Math.PI) / 180,
        range,
        label,
      });
    };

    const addEstablishment = (
      name: string,
      category: EstablishmentTarget['category'],
      x: number,
      y: number
    ) => {
      if (this.establishments.some((e) => Math.hypot(e.x - x, e.y - y) < 55)) return;
      const rewards: Record<EstablishmentTarget['category'], [number, number]> = {
        bank: [450, 950],
        supermarket: [220, 480],
        pharmacy: [160, 340],
        shop: [140, 320],
        gas_station: [150, 310],
      };
      const [rewardMin, rewardMax] = rewards[category];
      this.establishments.push({
        id: `est_${estId++}`,
        name,
        category,
        x,
        y,
        rewardMin,
        rewardMax,
        cooldownSec: 0,
      });
    };

    // 1. Police station always has security camera surveillance
    addCamera(this.map.policeStationPos.x, this.map.policeStationPos.y, Math.PI * 0.5, 'DP Central', 270);

    // 2. OSM POIs (Frederico Westphalen real banks, supermarkets, shops, pharmacies, gas stations)
    const pois = this.map.osmVectorBase?.pois?.pois ?? [];
    for (const poi of pois) {
      if (poi.category === 'bank') {
        const name = poi.name ?? 'Banco Local';
        addEstablishment(name, 'bank', poi.x, poi.y);
        addCamera(poi.x, poi.y, Math.atan2(this.map.height * 0.5 - poi.y, this.map.width * 0.5 - poi.x), name, 240);
      } else if (poi.category === 'supermarket') {
        const name = poi.name ?? 'Supermercado';
        addEstablishment(name, 'supermarket', poi.x, poi.y);
        addCamera(poi.x, poi.y, Math.PI * 0.5, name, 210);
      } else if (poi.category === 'pharmacy') {
        addEstablishment(poi.name ?? 'Farmácia', 'pharmacy', poi.x, poi.y);
      } else if (poi.category === 'shop') {
        addEstablishment(poi.name ?? 'Comércio Local', 'shop', poi.x, poi.y);
      } else if (poi.category === 'gas_station') {
        const name = poi.name ?? 'Posto de Combustível';
        addEstablishment(name, 'gas_station', poi.x, poi.y);
        addCamera(poi.x, poi.y, 0, name, 210);
      } else if (poi.category === 'police') {
        addCamera(poi.x, poi.y, Math.PI * 0.5, poi.name ?? 'Delegacia', 260);
      }
    }

    // 3. Liberty Bay / Custom Map buildings & pumps
    for (const b of this.map.buildings) {
      const cx = b.x + b.w * 0.5;
      const cy = b.y + b.h * 0.5;
      if (b.kind === 'shop') {
        const interactY = b.y + b.h + 14;
        const name = b.label ?? 'Loja Comercial';
        addEstablishment(name, name.toLowerCase().includes('banco') ? 'bank' : 'shop', cx, interactY);
        if (name.toLowerCase().includes('banco') || name.toLowerCase().includes('joalh')) {
          addCamera(cx, interactY, Math.PI * 0.5, name, 230);
        }
      } else if (b.kind === 'gas_station') {
        addEstablishment(b.label ?? 'Posto de Combustível', 'gas_station', cx, cy);
        addCamera(cx, cy, Math.PI * 0.5, b.label ?? 'Posto', 210);
      }
    }

    for (const pump of this.map.gasPumps) {
      addEstablishment('Caixa do Posto', 'gas_station', pump.x + 18, pump.y);
    }

    // 4. Key traffic-signal intersections get urban monitoring cameras (every 3rd signal)
    const signals = this.map.trafficSignals ?? [];
    for (let i = 0; i < signals.length; i += 3) {
      const s = signals[i];
      addCamera(s.x, s.y, (i * 1.1) % (Math.PI * 2), 'Câmera Viária', 225);
    }
  }

  getCameras(): SecurityCameraNode[] {
    return this.cameras;
  }

  getEstablishments(): EstablishmentTarget[] {
    return this.establishments;
  }

  getPendingWitnessCount(): number {
    return this.pendingCalls.length;
  }

  findNearbyRobberyTarget(x: number, y: number, maxDist = 52): EstablishmentTarget | null {
    let best: EstablishmentTarget | null = null;
    let bestDist = maxDist;
    for (let i = 0; i < this.establishments.length; i++) {
      const e = this.establishments[i];
      if (e.cooldownSec > 0) continue;
      const d = Math.hypot(e.x - x, e.y - y);
      if (d < bestDist) {
        bestDist = d;
        best = e;
      }
    }
    return best;
  }

  markEstablishmentRobbed(estId: string, cooldownSec = 95): void {
    const e = this.establishments.find((item) => item.id === estId);
    if (e) e.cooldownSec = cooldownSec;
  }

  evaluateCrime(
    event: CrimeEvent,
    cruisers: VehicleEntity[],
    officers: PoliceEntity[],
    pedestrians: PedestrianEntity[],
    queryWalls: WallQueryFn
  ): CrimeEvaluationResult {
    const cfg = CRIME_CONFIGS[event.type];
    const immediateReports: WitnessReport[] = [];
    const witnessedByPedIds: string[] = [];
    const streetName = this.lookupStreet ? this.lookupStreet(event.x, event.y) : null;

    // 1. Police Officers on foot (FOV + close acoustic LOS)
    for (let i = 0; i < officers.length; i++) {
      const cop = officers[i];
      if (!cop.alive) continue;
      const dist = Math.hypot(cop.x - event.x, cop.y - event.y);
      const sees = isPointInVisionCone(
        cop.x,
        cop.y,
        cop.angle,
        (135 * Math.PI) / 180,
        420,
        event.x,
        event.y,
        queryWalls,
        95
      );
      const hears =
        dist <= cfg.acousticRadius && hasLineOfSight(cop.x, cop.y, event.x, event.y, queryWalls);

      if (sees || hears) {
        immediateReports.push({
          id: `rep_${this.nextReportId++}`,
          source: 'police',
          reporterId: cop.id,
          crimeType: event.type,
          location: { x: event.x, y: event.y },
          suspectIdentified: true,
          vehicleId: event.vehicleId,
          vehicleName: event.vehicleName,
          streetName,
          reportedAtSec: event.timestampSec,
        });
        break; // One police report suffices for immediate dispatch
      }
    }

    // 2. Police Cruisers (wide patrol FOV + close siren/radio hearing)
    if (immediateReports.length === 0) {
      for (let i = 0; i < cruisers.length; i++) {
        const c = cruisers[i];
        if (c.destroyed || c.occupant !== 'police') continue;
        const dist = Math.hypot(c.x - event.x, c.y - event.y);
        const sees = isPointInVisionCone(
          c.x,
          c.y,
          c.angle,
          (130 * Math.PI) / 180,
          450,
          event.x,
          event.y,
          queryWalls,
          110
        );
        const hears =
          dist <= cfg.acousticRadius * 0.9 &&
          hasLineOfSight(c.x, c.y, event.x, event.y, queryWalls);

        if (sees || hears) {
          immediateReports.push({
            id: `rep_${this.nextReportId++}`,
            source: 'police',
            reporterId: c.id,
            crimeType: event.type,
            location: { x: event.x, y: event.y },
            suspectIdentified: true,
            vehicleId: event.vehicleId,
            vehicleName: event.vehicleName,
            streetName,
            reportedAtSec: event.timestampSec,
          });
          break;
        }
      }
    }

    // 3. Security Cameras (instant report when inside unobstructed camera cone)
    for (let i = 0; i < this.cameras.length; i++) {
      const cam = this.cameras[i];
      const distSq = (cam.x - event.x) ** 2 + (cam.y - event.y) ** 2;
      if (distSq > cam.range * cam.range) continue;
      if (
        isPointInVisionCone(
          cam.x,
          cam.y,
          cam.angle,
          cam.fovRad,
          cam.range,
          event.x,
          event.y,
          queryWalls,
          48
        )
      ) {
        immediateReports.push({
          id: `rep_${this.nextReportId++}`,
          source: 'camera',
          reporterId: cam.id,
          crimeType: event.type,
          location: { x: event.x, y: event.y },
          suspectIdentified: true,
          vehicleId: event.vehicleId,
          vehicleName: event.vehicleName,
          streetName,
          reportedAtSec: event.timestampSec,
        });
        break;
      }
    }

    // 4. Civilian NPC Witnesses (even when NO police are nearby!)
    let addedWitnessCalls = 0;
    for (let i = 0; i < pedestrians.length; i++) {
      const ped = pedestrians[i];
      if (!ped.alive) continue;
      const dx = event.x - ped.x;
      const dy = event.y - ped.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 370) continue;
      // Ignore the victim themselves if they are right on top of a melee/murder at <14px
      if ((event.type === 'murder_npc' || event.type === 'hit_and_run') && dist < 14) continue;

      const sees = isPointInVisionCone(
        ped.x,
        ped.y,
        ped.angle,
        (135 * Math.PI) / 180,
        355,
        event.x,
        event.y,
        queryWalls,
        78
      );
      const hears =
        dist <= cfg.acousticRadius * 0.85 &&
        hasLineOfSight(ped.x, ped.y, event.x, event.y, queryWalls);

      if (sees || hears) {
        witnessedByPedIds.push(ped.id);

        if (cfg.severity >= 3 || event.type === 'weapon_discharge') {
          ped.scareFrom(event.x, event.y, 4.5);
        } else {
          ped.reactToEvent(event.x, event.y, 2.2);
        }

        // Queue up to 3 witness 190 calls per crime event (avoid duplicate calls from same ped)
        if (
          addedWitnessCalls < 3 &&
          !this.pendingCalls.some((c) => c.pedId === ped.id && c.crimeType === event.type)
        ) {
          addedWitnessCalls++;
          const callDelay =
            event.type === 'robbery_establishment' || event.type === 'attack_police'
              ? 0.9
              : 1.35 + Math.random() * 0.65;
          this.pendingCalls.push({
            id: `call_${this.nextReportId++}`,
            pedId: ped.id,
            crimeType: event.type,
            location: { x: event.x, y: event.y },
            vehicleId: event.vehicleId,
            vehicleName: event.vehicleName,
            remainingSec: callDelay,
          });
        }
      }
    }

    return {
      detectedImmediately: immediateReports.length > 0,
      pendingWitnessCount: this.pendingCalls.length,
      immediateReports,
      witnessedByPedIds,
    };
  }

  /**
   * Advances establishment cooldowns & active witness phone calls.
   * Returns completed WitnessReports (only if the witness survived long enough to finish calling!).
   */
  update(dt: number, currentTimeSec: number, pedestrians: PedestrianEntity[]): WitnessReport[] {
    for (let i = 0; i < this.establishments.length; i++) {
      if (this.establishments[i].cooldownSec > 0) {
        this.establishments[i].cooldownSec = Math.max(0, this.establishments[i].cooldownSec - dt);
      }
    }

    if (this.pendingCalls.length === 0) return [];

    const completed: WitnessReport[] = [];
    const pedById = new Map<string, PedestrianEntity>();
    for (let i = 0; i < pedestrians.length; i++) {
      pedById.set(pedestrians[i].id, pedestrians[i]);
    }

    for (let i = this.pendingCalls.length - 1; i >= 0; i--) {
      const call = this.pendingCalls[i];
      const ped = pedById.get(call.pedId);
      // If witness was eliminated before completing the call, the report fails!
      if (!ped || !ped.alive) {
        this.pendingCalls.splice(i, 1);
        continue;
      }

      call.remainingSec -= dt;
      if (call.remainingSec <= 0) {
        this.pendingCalls.splice(i, 1);
        completed.push({
          id: call.id,
          source: 'witness',
          reporterId: ped.id,
          crimeType: call.crimeType,
          location: { ...call.location },
          suspectIdentified: true,
          vehicleId: call.vehicleId,
          vehicleName: call.vehicleName,
          streetName: this.lookupStreet ? this.lookupStreet(call.location.x, call.location.y) : null,
          reportedAtSec: currentTimeSec,
        });
      }
    }

    return completed;
  }

  /**
   * Periodic check: if a wanted suspect is spotted by a civilian witness while police are searching,
   * the civilian can phone in a fresh sighting if within close range.
   */
  checkCivilianSightingDuringSearch(
    playerX: number,
    playerY: number,
    playerVehicleId: string | null,
    playerVehicleName: string | null,
    lastKnownVehicleId: string | null,
    pedestrians: PedestrianEntity[],
    queryWalls: WallQueryFn,
    currentTimeSec: number
  ): WitnessReport | null {
    // Only report if player is still in the known stolen vehicle or on foot near alarmed witnesses
    const matchesKnownVehicle =
      playerVehicleId !== null && lastKnownVehicleId !== null && playerVehicleId === lastKnownVehicleId;
    if (!matchesKnownVehicle && playerVehicleId !== null) {
      // Swapped to an unflagged car -> civilians don't automatically know you're the fugitive
      return null;
    }

    for (let i = 0; i < pedestrians.length; i++) {
      const ped = pedestrians[i];
      if (!ped.alive) continue;
      const dist = Math.hypot(ped.x - playerX, ped.y - playerY);
      if (dist > 220) continue;
      if (
        isPointInVisionCone(
          ped.x,
          ped.y,
          ped.angle,
          (110 * Math.PI) / 180,
          210,
          playerX,
          playerY,
          queryWalls,
          45
        )
      ) {
        ped.reactToEvent(playerX, playerY, 1.5);
        return {
          id: `rep_${this.nextReportId++}`,
          source: 'witness',
          reporterId: ped.id,
          crimeType: 'evading_stop',
          location: { x: playerX, y: playerY },
          suspectIdentified: true,
          vehicleId: playerVehicleId,
          vehicleName: playerVehicleName,
          streetName: this.lookupStreet ? this.lookupStreet(playerX, playerY) : null,
          reportedAtSec: currentTimeSec,
        };
      }
    }
    return null;
  }

  clearPending(): void {
    this.pendingCalls = [];
    for (const e of this.establishments) e.cooldownSec = 0;
  }
}
