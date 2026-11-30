import Phaser from 'phaser';
import type { Rect, Vec2 } from '../../engine/core/Types';
import type { PedestrianEntity } from '../../entities/pedestrian/PedestrianEntity';
import { PoliceEntity } from '../../entities/police/PoliceEntity';
import { VehicleEntity, type VehicleControlInput } from '../../entities/vehicle/VehicleEntity';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import type { RegionManager } from '../../world/RegionManager';
import { PedestrianGraph } from '../pedestrians/PedestrianGraph';
import { RoadGraph, type CardinalDir } from '../traffic/RoadGraph';
import type { TrafficLightSystem } from '../traffic/TrafficLightSystem';
import { VEHICLE_CATALOG } from '../vehicles/VehicleCatalog';
import {
  type CrimeEvent,
  type CrimeType,
  type EstablishmentTarget,
  type PoliceHudSnapshot,
  type PoliceTacticalRole,
  type WitnessReport,
} from './CrimeTypes';
import {
  computeWallAvoidanceSteer,
  findAccessibleCoverPointsAround,
  hasLineOfSight,
  isPointInVisionCone,
  isPositionHiddenFromObservers,
  type WallQueryFn,
} from './LineOfSight';
import { PoliceDispatch } from './PoliceDispatch';
import { WitnessSystem, type CrimeEvaluationResult } from './WitnessSystem';

export interface PoliceBustedInfo {
  fine: number;
  impoundedVehicle: VehicleEntity | null;
  impoundedVehicleName: string | null;
  wantedLevelAtArrest: number;
  voluntarySurrender: boolean;
}

export interface PoliceUpdateResult {
  nearestPoliceDist: number;
  evadedStar: boolean;
  fullyEvaded: boolean;
  enteredSearch: boolean;
  regainedVisual: boolean;
  newReports: WitnessReport[];
  busted: PoliceBustedInfo | null;
}

interface PoliceWaypoint {
  x: number;
  y: number;
  kind: 'stop_line' | 'turn_arc' | 'lane_exit' | 'nav_node';
  nodeId: string;
  dir: CardinalDir;
}

interface CruiserNavState {
  role: PoliceTacticalRole;
  nodePath: string[];
  waypoints: PoliceWaypoint[];
  waypointIndex: number;
  lastTravelDir: CardinalDir;
  lastTravelVec: Vec2;
  stuckTimer: number;
  recoverTimer: number;
  recoverSteer: number;
  routeCooldown: number;
  targetNodeId: string | null;
  roadblockPos: Vec2 | null;
}

interface RoadblockSite {
  id: string;
  nodeId: string;
  x: number;
  y: number;
  angle: number;
  cruiserId: string;
  barriers: Phaser.GameObjects.Image[];
}

export class PoliceSystem {
  private scene: Phaser.Scene;
  private map: CityMapData;
  private roadGraph: RoadGraph;
  private trafficLights: TrafficLightSystem;
  private regionManager: RegionManager | null = null;
  private pedGraph: PedestrianGraph;
  private wallQuery: WallQueryFn;

  readonly dispatch: PoliceDispatch;
  readonly witnessSys: WitnessSystem;

  private cruisers: VehicleEntity[] = [];
  private navStates = new Map<string, CruiserNavState>();
  private officers: PoliceEntity[] = [];
  private roadblocks: RoadblockSite[] = [];
  private alleySearchPoints: Vec2[] = [];
  private nextId = 1;

  private simTimeSec = 0;
  private spawnCooldown = 0;
  private roleAssignCooldown = 0;
  private civilianSearchCheckTimer = 0;
  private routeSolvesThisFrame = 0;

  // Arrest / Surrender state
  surrenderOrdered = false;
  private surrenderOrderedAtSec = -999;
  private surrenderOrderEvadedFlagged = false;
  private playerSurrendering = false;
  private arrestProgress = 0; // 0..1

  constructor(
    scene: Phaser.Scene,
    map: CityMapData,
    roadGraph: RoadGraph,
    trafficLights: TrafficLightSystem,
    regionManager?: RegionManager,
    lookupStreet?: (x: number, y: number) => string | null
  ) {
    this.scene = scene;
    this.map = map;
    this.roadGraph = roadGraph;
    this.trafficLights = trafficLights;
    this.regionManager = regionManager ?? null;
    this.pedGraph = new PedestrianGraph(map);

    this.wallQuery = this.createWallQueryFn();
    this.dispatch = new PoliceDispatch();
    this.witnessSys = new WitnessSystem(map, lookupStreet ?? ((x, y) => this.fallbackStreetLookup(x, y)));
    this.buildAlleySearchPoints();
  }

  setRegionManager(regionManager: RegionManager): void {
    this.regionManager = regionManager;
  }

  get heat(): number {
    return this.dispatch.heat;
  }

  set heat(val: number) {
    this.dispatch.heat = val;
  }

  get wantedLevel(): number {
    return this.dispatch.wantedLevel;
  }

  set wantedLevel(val: number) {
    this.dispatch.wantedLevel = val;
  }

  getCruisers(): VehicleEntity[] {
    return this.cruisers;
  }

  getOfficers(): PoliceEntity[] {
    return this.officers;
  }

  getRoadblocks(): RoadblockSite[] {
    return this.roadblocks;
  }

  isPlayerSurrendering(): boolean {
    return this.playerSurrendering;
  }

  getEvadeRatio(): number {
    if (this.dispatch.wantedLevel === 0) return 0;
    return this.dispatch.getSearchRemainingRatio();
  }

  private createWallQueryFn(): WallQueryFn {
    return (x: number, y: number, radius: number): Rect[] => {
      if (this.regionManager) {
        return this.regionManager.queryNearbySolidBuildings(x, y, radius);
      }
      const rSq = (radius + 140) * (radius + 140);
      const out: Rect[] = [];
      for (let i = 0; i < this.map.buildings.length; i++) {
        const b = this.map.buildings[i];
        if (!b.solid) continue;
        const cx = b.x + b.w * 0.5;
        const cy = b.y + b.h * 0.5;
        if ((cx - x) * (cx - x) + (cy - y) * (cy - y) <= rSq) {
          out.push(b);
        }
      }
      if (this.map.collisions) {
        for (let i = 0; i < this.map.collisions.length; i++) {
          const c = this.map.collisions[i];
          const cx = c.x + c.w * 0.5;
          const cy = c.y + c.h * 0.5;
          if ((cx - x) * (cx - x) + (cy - y) * (cy - y) <= rSq) {
            out.push(c);
          }
        }
      }
      return out;
    };
  }

