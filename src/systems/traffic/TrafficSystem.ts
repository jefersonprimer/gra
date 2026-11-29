import Phaser from 'phaser';
import type { Vec2 } from '../../engine/core/Types';
import { SpatialGrid } from '../../engine/physics/SpatialGrid';
import type { PedestrianEntity } from '../../entities/pedestrian/PedestrianEntity';
import { VehicleEntity, type VehicleControlInput } from '../../entities/vehicle/VehicleEntity';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import type { RegionManager } from '../../world/RegionManager';
import { CIVILIAN_TRAFFIC_POOL, VEHICLE_CATALOG } from '../vehicles/VehicleCatalog';
import {
  RoadGraph,
  type CardinalDir,
} from './RoadGraph';
import type { TrafficLightSystem } from './TrafficLightSystem';
import { worldEnvironment } from '../WorldEnvironment/WorldEnvironmentManager';

export type DriverBehaviorState =
  | 'Driving'
  | 'Following'
  | 'Braking'
  | 'Stopped'
  | 'Turning'
  | 'Yielding'
  | 'ChangingLane'
  | 'Avoiding'
  | 'Recovering';

export type DriverPersonality = 'cautious' | 'normal' | 'aggressive';

interface RouteWaypoint {
  x: number;
  y: number;
  kind: 'stop_line' | 'turn_arc' | 'lane_exit';
  nodeId: string;
  dir: CardinalDir;
  dirVec: Vec2;
}

interface TrafficDriverState {
  state: DriverBehaviorState;
  personality: DriverPersonality;
  cruiseSpeed: number;
  nodePath: string[];
  waypoints: RouteWaypoint[];
  waypointIndex: number;
  lastTravelDir: CardinalDir;
  lastTravelVec: Vec2;
  stuckTimer: number;
  yieldTimer: number;
  blockedBehindTime: number;
  laneShiftOffset: number;
  laneShiftTimer: number;
  recoverTimer: number;
  recoverSteer: number;
  panicTimer: number;
  aiTickOffset: number;
  cachedCtrl: VehicleControlInput;
}

export class TrafficSystem {
  private scene: Phaser.Scene;
  private map: CityMapData;
  private regionManager: RegionManager;
  private roadGraph: RoadGraph;
  private trafficLights: TrafficLightSystem;
  private vehicleGrid = new SpatialGrid<VehicleEntity>(220);

  private vehicles: VehicleEntity[] = [];
  private drivers = new Map<string, TrafficDriverState>();
  private spawnedParkedKeys = new Set<string>();
  private nextId = 1;
  private spawnTimer = 0;
  private urbanClock = 0;

  constructor(
    scene: Phaser.Scene,
    map: CityMapData,
    regionManager: RegionManager,
    roadGraph: RoadGraph,
    trafficLights: TrafficLightSystem
  ) {
    this.scene = scene;
    this.map = map;
    this.regionManager = regionManager;
    this.roadGraph = roadGraph;
    this.trafficLights = trafficLights;
  }

  getVehicles(): VehicleEntity[] {
    return this.vehicles;
  }

  getDriverState(vehicleId: string): DriverBehaviorState | null {
    return this.drivers.get(vehicleId)?.state ?? null;
  }

  getDynamicTrafficCap(): number {
    // Oscillates smoothly between calm hours (15) and rush hours (24)
    const wave = 0.5 + 0.5 * Math.sin(this.urbanClock * 0.055);
    return Math.round(15 + wave * 9);
  }

  spawnVehicle(
    specId: string,
    x: number,
    y: number,
    angle: number,
    occupant: 'none' | 'civilian' | 'police' | 'mission_target' = 'none'
  ): VehicleEntity {
    const spec = VEHICLE_CATALOG[specId] ?? VEHICLE_CATALOG.vw_gol;
    const veh = new VehicleEntity(
      this.scene,
      `veh_${this.nextId++}`,
      spec,
      x,
      y,
      angle,
      occupant
    );
    this.vehicles.push(veh);

    if (occupant === 'civilian') {
      const personality = this.pickPersonality(spec.category);
      const mult =
        personality === 'cautious'
          ? 0.48 + Math.random() * 0.08
          : personality === 'aggressive'
            ? 0.66 + Math.random() * 0.14
            : 0.54 + Math.random() * 0.1;

      const driver: TrafficDriverState = {
        state: 'Driving',
        personality,
        cruiseSpeed: Phaser.Math.Clamp(spec.maxSpeed * mult, 130, 270),
        nodePath: [],
        waypoints: [],
        waypointIndex: 0,
        lastTravelDir: this.closestCardinalDir(angle),
        lastTravelVec: { x: Math.cos(angle), y: Math.sin(angle) },
        stuckTimer: 0,
        yieldTimer: 0,
        blockedBehindTime: 0,
        laneShiftOffset: 0,
        laneShiftTimer: 0,
        recoverTimer: 0,
        recoverSteer: 0,
        panicTimer: 0,
        aiTickOffset: Math.random() * 0.1,
        cachedCtrl: { throttle: 0.4, steer: 0, handbrake: false },
      };

      this.planRouteFromPosition(veh, driver);
      this.drivers.set(veh.id, driver);
    }

    return veh;
  }

