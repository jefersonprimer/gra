import Phaser from 'phaser';
import { SpatialGrid } from '../../engine/physics/SpatialGrid';
import { resolveCircleVsRects } from '../../engine/physics/CollisionResolver';
import { PedestrianEntity } from '../../entities/pedestrian/PedestrianEntity';
import type { VehicleEntity } from '../../entities/vehicle/VehicleEntity';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import { getDistrictAt } from '../../world/maps/CityGenerator';
import type { RegionManager } from '../../world/RegionManager';
import type { TrafficLightSystem } from '../traffic/TrafficLightSystem';
import { worldEnvironment } from '../WorldEnvironment/WorldEnvironmentManager';
import { CIVILIAN_ARCHETYPE_IDS } from '../characters/CharacterCatalog';
import { PedestrianGraph } from './PedestrianGraph';

const AMBIENT_POOL: string[] = [
  ...CIVILIAN_ARCHETYPE_IDS,
  'prof_urban_worker',
  'prof_urban_worker',
  'prof_police_patrol',
  'prof_paramedic',
  'prof_firefighter',
];

export class PedestrianSystem {
  private scene: Phaser.Scene;
  private map: CityMapData;
  private regionManager: RegionManager;
  private pedGraph: PedestrianGraph;
  private trafficLights: TrafficLightSystem;
  private pedGrid = new SpatialGrid<PedestrianEntity>(140);

  private pedestrians: PedestrianEntity[] = [];
  private maxActive = 30;
  private nextId = 1;
  private spawnTimer = 0;
  private deadTimers = new Map<string, number>();
  private stuckTrackers = new Map<string, { lastX: number; lastY: number; timer: number }>();

  constructor(
    scene: Phaser.Scene,
    map: CityMapData,
    regionManager: RegionManager,
    trafficLights: TrafficLightSystem
  ) {
    this.scene = scene;
    this.map = map;
    this.regionManager = regionManager;
    this.trafficLights = trafficLights;
    this.pedGraph = new PedestrianGraph(map);
    this.spawnPlacedNpcs();
  }

  spawnPlacedNpcs(): void {
    const placedList = this.map.npcs;
    if (!placedList || placedList.length === 0) return;
    for (const npc of placedList) {
      if (this.pedestrians.some((p) => p.placedId === npc.id)) continue;
      const personality = npc.behavior === 'patrol' ? 'commuter' : 'stroller';
      const ped = new PedestrianEntity(
        this.scene,
        `npc_${npc.id}`,
        npc.kind,
        npc.x,
        npc.y,
        personality
      );
      ped.placedId = npc.id;
      ped.fixedGuard = npc.behavior === 'guard';
      ped.spawnOrigin = { x: npc.x, y: npc.y };
      ped.spawnAngle = npc.angle;
      ped.angle = npc.angle;
      ped.sprite.setRotation(npc.angle);
      if (!ped.fixedGuard) {
        const nearest = this.pedGraph.findNearestNode(npc.x, npc.y);
        if (nearest) this.assignNewRoute(ped, nearest.id);
      }
      this.pedestrians.push(ped);
    }
  }

  getAll(): PedestrianEntity[] {
    return this.pedestrians;
  }

  scareNear(x: number, y: number, radius: number): void {
    const rSq = radius * radius;
    for (const p of this.pedestrians) {
      if (!p.alive) continue;
      const dx = p.x - x;
      const dy = p.y - y;
      if (dx * dx + dy * dy <= rSq) {
        p.scareFrom(x, y, 5.0);
      }
    }
  }

  notifyAccidentNear(x: number, y: number, radius = 240): void {
    const rSq = radius * radius;
    for (const p of this.pedestrians) {
      if (!p.alive || p.isIncapacitated) continue;
      const dx = p.x - x;
      const dy = p.y - y;
      const dSq = dx * dx + dy * dy;
      if (dSq < rSq * 0.25) {
        p.scareFrom(x, y, 3.2);
      } else if (dSq < rSq) {
        p.reactToEvent(x, y, 2.2);
      }
    }
  }

