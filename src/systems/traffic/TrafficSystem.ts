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

  notifyCollision(vehicleId: string, triggerPanic = false): void {
    const drv = this.drivers.get(vehicleId);
    if (drv) {
      if (triggerPanic) {
        drv.panicTimer = 1.6;
      }
      drv.stuckTimer = Math.max(drv.stuckTimer, 0.7);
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
      this.spawnTimer = movingCount < 10 ? 0.1 : 0.35;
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

    // Maintain safe bumper spacing & building clearance in distant LOD too
    if (!mustStop) {
      const nearby = this.vehicleGrid.queryRadius(veh.x, veh.y, 175);
      const stopDist =
        34 + veh.speed * 0.28 + (veh.speed * veh.speed) / (2 * Math.max(200, veh.spec.braking * 0.85));
      for (let i = 0; i < nearby.length; i++) {
        const other = nearby[i];
        if (other.id === veh.id) continue;
        const dx = other.x - veh.x;
        const dy = other.y - veh.y;
        const f = dx * fwdX + dy * fwdY;
        const l = dx * rightX + dy * rightY;
        const minGap = (veh.spec.length + other.spec.length) * 0.5;
        const halfW = (veh.spec.width + other.spec.width) * 0.5 + 8;
        if (f > minGap * 0.35 && f - minGap < stopDist && Math.abs(l) < halfW) {
          const headingDot = fwdX * Math.cos(other.angle) + fwdY * Math.sin(other.angle);
          if (headingDot > -0.35 && (other.speed < veh.speed + 10 || f - minGap < 26)) {
            mustStop = true;
            break;
          }
        }
      }
    }

    let wallSteerBias = 0;
    const lookWallDist = Math.max(54, veh.spec.length * 0.65 + veh.speed * 0.24);
    const nearbyWalls = this.regionManager.queryNearbySolidBuildings(
      veh.x + fwdX * lookWallDist * 0.4,
      veh.y + fwdY * lookWallDist * 0.4,
      lookWallDist + veh.collisionRadius + 16
    );
    for (let i = 0; i < nearbyWalls.length; i++) {
      const box = nearbyWalls[i];
      const cx = Phaser.Math.Clamp(veh.x + fwdX * veh.spec.length * 0.35, box.x, box.x + box.w);
      const cy = Phaser.Math.Clamp(veh.y + fwdY * veh.spec.length * 0.35, box.y, box.y + box.h);
      const dx = cx - veh.x;
      const dy = cy - veh.y;
      const f = dx * fwdX + dy * fwdY;
      const l = dx * rightX + dy * rightY;
      const halfW = veh.spec.width * 0.5 + 6;
      if (f > veh.spec.length * 0.2 && f < lookWallDist && Math.abs(l) < halfW) {
        wallSteerBias += l >= 0 ? -0.65 : 0.65;
        if (f < veh.spec.length * 0.55 + 16) {
          mustStop = true;
        }
      }
    }

    if (insideIntersection && veh.speed < 12) {
      drv.stuckTimer += dt;
      if (drv.stuckTimer > 1.5) {
        drv.stuckTimer = 0;
        drv.state = 'Recovering';
        drv.recoverTimer = 0.7;
        drv.recoverSteer = wallSteerBias !== 0 ? wallSteerBias : Math.random() > 0.5 ? 0.65 : -0.65;
        this.planRouteFromPosition(veh, drv);
        return { throttle: -0.65, steer: drv.recoverSteer, handbrake: false };
      }
    } else if (!mustStop) {
      drv.stuckTimer = 0;
    }

    drv.state = mustStop ? 'Stopped' : 'Driving';
    const finalSteer = Phaser.Math.Clamp(steer + wallSteerBias * 0.7, -1, 1);
    const throttle = mustStop ? (veh.speed > 12 ? -0.88 : 0) : veh.speed < drv.cruiseSpeed ? 0.62 : 0.1;
    return { throttle, steer: finalSteer, handbrake: false };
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

    const insideIntersection = wp.kind === 'turn_arc' || wp.kind === 'lane_exit';
    const wpAngleInit = Math.atan2(wp.y - veh.y, wp.x - veh.x);
    const isTurningSoon =
      insideIntersection || Math.abs(Phaser.Math.Angle.Wrap(wpAngleInit - veh.angle)) > 0.28;

    // 1. Spatial Perception: Forward corridor + predictive cross-traffic conflict detection
    const nearbyVehs = this.vehicleGrid.queryRadius(veh.x, veh.y, 225);
    let closestLeadDist = Infinity;
    let leadVehicle: VehicleEntity | null = null;
    let obstacleOffsetSteer = 0;
    let crossTrafficYield = false;

    const myProjSpeed = Math.max(veh.speed, Math.min(drv.cruiseSpeed, 110));
    const myVxProj = veh.speed > 20 ? veh.vx : fwdX * myProjSpeed;
    const myVyProj = veh.speed > 20 ? veh.vy : fwdY * myProjSpeed;

    for (let i = 0; i < nearbyVehs.length; i++) {
      const other = nearbyVehs[i];
      if (other.id === veh.id) continue;

      const dx = other.x - veh.x;
      const dy = other.y - veh.y;
      const forwardDist = dx * fwdX + dy * fwdY;
      const lateralDist = dx * rightX + dy * rightY;

      const minBumperGap = (veh.spec.length + other.spec.length) * 0.5;
      const corridorHalfWidth =
        (veh.spec.width + other.spec.width) * 0.5 + (isTurningSoon ? 11 : 7);

      const headingDot =
        fwdX * Math.cos(other.angle) + fwdY * Math.sin(other.angle);

      if (forwardDist > minBumperGap * 0.3 && Math.abs(lateralDist) < corridorHalfWidth) {
        // Ignore opposite-lane oncoming traffic when laterally separated & far,
        // but treat directly head-on vehicles in our lane as an immediate hazard!
        const sameLaneHeadOn =
          Math.abs(lateralDist) < (veh.spec.width + other.spec.width) * 0.48 + 3;
        if (headingDot < -0.55 && !sameLaneHeadOn && forwardDist > 75) {
          continue;
        }
        const netGap = forwardDist - minBumperGap;
        if (netGap < closestLeadDist) {
          closestLeadDist = netGap;
          leadVehicle = other;
          if (Math.abs(lateralDist) > 3) {
            obstacleOffsetSteer = lateralDist > 0 ? -0.55 : 0.55;
          }
        }
      }

      // Predictive trajectory intersection (catches crossing/turning/merging cars before impact)
      if (!crossTrafficYield && forwardDist > -12 && Math.hypot(dx, dy) < 195) {
        const safeSep = veh.collisionRadius + other.collisionRadius + 15;
        const safeSepSq = safeSep * safeSep;
        for (const t of [0.25, 0.5, 0.75, 1.0]) {
          const mx = veh.x + myVxProj * t;
          const my = veh.y + myVyProj * t;
          const ox = other.x + other.vx * t;
          const oy = other.y + other.vy * t;
          const sdx = mx - ox;
          const sdy = my - oy;
          if (sdx * sdx + sdy * sdy < safeSepSq) {
            // Deterministic right-of-way: yield if other is ahead, siren, player, slower obstacle, or lower ID
            const otherClosing =
              other.sirenActive ||
              other.occupant === 'player' ||
              other.speed < 18 ||
              forwardDist > 26 ||
              (headingDot > -0.4 && headingDot < 0.55 && other.id < veh.id);
            if (otherClosing) {
              crossTrafficYield = true;
            }
            break;
          }
        }
      }
    }

    // Check player on foot in front of car (physics-scaled lookahead)
    const pedLookDist = Math.max(98, 52 + veh.speed * 0.44);
    let pedHazardDist = Infinity;
    let pedSteerBias = 0;
    const pdx = playerX - veh.x;
    const pdy = playerY - veh.y;
    const pFwd = pdx * fwdX + pdy * fwdY;
    const pLat = pdx * rightX + pdy * rightY;
    if (pFwd > 10 && pFwd < pedLookDist && Math.abs(pLat) < veh.spec.width * 0.78 + 11) {
      pedHazardDist = pFwd - veh.spec.length * 0.5;
      if (Math.abs(pLat) > 4) {
        pedSteerBias = pLat > 0 ? -0.45 : 0.45;
      }
    }

    // Check nearby pedestrians crossing/standing in lane
    for (let i = 0; i < pedestrians.length; i++) {
      const ped = pedestrians[i];
      if (!ped.alive) continue;
      const dx = ped.x - veh.x;
      const dy = ped.y - veh.y;
      if (Math.abs(dx) > pedLookDist + 20 || Math.abs(dy) > pedLookDist + 20) continue;
      const f = dx * fwdX + dy * fwdY;
      const l = dx * rightX + dy * rightY;
      if (f > 10 && f < pedLookDist && Math.abs(l) < veh.spec.width * 0.75 + 10) {
        const net = f - veh.spec.length * 0.5;
        if (net < pedHazardDist) {
          pedHazardDist = net;
          if (Math.abs(l) > 4) {
            pedSteerBias = l > 0 ? -0.45 : 0.45;
          }
        }
      }
    }

    // Check ALL solid buildings, walls, and curb props ahead & beside vehicle
    const wallLookDist = Math.max(58, veh.spec.length * 0.72 + veh.speed * 0.28);
    const nearbySolidBoxes = this.regionManager.queryNearbySolidBuildings(
      veh.x + fwdX * wallLookDist * 0.35,
      veh.y + fwdY * wallLookDist * 0.35,
      wallLookDist + veh.collisionRadius + 24
    );
    let wallSteerBias = 0;
    let wallSpeedCap = Infinity;
    let wallEmergencyStop = false;
    const probeX = veh.x + fwdX * (veh.spec.length * 0.35);
    const probeY = veh.y + fwdY * (veh.spec.length * 0.35);

    for (let i = 0; i < nearbySolidBoxes.length; i++) {
      const box = nearbySolidBoxes[i];
      // Closest point on building/prop rectangle to vehicle's front probe
      const cx = Phaser.Math.Clamp(probeX, box.x, box.x + box.w);
      const cy = Phaser.Math.Clamp(probeY, box.y, box.y + box.h);
      const dx = cx - veh.x;
      const dy = cy - veh.y;
      const f = dx * fwdX + dy * fwdY;
      const l = dx * rightX + dy * rightY;
      const frontHalf = veh.spec.length * 0.5;
      const safeHalfW = veh.spec.width * 0.5 + 7;

      if (f > frontHalf * 0.25 && f < wallLookDist && Math.abs(l) < safeHalfW) {
        const clearance = Math.max(0, f - frontHalf);
        const urgency = 1 - clearance / Math.max(1, wallLookDist - frontHalf);
        const dirAway = l >= 0 ? -1 : 1;
        wallSteerBias += dirAway * (0.48 + urgency * 0.65);
        if (clearance < 16) {
          wallEmergencyStop = true;
        } else {
          wallSpeedCap = Math.min(wallSpeedCap, Math.max(25, (clearance - 6) * 2.15));
        }
      } else if (f > -frontHalf * 0.4 && f <= frontHalf * 0.45 && Math.abs(l) < safeHalfW + 3) {
        // Grazing side of a building/curb wall -> steer gently back toward road center
        wallSteerBias += (l >= 0 ? -1 : 1) * 0.42;
      }
    }

    if (wallSteerBias !== 0) {
      obstacleOffsetSteer = Phaser.Math.Clamp(obstacleOffsetSteer + wallSteerBias, -0.95, 0.95);
    }

    // 2. Traffic Signal & Intersection Gridlock Prevention (at stop_line before entering intersection)
    let signalHold = false;
    let signalSlow = false;
    let yieldIntersection = false;
    const distToWp = Math.hypot(wp.x - veh.x, wp.y - veh.y);
    const wpFwdNow = (wp.x - veh.x) * fwdX + (wp.y - veh.y) * fwdY;

    if (wp.kind === 'stop_line' && wpFwdNow >= -8 && distToWp < 135) {
      const sig = this.trafficLights.getVehicleSignal(wp.nodeId, wp.dir);
      if (sig === 'red') {
        signalHold = distToWp < 86;
        signalSlow = true;
        drv.yieldTimer = 0;
      } else if (sig === 'yellow') {
        if (drv.personality !== 'aggressive' && distToWp > 28) {
          signalHold = distToWp < 76;
          signalSlow = true;
        }
        drv.yieldTimer = 0;
      } else {
        // Green or unsignalized intersection: yield if intersection center/exit is blocked or cross-traffic is clearing
        const node = this.roadGraph.getNode(wp.nodeId);
        if (node && distToWp < 68 && drv.yieldTimer < 2.2) {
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
            const dot = fwdX * Math.cos(other.angle) + fwdY * Math.sin(other.angle);
            const crossingBusy = dCenter < 52 && other.speed > 14 && Math.abs(dot) < 0.55;
            if (((dExit < 44 || dCenter < 42) && other.speed < 20) || crossingBusy) {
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

    // 3. Safe Lane-Change / Overtake evaluation (only on clear straight segments around truly stopped cars)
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
      !wallEmergencyStop &&
      leadVehicle !== null &&
      closestLeadDist < 54 &&
      leadVehicle.speed < 8;

    if (canAttemptBypass) {
      drv.blockedBehindTime += dt;
      const waitThreshold = leadVehicle!.occupant !== 'civilian' ? 1.1 : 2.3;
      if (drv.blockedBehindTime > waitThreshold && drv.laneShiftTimer <= 0) {
        // Check that left bypass corridor is completely clear of BOTH vehicles AND buildings/walls!
        let bypassClear = true;
        for (const other of nearbyVehs) {
          if (other.id === veh.id || other.id === leadVehicle!.id) continue;
          const dx = other.x - veh.x;
          const dy = other.y - veh.y;
          const f = dx * fwdX + dy * fwdY;
          const l = dx * rightX + dy * rightY;
          if (f > -20 && f < 210 && l < -8 && l > -64) {
            bypassClear = false;
            break;
          }
        }
        if (bypassClear) {
          const shiftSampleX = veh.x + fwdX * 65 - rightX * 30;
          const shiftSampleY = veh.y + fwdY * 65 - rightY * 30;
          const shiftWalls = this.regionManager.queryNearbySolidBuildings(
            shiftSampleX,
            shiftSampleY,
            veh.spec.width * 0.6 + 10
          );
          for (const box of shiftWalls) {
            if (
              shiftSampleX >= box.x - 14 &&
              shiftSampleX <= box.x + box.w + 14 &&
              shiftSampleY >= box.y - 14 &&
              shiftSampleY <= box.y + box.h + 14
            ) {
              bypassClear = false;
              break;
            }
          }
        }
        if (bypassClear) {
          drv.laneShiftOffset = -30;
          drv.laneShiftTimer = 1.9;
        }
      }
    } else {
      drv.blockedBehindTime = Math.max(0, drv.blockedBehindTime - dt * 2);
    }

    // 4. Compute Target Speed & Driver Behavioral State
    const weatherSpeedMult = worldEnvironment.getVehiclePhysicsModifiers().maxSpeedMult;
    let desiredSpeed =
      (drv.panicTimer > 0 ? veh.spec.maxSpeed * 0.78 : drv.cruiseSpeed) * weatherSpeedMult;
    let nextState: DriverBehaviorState = 'Driving';

    // Reduce speed naturally before turns (heavier trucks/buses brake more before corners)
    const wpAngle = Math.atan2(wp.y - veh.y, wp.x - veh.x);
    const turnAngleMag = Math.abs(Phaser.Math.Angle.Wrap(wpAngle - veh.angle));
    if (wp.kind === 'turn_arc' || turnAngleMag > 0.32) {
      const turnCap =
        veh.spec.length >= 72 ? 105 : veh.spec.category === 'motocicleta' ? 145 : 126;
      desiredSpeed = Math.min(desiredSpeed, turnCap);
      nextState = 'Turning';
    }

    if (drv.laneShiftTimer > 0) {
      nextState = 'ChangingLane';
    }

    if (signalSlow) {
      desiredSpeed = Math.min(desiredSpeed, Math.max(0, (distToWp - 20) * 2.1));
      nextState = 'Braking';
    }

    if (signalHold && distToWp < 36) {
      desiredSpeed = 0;
      nextState = 'Stopped';
    } else if (yieldIntersection) {
      desiredSpeed = 0;
      nextState = 'Yielding';
    }

    if (crossTrafficYield) {
      desiredSpeed = Math.min(desiredSpeed, 22);
      if (nextState === 'Driving' || nextState === 'Turning') {
        nextState = 'Yielding';
      }
    }

    if (wallEmergencyStop) {
      desiredSpeed = 0;
      nextState = 'Avoiding';
    } else if (wallSpeedCap < desiredSpeed) {
      desiredSpeed = wallSpeedCap;
      nextState = 'Avoiding';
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
          sirenPullRight = 20;
          break;
        }
      }
    }

    if (yieldToSiren) {
      desiredSpeed = Math.min(desiredSpeed, 34);
      nextState = 'Yielding';
    }

    // Pedestrian yielding (smooth defensive stopping before hitting NPCs)
    if (pedHazardDist < 92) {
      if (pedHazardDist < 28) {
        desiredSpeed = 0;
        nextState = 'Yielding';
        if (Math.random() < 0.035 && onHonk) onHonk(veh);
      } else {
        desiredSpeed = Math.min(desiredSpeed, Math.max(0, (pedHazardDist - 24) * 1.45));
        nextState = 'Braking';
      }
    }

    // Physics-accurate safe following gap behind lead vehicle (ALWAYS enforced, even while changing lanes!)
    const gapComfort =
      drv.personality === 'cautious' ? 48 : drv.personality === 'aggressive' ? 28 : 36;
    const brakingDist =
      (veh.speed * veh.speed) / (2 * Math.max(190, veh.spec.braking * 0.85));
    const safeFollowDist = gapComfort + veh.speed * 0.32 + brakingDist;

    if (leadVehicle) {
      if (closestLeadDist < 24) {
        desiredSpeed = 0;
        nextState = leadVehicle.speed < 15 ? 'Stopped' : 'Braking';
        if (leadVehicle.occupant === 'player' && Math.random() < 0.03 && onHonk) {
          onHonk(veh);
        }
      } else if (closestLeadDist < safeFollowDist + 36) {
        const denom = Math.max(24, safeFollowDist + 14);
        const ratio = Phaser.Math.Clamp((closestLeadDist - 22) / denom, 0, 1);
        const leadHeadingDot =
          fwdX * Math.cos(leadVehicle.angle) + fwdY * Math.sin(leadVehicle.angle);
        const effectiveLeadSpeed = leadHeadingDot > 0.25 ? leadVehicle.speed : 0;
        const matchSpeed = effectiveLeadSpeed + ratio * 70;
        desiredSpeed = Math.min(desiredSpeed, matchSpeed);
        if (nextState === 'Driving') {
          nextState = ratio < 0.48 ? 'Braking' : 'Following';
        }
      }
    }

    // 5. Stuck detection & fast intersection clearance recovery
    const stuckLimit = insideIntersection ? 1.25 : 2.1;
    if (
      !signalHold &&
      !yieldIntersection &&
      ((desiredSpeed > 30 && veh.speed < 14) || (insideIntersection && veh.speed < 14))
    ) {
      drv.stuckTimer += dt;
      if (drv.stuckTimer > stuckLimit) {
        drv.state = 'Recovering';
        drv.recoverTimer = 0.85;
        drv.recoverSteer =
          obstacleOffsetSteer !== 0
            ? -Math.sign(obstacleOffsetSteer) * 0.75
            : Math.random() > 0.5
              ? 0.7
              : -0.7;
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
    const avoidSteerContribution =
      wallSteerBias !== 0
        ? wallSteerBias * 0.85
        : nextState === 'Avoiding'
          ? obstacleOffsetSteer
          : pedHazardDist < 75 && pedSteerBias !== 0
            ? pedSteerBias * 0.5
            : 0;

    const steer = Phaser.Math.Clamp(angleDiff * 2.4 + avoidSteerContribution, -1, 1);

    // 7. Progressive Throttle / Strong Emergency Braking
    let throttle = 0;
    let handbrake = false;
    const speedErr = desiredSpeed - veh.speed;
    if (desiredSpeed <= 1) {
      throttle = veh.speed > 6 ? -1.0 : 0;
      if (veh.speed > 55 && (closestLeadDist < 22 || pedHazardDist < 26 || wallEmergencyStop)) {
        handbrake = true;
      }
    } else if (speedErr > 25) {
      throttle = Phaser.Math.Clamp(speedErr / 90, 0.25, 0.85);
    } else if (speedErr < -12) {
      throttle = Phaser.Math.Clamp(speedErr / 68, -1.0, -0.2);
    } else {
      throttle = 0.14;
    }

    return {
      throttle,
      steer,
      handbrake,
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

    if (Math.hypot(sx - focusX, sy - focusY) < 240) return;

    // Ensure no overlap with any vehicle (including police cruisers) or solid building/wall
    const spawnFwdX = Math.cos(angle);
    const spawnFwdY = Math.sin(angle);
    for (const v of this.vehicles) {
      const d = Math.hypot(v.x - sx, v.y - sy);
      if (d < 155) return;
      const fwd = (v.x - sx) * spawnFwdX + (v.y - sy) * spawnFwdY;
      if (fwd > 0 && fwd < 165 && Math.abs((v.x - sx) * -spawnFwdY + (v.y - sy) * spawnFwdX) < 36) {
        return;
      }
    }
    for (const c of policeCruisers) {
      if (Math.hypot(c.x - sx, c.y - sy) < 155) return;
    }
    const spawnWalls = this.regionManager.queryNearbySolidBuildings(sx, sy, 34);
    for (const box of spawnWalls) {
      if (sx >= box.x - 24 && sx <= box.x + box.w + 24 && sy >= box.y - 24 && sy <= box.y + box.h + 24) {
        return;
      }
    }

    const specId =
      Math.random() < 0.24
        ? 'honda_cg_160_titan'
        : CIVILIAN_TRAFFIC_POOL[Math.floor(Math.random() * CIVILIAN_TRAFFIC_POOL.length)];
    this.spawnVehicle(specId, sx, sy, angle, 'civilian');
  }

  clearAll(): void {
    for (const v of this.vehicles) v.destroy();
    this.vehicles = [];
    this.drivers.clear();
    this.spawnedParkedKeys.clear();
  }
}