  releaseDriver(vehicleId: string): void {
    this.drivers.delete(vehicleId);
  }

  notifyCollision(vehicleId: string): void {
    const drv = this.drivers.get(vehicleId);
    if (drv) {
      drv.panicTimer = 2.2;
      drv.stuckTimer = Math.max(drv.stuckTimer, 0.8);
    }
  }

  update(
    dt: number,
    focusX: number,
    focusY: number,
    playerX: number,
    playerY: number,
    pedestrians: PedestrianEntity[],
    policeCruisers: VehicleEntity[] = [],
    onHonk?: (veh: VehicleEntity) => void,
    emergencyVehicles: VehicleEntity[] = []
  ): void {
    this.urbanClock += dt;

    // 1. Spawn parked vehicles in newly activated regions
    const dynamicCap = this.getDynamicTrafficCap();
    for (let i = 0; i < this.map.parkedSpots.length; i++) {
      const spot = this.map.parkedSpots[i];
      const key = `park_${i}`;
      if (this.spawnedParkedKeys.has(key)) continue;
      if (!this.regionManager.isRegionActive(spot.regionX, spot.regionY)) continue;
      if (this.vehicles.length >= dynamicCap + 8) break;

      const validTypes = spot.preferredTypes.filter(
        (id) => VEHICLE_CATALOG[id] && !VEHICLE_CATALOG[id].isEmergency
      );
      const pick =
        validTypes[Math.floor(Math.random() * validTypes.length)] ??
        CIVILIAN_TRAFFIC_POOL[Math.floor(Math.random() * CIVILIAN_TRAFFIC_POOL.length)] ??
        'vw_gol';
      this.spawnVehicle(pick, spot.x, spot.y, spot.angle, 'none');
      this.spawnedParkedKeys.add(key);
    }

    // 2. Spawn moving road traffic near camera/player
    this.spawnTimer -= dt;
    const movingCount = this.drivers.size;
    if (this.spawnTimer <= 0 && movingCount < dynamicCap) {
      this.spawnTimer = 0.35;
      this.trySpawnRoadTraffic(focusX, focusY, [...policeCruisers, ...emergencyVehicles]);
    }

    // 3. Populate SpatialGrid with all traffic, police cruisers, and emergency vehicles
    this.vehicleGrid.clear();
    for (let i = 0; i < this.vehicles.length; i++) {
      this.vehicleGrid.insert(this.vehicles[i]);
    }
    for (let i = 0; i < policeCruisers.length; i++) {
      this.vehicleGrid.insert(policeCruisers[i]);
    }
    for (let i = 0; i < emergencyVehicles.length; i++) {
      this.vehicleGrid.insert(emergencyVehicles[i]);
    }

    // 4. Update AI drivers & prune far vehicles
    for (let i = this.vehicles.length - 1; i >= 0; i--) {
      const veh = this.vehicles[i];
      const dist = Math.hypot(veh.x - focusX, veh.y - focusY);

      if (
        veh.occupant !== 'player' &&
        veh.occupant !== 'police' &&
        veh.occupant !== 'mission_target' &&
        !veh.missionTag &&
        dist > 1450
      ) {
        this.drivers.delete(veh.id);
        veh.destroy();
        this.vehicles.splice(i, 1);
        continue;
      }

      if (veh.occupant === 'civilian' && !veh.destroyed) {
        const drv = this.drivers.get(veh.id);
        if (drv) {
          let ctrl = drv.cachedCtrl;
          const isNear = dist < 820;

          if (isNear) {
            ctrl = this.computeSmartDriverControls(
              dt,
              veh,
              drv,
              playerX,
              playerY,
              pedestrians,
              onHonk
            );
            drv.cachedCtrl = ctrl;
          } else {
            // LOD: simplified 10Hz update for distant vehicles
            drv.aiTickOffset -= dt;
            if (drv.aiTickOffset <= 0) {
              drv.aiTickOffset = 0.1;
              ctrl = this.computeSimplifiedDistantControls(0.1, veh, drv);
              drv.cachedCtrl = ctrl;
            }
          }

          veh.updatePhysics(dt, ctrl, this.map.width, this.map.height);
        }
      }
    }
  }

  private pickPersonality(category: string): DriverPersonality {
    if (category === 'motocicleta' || category === 'picape_moderna') {
      return Math.random() < 0.55 ? 'aggressive' : 'normal';
    }
    if (
      category === 'van' ||
      category.startsWith('caminhao') ||
      category === 'carreta' ||
      category.startsWith('onibus')
    ) {
      return Math.random() < 0.65 ? 'cautious' : 'normal';
    }
    const r = Math.random();
    if (r < 0.25) return 'cautious';
    if (r < 0.78) return 'normal';
    return 'aggressive';
  }