  notifyHornNear(x: number, y: number, radius = 155): void {
    const rSq = radius * radius;
    for (const p of this.pedestrians) {
      if (!p.alive || p.isIncapacitated) continue;
      const dx = p.x - x;
      const dy = p.y - y;
      const dSq = dx * dx + dy * dy;
      if (dSq <= rSq) {
        if (dSq < rSq * 0.35 && (p.state === 'Crossing' || Math.random() < 0.4)) {
          p.scareFrom(x, y, 1.8);
        } else if (p.subAnimTimer <= 0 && p.fleeTimer <= 0) {
          p.triggerCrouchReact(x, y, 1.0);
        }
      }
    }
  }

  removePedestrianById(id: string): boolean {
    const idx = this.pedestrians.findIndex((p) => p.id === id);
    if (idx < 0) return false;
    const p = this.pedestrians[idx];
    this.deadTimers.delete(p.id);
    this.stuckTrackers.delete(p.id);
    p.destroy();
    this.pedestrians.splice(idx, 1);
    return true;
  }

  spawnDisplacedDriver(params: {
    archetypeId: string;
    vehX: number;
    vehY: number;
    vehAngle: number;
    vehWidth: number;
    vehSpeed: number;
    threatX: number;
    threatY: number;
    isMotorcycle: boolean;
  }): PedestrianEntity {
    const sideAngle = params.vehAngle - Math.PI / 2;
    const offsetDist = params.vehWidth * 0.72 + 12;
    let sx = Phaser.Math.Clamp(
      params.vehX + Math.cos(sideAngle) * offsetDist,
      24,
      this.map.width - 24
    );
    let sy = Phaser.Math.Clamp(
      params.vehY + Math.sin(sideAngle) * offsetDist,
      24,
      this.map.height - 24
    );

    const nearbyWalls = this.regionManager.queryNearbySolidBuildings(sx, sy, 28);
    const wallFix = resolveCircleVsRects(sx, sy, 9, nearbyWalls);
    if (wallFix.collided) {
      sx = Phaser.Math.Clamp(sx + wallFix.pushX, 24, this.map.width - 24);
      sy = Phaser.Math.Clamp(sy + wallFix.pushY, 24, this.map.height - 24);
    }

    const ped = new PedestrianEntity(
      this.scene,
      `ped_${this.nextId++}`,
      params.archetypeId,
      sx,
      sy,
      'commuter'
    );
    ped.angle = Math.atan2(sy - params.vehY, sx - params.vehX);
    ped.vx = Math.cos(sideAngle) * 115;
    ped.vy = Math.sin(sideAngle) * 115;
    this.ensureRoute(ped);

    // Scare BEFORE impact so fleeTimer persists through any knockback/getting_up recovery
    ped.scareFrom(params.threatX, params.threatY, 6.0);

    if ((params.isMotorcycle && params.vehSpeed > 38) || params.vehSpeed > 85) {
      ped.applyVehicleImpact(
        Math.cos(sideAngle),
        Math.sin(sideAngle),
        Phaser.Math.Clamp(params.vehSpeed * 0.8, 92, 180),
        0.85,
        0
      );
    }

    this.pedestrians.push(ped);
    return ped;
  }

  update(
    dt: number,
    focusX: number,
    focusY: number,
    playerX: number,
    playerY: number,
    vehicles: VehicleEntity[],
    policeCruisers: VehicleEntity[],
    avoidZones: Array<{ x: number; y: number; radius: number }> = []
  ): void {
    // 1. Spawn pedestrians on active sidewalk corners (scaled by weather & night crowd factor)
    const npcWeather = worldEnvironment.getNpcWeatherBehavior();
    const effectiveMaxActive = Math.max(8, Math.round(this.maxActive * npcWeather.crowdDensityFactor));
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0 && this.pedestrians.length < effectiveMaxActive) {
      this.spawnTimer = 0.22;
      this.trySpawnNear(focusX, focusY);
    }

    // 2. Populate spatial grid for O(1) social/avoidance perception
    this.pedGrid.clear();
    for (let i = 0; i < this.pedestrians.length; i++) {
      if (this.pedestrians[i].alive) {
        this.pedGrid.insert(this.pedestrians[i]);
      }
    }