  private fallbackStreetLookup(x: number, y: number): string | null {
    const roads = this.map.osmVectorBase?.roads?.roads;
    if (roads && roads.length > 0) {
      let bestName: string | null = null;
      let bestDistSq = 140 * 140;
      for (let i = 0; i < roads.length; i++) {
        const r = roads[i];
        if (!r.name) continue;
        for (const line of r.lines) {
          for (let k = 0; k < line.length; k++) {
            const dx = line[k][0] - x;
            const dy = line[k][1] - y;
            const dSq = dx * dx + dy * dy;
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestName = r.name;
            }
          }
        }
      }
      if (bestName) return bestName;
    }
    if (this.roadGraph.nodeList.length > 0) {
      const n = this.roadGraph.findNearestNode(x, y);
      return `Cruzamento (${Math.round(n.x / 10)}, ${Math.round(n.y / 10)})`;
    }
    return null;
  }

  private buildAlleySearchPoints(): void {
    this.alleySearchPoints = [];
    // Include OSM service/pedestrian roads (real alleys/becos in Frederico Westphalen)
    const osmRoads = this.map.osmVectorBase?.roads?.roads ?? [];
    for (const r of osmRoads) {
      if (r.category === 'service' || r.category === 'pedestrian') {
        for (const line of r.lines) {
          if (line.length >= 2) {
            const mid = line[Math.floor(line.length / 2)];
            this.alleySearchPoints.push({ x: mid[0], y: mid[1] });
          }
        }
      }
    }
    // Include pedestrian sidewalk corners
    for (let i = 0; i < this.pedGraph.nodeList.length; i += 2) {
      const n = this.pedGraph.nodeList[i];
      this.alleySearchPoints.push({ x: n.x, y: n.y });
    }
  }

  /**
   * Legacy direct heat helper (used by missions or fallback callers).
   */
  addCrimeHeat(amount: number): number {
    const prev = this.dispatch.wantedLevel;
    const report: WitnessReport = {
      id: `direct_${this.nextId++}`,
      source: 'police',
      reporterId: 'system',
      crimeType: amount >= 90 ? 'attack_police' : amount >= 60 ? 'vehicle_theft' : 'assault_npc',
      location: this.dispatch.lastKnownPos ?? { x: this.map.width * 0.5, y: this.map.height * 0.5 },
      suspectIdentified: true,
      vehicleId: null,
      vehicleName: null,
      streetName: null,
      reportedAtSec: this.simTimeSec,
    };
    this.dispatch.receiveReport(report, this.simTimeSec);
    return this.dispatch.wantedLevel - prev;
  }

  setMinimumWanted(stars: number, atPos?: Vec2): void {
    if (atPos && !this.dispatch.lastKnownPos) {
      this.dispatch.lastKnownPos = { ...atPos };
    }
    this.dispatch.setMinimumStars(stars);
    if (this.dispatch.phase === 'NONE') {
      this.dispatch.phase = 'PURSUIT';
      this.dispatch.hasVisualContact = true;
    }
  }

  /**
   * Registers a crime and evaluates whether any police, NPC witnesses, or cameras actually detected it.
   * No wanted level is generated if nobody observed or heard it!
   */
  reportCrime(
    type: CrimeType,
    x: number,
    y: number,
    playerVehicle: VehicleEntity | null,
    pedestrians: PedestrianEntity[],
    targetName?: string | null
  ): CrimeEvaluationResult & { starDelta: number } {
    const event: CrimeEvent = {
      type,
      x,
      y,
      suspectInVehicle: playerVehicle !== null,
      vehicleId: playerVehicle?.id ?? null,
      vehicleName: playerVehicle?.spec.name ?? null,
      targetName: targetName ?? null,
      timestampSec: this.simTimeSec,
    };

    const evalRes = this.witnessSys.evaluateCrime(
      event,
      this.cruisers,
      this.officers,
      pedestrians,
      this.wallQuery
    );

    let totalStarDelta = 0;
    for (const rep of evalRes.immediateReports) {
      const res = this.dispatch.receiveReport(rep, this.simTimeSec);
      totalStarDelta += res.starDelta;
    }

    return {
      ...evalRes,
      starDelta: totalStarDelta,
    };
  }

  getNearbyRobberyTarget(x: number, y: number): EstablishmentTarget | null {
    return this.witnessSys.findNearbyRobberyTarget(x, y, 52);
  }

  attemptEstablishmentRobbery(
    x: number,
    y: number,
    pedestrians: PedestrianEntity[]
  ): {
    target: EstablishmentTarget;
    cashGain: number;
    evaluation: CrimeEvaluationResult & { starDelta: number };
  } | null {
    const target = this.witnessSys.findNearbyRobberyTarget(x, y, 52);
    if (!target) return null;
    this.witnessSys.markEstablishmentRobbed(target.id, 100);
    const cashGain = Math.round(
      target.rewardMin + Math.random() * (target.rewardMax - target.rewardMin)
    );
    const evaluation = this.reportCrime('robbery_establishment', target.x, target.y, null, pedestrians, target.name);
    return { target, cashGain, evaluation };
  }

  clearWanted(): void {
    this.dispatch.clearWanted(this.simTimeSec, false);
    this.surrenderOrdered = false;
    this.playerSurrendering = false;
    this.arrestProgress = 0;
    this.surrenderOrderEvadedFlagged = false;
    for (const c of this.cruisers) {
      c.sirenActive = false;
      const nav = this.navStates.get(c.id);
      if (nav) {
        nav.role = 'patrol';
        nav.roadblockPos = null;
      }
    }
    this.clearRoadblocks();
  }

  getHudSnapshot(playerX: number, playerY: number, inVehicle: boolean): PoliceHudSnapshot {
    const nearbyRob = !inVehicle ? this.getNearbyRobberyTarget(playerX, playerY) : null;
    return {
      wantedLevel: this.dispatch.wantedLevel,
      maxStars: 6,
      phase: this.dispatch.phase,
      hasVisualContact: this.dispatch.hasVisualContact,
      timeSinceVisualContactSec: Math.round(this.dispatch.timeSinceVisualContactSec * 10) / 10,
      lastKnownPos: this.dispatch.lastKnownPos ? { ...this.dispatch.lastKnownPos } : null,
      lastKnownVehicleName: this.dispatch.lastKnownVehicleName,
      searchZone: this.dispatch.searchZone
        ? {
            ...this.dispatch.searchZone,
            center: { ...this.dispatch.searchZone.center },
          }
        : null,
      activeCruiserCount: this.cruisers.length,
      activeOfficerCount: this.officers.filter((o) => o.alive).length,
      roadblockPositions: this.roadblocks.map((rb) => ({ x: rb.x, y: rb.y })),
      pendingWitnessCalls: this.witnessSys.getPendingWitnessCount(),
      surrenderOrdered: this.surrenderOrdered,
      arrestProgress: Math.round(this.arrestProgress * 100) / 100,
      activeIncident: this.dispatch.activeIncident
        ? {
            label: this.dispatch.activeIncident.label,
            radioCode: this.dispatch.activeIncident.radioCode,
            streetName: this.dispatch.activeIncident.streetName,
            severity: this.dispatch.activeIncident.severity,
          }
        : null,
      radioFeed: [...this.dispatch.radioFeed],
      nearbyRobberyPrompt: nearbyRob
        ? `Pressione F para assaltar: ${nearbyRob.name}`
        : null,
    };
  }

  update(
    dt: number,
    playerX: number,
    playerY: number,
    playerInVehicle: boolean,
    allVehicles: VehicleEntity[],
    onOfficerFire: (fromX: number, fromY: number, angle: number) => void,
    options?: {
      pedestrians?: PedestrianEntity[];
      playerVehicle?: VehicleEntity | null;
      playerVelocity?: Vec2;
      surrenderPressed?: boolean;
    }
  ): PoliceUpdateResult {
    this.simTimeSec += dt;
    this.routeSolvesThisFrame = 0;

    const pedestrians = options?.pedestrians ?? [];
    const playerVehicle = options?.playerVehicle ?? null;
    const playerVelocity = options?.playerVelocity ?? { x: 0, y: 0 };
    const surrenderPressed = options?.surrenderPressed ?? false;

    // 1. Advance pending witness phone calls -> dispatch reports
    const newReports = this.witnessSys.update(dt, this.simTimeSec, pedestrians);
    for (const rep of newReports) {
      this.dispatch.receiveReport(rep, this.simTimeSec);
    }

    // 2. Determine unit spawns based on 6-star profile (or calm 2-cruiser patrol at ★0)
    const wanted = this.dispatch.wantedLevel;
    const prof = this.dispatch.getProfile();
    const desiredCruisers = wanted === 0 ? 2 : prof.desiredCruisers;
    const desiredOfficers = wanted === 0 ? 0 : prof.desiredOfficers;
    const targetAnchor = this.dispatch.lastKnownPos ?? { x: playerX, y: playerY };

    this.spawnCooldown -= dt;
    if (this.spawnCooldown <= 0) {
      if (this.cruisers.length < desiredCruisers) {
        this.spawnCooldown = wanted === 0 ? 1.6 : Math.max(0.75, 1.5 - wanted * 0.12);
        this.spawnCruiserNear(targetAnchor.x, targetAnchor.y, playerX, playerY, allVehicles, wanted > 0);
      } else if (wanted >= 1 && this.officers.length < desiredOfficers) {
        this.spawnCooldown = 1.4;
        this.spawnOfficerNear(targetAnchor.x, targetAnchor.y, playerX, playerY);
      }
    }

    // 3. Evaluate TRUE line-of-sight from all active police units & cameras (no wallhacks!)
    let anyUnitSeesPlayer = false;
    const unitObservers: Array<{ x: number; y: number; angle: number; range: number; fovRad: number }> = [];

    // Check vehicle disguise: if player swapped into a DIFFERENT vehicle unseen during SEARCH, reduce detection range
    const vehicleSwappedDisguise =
      this.dispatch.phase === 'SEARCH' &&
      playerVehicle !== null &&
      this.dispatch.lastKnownVehicleId !== playerVehicle.id;
    const cruiserVisionRange = vehicleSwappedDisguise ? 175 : 440;
    const officerVisionRange = vehicleSwappedDisguise ? 165 : 395;

    for (let i = 0; i < this.cruisers.length; i++) {
      const c = this.cruisers[i];
      if (c.destroyed || c.occupant !== 'police') continue;
      unitObservers.push({
        x: c.x,
        y: c.y,
        angle: c.angle,
        range: cruiserVisionRange,
        fovRad: (132 * Math.PI) / 180,
      });
      if (
        wanted > 0 &&
        isPointInVisionCone(
          c.x,
          c.y,
          c.angle,
          (132 * Math.PI) / 180,
          cruiserVisionRange,
          playerX,
          playerY,
          this.wallQuery,
          vehicleSwappedDisguise ? 40 : 75
        )
      ) {
        anyUnitSeesPlayer = true;
      }
    }

    for (let i = 0; i < this.officers.length; i++) {
      const cop = this.officers[i];
      if (!cop.alive) continue;
      unitObservers.push({
        x: cop.x,
        y: cop.y,
        angle: cop.angle,
        range: officerVisionRange,
        fovRad: (135 * Math.PI) / 180,
      });
      if (
        wanted > 0 &&
        cop.canSpotPoint(playerX, playerY, this.wallQuery, officerVisionRange, (135 * Math.PI) / 180)
      ) {
        anyUnitSeesPlayer = true;
      }
    }

    // Security cameras also spot a wanted suspect in PURSUIT or SEARCH
    if (wanted > 0 && !anyUnitSeesPlayer && !vehicleSwappedDisguise) {
      const cams = this.witnessSys.getCameras();
      for (let i = 0; i < cams.length; i++) {
        const cam = cams[i];
        if (
          Math.hypot(cam.x - playerX, cam.y - playerY) <= cam.range &&
          isPointInVisionCone(cam.x, cam.y, cam.angle, cam.fovRad, cam.range, playerX, playerY, this.wallQuery, 42)
        ) {
          anyUnitSeesPlayer = true;
          this.dispatch.pushRadio(
            'CÂMERA',
            `Suspeito captado por câmera (${cam.label})!`,
            'pursuit',
            this.simTimeSec,
            `cam_${cam.id}`,
            6.0
          );
          break;
        }
      }
    }

    // Civilian witnesses spotting the wanted suspect during SEARCH (staggered every 0.8s)
    if (wanted > 0 && !anyUnitSeesPlayer && this.dispatch.phase === 'SEARCH') {
      this.civilianSearchCheckTimer -= dt;
      if (this.civilianSearchCheckTimer <= 0) {
        this.civilianSearchCheckTimer = 0.85;
        const sighting = this.witnessSys.checkCivilianSightingDuringSearch(
          playerX,
          playerY,
          playerVehicle?.id ?? null,
          playerVehicle?.spec.name ?? null,
          this.dispatch.lastKnownVehicleId,
          pedestrians,
          this.wallQuery,
          this.simTimeSec
        );
        if (sighting) {
          newReports.push(sighting);
          this.dispatch.receiveReport(sighting, this.simTimeSec);
          this.dispatch.pushRadio(
            'DENÚNCIA 190',
            'Civil avistou o suspeito! Atualizando área de busca.',
            'search',
            this.simTimeSec,
            'civ_sighting',
            5.0
          );
        }
      }
    }

    // Bonus evasion speed when hidden behind walls/alleys or after swapping to an unobserved car
    const concealed =
      wanted > 0 && !anyUnitSeesPlayer
        ? isPositionHiddenFromObservers(playerX, playerY, unitObservers, this.wallQuery)
        : false;
    const hideBonusMult = concealed ? (vehicleSwappedDisguise ? 1.45 : 1.2) : 0.85;

    const contactRes = this.dispatch.updateVisualContact(
      dt,
      anyUnitSeesPlayer,
      { x: playerX, y: playerY },
      playerVelocity,
      playerVehicle?.id ?? null,
      playerVehicle?.spec.name ?? null,
      this.simTimeSec,
      hideBonusMult
    );

    // 4. Tactical Role Assignment & Roadblocks (★3+)
    this.roleAssignCooldown -= dt;
    if (this.roleAssignCooldown <= 0) {
      this.roleAssignCooldown = 0.65;
      this.assignTacticalRolesAndRoadblocks(allVehicles);
    }

    // 5. Update Cruisers
    let nearestDist = Infinity;
    const activeLkp = this.dispatch.lastKnownPos ?? { x: playerX, y: playerY };
    const hasVisual = this.dispatch.hasVisualContact;

    for (let i = this.cruisers.length - 1; i >= 0; i--) {
      const c = this.cruisers[i];
      const distPlayer = Math.hypot(c.x - playerX, c.y - playerY);
      const distAnchor = Math.hypot(c.x - activeLkp.x, c.y - activeLkp.y);

      if (c.occupant === 'player') {
        this.navStates.delete(c.id);
        this.removeRoadblockForCruiser(c.id);
        this.cruisers.splice(i, 1);
        continue;
      }

      if (c.destroyed || (distPlayer > 1750 && distAnchor > 1750)) {
        this.navStates.delete(c.id);
        this.removeRoadblockForCruiser(c.id);
        c.destroy();
        this.cruisers.splice(i, 1);
        continue;
      }

      if (distPlayer < nearestDist) nearestDist = distPlayer;

      c.sirenActive = this.dispatch.wantedLevel > 0;
      const nav = this.ensureNavState(c);
      if (nav.routeCooldown > 0) nav.routeCooldown -= dt;

      if (this.dispatch.wantedLevel === 0) {
        nav.role = 'patrol';
        const ctrl = this.computePatrolControls(dt, c, nav, allVehicles, pedestrians);
        c.updatePhysics(dt, ctrl, this.map.width, this.map.height);
      } else if (nav.role === 'roadblock' && nav.roadblockPos) {
        const dRb = Math.hypot(c.x - nav.roadblockPos.x, c.y - nav.roadblockPos.y);
        if (dRb < 45) {
          // Hold blocking position cleanly
          c.updatePhysics(dt, { throttle: c.speed > 10 ? -0.9 : 0, steer: 0, handbrake: true }, this.map.width, this.map.height);
        } else {
          const ctrl = this.computeRoadNavigatedTargetControls(
            dt,
            c,
            nav,
            nav.roadblockPos.x,
            nav.roadblockPos.y,
            allVehicles,
            prof.pursuitSpeedMult
          );
          c.updatePhysics(dt, ctrl, this.map.width, this.map.height);
        }
      } else if (this.dispatch.phase === 'SEARCH') {
        nav.role = 'search';
        const ctrl = this.computeSearchPatrolControls(dt, c, nav, allVehicles, pedestrians);
        c.updatePhysics(dt, ctrl, this.map.width, this.map.height);
      } else {
        // PURSUIT or INTERCEPTOR — strictly uses LKP (never cheats if visual lost!)
        const target =
          nav.role === 'interceptor'
            ? this.computeInterceptPoint(activeLkp, this.dispatch.lastKnownVelocity)
            : activeLkp;
        const ctrl = this.computeRoadNavigatedTargetControls(
          dt,
          c,
          nav,
          target.x,
          target.y,
          allVehicles,
          prof.pursuitSpeedMult,
          hasVisual
        );
        c.updatePhysics(dt, ctrl, this.map.width, this.map.height);

        // Dismount an officer when close to an on-foot suspect with visual contact
        if (
          !playerInVehicle &&
          hasVisual &&
          distPlayer < 170 &&
          this.officers.length < desiredOfficers + 1
        ) {
          c.vx *= 0.2;
          c.vy *= 0.2;
          const offX = c.x + Math.cos(c.angle + Math.PI / 2) * 24;
          const offY = c.y + Math.sin(c.angle + Math.PI / 2) * 24;
          const useTac = this.dispatch.wantedLevel >= 3;
          const cop = new PoliceEntity(
            this.scene,
            `cop_${this.nextId++}`,
            'police',
            offX,
            offY,
            useTac ? 85 : 65,
            useTac ? 'prof_police_tactical' : 'prof_police_patrol'
          );
          cop.state = 'foot_pursuit';
          this.officers.push(cop);
        }
      }
    }

    // 6. Update Police Officers on foot (no omniscience, wall-occluded LOS, alley sweeps)
    let nearestOfficerDist = Infinity;
    let closestOfficer: PoliceEntity | null = null;

    for (let i = this.officers.length - 1; i >= 0; i--) {
      const cop = this.officers[i];
      const dist = Math.hypot(cop.x - playerX, cop.y - playerY);

      if (!cop.alive || dist > 1200 || this.dispatch.wantedLevel === 0) {
        if (!cop.alive && dist < 900) {
          cop.stepPhysics(dt, this.map.width, this.map.height, this.wallQuery);
          continue;
        }
        cop.destroy();
        this.officers.splice(i, 1);
        continue;
      }

      if (dist < nearestDist) nearestDist = dist;
      if (dist < nearestOfficerDist) {
        nearestOfficerDist = dist;
        closestOfficer = cop;
      }

      const copSeesPlayer =
        hasVisual &&
        cop.canSpotPoint(playerX, playerY, this.wallQuery, officerVisionRange, (135 * Math.PI) / 180);

      if (this.dispatch.phase === 'SEARCH') {
        if (cop.state !== 'search_alley' || cop.searchWaypoints.length === 0) {
          cop.state = 'search_alley';
          cop.searchWaypoints = this.buildOfficerSearchWaypoints(activeLkp.x, activeLkp.y);
          cop.searchIndex = 0;
        }
      } else if (cop.state !== 'roadblock_guard') {
        cop.state = this.surrenderOrdered && dist < 130 ? 'arresting' : 'foot_pursuit';
      }

      cop.updateTacticalAI({
        dt,
        targetPos: copSeesPlayer ? { x: playerX, y: playerY } : activeLkp,
        hasVisualTarget: copSeesPlayer,
        canSeePlayer: copSeesPlayer,
        allowsLethalForce: prof.allowsLethalForce,
        playerSurrendering: this.playerSurrendering,
        worldWidth: this.map.width,
        worldHeight: this.map.height,
        queryWalls: this.wallQuery,
        onFire: onOfficerFire,
      });
    }

    // 7. Arrest / Surrender Mechanics
    const busted = this.updateArrestAndSurrender(
      dt,
      playerX,
      playerY,
      playerVehicle,
      playerVelocity,
      anyUnitSeesPlayer,
      nearestOfficerDist,
      closestOfficer,
      surrenderPressed,
      pedestrians
    );

    if (contactRes.fullyEvaded) {
      this.clearRoadblocks();
      this.surrenderOrdered = false;
      this.playerSurrendering = false;
      this.arrestProgress = 0;
    }

    return {
      nearestPoliceDist: nearestDist,
      evadedStar: contactRes.evadedStar,
      fullyEvaded: contactRes.fullyEvaded,
      enteredSearch: contactRes.enteredSearch,
      regainedVisual: contactRes.regainedVisual,
      newReports,
      busted,
    };
  }

  private updateArrestAndSurrender(
    dt: number,
    playerX: number,
    playerY: number,
    playerVehicle: VehicleEntity | null,
    playerVelocity: Vec2,
    anyUnitSeesPlayer: boolean,
    nearestOfficerDist: number,
    closestOfficer: PoliceEntity | null,
    surrenderPressed: boolean,
    pedestrians: PedestrianEntity[]
  ): PoliceBustedInfo | null {
    const wanted = this.dispatch.wantedLevel;
    if (wanted <= 0) {
      this.surrenderOrdered = false;
      this.playerSurrendering = false;
      this.arrestProgress = 0;
      this.surrenderOrderEvadedFlagged = false;
      return null;
    }

    const playerSpeed = playerVehicle
      ? playerVehicle.speed
      : Math.hypot(playerVelocity.x, playerVelocity.y);

    // Nearest active police cruiser
    let nearestCruiserDist = Infinity;
    for (const c of this.cruisers) {
      if (c.destroyed || c.occupant !== 'police') continue;
      const d = Math.hypot(c.x - playerX, c.y - playerY);
      if (d < nearestCruiserDist) nearestCruiserDist = d;
    }

    const policeClose = nearestOfficerDist < 155 || nearestCruiserDist < 145;
    const canOrderSurrender =
      anyUnitSeesPlayer &&
      policeClose &&
      (!playerVehicle || playerSpeed < 75) &&
      (wanted <= 3 || playerSpeed < 30);

    if (canOrderSurrender && !this.surrenderOrdered) {
      this.surrenderOrdered = true;
      this.surrenderOrderedAtSec = this.simTimeSec;
      this.surrenderOrderEvadedFlagged = false;
      this.dispatch.pushRadio(
        'ABORDAGEM',
        'Polícia! Parado, mãos ao alto! [R] para se render.',
        'alert',
        this.simTimeSec,
        'surrender_order',
        5.0
      );
    }

    // Player chooses to surrender with R
    if (this.surrenderOrdered && surrenderPressed) {
      this.playerSurrendering = true;
      this.dispatch.pushRadio(
        'ABORDAGEM',
        'Suspeito se rendendo — efetuando detenção.',
        'clear',
        this.simTimeSec,
        'surrendering',
        3.0
      );
    }

    // Fleeing after being ordered to stop escalates with 'evading_stop'
    if (
      this.surrenderOrdered &&
      !this.playerSurrendering &&
      !this.surrenderOrderEvadedFlagged &&
      this.simTimeSec - this.surrenderOrderedAtSec > 1.5 &&
      (playerSpeed > 155 || (nearestOfficerDist > 235 && nearestCruiserDist > 250))
    ) {
      this.surrenderOrderEvadedFlagged = true;
      this.surrenderOrdered = false;
      this.reportCrime('evading_stop', playerX, playerY, playerVehicle, pedestrians);
    }

    // Immobilized / pinned arrest progression
    const pinnedOnFoot =
      !playerVehicle &&
      closestOfficer !== null &&
      nearestOfficerDist < 48 &&
      playerSpeed < 45 &&
      hasLineOfSight(closestOfficer.x, closestOfficer.y, playerX, playerY, this.wallQuery);

    const boxedInVehicle =
      playerVehicle !== null &&
      playerSpeed < 24 &&
      (nearestOfficerDist < 62 || nearestCruiserDist < 68) &&
      anyUnitSeesPlayer;

    if (this.playerSurrendering) {
      this.arrestProgress += dt * 1.4; // ~0.7s clean surrender
    } else if (pinnedOnFoot || boxedInVehicle) {
      this.arrestProgress += dt * 0.45; // ~2.2s pinned arrest
    } else {
      this.arrestProgress = Math.max(0, this.arrestProgress - dt * 0.5);
      if (!canOrderSurrender && nearestOfficerDist > 190 && nearestCruiserDist > 190) {
        this.surrenderOrdered = false;
      }
    }

    if (this.arrestProgress >= 1) {
      const fine = Math.min(1800, 125 * wanted + (this.playerSurrendering ? 0 : 90));
      const impoundedVehicle = playerVehicle;
      const impoundedVehicleName = impoundedVehicle ? impoundedVehicle.spec.name : null;
      const bustedInfo: PoliceBustedInfo = {
        fine,
        impoundedVehicle,
        impoundedVehicleName,
        wantedLevelAtArrest: wanted,
        voluntarySurrender: this.playerSurrendering,
      };
      this.clearWanted();
      return bustedInfo;
    }

    return null;
  }

  private buildOfficerSearchWaypoints(lkpX: number, lkpY: number): Vec2[] {
    const pts: Vec2[] = [];
    const radius = this.dispatch.searchZone?.radius ?? 320;
    const coverPts = findAccessibleCoverPointsAround(
      lkpX,
      lkpY,
      Math.min(280, radius * 0.7),
      this.wallQuery,
      this.map.width,
      this.map.height
    );
    for (const p of coverPts) pts.push(p);

    // Include real alley / sidewalk points near LKP
    for (const ap of this.alleySearchPoints) {
      if (Math.hypot(ap.x - lkpX, ap.y - lkpY) <= radius * 0.85) {
        pts.push(ap);
        if (pts.length >= 10) break;
      }
    }

    if (pts.length === 0) {
      pts.push({ x: lkpX, y: lkpY });
    }
    // Shuffle slightly so multiple officers fan out into different alleys
    for (let i = pts.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = pts[i];
      pts[i] = pts[j];
      pts[j] = tmp;
    }
    return pts.slice(0, 6);
  }

  private assignTacticalRolesAndRoadblocks(allVehicles: VehicleEntity[]): void {
    const wanted = this.dispatch.wantedLevel;
    const prof = this.dispatch.getProfile();
    if (wanted <= 0) {
      this.clearRoadblocks();
      return;
    }

    const lkp = this.dispatch.lastKnownPos;
    if (!lkp) return;

    const assignedIds: string[] = [];
    const sorted = [...this.cruisers].sort(
      (a, b) => Math.hypot(a.x - lkp.x, a.y - lkp.y) - Math.hypot(b.x - lkp.x, b.y - lkp.y)
    );

    // Prune stale roadblocks far from LKP or if wanted dropped
    for (let i = this.roadblocks.length - 1; i >= 0; i--) {
      const rb = this.roadblocks[i];
      const cruiserStill = this.cruisers.some((c) => c.id === rb.cruiserId && !c.destroyed);
      if (!cruiserStill || this.roadblocks.length > prof.roadblockCount || Math.hypot(rb.x - lkp.x, rb.y - lkp.y) > 1300) {
        for (const b of rb.barriers) b.destroy();
        this.roadblocks.splice(i, 1);
      }
    }

    // Spawn a roadblock ahead of LKP travel direction if needed at ★3+
    if (
      this.dispatch.phase === 'PURSUIT' &&
      this.roadblocks.length < prof.roadblockCount &&
      this.roadGraph.nodeList.length >= 4
    ) {
      this.tryCreateRoadblockAhead(lkp, this.dispatch.lastKnownVelocity, allVehicles);
    }

    const roadblockCruiserIds = new Set(this.roadblocks.map((r) => r.cruiserId));

    sorted.forEach((c, idx) => {
      const nav = this.ensureNavState(c);
      assignedIds.push(c.id);
      if (roadblockCruiserIds.has(c.id)) {
        nav.role = 'roadblock';
        return;
      }
      if (this.dispatch.phase === 'SEARCH') {
        nav.role = 'search';
      } else if (wanted >= 2 && idx === 1) {
        nav.role = 'interceptor';
      } else {
        nav.role = 'pursuit';
      }
    });

    this.dispatch.assignUnits(assignedIds);
  }

  private tryCreateRoadblockAhead(
    lkp: Vec2,
    vel: Vec2,
    allVehicles: VehicleEntity[]
  ): void {
    const speed = Math.hypot(vel.x, vel.y);
    const dirX = speed > 25 ? vel.x / speed : Math.cos(Math.random() * Math.PI * 2);
    const dirY = speed > 25 ? vel.y / speed : Math.sin(Math.random() * Math.PI * 2);
    const projX = Phaser.Math.Clamp(lkp.x + dirX * 540, 80, this.map.width - 80);
    const projY = Phaser.Math.Clamp(lkp.y + dirY * 540, 80, this.map.height - 80);

    const node = this.roadGraph.findNearestNode(projX, projY);
    if (!node || node.neighbors.length === 0) return;
    const dLkp = Math.hypot(node.x - lkp.x, node.y - lkp.y);
    if (dLkp < 290 || dLkp > 950) return;
    if (this.roadblocks.some((r) => Math.hypot(r.x - node.x, r.y - node.y) < 260)) return;
    if (allVehicles.some((v) => Math.hypot(v.x - node.x, v.y - node.y) < 110)) return;

    const edge = node.neighbors[0];
    const roadAngle = Math.atan2(edge.dirVec.y, edge.dirVec.x);
    const perpAngle = roadAngle + Math.PI / 2;

    const cruiserSpec =
      this.dispatch.wantedLevel >= 3
        ? VEHICLE_CATALOG.viatura_trailblazer
        : VEHICLE_CATALOG.viatura_brigada_militar;
    const cruiser = new VehicleEntity(
      this.scene,
      `copcar_${this.nextId++}`,
      cruiserSpec,
      node.x,
      node.y,
      perpAngle,
      'police'
    );
    cruiser.sirenActive = true;
    this.cruisers.push(cruiser);

    const nav = this.ensureNavState(cruiser);
    nav.role = 'roadblock';
    nav.roadblockPos = { x: node.x, y: node.y };

    // Spawn visual police barrier props flanking the roadblock cruiser
    const barriers: Phaser.GameObjects.Image[] = [];
    for (const offset of [-34, 34]) {
      const bx = node.x + Math.cos(perpAngle) * offset;
      const by = node.y + Math.sin(perpAngle) * offset;
      const bImg = this.scene.add.image(bx, by, 'prop_barrier').setDepth(11).setRotation(perpAngle);
      barriers.push(bImg);
    }

    // Spawn 1 roadblock officer behind the cruiser
    const guardX = Phaser.Math.Clamp(node.x + Math.cos(roadAngle) * 32, 30, this.map.width - 30);
    const guardY = Phaser.Math.Clamp(node.y + Math.sin(roadAngle) * 32, 30, this.map.height - 30);
    const useTacGuard = this.dispatch.wantedLevel >= 3;
    const guard = new PoliceEntity(
      this.scene,
      `cop_${this.nextId++}`,
      'police',
      guardX,
      guardY,
      useTacGuard ? 90 : 70,
      useTacGuard ? 'prof_police_tactical' : 'prof_police_patrol'
    );
    guard.state = 'roadblock_guard';
    guard.roadblockAnchor = { x: guardX, y: guardY };
    guard.angle = roadAngle + Math.PI;
    this.officers.push(guard);

    this.roadblocks.push({
      id: `rb_${this.nextId++}`,
      nodeId: node.id,
      x: node.x,
      y: node.y,
      angle: perpAngle,
      cruiserId: cruiser.id,
      barriers,
    });

    this.dispatch.pushRadio(
      'BLOQUEIO',
      'Bloqueio tático montado na rota provável do suspeito!',
      'alert',
      this.simTimeSec,
      'roadblock_set',
      5.0
    );
  }

  private clearRoadblocks(): void {
    for (const rb of this.roadblocks) {
      for (const b of rb.barriers) b.destroy();
    }
    this.roadblocks = [];
  }

  private removeRoadblockForCruiser(cruiserId: string): void {
    for (let i = this.roadblocks.length - 1; i >= 0; i--) {
      if (this.roadblocks[i].cruiserId === cruiserId) {
        for (const b of this.roadblocks[i].barriers) b.destroy();
        this.roadblocks.splice(i, 1);
      }
    }
  }

  private computeInterceptPoint(lkp: Vec2, vel: Vec2): Vec2 {
    const spd = Math.hypot(vel.x, vel.y);
    if (spd < 35) return lkp;
    const lookSec = 2.1;
    const px = Phaser.Math.Clamp(lkp.x + vel.x * lookSec, 50, this.map.width - 50);
    const py = Phaser.Math.Clamp(lkp.y + vel.y * lookSec, 50, this.map.height - 50);
    if (this.roadGraph.nodeList.length > 0) {
      const n = this.roadGraph.findNearestNode(px, py);
      return { x: n.x, y: n.y };
    }
    return { x: px, y: py };
  }

  private computeRoadNavigatedTargetControls(
    dt: number,
    cruiser: VehicleEntity,
    nav: CruiserNavState,
    targetX: number,
    targetY: number,
    allVehicles: VehicleEntity[],
    speedMult: number,
    directVisual = false
  ): VehicleControlInput {
    if (nav.recoverTimer > 0) {
      nav.recoverTimer -= dt;
      if (nav.recoverTimer <= 0) {
        nav.stuckTimer = 0;
        nav.routeCooldown = 0;
      } else {
        return { throttle: -0.7, steer: nav.recoverSteer, handbrake: false };
      }
    }

    const distToTarget = Math.hypot(targetX - cruiser.x, targetY - cruiser.y);
    const clearDirectLos =
      directVisual &&
      distToTarget < 240 &&
      hasLineOfSight(cruiser.x, cruiser.y, targetX, targetY, this.wallQuery);

    let steerTargetX = targetX;
    let steerTargetY = targetY;

    if (!clearDirectLos && this.roadGraph.nodeList.length >= 2) {
      const goalNode = this.roadGraph.findNearestNode(targetX, targetY);
      const needReplan =
        nav.waypoints.length === 0 ||
        nav.waypointIndex >= nav.waypoints.length ||
        (nav.targetNodeId !== goalNode.id && nav.routeCooldown <= 0);

      if (needReplan && this.routeSolvesThisFrame < 2) {
        this.routeSolvesThisFrame++;
        nav.routeCooldown = 0.85;
        nav.targetNodeId = goalNode.id;
        this.planRouteToNode(cruiser, nav, goalNode.id);
      }

      if (nav.waypointIndex < nav.waypoints.length) {
        let wp = nav.waypoints[nav.waypointIndex];
        while (wp && Math.hypot(wp.x - cruiser.x, wp.y - cruiser.y) < 38 && nav.waypointIndex < nav.waypoints.length - 1) {
          nav.waypointIndex++;
          wp = nav.waypoints[nav.waypointIndex];
        }
        if (wp) {
          steerTargetX = wp.x;
          steerTargetY = wp.y;
        }
      }
    }

    const desired = Math.atan2(steerTargetY - cruiser.y, steerTargetX - cruiser.x);
    const wallAvoid = computeWallAvoidanceSteer(cruiser.x, cruiser.y, cruiser.angle, 82, this.wallQuery);
    let diff = Phaser.Math.Angle.Wrap(desired - cruiser.angle);
    if (Math.abs(wallAvoid.steerBias) > 0.15) {
      diff = Phaser.Math.Angle.Wrap(diff + wallAvoid.steerBias * 0.85);
    }

    // Light vehicle obstacle avoidance so cruisers don't endlessly rear-end traffic
    const fwdX = Math.cos(cruiser.angle);
    const fwdY = Math.sin(cruiser.angle);
    const rightX = -fwdY;
    const rightY = fwdX;
    for (let i = 0; i < allVehicles.length; i++) {
      const other = allVehicles[i];
      if (other.id === cruiser.id || other.occupant === 'player') continue;
      const dx = other.x - cruiser.x;
      const dy = other.y - cruiser.y;
      if (Math.abs(dx) > 105 || Math.abs(dy) > 105) continue;
      const f = dx * fwdX + dy * fwdY;
      const l = dx * rightX + dy * rightY;
      if (f > 18 && f < 88 && Math.abs(l) < 30) {
        diff += l >= 0 ? -0.55 : 0.55;
        break;
      }
    }

    if (distToTarget > 95 && cruiser.speed < 14) {
      nav.stuckTimer += dt;
      if (nav.stuckTimer > 1.35 || (wallAvoid.blockedCenter && cruiser.speed < 10 && nav.stuckTimer > 0.55)) {
        nav.recoverTimer = 0.72;
        nav.recoverSteer = diff >= 0 ? -0.8 : 0.8;
        return { throttle: -0.7, steer: nav.recoverSteer, handbrake: false };
      }
    } else {
      nav.stuckTimer = Math.max(0, nav.stuckTimer - dt * 2);
    }

    const steer = Phaser.Math.Clamp(diff * 2.35, -1, 1);
    const baseThrottle =
      Math.abs(diff) > 1.75
        ? -0.35
        : distToTarget < 95 && clearDirectLos
          ? 0.35
          : Math.min(1, 0.86 * speedMult);

    return {
      throttle: baseThrottle,
      steer,
      handbrake: Math.abs(diff) > 1.25 && cruiser.speed > 235,
    };
  }

  private computeSearchPatrolControls(
    dt: number,
    cruiser: VehicleEntity,
    nav: CruiserNavState,
    allVehicles: VehicleEntity[],
    pedestrians: PedestrianEntity[] = []
  ): VehicleControlInput {
    const zone = this.dispatch.searchZone;
    const center = zone?.center ?? this.dispatch.lastKnownPos ?? { x: cruiser.x, y: cruiser.y };
    const radius = zone?.radius ?? 360;

    if (nav.recoverTimer > 0) {
      nav.recoverTimer -= dt;
      if (nav.recoverTimer <= 0) {
        nav.stuckTimer = 0;
        nav.routeCooldown = 0;
      } else {
        return { throttle: -0.65, steer: nav.recoverSteer, handbrake: false };
      }
    }

    if (nav.waypointIndex >= nav.waypoints.length || nav.waypoints.length === 0) {
      if (this.routeSolvesThisFrame < 2 && this.roadGraph.nodeList.length >= 2) {
        this.routeSolvesThisFrame++;
        const candidates = this.roadGraph.nodeList.filter(
          (n) => Math.hypot(n.x - center.x, n.y - center.y) <= radius * 0.92
        );
        const pool = candidates.length > 0 ? candidates : this.roadGraph.nodeList;
        const goal = pool[Math.floor(Math.random() * pool.length)];
        this.planRouteToNode(cruiser, nav, goal.id);
      }
    }

    const wp = nav.waypoints[nav.waypointIndex];
    if (!wp) {
      return this.computePatrolControls(dt, cruiser, nav, allVehicles, pedestrians);
    }

    if (Math.hypot(wp.x - cruiser.x, wp.y - cruiser.y) < 34) {
      nav.waypointIndex++;
    }

    const fwdX = Math.cos(cruiser.angle);
    const fwdY = Math.sin(cruiser.angle);
    const rightX = -fwdY;
    const rightY = fwdX;

    const targetAngle = Math.atan2(wp.y - cruiser.y, wp.x - cruiser.x);
    const wallLook = Math.max(76, cruiser.spec.length * 0.72 + cruiser.speed * 0.28);
    const wallAvoid = computeWallAvoidanceSteer(cruiser.x, cruiser.y, cruiser.angle, wallLook, this.wallQuery);
    let diff = Phaser.Math.Angle.Wrap(targetAngle - cruiser.angle);
    if (Math.abs(wallAvoid.steerBias) > 0.12) {
      diff = Phaser.Math.Angle.Wrap(diff + wallAvoid.steerBias * 0.9);
    }

    // Avoid slamming into civilian traffic / other cruisers during search patrol
    let closestLeadDist = Infinity;
    let leadSpeed = 0;
    let leadSteer = 0;
    for (let i = 0; i < allVehicles.length; i++) {
      const other = allVehicles[i];
      if (other.id === cruiser.id) continue;
      const dx = other.x - cruiser.x;
      const dy = other.y - cruiser.y;
      if (Math.abs(dx) > 190 || Math.abs(dy) > 190) continue;
      const f = dx * fwdX + dy * fwdY;
      const l = dx * rightX + dy * rightY;
      const minGap = (cruiser.spec.length + other.spec.length) * 0.5;
      const halfW = (cruiser.spec.width + other.spec.width) * 0.5 + 8;
      if (f > minGap * 0.3 && Math.abs(l) < halfW) {
        const headingDot = fwdX * Math.cos(other.angle) + fwdY * Math.sin(other.angle);
        const sameLaneHeadOn = Math.abs(l) < (cruiser.spec.width + other.spec.width) * 0.45 + 3;
        if (headingDot < -0.55 && !sameLaneHeadOn && f > 72) continue;
        const net = f - minGap;
        if (net < closestLeadDist) {
          closestLeadDist = net;
          leadSpeed = headingDot > 0.25 ? other.speed : 0;
          leadSteer = l >= 0 ? -0.45 : 0.45;
        }
      }
    }

    let desiredSpeed = wp.kind === 'turn_arc' ? 145 : 210;
    if (wallAvoid.blockedCenter) {
      desiredSpeed = Math.min(desiredSpeed, cruiser.speed > 90 ? 0 : 35);
    }
    const brakingDist = (cruiser.speed * cruiser.speed) / (2 * Math.max(200, cruiser.spec.braking * 0.85));
    const safeFollowDist = 34 + cruiser.speed * 0.30 + brakingDist;
    if (closestLeadDist < 22) {
      desiredSpeed = 0;
    } else if (closestLeadDist < safeFollowDist + 32) {
      const ratio = Phaser.Math.Clamp((closestLeadDist - 22) / Math.max(24, safeFollowDist + 10), 0, 1);
      desiredSpeed = Math.min(desiredSpeed, leadSpeed + ratio * 75);
      if (closestLeadDist < 55 && Math.abs(wallAvoid.steerBias) < 0.2) {
        diff = Phaser.Math.Angle.Wrap(diff + leadSteer * 0.55);
      }
    }

    if (cruiser.speed < 14 && desiredSpeed > 25) {
      nav.stuckTimer += dt;
      if (nav.stuckTimer > 1.35) {
        nav.recoverTimer = 0.75;
        nav.recoverSteer = wallAvoid.steerBias !== 0 ? -Math.sign(wallAvoid.steerBias) * 0.75 : Math.random() > 0.5 ? 0.75 : -0.75;
        nav.waypoints = [];
        return { throttle: -0.65, steer: nav.recoverSteer, handbrake: false };
      }
    } else {
      nav.stuckTimer = Math.max(0, nav.stuckTimer - dt * 2);
    }

    const speedErr = desiredSpeed - cruiser.speed;
    const throttle =
      desiredSpeed <= 1
        ? cruiser.speed > 8
          ? -0.95
          : 0
        : Math.abs(diff) > 1.65
          ? -0.35
          : speedErr > 25
            ? 0.72
            : speedErr < -20
              ? -0.45
              : 0.22;

    return {
      throttle,
      steer: Phaser.Math.Clamp(diff * 2.25, -1, 1),
      handbrake: desiredSpeed <= 1 && cruiser.speed > 55 && (closestLeadDist < 22 || wallAvoid.blockedCenter),
    };
  }

  private planRouteToNode(
    cruiser: VehicleEntity,
    nav: CruiserNavState,
    goalNodeId: string
  ): void {
    const startNode = this.roadGraph.findNearestNode(cruiser.x, cruiser.y);
    if (!startNode) return;
    const path = this.roadGraph.findRoute(startNode.id, goalNodeId);
    if (path.length >= 2) {
      nav.nodePath = path;
      this.buildPatrolWaypoints(cruiser, nav);
    } else {
      const g = this.roadGraph.getNode(goalNodeId);
      if (g) {
        nav.nodePath = [startNode.id, g.id];
        nav.waypoints = [
          {
            x: g.x,
            y: g.y,
            kind: 'nav_node',
            nodeId: g.id,
            dir: this.closestCardinalDir(Math.atan2(g.y - cruiser.y, g.x - cruiser.x)),
          },
        ];
        nav.waypointIndex = 0;
      }
    }
  }

  private ensureNavState(cruiser: VehicleEntity): CruiserNavState {
    let nav = this.navStates.get(cruiser.id);
    if (!nav) {
      nav = {
        role: this.dispatch.wantedLevel > 0 ? 'pursuit' : 'patrol',
        nodePath: [],
        waypoints: [],
        waypointIndex: 0,
        lastTravelDir: this.closestCardinalDir(cruiser.angle),
        lastTravelVec: { x: Math.cos(cruiser.angle), y: Math.sin(cruiser.angle) },
        stuckTimer: 0,
        recoverTimer: 0,
        recoverSteer: 0,
        routeCooldown: 0,
        targetNodeId: null,
        roadblockPos: null,
      };
      this.planPatrolRoute(cruiser, nav);
      this.navStates.set(cruiser.id, nav);
    }
    return nav;
  }

  private closestCardinalDir(angle: number): CardinalDir {
    let best: CardinalDir = 0;
    let bestDiff = Infinity;
    ([0, Math.PI / 2, Math.PI, -Math.PI / 2] as const).forEach((a, idx) => {
      const diff = Math.abs(Phaser.Math.Angle.Wrap(angle - a));
      if (diff < bestDiff) {
        bestDiff = diff;
        best = idx as CardinalDir;
      }
    });
    return best;
  }

  private planPatrolRoute(cruiser: VehicleEntity, nav: CruiserNavState): void {
    if (this.roadGraph.nodeList.length < 2) {
      nav.nodePath = [];
      nav.waypoints = [];
      nav.waypointIndex = 0;
      return;
    }
    const vx = Math.cos(cruiser.angle);
    const vy = Math.sin(cruiser.angle);

    let startNode = this.roadGraph.nodeList[0];
    let bestScore = Infinity;
    for (const n of this.roadGraph.nodeList) {
      const dx = n.x - cruiser.x;
      const dy = n.y - cruiser.y;
      const dist = Math.hypot(dx, dy);
      const aheadDot = dist > 1 ? (dx * vx + dy * vy) / dist : 1;
      const score = dist + (aheadDot < 0.25 ? 900 : 0);
      if (score < bestScore) {
        bestScore = score;
        startNode = n;
      }
    }

    let behindNodeId: string | undefined;
    for (const edge of startNode.neighbors) {
      const dv = edge.dirVec;
      if (vx * dv.x + vy * dv.y < -0.5) {
        behindNodeId = edge.nodeId;
        break;
      }
    }

    let path: string[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const goalNode = this.roadGraph.pickRandomDestination(startNode.id, 3);
      path = this.roadGraph.findRoute(startNode.id, goalNode.id, behindNodeId);
      if (path.length >= 2) break;
    }

    nav.nodePath =
      path.length >= 2
        ? path
        : [startNode.id, startNode.neighbors[0]?.nodeId ?? startNode.id];

    this.buildPatrolWaypoints(cruiser, nav);
  }

  private extendPatrolRoute(cruiser: VehicleEntity, nav: CruiserNavState): void {
    const lastId = nav.nodePath[nav.nodePath.length - 1];
    const prevId = nav.nodePath.length >= 2 ? nav.nodePath[nav.nodePath.length - 2] : undefined;
    const lastNode =
      this.roadGraph.getNode(lastId) ?? this.roadGraph.findNearestNode(cruiser.x, cruiser.y);
    const prevNode = prevId ? this.roadGraph.getNode(prevId) : undefined;
    const incomingVec = prevNode
      ? this.roadGraph.getUnitVectorBetween(prevNode, lastNode)
      : nav.lastTravelVec;

    let nextPath: string[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const goal = this.roadGraph.pickRandomDestination(lastNode.id, 3);
      nextPath = this.roadGraph.findRoute(lastNode.id, goal.id, prevId);
      if (nextPath.length >= 2) break;
    }

    if (nextPath.length >= 2) {
      nav.nodePath = nextPath;
      this.buildPatrolWaypoints(cruiser, nav, incomingVec);
    } else {
      this.planPatrolRoute(cruiser, nav);
    }
  }

  private buildPatrolWaypoints(
    cruiser: VehicleEntity,
    nav: CruiserNavState,
    incomingVec?: Vec2
  ): void {
    const waypoints: PoliceWaypoint[] = [];
    const path = nav.nodePath;
    if (path.length < 2) {
      nav.waypoints = waypoints;
      nav.waypointIndex = 0;
      return;
    }

    const initialVec: Vec2 = incomingVec ?? { x: Math.cos(cruiser.angle), y: Math.sin(cruiser.angle) };
    const initialDir = this.closestCardinalDir(Math.atan2(initialVec.y, initialVec.x));
    const n0 = this.roadGraph.getNode(path[0])!;
    const headingDot =
      (n0.x - cruiser.x) * Math.cos(cruiser.angle) +
      (n0.y - cruiser.y) * Math.sin(cruiser.angle);
    const startIdx = headingDot < -25 && path.length >= 3 ? 1 : 0;

    for (let i = startIdx; i < path.length - 1; i++) {
      const prev = i > 0 ? this.roadGraph.getNode(path[i - 1]) : undefined;
      const curr = this.roadGraph.getNode(path[i])!;
      const next = this.roadGraph.getNode(path[i + 1])!;
      const inVec = prev ? this.roadGraph.getUnitVectorBetween(prev, curr) : initialVec;
      const inDir = prev ? this.roadGraph.getDirectionBetween(prev, curr) : initialDir;
      const outDir = this.roadGraph.getDirectionBetween(curr, next);

      const inEdge = prev ? this.roadGraph.getEdge(prev.id, curr.id) : undefined;
      const stopPt = this.roadGraph.getStopLinePointAlong(
        prev,
        curr,
        inVec,
        this.roadGraph.getLaneOffsetForEdge(inEdge)
      );
      const distToStop = Math.hypot(stopPt.x - cruiser.x, stopPt.y - cruiser.y);
      const distToCurr = Math.hypot(curr.x - cruiser.x, curr.y - cruiser.y);
      if (i > startIdx || (distToStop > 20 && distToCurr > 60)) {
        waypoints.push({
          x: stopPt.x,
          y: stopPt.y,
          kind: 'stop_line',
          nodeId: curr.id,
          dir: inDir,
        });
      }

      const arcPts = this.roadGraph.buildIntersectionWaypointsAlong(prev, curr, next, initialVec);
      arcPts.forEach((pt, idx) => {
        waypoints.push({
          x: pt.x,
          y: pt.y,
          kind: idx < arcPts.length - 1 ? 'turn_arc' : 'lane_exit',
          nodeId: curr.id,
          dir: outDir,
        });
      });
    }

    const lastNode = this.roadGraph.getNode(path[path.length - 1])!;
    const prevNode = this.roadGraph.getNode(path[path.length - 2])!;
    const finalVec = this.roadGraph.getUnitVectorBetween(prevNode, lastNode);
    const finalDir = this.roadGraph.getDirectionBetween(prevNode, lastNode);
    const finalEdge = this.roadGraph.getEdge(prevNode.id, lastNode.id);
    const finalPt = this.roadGraph.getStopLinePointAlong(
      prevNode,
      lastNode,
      finalVec,
      this.roadGraph.getLaneOffsetForEdge(finalEdge)
    );
    waypoints.push({
      x: finalPt.x,
      y: finalPt.y,
      kind: 'stop_line',
      nodeId: lastNode.id,
      dir: finalDir,
    });

    nav.lastTravelDir = finalDir;
    nav.lastTravelVec = finalVec;
    nav.waypoints = waypoints;
    nav.waypointIndex = 0;
  }

  private computePatrolControls(
    dt: number,
    cruiser: VehicleEntity,
    nav: CruiserNavState,
    allVehicles: VehicleEntity[],
    pedestrians: PedestrianEntity[] = []
  ): VehicleControlInput {
    if (nav.recoverTimer > 0) {
      nav.recoverTimer -= dt;
      if (nav.recoverTimer <= 0) {
        nav.stuckTimer = 0;
        this.planPatrolRoute(cruiser, nav);
      } else {
        return { throttle: -0.65, steer: nav.recoverSteer, handbrake: false };
      }
    }

    if (nav.waypointIndex >= nav.waypoints.length) {
      this.extendPatrolRoute(cruiser, nav);
    }

    let wp = nav.waypoints[nav.waypointIndex];
    if (!wp) return { throttle: 0.3, steer: 0, handbrake: false };

    const fwdX = Math.cos(cruiser.angle);
    const fwdY = Math.sin(cruiser.angle);
    const rightX = -fwdY;
    const rightY = fwdX;

    const distNow = Math.hypot(wp.x - cruiser.x, wp.y - cruiser.y);
    const wpFwdInit = (wp.x - cruiser.x) * fwdX + (wp.y - cruiser.y) * fwdY;
    let canAdvanceStop = true;
    if (wp.kind === 'stop_line' && wpFwdInit >= -8) {
      const sig = this.trafficLights.getVehicleSignal(wp.nodeId, wp.dir);
      if (sig === 'red' || sig === 'yellow') canAdvanceStop = false;
    }

    if (
      (distNow < (wp.kind === 'turn_arc' ? 32 : 24) || (wp.kind === 'stop_line' && wpFwdInit < -8)) &&
      canAdvanceStop
    ) {
      nav.waypointIndex++;
      if (nav.waypointIndex >= nav.waypoints.length) {
        this.extendPatrolRoute(cruiser, nav);
      }
      wp = nav.waypoints[nav.waypointIndex];
      if (!wp) return { throttle: 0.3, steer: 0, handbrake: false };
    }

    const insideIntersection = wp.kind === 'turn_arc' || wp.kind === 'lane_exit';
    const isTurningSoon =
      insideIntersection ||
      Math.abs(Phaser.Math.Angle.Wrap(Math.atan2(wp.y - cruiser.y, wp.x - cruiser.x) - cruiser.angle)) > 0.28;

    let closestLeadDist = Infinity;
    let leadSpeed = 0;
    let crossTrafficYield = false;

    const projSpeed = Math.max(cruiser.speed, 105);
    const myVxProj = cruiser.speed > 20 ? cruiser.vx : fwdX * projSpeed;
    const myVyProj = cruiser.speed > 20 ? cruiser.vy : fwdY * projSpeed;

    for (const other of allVehicles) {
      if (other.id === cruiser.id) continue;
      const dx = other.x - cruiser.x;
      const dy = other.y - cruiser.y;
      if (Math.abs(dx) > 205 || Math.abs(dy) > 205) continue;
      const f = dx * fwdX + dy * fwdY;
      const l = dx * rightX + dy * rightY;
      const minGap = (cruiser.spec.length + other.spec.length) * 0.5;
      const halfW = (cruiser.spec.width + other.spec.width) * 0.5 + (isTurningSoon ? 10 : 7);
      const headingDot = fwdX * Math.cos(other.angle) + fwdY * Math.sin(other.angle);
      if (f > minGap * 0.35 && Math.abs(l) < halfW) {
        const sameLaneHeadOn = Math.abs(l) < (cruiser.spec.width + other.spec.width) * 0.45 + 3;
        if (headingDot < -0.55 && !sameLaneHeadOn && f > 72) continue;
        const net = f - minGap;
        if (net < closestLeadDist) {
          closestLeadDist = net;
          leadSpeed = headingDot > 0.25 ? other.speed : 0;
        }
      }

      if (!crossTrafficYield && f > -10 && Math.hypot(dx, dy) < 185) {
        const safeSep = cruiser.collisionRadius + other.collisionRadius + 14;
        const safeSepSq = safeSep * safeSep;
        for (const t of [0.25, 0.5, 0.75, 1.0]) {
          const sdx = cruiser.x + myVxProj * t - (other.x + other.vx * t);
          const sdy = cruiser.y + myVyProj * t - (other.y + other.vy * t);
          if (sdx * sdx + sdy * sdy < safeSepSq) {
            if (other.speed < 18 || f > 24 || (headingDot > -0.4 && headingDot < 0.55 && other.id < cruiser.id)) {
              crossTrafficYield = true;
            }
            break;
          }
        }
      }
    }

    // Pedestrian yielding on crosswalks and streets during calm patrol
    const pedLookDist = Math.max(92, 48 + cruiser.speed * 0.42);
    let pedHazardDist = Infinity;
    for (let i = 0; i < pedestrians.length; i++) {
      const ped = pedestrians[i];
      if (!ped.alive) continue;
      const dx = ped.x - cruiser.x;
      const dy = ped.y - cruiser.y;
      if (Math.abs(dx) > pedLookDist + 16 || Math.abs(dy) > pedLookDist + 16) continue;
      const f = dx * fwdX + dy * fwdY;
      const l = dx * rightX + dy * rightY;
      if (f > 10 && f < pedLookDist && Math.abs(l) < cruiser.spec.width * 0.75 + 10) {
        pedHazardDist = Math.min(pedHazardDist, f - cruiser.spec.length * 0.5);
      }
    }

    // Solid building / wall / pole awareness so patrolling cruisers stay off corners & facades
    const wallLookDist = Math.max(58, cruiser.spec.length * 0.7 + cruiser.speed * 0.28);
    const nearbyWalls = this.wallQuery(
      cruiser.x + fwdX * wallLookDist * 0.35,
      cruiser.y + fwdY * wallLookDist * 0.35,
      wallLookDist + cruiser.collisionRadius + 24
    );
    let wallSteerBias = 0;
    let wallSpeedCap = Infinity;
    let wallEmergencyStop = false;
    const probeX = cruiser.x + fwdX * (cruiser.spec.length * 0.35);
    const probeY = cruiser.y + fwdY * (cruiser.spec.length * 0.35);

    for (let i = 0; i < nearbyWalls.length; i++) {
      const box = nearbyWalls[i];
      const cx = Phaser.Math.Clamp(probeX, box.x, box.x + box.w);
      const cy = Phaser.Math.Clamp(probeY, box.y, box.y + box.h);
      const dx = cx - cruiser.x;
      const dy = cy - cruiser.y;
      const f = dx * fwdX + dy * fwdY;
      const l = dx * rightX + dy * rightY;
      const frontHalf = cruiser.spec.length * 0.5;
      const safeHalfW = cruiser.spec.width * 0.5 + 7;
      if (f > frontHalf * 0.25 && f < wallLookDist && Math.abs(l) < safeHalfW) {
        const clearance = Math.max(0, f - frontHalf);
        const urgency = 1 - clearance / Math.max(1, wallLookDist - frontHalf);
        wallSteerBias += (l >= 0 ? -1 : 1) * (0.48 + urgency * 0.6);
        if (clearance < 15) {
          wallEmergencyStop = true;
        } else {
          wallSpeedCap = Math.min(wallSpeedCap, Math.max(25, (clearance - 6) * 2.1));
        }
      } else if (f > -frontHalf * 0.4 && f <= frontHalf * 0.45 && Math.abs(l) < safeHalfW + 3) {
        wallSteerBias += (l >= 0 ? -1 : 1) * 0.4;
      }
    }

    const distToWp = Math.hypot(wp.x - cruiser.x, wp.y - cruiser.y);
    const wpFwdNow = (wp.x - cruiser.x) * fwdX + (wp.y - cruiser.y) * fwdY;
    let signalHold = false;
    let signalSlow = false;
    if (wp.kind === 'stop_line' && wpFwdNow >= -8 && distToWp < 125) {
      const sig = this.trafficLights.getVehicleSignal(wp.nodeId, wp.dir);
      if (sig === 'red' || (sig === 'yellow' && distToWp > 26)) {
        signalHold = distToWp < 82;
        signalSlow = true;
      }
    }

    let desiredSpeed = wp.kind === 'turn_arc' ? 128 : 172;
    if (signalSlow) desiredSpeed = Math.min(desiredSpeed, Math.max(0, (distToWp - 18) * 2.2));
    if (signalHold && distToWp < 32) desiredSpeed = 0;
    if (crossTrafficYield) desiredSpeed = Math.min(desiredSpeed, 22);
    if (wallEmergencyStop) desiredSpeed = 0;
    else if (wallSpeedCap < desiredSpeed) desiredSpeed = wallSpeedCap;

    if (pedHazardDist < 90) {
      desiredSpeed =
        pedHazardDist < 26 ? 0 : Math.min(desiredSpeed, Math.max(0, (pedHazardDist - 22) * 1.45));
    }

    const brakingDist = (cruiser.speed * cruiser.speed) / (2 * Math.max(200, cruiser.spec.braking * 0.85));
    const safeFollowDist = 36 + cruiser.speed * 0.30 + brakingDist;
    if (closestLeadDist < 24) {
      desiredSpeed = 0;
    } else if (closestLeadDist < safeFollowDist + 34) {
      const ratio = Phaser.Math.Clamp((closestLeadDist - 22) / Math.max(24, safeFollowDist + 12), 0, 1);
      desiredSpeed = Math.min(desiredSpeed, leadSpeed + ratio * 70);
    }

    const stuckLimit = insideIntersection ? 1.25 : 2.1;
    if (
      !signalHold &&
      ((desiredSpeed > 30 && cruiser.speed < 14) || (insideIntersection && cruiser.speed < 14))
    ) {
      nav.stuckTimer += dt;
      if (nav.stuckTimer > stuckLimit) {
        nav.recoverTimer = 0.85;
        nav.recoverSteer = wallSteerBias !== 0 ? -Math.sign(wallSteerBias) * 0.75 : Math.random() > 0.5 ? 0.7 : -0.7;
        return { throttle: -0.68, steer: nav.recoverSteer, handbrake: false };
      }
    } else {
      nav.stuckTimer = Math.max(0, nav.stuckTimer - dt * 1.5);
    }

    const targetAngle = Math.atan2(wp.y - cruiser.y, wp.x - cruiser.x);
    const diff = Phaser.Math.Angle.Wrap(targetAngle - cruiser.angle);
    const steer = Phaser.Math.Clamp(diff * 2.3 + wallSteerBias * 0.8, -1, 1);

    let throttle = 0;
    let handbrake = false;
    const speedErr = desiredSpeed - cruiser.speed;
    if (desiredSpeed <= 1) {
      throttle = cruiser.speed > 6 ? -1.0 : 0;
      if (cruiser.speed > 55 && (closestLeadDist < 22 || pedHazardDist < 24 || wallEmergencyStop)) {
        handbrake = true;
      }
    } else if (speedErr > 25) throttle = Phaser.Math.Clamp(speedErr / 90, 0.25, 0.78);
    else if (speedErr < -18) throttle = Phaser.Math.Clamp(speedErr / 80, -0.95, -0.15);
    else throttle = 0.12;

    return { throttle, steer, handbrake };
  }

  private spawnCruiserNear(
    anchorX: number,
    anchorY: number,
    playerX: number,
    playerY: number,
    allVehicles: VehicleEntity[],
    alertMode: boolean
  ): void {
    if (this.roadGraph.nodeList.length < 2) return;
    const rc = this.map.roadCenters;
    let sx = 0;
    let sy = 0;
    let angle = 0;
    let found = false;

    const isValidCruiserSpawn = (candX: number, candY: number): boolean => {
      const dist = Math.hypot(candX - anchorX, candY - anchorY);
      const distFromPlayer = Math.hypot(candX - playerX, candY - playerY);
      if (dist < 420 || dist > 1250 || distFromPlayer < 450) return false;
      for (const v of allVehicles) {
        if (Math.hypot(v.x - candX, v.y - candY) < 120) return false;
      }
      return true;
    };

    if (rc.length >= 2) {
      const validX = rc.filter((x) => Math.abs(x - anchorX) < 1050);
      const validY = rc.filter((y) => Math.abs(y - anchorY) < 1050);
      if (validX.length === 0 || validY.length === 0) return;

      const pickMidBlockCoord = (nearCoord: number): number | null => {
        const blocks: number[] = [];
        for (let i = 0; i < rc.length - 1; i++) {
          const mid = (rc[i] + rc[i + 1]) * 0.5 + (Math.random() - 0.5) * 90;
          if (Math.abs(mid - nearCoord) < 1020) blocks.push(mid);
        }
        if (blocks.length === 0) return null;
        return blocks[Math.floor(Math.random() * blocks.length)];
      };

      for (let attempt = 0; attempt < 8; attempt++) {
        const horizontal = Math.random() > 0.5;
        let cx = 0;
        let cy = 0;
        let cAngle = 0;
        if (horizontal) {
          const ry = validY[Math.floor(Math.random() * validY.length)];
          const midX = pickMidBlockCoord(anchorX);
          if (midX === null) continue;
          const goRight = Math.random() > 0.5;
          cx = midX;
          cy = goRight ? ry + 26 : ry - 26;
          cAngle = goRight ? 0 : Math.PI;
        } else {
          const rx = validX[Math.floor(Math.random() * validX.length)];
          const midY = pickMidBlockCoord(anchorY);
          if (midY === null) continue;
          const goDown = Math.random() > 0.5;
          cx = goDown ? rx - 26 : rx + 26;
          cy = midY;
          cAngle = goDown ? Math.PI / 2 : -Math.PI / 2;
        }
        if (isValidCruiserSpawn(cx, cy)) {
          sx = cx;
          sy = cy;
          angle = cAngle;
          found = true;
          break;
        }
      }
    } else {
      const ringCandidates = this.roadGraph.nodeList.filter((n) => {
        if (n.neighbors.length === 0) return false;
        const dA = Math.hypot(n.x - anchorX, n.y - anchorY);
        const dP = Math.hypot(n.x - playerX, n.y - playerY);
        return dA >= 400 && dA <= 1180 && dP >= 430;
      });
      const fallbackCandidates =
        ringCandidates.length > 0
          ? ringCandidates
          : this.roadGraph.nodeList.filter(
              (n) => n.neighbors.length > 0 && Math.hypot(n.x - anchorX, n.y - anchorY) <= 1300
            );
      if (fallbackCandidates.length === 0) return;

      for (let attempt = 0; attempt < 12; attempt++) {
        const nA = fallbackCandidates[Math.floor(Math.random() * fallbackCandidates.length)];
        const edge = nA.neighbors[Math.floor(Math.random() * nA.neighbors.length)];
        const nB = this.roadGraph.getNode(edge.nodeId);
        if (!nB) continue;
        const dx = nB.x - nA.x;
        const dy = nB.y - nA.y;
        if (Math.hypot(dx, dy) < 60) continue;
        const cAngle = Math.atan2(dy, dx);
        const rightX = -Math.sin(cAngle);
        const rightY = Math.cos(cAngle);
        const laneOff = this.roadGraph.getLaneOffsetForEdge(edge);
        const cx = nA.x + dx * 0.5 + rightX * laneOff;
        const cy = nA.y + dy * 0.5 + rightY * laneOff;
        if (isValidCruiserSpawn(cx, cy)) {
          sx = cx;
          sy = cy;
          angle = cAngle;
          found = true;
          break;
        }
      }
    }

    if (!found) return;

    const useTrailblazer =
      this.dispatch.wantedLevel >= 2 && (this.cruisers.length % 2 === 1 || this.dispatch.wantedLevel >= 4);
    const cruiserSpec = useTrailblazer
      ? VEHICLE_CATALOG.viatura_trailblazer
      : VEHICLE_CATALOG.viatura_brigada_militar;
    const cruiser = new VehicleEntity(
      this.scene,
      `copcar_${this.nextId++}`,
      cruiserSpec,
      sx,
      sy,
      angle,
      'police'
    );
    cruiser.sirenActive = alertMode;
    this.cruisers.push(cruiser);
    this.ensureNavState(cruiser);
    if (this.dispatch.wantedLevel > 0) {
      this.roleAssignCooldown = 0;
    }
  }

  private spawnOfficerNear(anchorX: number, anchorY: number, playerX: number, playerY: number): void {
    // Prefer spawning on real pedestrian sidewalk nodes outside buildings and out of player LOS
    const nearPedNodes = this.pedGraph.nodeList.filter((n) => {
      const d = Math.hypot(n.x - anchorX, n.y - anchorY);
      const dp = Math.hypot(n.x - playerX, n.y - playerY);
      return d >= 340 && d <= 680 && dp >= 420;
    });
    let ox = 0;
    let oy = 0;
    let found = false;
    if (nearPedNodes.length > 0) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const pick = nearPedNodes[Math.floor(Math.random() * nearPedNodes.length)];
        if (!hasLineOfSight(pick.x, pick.y, playerX, playerY, this.wallQuery)) {
          ox = pick.x;
          oy = pick.y;
          found = true;
          break;
        }
      }
    }
    if (!found) {
      for (let attempt = 0; attempt < 6; attempt++) {
        const a = Math.random() * Math.PI * 2;
        const dist = 460 + Math.random() * 140;
        const cx = Phaser.Math.Clamp(anchorX + Math.cos(a) * dist, 60, this.map.width - 60);
        const cy = Phaser.Math.Clamp(anchorY + Math.sin(a) * dist, 60, this.map.height - 60);
        if (Math.hypot(cx - playerX, cy - playerY) >= 420 && !hasLineOfSight(cx, cy, playerX, playerY, this.wallQuery)) {
          ox = cx;
          oy = cy;
          found = true;
          break;
        }
      }
    }
    if (!found) return;
    const useTacSpawn =
      this.dispatch.wantedLevel >= 4 || (this.dispatch.wantedLevel >= 3 && Math.random() < 0.6);
    this.officers.push(
      new PoliceEntity(
        this.scene,
        `cop_${this.nextId++}`,
        'police',
        ox,
        oy,
        useTacSpawn ? 85 : 65,
        useTacSpawn ? 'prof_police_tactical' : 'prof_police_patrol'
      )
    );
  }

  clearAll(): void {
    for (const c of this.cruisers) c.destroy();
    for (const o of this.officers) o.destroy();
    this.clearRoadblocks();
    this.cruisers = [];
    this.navStates.clear();
    this.officers = [];
    this.witnessSys.clearPending();
    this.clearWanted();
  }
}