  private planRouteFromPosition(
    veh: VehicleEntity,
    drv: TrafficDriverState,
    avoidFirstNodeId?: string
  ): void {
    if (this.roadGraph.nodeList.length < 2) {
      drv.nodePath = [];
      drv.waypoints = [];
      drv.waypointIndex = 0;
      return;
    }
    const vx = Math.cos(veh.angle);
    const vy = Math.sin(veh.angle);

    // Prefer the nearest intersection node that lies AHEAD of the vehicle
    let startNode = this.roadGraph.nodeList[0];
    let bestScore = Infinity;
    for (let i = 0; i < this.roadGraph.nodeList.length; i++) {
      const n = this.roadGraph.nodeList[i];
      const dx = n.x - veh.x;
      const dy = n.y - veh.y;
      const dist = Math.hypot(dx, dy);
      const aheadDot = dist > 1 ? (dx * vx + dy * vy) / dist : 1;
      // Penalize nodes behind the vehicle so cars don't U-turn on spawn
      const penalty = aheadDot < 0.25 ? 900 : 0;
      const score = dist + penalty;
      if (score < bestScore) {
        bestScore = score;
        startNode = n;
      }
    }

    // Pick a neighbor aligned with current heading if possible to avoid unnatural U-turns
    let firstEdge = startNode.neighbors[0];
    let bestAlign = -Infinity;
    for (const edge of startNode.neighbors) {
      if (edge.nodeId === avoidFirstNodeId) continue;
      const dv = edge.dirVec;
      const align = vx * dv.x + vy * dv.y;
      if (align > bestAlign) {
        bestAlign = align;
        firstEdge = edge;
      }
    }

    // Also forbid going backward onto the node behind us
    let behindNodeId = avoidFirstNodeId;
    if (!behindNodeId) {
      for (const edge of startNode.neighbors) {
        const dv = edge.dirVec;
        if (vx * dv.x + vy * dv.y < -0.5) {
          behindNodeId = edge.nodeId;
          break;
        }
      }
    }

    let rawPath: string[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const goalNode = this.roadGraph.pickRandomDestination(startNode.id, 3);
      rawPath = this.roadGraph.findRoute(startNode.id, goalNode.id, behindNodeId);
      if (rawPath.length >= 2) break;
    }

    if (rawPath.length < 2 && firstEdge) {
      drv.nodePath = [startNode.id, firstEdge.nodeId];
    } else {
      drv.nodePath = rawPath;
    }

    this.buildWaypointsFromNodePath(veh, drv);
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

  private buildWaypointsFromNodePath(
    veh: VehicleEntity,
    drv: TrafficDriverState,
    incomingVec?: Vec2
  ): void {
    const waypoints: RouteWaypoint[] = [];
    const path = drv.nodePath;

    if (path.length < 2) {
      drv.waypoints = waypoints;
      drv.waypointIndex = 0;
      return;
    }

    const n0 = this.roadGraph.getNode(path[0])!;
    const initialVec: Vec2 = incomingVec ?? { x: Math.cos(veh.angle), y: Math.sin(veh.angle) };
    const initialDir = this.closestCardinalDir(Math.atan2(initialVec.y, initialVec.x));

    // Only skip node[0] if vehicle has already passed node[0] toward node[1]
    const toN0x = n0.x - veh.x;
    const toN0y = n0.y - veh.y;
    const headingDot = toN0x * Math.cos(veh.angle) + toN0y * Math.sin(veh.angle);
    const startIdx = headingDot < -25 && path.length >= 3 ? 1 : 0;

    for (let i = startIdx; i < path.length - 1; i++) {
      const prev = i > 0 ? this.roadGraph.getNode(path[i - 1]) : undefined;
      const curr = this.roadGraph.getNode(path[i])!;
      const next = this.roadGraph.getNode(path[i + 1])!;
      const inVec = prev ? this.roadGraph.getUnitVectorBetween(prev, curr) : initialVec;
      const outVec = this.roadGraph.getUnitVectorBetween(curr, next);
      const inDir = prev ? this.roadGraph.getDirectionBetween(prev, curr) : initialDir;
      const outDir = this.roadGraph.getDirectionBetween(curr, next);

      const inEdge = prev ? this.roadGraph.getEdge(prev.id, curr.id) : undefined;
      const inLane = this.roadGraph.getLaneOffsetForEdge(inEdge);
      const stopPt = this.roadGraph.getStopLinePointAlong(prev, curr, inVec, inLane);

      // Add stop line only if vehicle hasn't already crossed into the intersection
      const distToStop = Math.hypot(stopPt.x - veh.x, stopPt.y - veh.y);
      const distToCurr = Math.hypot(curr.x - veh.x, curr.y - veh.y);
      if (i > startIdx || (distToStop > 20 && distToCurr > 60)) {
        waypoints.push({
          x: stopPt.x,
          y: stopPt.y,
          kind: 'stop_line',
          nodeId: curr.id,
          dir: inDir,
          dirVec: inVec,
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
          dirVec: outVec,
        });
      });
    }

    // Final approach stop line at destination node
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
      dirVec: finalVec,
    });

    drv.lastTravelDir = finalDir;
    drv.lastTravelVec = finalVec;
    drv.waypoints = waypoints;
    drv.waypointIndex = 0;
  }

  private extendRouteAtDestination(veh: VehicleEntity, drv: TrafficDriverState): void {
    const lastId = drv.nodePath[drv.nodePath.length - 1];
    const prevId = drv.nodePath.length >= 2 ? drv.nodePath[drv.nodePath.length - 2] : undefined;
    const lastNode = this.roadGraph.getNode(lastId) ?? this.roadGraph.findNearestNode(veh.x, veh.y);
    const prevNode = prevId ? this.roadGraph.getNode(prevId) : undefined;
    const incomingVec = prevNode
      ? this.roadGraph.getUnitVectorBetween(prevNode, lastNode)
      : drv.lastTravelVec;

    let newPath: string[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const goal = this.roadGraph.pickRandomDestination(lastNode.id, 3);
      newPath = this.roadGraph.findRoute(lastNode.id, goal.id, prevId);
      if (newPath.length >= 2) break;
    }

    if (newPath.length >= 2) {
      drv.nodePath = newPath;
      this.buildWaypointsFromNodePath(veh, drv, incomingVec);
    } else {
      this.planRouteFromPosition(veh, drv, prevId);
    }
  }

  private computeSimplifiedDistantControls(
    dt: number,
    veh: VehicleEntity,
    drv: TrafficDriverState
  ): VehicleControlInput {
    if (drv.waypointIndex >= drv.waypoints.length) {
      this.extendRouteAtDestination(veh, drv);
    }
    let wp = drv.waypoints[drv.waypointIndex];
    if (!wp) return { throttle: 0.4, steer: 0, handbrake: false };

    const fwdX = Math.cos(veh.angle);
    const fwdY = Math.sin(veh.angle);
    const rightX = -fwdY;
    const rightY = fwdX;

    const distToWp = Math.hypot(wp.x - veh.x, wp.y - veh.y);
    const wpFwd = (wp.x - veh.x) * fwdX + (wp.y - veh.y) * fwdY;
    let canAdvance = true;
    if (wp.kind === 'stop_line' && wpFwd >= -8) {
      const sig = this.trafficLights.getVehicleSignal(wp.nodeId, wp.dir);
      if (sig === 'red' || sig === 'yellow') canAdvance = false;
    }

    if ((distToWp < 34 || (wp.kind === 'stop_line' && wpFwd < -8)) && canAdvance) {
      drv.waypointIndex++;
      if (drv.waypointIndex >= drv.waypoints.length) {
        this.extendRouteAtDestination(veh, drv);
      }
      wp = drv.waypoints[drv.waypointIndex];
      if (!wp) return { throttle: 0.4, steer: 0, handbrake: false };
    }

    const desiredAngle = Math.atan2(wp.y - veh.y, wp.x - veh.x);
    const diff = Phaser.Math.Angle.Wrap(desiredAngle - veh.angle);
    const steer = Phaser.Math.Clamp(diff * 2.2, -1, 1);

    const insideIntersection = wp.kind === 'turn_arc' || wp.kind === 'lane_exit';
    const wpFwdNow = (wp.x - veh.x) * fwdX + (wp.y - veh.y) * fwdY;
    let mustStop = false;
    if (wp.kind === 'stop_line' && wpFwdNow >= -8 && Math.hypot(wp.x - veh.x, wp.y - veh.y) < 72) {
      const sig = this.trafficLights.getVehicleSignal(wp.nodeId, wp.dir);
      if (sig === 'red' || sig === 'yellow') mustStop = true;
    }

    // Also maintain bumper spacing in distant LOD so cars don't pile up behind red-light queues
    if (!mustStop) {
      const nearby = this.vehicleGrid.queryRadius(veh.x, veh.y, 120);
      for (let i = 0; i < nearby.length; i++) {
        const other = nearby[i];
        if (other.id === veh.id) continue;
        const dx = other.x - veh.x;
        const dy = other.y - veh.y;
        const f = dx * fwdX + dy * fwdY;
        const l = dx * rightX + dy * rightY;
        const minGap = (veh.spec.length + other.spec.length) * 0.5;
        const halfW = (veh.spec.width + other.spec.width) * 0.5 + 6;
        if (f > minGap * 0.4 && f < minGap + 38 && Math.abs(l) < halfW) {
          const headingDot = fwdX * Math.cos(other.angle) + fwdY * Math.sin(other.angle);
          if (headingDot > -0.4 && other.speed < 25) {
            mustStop = true;
            break;
          }
        }
      }
    }

    if (insideIntersection && veh.speed < 12) {
      drv.stuckTimer += dt;
      if (drv.stuckTimer > 1.5) {
        drv.stuckTimer = 0;
        drv.state = 'Recovering';
        drv.recoverTimer = 0.7;
        drv.recoverSteer = Math.random() > 0.5 ? 0.65 : -0.65;
        this.planRouteFromPosition(veh, drv);
        return { throttle: -0.65, steer: drv.recoverSteer, handbrake: false };
      }
    } else if (!mustStop) {
      drv.stuckTimer = 0;
    }

    drv.state = mustStop ? 'Stopped' : 'Driving';
    const throttle = mustStop ? (veh.speed > 15 ? -0.8 : 0) : veh.speed < drv.cruiseSpeed ? 0.65 : 0.1;
    return { throttle, steer, handbrake: false };
  }

  private computeSmartDriverControls(
    dt: number,
    veh: VehicleEntity,
    drv: TrafficDriverState,
    playerX: number,
    playerY: number,
    pedestrians: PedestrianEntity[],
    onHonk?: (veh: VehicleEntity) => void
  ): VehicleControlInput {
    if (drv.panicTimer > 0) drv.panicTimer -= dt;

    // 0. Recovering maneuver if previously stuck
    if (drv.state === 'Recovering') {
      drv.recoverTimer -= dt;
      if (drv.recoverTimer <= 0) {
        drv.state = 'Driving';
        drv.stuckTimer = 0;
        drv.blockedBehindTime = 0;
        this.planRouteFromPosition(veh, drv);
      } else {
        return {
          throttle: -0.65,
          steer: drv.recoverSteer,
          handbrake: false,
        };
      }
    }

    // Ensure valid route waypoints exist
    if (drv.waypointIndex >= drv.waypoints.length) {
      this.extendRouteAtDestination(veh, drv);
    }

    let wp = drv.waypoints[drv.waypointIndex];
    if (!wp) return { throttle: 0, steer: 0, handbrake: false };

    const fwdX = Math.cos(veh.angle);
    const fwdY = Math.sin(veh.angle);
    const rightX = -fwdY;
    const rightY = fwdX;

    const advanceThreshold = wp.kind === 'turn_arc' ? 32 : 24;
    const distNow = Math.hypot(wp.x - veh.x, wp.y - veh.y);
    const wpFwdInit = (wp.x - veh.x) * fwdX + (wp.y - veh.y) * fwdY;
    let canAdvanceStopLine = true;
    if (wp.kind === 'stop_line' && wpFwdInit >= -8) {
      const sigNow = this.trafficLights.getVehicleSignal(wp.nodeId, wp.dir);
      if (sigNow === 'red' || (sigNow === 'yellow' && drv.personality !== 'aggressive')) {
        canAdvanceStopLine = false;
      }
    }

    if ((distNow < advanceThreshold || (wp.kind === 'stop_line' && wpFwdInit < -8)) && canAdvanceStopLine) {
      drv.waypointIndex++;
      if (drv.waypointIndex >= drv.waypoints.length) {
        this.extendRouteAtDestination(veh, drv);
      }
      wp = drv.waypoints[drv.waypointIndex];
      if (!wp) return { throttle: 0, steer: 0, handbrake: false };
    }

    // 1. Spatial Perception: Vehicles in forward cone & intersection box
    const nearbyVehs = this.vehicleGrid.queryRadius(veh.x, veh.y, 175);
    let closestLeadDist = Infinity;
    let leadVehicle: VehicleEntity | null = null;
    let obstacleOffsetSteer = 0;

    for (let i = 0; i < nearbyVehs.length; i++) {
      const other = nearbyVehs[i];
      if (other.id === veh.id) continue;

      const dx = other.x - veh.x;
      const dy = other.y - veh.y;
      const forwardDist = dx * fwdX + dy * fwdY;
      const lateralDist = dx * rightX + dy * rightY;

      // Only care about vehicles ahead of our bumper within our lane corridor
      const minBumperGap = (veh.spec.length + other.spec.length) * 0.5;
      const corridorHalfWidth = (veh.spec.width + other.spec.width) * 0.5 + 7;

      if (forwardDist > minBumperGap * 0.4 && Math.abs(lateralDist) < corridorHalfWidth) {
        // Ignore vehicles traveling in the opposite direction unless very close
        const headingDot =
          Math.cos(veh.angle) * Math.cos(other.angle) +
          Math.sin(veh.angle) * Math.sin(other.angle);
        if (headingDot < -0.5 && forwardDist > 68) {
          continue;
        }
        const netGap = forwardDist - minBumperGap;
        if (netGap < closestLeadDist) {
          closestLeadDist = netGap;
          leadVehicle = other;
          if (Math.abs(lateralDist) > 4) {
            obstacleOffsetSteer = lateralDist > 0 ? -0.45 : 0.45;
          }
        }
      }
    }

    // Check player on foot in front of car
    let pedHazardDist = Infinity;
    const pdx = playerX - veh.x;
    const pdy = playerY - veh.y;
    const pFwd = pdx * fwdX + pdy * fwdY;
    const pLat = pdx * rightX + pdy * rightY;
    if (pFwd > 15 && pFwd < 105 && Math.abs(pLat) < veh.spec.width * 0.75 + 10) {
      pedHazardDist = pFwd - veh.spec.length * 0.5;
    }

    // Check nearby pedestrians crossing/in lane
    for (let i = 0; i < pedestrians.length; i++) {
      const ped = pedestrians[i];
      if (!ped.alive) continue;
      const dx = ped.x - veh.x;
      const dy = ped.y - veh.y;
      if (Math.abs(dx) > 120 || Math.abs(dy) > 120) continue;
      const f = dx * fwdX + dy * fwdY;
      const l = dx * rightX + dy * rightY;
      if (f > 14 && f < 98 && Math.abs(l) < veh.spec.width * 0.7 + 8) {
        const net = f - veh.spec.length * 0.5;
        if (net < pedHazardDist) pedHazardDist = net;
      }
    }

    // Check nearby roadside poles/props so turning or bypassing vehicles steer cleanly around them
    const nearbyCurbProps = this.regionManager.queryNearbySolidBuildings(
      veh.x,
      veh.y,
      veh.collisionRadius + 46
    );
    let poleSteerBias = 0;
    for (let i = 0; i < nearbyCurbProps.length; i++) {
      const box = nearbyCurbProps[i];
      if (box.w > 18 || box.h > 18) continue;
      const px = box.x + box.w * 0.5;
      const py = box.y + box.h * 0.5;
      const dx = px - veh.x;
      const dy = py - veh.y;
      const f = dx * fwdX + dy * fwdY;
      const l = dx * rightX + dy * rightY;
      const poleHalf = Math.max(box.w, box.h) * 0.5;
      if (f > 0 && f < veh.collisionRadius + 34 && Math.abs(l) < veh.spec.width * 0.5 + poleHalf + 6) {
        poleSteerBias += l >= 0 ? -0.55 : 0.55;
      }
    }
    if (poleSteerBias !== 0) {
      obstacleOffsetSteer = Phaser.Math.Clamp(obstacleOffsetSteer + poleSteerBias, -0.85, 0.85);
    }

    // 2. Traffic Signal & Intersection Gridlock Prevention (ONLY at stop_line before entering intersection!)
    let signalHold = false;
    let signalSlow = false;
    let yieldIntersection = false;
    const distToWp = Math.hypot(wp.x - veh.x, wp.y - veh.y);
    const wpFwdNow = (wp.x - veh.x) * fwdX + (wp.y - veh.y) * fwdY;
    const insideIntersection = wp.kind === 'turn_arc' || wp.kind === 'lane_exit';

    if (wp.kind === 'stop_line' && wpFwdNow >= -8 && distToWp < 125) {
      const sig = this.trafficLights.getVehicleSignal(wp.nodeId, wp.dir);
      if (sig === 'red') {
        signalHold = distToWp < 82;
        signalSlow = true;
        drv.yieldTimer = 0;
      } else if (sig === 'yellow') {
        if (drv.personality !== 'aggressive' && distToWp > 26) {
          signalHold = distToWp < 72;
          signalSlow = true;
        }
        drv.yieldTimer = 0;
      } else {
        // Green light: wait briefly if intersection center/exit is blocked, but cap yieldTimer so we never deadlock forever
        const node = this.roadGraph.getNode(wp.nodeId);
        if (node && distToWp < 56 && drv.yieldTimer < 2.2) {
          const exitNodeId = drv.nodePath[drv.nodePath.indexOf(wp.nodeId) + 1];
          const nextNode = exitNodeId ? this.roadGraph.getNode(exitNodeId) : undefined;
          const exitPt = nextNode
            ? this.roadGraph.getExitPointAlong(
                node,
                nextNode,
                this.roadGraph.getLaneOffsetForEdge(this.roadGraph.getEdge(node.id, nextNode.id))
              )
            : this.roadGraph.getExitPoint(node, wp.dir);
          for (const other of nearbyVehs) {
            if (other.id === veh.id) continue;
            const dExit = Math.hypot(other.x - exitPt.x, other.y - exitPt.y);
            const dCenter = Math.hypot(other.x - node.x, other.y - node.y);
            if ((dExit < 42 || dCenter < 40) && other.speed < 20) {
              yieldIntersection = true;
              drv.yieldTimer += dt;
              break;
            }
          }
          if (!yieldIntersection) drv.yieldTimer = 0;
        } else {
          drv.yieldTimer = 0;
        }
      }
    } else {
      drv.yieldTimer = 0;
    }

    // 3. Lane-Change / Overtake evaluation (only on straight road segments away from signal queues when bypass lane is clear!)
    if (insideIntersection) {
      drv.laneShiftTimer = 0;
      drv.laneShiftOffset = 0;
    } else if (drv.laneShiftTimer > 0) {
      drv.laneShiftTimer -= dt;
      if (drv.laneShiftTimer <= 0) {
        drv.laneShiftOffset = 0;
      }
    }

    const isIntentionalLightWait = signalHold || signalSlow || yieldIntersection;
    const canAttemptBypass =
      !isIntentionalLightWait &&
      !insideIntersection &&
      leadVehicle !== null &&
      closestLeadDist < 48 &&
      leadVehicle.speed < 15;

    if (canAttemptBypass) {
      drv.blockedBehindTime += dt;
      const waitThreshold = leadVehicle!.occupant !== 'civilian' ? 0.9 : 2.1;
      if (drv.blockedBehindTime > waitThreshold && drv.laneShiftTimer <= 0) {
        // Check that opposite/center bypass lane ahead is clear before shifting!
        let bypassClear = true;
        for (const other of nearbyVehs) {
          if (other.id === veh.id || other.id === leadVehicle!.id) continue;
          const dx = other.x - veh.x;
          const dy = other.y - veh.y;
          const f = dx * fwdX + dy * fwdY;
          const l = dx * rightX + dy * rightY;
          if (f > -10 && f < 160 && l < -12 && l > -62) {
            bypassClear = false;
            break;
          }
        }
        if (bypassClear) {
          drv.laneShiftOffset = -34;
          drv.laneShiftTimer = 2.0;
        }
      }
    } else {
      drv.blockedBehindTime = Math.max(0, drv.blockedBehindTime - dt * 2);
    }

    // 4. Compute Target Speed & Driver Behavioral State
    const weatherSpeedMult = worldEnvironment.getVehiclePhysicsModifiers().maxSpeedMult;
    let desiredSpeed =
      (drv.panicTimer > 0 ? veh.spec.maxSpeed * 0.92 : drv.cruiseSpeed) * weatherSpeedMult;
    let nextState: DriverBehaviorState = 'Driving';

    // Reduce speed naturally before turns (heavier trucks/buses brake more before corners)
    const wpAngle = Math.atan2(wp.y - veh.y, wp.x - veh.x);
    const turnAngleMag = Math.abs(Phaser.Math.Angle.Wrap(wpAngle - veh.angle));
    if (wp.kind === 'turn_arc' || turnAngleMag > 0.35) {
      const turnCap = veh.spec.length >= 72 ? 114 : veh.spec.category === 'motocicleta' ? 156 : 138;
      desiredSpeed = Math.min(desiredSpeed, turnCap);
      nextState = 'Turning';
    }

    if (drv.laneShiftTimer > 0) {
      nextState = 'ChangingLane';
    }

    if (signalSlow) {
      desiredSpeed = Math.min(desiredSpeed, Math.max(0, (distToWp - 18) * 2.2));
      nextState = 'Braking';
    }

    if (signalHold && distToWp < 32) {
      desiredSpeed = 0;
      nextState = 'Stopped';
    } else if (yieldIntersection) {
      desiredSpeed = 0;
      nextState = 'Yielding';
    }

    // Emergency Siren Yielding: slow down & pull slightly right when an active siren approaches
    const sirenVehicles = this.vehicleGrid.queryRadius(veh.x, veh.y, 240);
    let yieldToSiren = false;
    let sirenPullRight = 0;
    for (let i = 0; i < sirenVehicles.length; i++) {
      const sv = sirenVehicles[i];
      if (sv.id === veh.id || !sv.sirenActive || sv.destroyed) continue;
      const distSv = Math.hypot(sv.x - veh.x, sv.y - veh.y);
      if (distSv < 230) {
        const headingDot =
          Math.cos(veh.angle) * Math.cos(sv.angle) + Math.sin(veh.angle) * Math.sin(sv.angle);
        const svToMe = (veh.x - sv.x) * Math.cos(sv.angle) + (veh.y - sv.y) * Math.sin(sv.angle);
        if (distSv < 135 || (headingDot > 0.35 && svToMe > -15)) {
          yieldToSiren = true;
          sirenPullRight = 22;
          break;
        }
      }
    }

    if (yieldToSiren) {
      desiredSpeed = Math.min(desiredSpeed, 38);
      nextState = 'Yielding';
    }

    // Pedestrian yielding
    if (pedHazardDist < 65) {
      if (pedHazardDist < 22) {
        desiredSpeed = 0;
        nextState = 'Yielding';
        if (Math.random() < 0.04 && onHonk) onHonk(veh);
      } else {
        desiredSpeed = Math.min(desiredSpeed, 75);
        nextState = 'Braking';
      }
    }

    // Safe following gap behind lead vehicle (progressive IDM-like speed control)
    const gapComfort =
      drv.personality === 'cautious' ? 42 : drv.personality === 'aggressive' ? 22 : 30;
    const dynamicGap = gapComfort + veh.speed * 0.16;

    if (leadVehicle && drv.laneShiftTimer <= 0) {
      if (closestLeadDist < 18) {
        desiredSpeed = 0;
        nextState = leadVehicle.speed < 15 ? 'Stopped' : 'Braking';
        if (leadVehicle.occupant === 'player' && Math.random() < 0.03 && onHonk) {
          onHonk(veh);
        }
      } else if (closestLeadDist < dynamicGap + 40) {
        const ratio = Phaser.Math.Clamp((closestLeadDist - 16) / (dynamicGap + 24), 0, 1);
        const matchSpeed = leadVehicle.speed + ratio * 75;
        desiredSpeed = Math.min(desiredSpeed, matchSpeed);
        if (nextState === 'Driving') {
          nextState = ratio < 0.45 ? 'Braking' : 'Following';
        }
      }
    } else if (leadVehicle && closestLeadDist < 16) {
      nextState = 'Avoiding';
      desiredSpeed = Math.min(desiredSpeed, 95);
    }

    // 5. Stuck detection & fast intersection clearance recovery
    const stuckLimit = insideIntersection ? 1.25 : 2.1;
    if (!signalHold && ((desiredSpeed > 30 && veh.speed < 14) || (insideIntersection && veh.speed < 14))) {
      drv.stuckTimer += dt;
      if (drv.stuckTimer > stuckLimit) {
        drv.state = 'Recovering';
        drv.recoverTimer = 0.85;
        drv.recoverSteer = obstacleOffsetSteer !== 0 ? -obstacleOffsetSteer : (Math.random() > 0.5 ? 0.7 : -0.7);
        return { throttle: -0.68, steer: drv.recoverSteer, handbrake: false };
      }
    } else {
      drv.stuckTimer = Math.max(0, drv.stuckTimer - dt * 1.5);
    }

    drv.state = nextState;

    // 6. Smooth Steering toward waypoint (+ close lookahead during lane bypass shift)
    const wpDirVec: Vec2 = wp.dirVec;
    let targetX = wp.x;
    let targetY = wp.y;
    const effectiveLaneOffset =
      drv.laneShiftTimer > 0 && Math.abs(drv.laneShiftOffset) > 1
        ? drv.laneShiftOffset
        : sirenPullRight;
    if (Math.abs(effectiveLaneOffset) > 1) {
      targetX = veh.x + wpDirVec.x * 85 - wpDirVec.y * effectiveLaneOffset;
      targetY = veh.y + wpDirVec.y * 85 + wpDirVec.x * effectiveLaneOffset;
    }

    const desiredAngle = Math.atan2(targetY - veh.y, targetX - veh.x);
    const angleDiff = Phaser.Math.Angle.Wrap(desiredAngle - veh.angle);
    const steer = Phaser.Math.Clamp(
      angleDiff * 2.4 +
        (nextState === 'Avoiding' ? obstacleOffsetSteer : poleSteerBias !== 0 && desiredSpeed > 5 ? poleSteerBias : 0),
      -1,
      1
    );

    // 7. Progressive Throttle / Braking
    let throttle = 0;
    const speedErr = desiredSpeed - veh.speed;
    if (desiredSpeed <= 1) {
      throttle = veh.speed > 10 ? -0.9 : 0;
    } else if (speedErr > 25) {
      throttle = Phaser.Math.Clamp(speedErr / 90, 0.25, 0.88);
    } else if (speedErr < -18) {
      throttle = Phaser.Math.Clamp(speedErr / 80, -0.85, -0.15);
    } else {
      throttle = 0.14;
    }

    return {
      throttle,
      steer,
      handbrake: false,
    };
  }

  private trySpawnRoadTraffic(
    focusX: number,
    focusY: number,
    policeCruisers: VehicleEntity[] = []
  ): void {
    if (this.roadGraph.nodeList.length < 2) return;

    const rc = this.map.roadCenters;
    let sx = 0;
    let sy = 0;
    let angle = 0;

    if (rc.length >= 2) {
      const validX = rc.filter((x) => Math.abs(x - focusX) < 950);
      const validY = rc.filter((y) => Math.abs(y - focusY) < 950);
      if (validX.length === 0 || validY.length === 0) return;

      const horizontal = Math.random() > 0.5;
      const pickMidBlockCoord = (nearCoord: number): number | null => {
        const blocks: number[] = [];
        for (let i = 0; i < rc.length - 1; i++) {
          const mid = (rc[i] + rc[i + 1]) * 0.5 + (Math.random() - 0.5) * 90;
          if (Math.abs(mid - nearCoord) < 920) blocks.push(mid);
        }
        if (blocks.length === 0) return null;
        return blocks[Math.floor(Math.random() * blocks.length)];
      };

      if (horizontal) {
        const ry = validY[Math.floor(Math.random() * validY.length)];
        const midX = pickMidBlockCoord(focusX);
        if (midX === null) return;
        const goRight = Math.random() > 0.5;
        sx = midX;
        sy = goRight ? ry + 26 : ry - 26;
        angle = goRight ? 0 : Math.PI;
      } else {
        const rx = validX[Math.floor(Math.random() * validX.length)];
        const midY = pickMidBlockCoord(focusY);
        if (midY === null) return;
        const goDown = Math.random() > 0.5;
        sx = goDown ? rx - 26 : rx + 26;
        sy = midY;
        angle = goDown ? Math.PI / 2 : -Math.PI / 2;
      }
    } else {
      // Custom editor road graph spawning along edges
      const candidates = this.roadGraph.nodeList.filter(
        (n) => n.neighbors.length > 0 && Math.hypot(n.x - focusX, n.y - focusY) < 1000
      );
      if (candidates.length === 0) return;
      const nA = candidates[Math.floor(Math.random() * candidates.length)];
      const edge = nA.neighbors[Math.floor(Math.random() * nA.neighbors.length)];
      const nB = this.roadGraph.getNode(edge.nodeId);
      if (!nB) return;
      const dx = nB.x - nA.x;
      const dy = nB.y - nA.y;
      const len = Math.hypot(dx, dy);
      if (len < 75) return;
      angle = Math.atan2(dy, dx);
      const rightX = -Math.sin(angle);
      const rightY = Math.cos(angle);
      const t = 0.3 + Math.random() * 0.4;
      const laneOff = this.roadGraph.getLaneOffsetForEdge(edge);
      sx = nA.x + dx * t + rightX * laneOff;
      sy = nA.y + dy * t + rightY * laneOff;
    }

    if (Math.hypot(sx - focusX, sy - focusY) < 320) return;

    // Ensure no overlap with any vehicle (including police cruisers)
    for (const v of this.vehicles) {
      if (Math.hypot(v.x - sx, v.y - sy) < 125) return;
    }
    for (const c of policeCruisers) {
      if (Math.hypot(c.x - sx, c.y - sy) < 125) return;
    }

    const specId =
      CIVILIAN_TRAFFIC_POOL[Math.floor(Math.random() * CIVILIAN_TRAFFIC_POOL.length)];
    this.spawnVehicle(specId, sx, sy, angle, 'civilian');
  }

  clearAll(): void {
    for (const v of this.vehicles) v.destroy();
    this.vehicles = [];
    this.drivers.clear();
    this.spawnedParkedKeys.clear();
  }
}