    const allVehicles = [...vehicles, ...policeCruisers];

    const wallLookup = (qx: number, qy: number, qr: number) =>
      this.regionManager.queryNearbySolidBuildings(qx, qy, qr);

    // 3. Update pedestrian AI & ragdoll/knockback physics with LOD
    for (let i = this.pedestrians.length - 1; i >= 0; i--) {
      const p = this.pedestrians[i];
      const distFocus = Math.hypot(p.x - focusX, p.y - focusY);

      // Step physics (gravity, ground clamp, ragdoll, getting_up) even when knocked down or dead
      p.stepPhysics(dt, this.map.width, this.map.height, wallLookup);

      if (!p.alive) {
        this.stuckTrackers.delete(p.id);
        const t = (this.deadTimers.get(p.id) ?? 0) + dt;
        this.deadTimers.set(p.id, t);
        const maxDeadTime = p.protectedByEmergency ? 65 : 15;
        const maxDeadDist = p.protectedByEmergency ? 2400 : 1100;
        if (t > maxDeadTime || distFocus > maxDeadDist) {
          this.deadTimers.delete(p.id);
          p.destroy();
          this.pedestrians.splice(i, 1);
        }
        continue;
      }

      if (distFocus > (p.placedId || p.protectedByEmergency ? 2400 : 1150)) {
        this.stuckTrackers.delete(p.id);
        p.destroy();
        this.pedestrians.splice(i, 1);
        continue;
      }

      if (p.isIncapacitated) {
        continue;
      }

      if (p.arrested) {
        p.applyMotion(dt, 0, 0, this.map.width, this.map.height, p.lookAngle);
        continue;
      }

      if (p.protectedByEmergency && p.emergencyRole !== 'civilian') {
        continue;
      }

      const nearbyWalls = this.regionManager.queryNearbySolidBuildings(p.x, p.y, 32);

      if (distFocus < 760) {
        this.updateNearPedestrian(dt, p, playerX, playerY, allVehicles, nearbyWalls, avoidZones);
      } else if (!p.fixedGuard) {
        this.updateDistantPedestrian(dt, p);
      }

      // Resolve any solid building/pole edge touches smoothly without trapping
      const res = resolveCircleVsRects(p.x, p.y, p.radius, nearbyWalls);
      if (res.collided) {
        p.x += res.pushX;
        p.y += res.pushY;
        p.sprite.setPosition(p.x, p.y);
      }
    }
  }

  private updateDistantPedestrian(dt: number, p: PedestrianEntity): void {
    this.ensureRoute(p);
    const targetNode = this.pedGraph.getNode(p.routeNodeIds[p.routeIndex]);
    if (!targetNode) return;

    const dx = targetNode.x - p.x;
    const dy = targetNode.y - p.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 14) {
      p.routeIndex++;
      if (p.routeIndex >= p.routeNodeIds.length) {
        this.assignNewRoute(p, targetNode.id);
      }
      return;
    }

    const walkSpeed = p.baseWalkSpeed * worldEnvironment.getNpcWeatherBehavior().walkSpeedMult;
    p.applyMotion(
      dt,
      (dx / dist) * walkSpeed,
      (dy / dist) * walkSpeed,
      this.map.width,
      this.map.height
    );
  }

  private updateNearPedestrian(
    dt: number,
    p: PedestrianEntity,
    playerX: number,
    playerY: number,
    vehicles: VehicleEntity[],
    nearbyWalls: Array<{ x: number; y: number; w: number; h: number }>,
    avoidZones: Array<{ x: number; y: number; radius: number }>
  ): void {
    this.ensureRoute(p);
    if (p.chatCooldown > 0) p.chatCooldown -= dt;

    for (let z = 0; z < avoidZones.length; z++) {
      const zone = avoidZones[z];
      const dz = Math.hypot(p.x - zone.x, p.y - zone.y);
      if (dz < zone.radius) {
        p.scareFrom(zone.x, zone.y, 2.2);
        break;
      }
    }

    // 1. Panic / Fleeing takes top priority
    if (p.fleeTimer > 0) {
      p.fleeTimer -= dt;
      p.state = 'Fleeing';
      const dx = p.x - p.fleeFromX;
      const dy = p.y - p.fleeFromY;
      const len = Math.hypot(dx, dy) || 1;
      const sep = this.computeAvoidanceVector(p, playerX, playerY, vehicles, nearbyWalls, dx / len, dy / len);
      const vx = (dx / len) * 145 + sep.x * 55;
      const vy = (dy / len) * 145 + sep.y * 55;
      p.applyMotion(dt, vx, vy, this.map.width, this.map.height);
      if (p.fleeTimer <= 0) {
        p.state = 'Walking';
        const nearest = this.pedGraph.findNearestNode(p.x, p.y);
        if (nearest) this.assignNewRoute(p, nearest.id);
      }
      return;
    }

    // 2. Reacting to nearby police sirens, police presence, or reckless speeding cars
    for (let v = 0; v < vehicles.length; v++) {
      const veh = vehicles[v];
      const dv = Math.hypot(veh.x - p.x, veh.y - p.y);
      if (dv < 95 && veh.speed > 210) {
        p.scareFrom(veh.x, veh.y, 2.8);
        return;
      }
      if (veh.sirenActive && dv < 185 && p.reactTimer <= 0) {
        p.reactToEvent(veh.x, veh.y, 1.5);
      }
    }

    if (p.subAnimTimer > 0) {
      p.subAnimTimer -= dt;
      p.applyMotion(dt, 0, 0, this.map.width, this.map.height, p.lookAngle);
      if (p.subAnimTimer <= 0) p.state = 'Walking';
      return;
    }

    if (p.reactTimer > 0) {
      p.reactTimer -= dt;
      p.state = 'Reacting';
      p.applyMotion(dt, 0, 0, this.map.width, this.map.height, p.lookAngle);
      if (p.reactTimer <= 0) p.state = 'Walking';
      return;
    }

    // 3. Window Shopping / Chatting pause states
    if (p.pauseTimer > 0) {
      p.pauseTimer -= dt;
      p.applyMotion(dt, 0, 0, this.map.width, this.map.height, p.lookAngle);
      if (p.pauseTimer <= 0) {
        p.chatPartnerId = null;
        p.state = 'Walking';
      }
      return;
    }

    // 3b. Fixed Guard NPCs placed in the editor hold post & return after fleeing
    if (p.fixedGuard && p.spawnOrigin) {
      const gx = p.spawnOrigin.x - p.x;
      const gy = p.spawnOrigin.y - p.y;
      const gd = Math.hypot(gx, gy);
      if (gd > 8) {
        p.state = 'Walking';
        p.applyMotion(dt, (gx / gd) * 52, (gy / gd) * 52, this.map.width, this.map.height);
      } else {
        p.state = 'WindowShopping';
        p.applyMotion(dt, 0, 0, this.map.width, this.map.height, p.spawnAngle);
      }
      return;
    }

    // Check current & next node on sidewalk/crosswalk route
    const currIdx = Math.max(0, p.routeIndex - 1);
    const prevNode = this.pedGraph.getNode(p.routeNodeIds[currIdx]);
    const targetNode = this.pedGraph.getNode(p.routeNodeIds[p.routeIndex]);
    if (!targetNode) return;

    const edge = prevNode?.edges.find((e) => e.toId === targetNode.id);
    const isCrosswalk = edge?.kind === 'crosswalk';

    const dx = targetNode.x - p.x;
    const dy = targetNode.y - p.y;
    const distToTarget = Math.hypot(dx, dy);

    // 4. Crosswalk Signal & Traffic Check before stepping onto street
    if (isCrosswalk && edge && edge.crossingAxis) {
      const distFromCurbStart = prevNode
        ? Math.hypot(p.x - prevNode.x, p.y - prevNode.y)
        : 0;
      const nearCurbEntry =
        distFromCurbStart < Math.max(26, edge.length * 0.34) && distToTarget > 24;

      if (nearCurbEntry) {
        const signalWalk = edge.intersectionId
          ? this.trafficLights.canPedestrianCross(edge.intersectionId, edge.crossingAxis)
          : true;
        const carDanger = this.hasApproachingVehicle(p, targetNode.x, targetNode.y, vehicles);
        if (!signalWalk || carDanger) {
          p.state = 'WaitingLight';
          p.applyMotion(
            dt,
            0,
            0,
            this.map.width,
            this.map.height,
            Math.atan2(dy, dx)
          );
          return;
        }
      }
      p.state = 'Crossing';
    } else {
      p.state = 'Walking';
    }

    // 5. Reached sidewalk corner node -> transition & trigger contextual human behavior
    if (distToTarget < 13) {
      p.routeIndex++;
      if (p.routeIndex >= p.routeNodeIds.length) {
        this.assignNewRoute(p, targetNode.id);
      } else if (!isCrosswalk && !worldEnvironment.getNpcWeatherBehavior().skipIdlePauses) {
        const districtId = getDistrictAt(p.x, p.y, this.map).id;
        // Shoppers/strollers occasionally stop to look at storefronts or parks
        if (
          (p.personality === 'shopper' || p.personality === 'stroller') &&
          (districtId === 'commercial' || districtId === 'downtown' || districtId === 'residential') &&
          Math.random() < 0.24
        ) {
          p.state = 'WindowShopping';
          p.pauseTimer = 2.2 + Math.random() * 2.5;
          p.lookAngle = p.angle + (Math.random() > 0.5 ? Math.PI / 2 : -Math.PI / 2);
          return;
        }
      }
      return;
    }

    // 6. Social Chatting or Waving check with another nearby pedestrian on sidewalk (skipped in rain/storm)
    if (
      !isCrosswalk &&
      !worldEnvironment.getNpcWeatherBehavior().skipIdlePauses &&
      p.personality === 'social' &&
      p.chatCooldown <= 0
    ) {
      const neighbors = this.pedGrid.queryRadius(p.x, p.y, 44);
      for (const other of neighbors) {
        if (
          other.id !== p.id &&
          other.alive &&
          !other.isIncapacitated &&
          other.state === 'Walking' &&
          other.chatCooldown <= 0 &&
          other.fleeTimer <= 0
        ) {
          const distPeer = Math.hypot(other.x - p.x, other.y - p.y);
          if (distPeer <= 32 && Math.random() < 0.045) {
            const dur = 2.8 + Math.random() * 2.4;
            p.state = 'Chatting';
            p.pauseTimer = dur;
            p.chatCooldown = 14;
            p.lookAngle = Math.atan2(other.y - p.y, other.x - p.x);

            other.state = 'Chatting';
            other.pauseTimer = dur;
            other.chatCooldown = 14;
            other.lookAngle = Math.atan2(p.y - other.y, p.x - other.x);
            return;
          } else if (distPeer > 32 && Math.random() < 0.018) {
            p.triggerWave(other.x, other.y, 1.25);
            p.chatCooldown = 10;
            other.triggerWave(p.x, p.y, 1.25);
            other.chatCooldown = 10;
            return;
          }
        }
      }
    }

    // 7. Social & Obstacle Avoidance Steering
    const dirX = dx / distToTarget;
    const dirY = dy / distToTarget;
    const weatherSpeedMult = worldEnvironment.getNpcWeatherBehavior().walkSpeedMult;
    const desiredSpeed =
      (isCrosswalk ? Math.max(72, p.baseWalkSpeed * 1.32) : p.baseWalkSpeed) * weatherSpeedMult;
    const avoid = this.computeAvoidanceVector(p, playerX, playerY, vehicles, nearbyWalls, dirX, dirY);

    if (isCrosswalk) {
      // Keep pedestrians aligned straight along the zebra stripes instead of drifting into intersections
      const along = avoid.x * dirX + avoid.y * dirY;
      const latX = avoid.x - dirX * along;
      const latY = avoid.y - dirY * along;
      avoid.x = dirX * Math.max(-0.4, along * 0.65) + latX * 0.25;
      avoid.y = dirY * Math.max(-0.4, along * 0.65) + latY * 0.25;
    } else if (Math.hypot(avoid.x, avoid.y) > 0.15) {
      p.state = 'Avoiding';
    }

    // Anti-stuck check: if pedestrian makes almost no progress while walking/crossing, sidestep or advance waypoint
    let tracker = this.stuckTrackers.get(p.id);
    if (!tracker) {
      tracker = { lastX: p.x, lastY: p.y, timer: 0 };
      this.stuckTrackers.set(p.id, tracker);
    }
    if (Math.hypot(p.x - tracker.lastX, p.y - tracker.lastY) < 4) {
      tracker.timer += dt;
      if (tracker.timer > 0.85) {
        tracker.timer = 0;
        if (distToTarget < 24) {
          p.routeIndex++;
          if (p.routeIndex >= p.routeNodeIds.length) {
            this.assignNewRoute(p, targetNode.id);
          }
          return;
        }
        // Apply clean perpendicular sidestep around obstacle (gentler on crosswalks)
        const sideGain = isCrosswalk ? 0.45 : 1.5;
        avoid.x += -dirY * sideGain;
        avoid.y += dirX * sideGain;
      }
    } else {
      tracker.lastX = p.x;
      tracker.lastY = p.y;
      tracker.timer = 0;
    }

    const vx = dirX * desiredSpeed + avoid.x * 64;
    const vy = dirY * desiredSpeed + avoid.y * 64;
    p.applyMotion(dt, vx, vy, this.map.width, this.map.height);
  }

  private computeAvoidanceVector(
    p: PedestrianEntity,
    playerX: number,
    playerY: number,
    vehicles: VehicleEntity[],
    nearbyWalls: Array<{ x: number; y: number; w: number; h: number }>,
    dirX = 0,
    dirY = 0
  ): { x: number; y: number } {
    let ax = 0;
    let ay = 0;

    const addRepulsionWithSidestep = (obsX: number, obsY: number, safeR: number, weight: number) => {
      const dx = p.x - obsX;
      const dy = p.y - obsY;
      const d = Math.hypot(dx, dy);
      if (d <= 0.01 || d >= safeR) return;

      const push = ((safeR - d) / safeR) * weight;
      const nx = dx / d;
      const ny = dy / d;
      ax += nx * push;
      ay += ny * push;

      // Add perpendicular tangential sidestep if obstacle blocks forward travel
      const headOn = -(nx * dirX + ny * dirY);
      if (headOn > 0.25) {
        const cross = -ny * dirX + nx * dirY;
        const side = cross >= 0 ? 1 : -1;
        ax += -ny * side * push * 1.35;
        ay += nx * side * push * 1.35;
      }
    };

    // Avoid small urban props (traffic lights, streetlights, hydrants, benches, trees) cleanly
    for (let i = 0; i < nearbyWalls.length; i++) {
      const box = nearbyWalls[i];
      if (box.w <= 20 && box.h <= 20) {
        const cx = box.x + box.w * 0.5;
        const cy = box.y + box.h * 0.5;
        const obsR = Math.max(box.w, box.h) * 0.5;
        addRepulsionWithSidestep(cx, cy, obsR + p.radius + 11, 1.9);
      }
    }

    // Avoid other pedestrians smoothly
    const peers = this.pedGrid.queryRadius(p.x, p.y, 28);
    for (let i = 0; i < peers.length; i++) {
      const other = peers[i];
      if (other.id === p.id) continue;
      addRepulsionWithSidestep(other.x, other.y, 24, 1.0);
    }

    // Avoid player on foot
    addRepulsionWithSidestep(playerX, playerY, 30, 1.4);

    // Avoid stopped/parked vehicles near sidewalk
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      addRepulsionWithSidestep(v.x, v.y, v.collisionRadius + 18, 1.6);
    }

    return { x: ax, y: ay };
  }

  private hasApproachingVehicle(
    p: PedestrianEntity,
    crossDestX: number,
    crossDestY: number,
    vehicles: VehicleEntity[]
  ): boolean {
    const midX = (p.x + crossDestX) * 0.5;
    const midY = (p.y + crossDestY) * 0.5;
    const crossLen = Math.hypot(crossDestX - p.x, crossDestY - p.y);
    const halfCorridor = Math.max(24, crossLen * 0.52);

    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      if (v.destroyed) continue;
      const dx = midX - v.x;
      const dy = midY - v.y;
      const dist = Math.hypot(dx, dy);
      const dangerDist = Math.max(115, v.speed * 0.72 + 48);
      if (dist < dangerDist && v.speed > 24) {
        const vx = Math.cos(v.angle);
        const vy = Math.sin(v.angle);
        const fwdDot = vx * dx + vy * dy;
        const latDist = Math.abs(-vy * dx + vx * dy);
        if (fwdDot > -12 && latDist <= halfCorridor + v.spec.width * 0.6) {
          return true;
        }
      }
    }
    return false;
  }

  private ensureRoute(p: PedestrianEntity): void {
    if (p.routeNodeIds.length > 0 && p.routeIndex < p.routeNodeIds.length) return;
    const nearest = this.pedGraph.findNearestNode(p.x, p.y);
    if (nearest) this.assignNewRoute(p, nearest.id);
  }

  private assignNewRoute(p: PedestrianEntity, fromNodeId: string): void {
    const fromNode = this.pedGraph.getNode(fromNodeId) ?? this.pedGraph.nodeList[0];
    if (!fromNode) return;
    let route: string[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const goal = this.pedGraph.pickRandomGoal(fromNode);
      route = this.pedGraph.findRoute(fromNode.id, goal.id);
      if (route.length >= 2) break;
    }
    if (route.length >= 2) {
      p.routeNodeIds = route;
      p.routeIndex = 1;
    } else if (fromNode.edges.length > 0) {
      const edge = fromNode.edges[Math.floor(Math.random() * fromNode.edges.length)];
      p.routeNodeIds = [fromNode.id, edge.toId];
      p.routeIndex = 1;
    }
  }

  private trySpawnNear(focusX: number, focusY: number): void {
    if (this.pedGraph.nodeList.length < 2) return;
    const candidates = this.pedGraph.nodeList.filter((n) => {
      if (!this.regionManager.isRegionActive(n.regionX, n.regionY)) return false;
      const d = Math.hypot(n.x - focusX, n.y - focusY);
      return d > 240 && d < 880;
    });

    if (candidates.length === 0) return;
    const startNode = candidates[Math.floor(Math.random() * candidates.length)];

    // Spawn slightly along a sidewalk edge from the corner so pedestrians aren't clustered on corners
    const sidewalkEdges = startNode.edges.filter((e) => e.kind === 'sidewalk');
    const chosenEdge =
      sidewalkEdges.length > 0
        ? sidewalkEdges[Math.floor(Math.random() * sidewalkEdges.length)]
        : startNode.edges[0];
    const nextNode = chosenEdge ? this.pedGraph.getNode(chosenEdge.toId) : undefined;

    const t = nextNode ? 0.15 + Math.random() * 0.7 : 0;
    const sx = nextNode ? Phaser.Math.Linear(startNode.x, nextNode.x, t) : startNode.x;
    const sy = nextNode ? Phaser.Math.Linear(startNode.y, nextNode.y, t) : startNode.y;

    if (Math.hypot(sx - focusX, sy - focusY) < 230) return;

    const variant = AMBIENT_POOL[Math.floor(Math.random() * AMBIENT_POOL.length)];
    const ped = new PedestrianEntity(this.scene, `ped_${this.nextId++}`, variant, sx, sy);
    if (nextNode) {
      this.assignNewRoute(ped, nextNode.id);
    }
    this.pedestrians.push(ped);
  }

  clearAll(): void {
    for (const p of this.pedestrians) p.destroy();
    this.pedestrians = [];
    this.deadTimers.clear();
    this.stuckTrackers.clear();
  }

  private get randomPedCount(): number {
    let count = 0;
    for (const p of this.pedestrians) {
      if (!p.placedId) count++;
    }
    return count;
  }
}
