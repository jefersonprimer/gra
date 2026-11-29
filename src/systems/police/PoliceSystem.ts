import Phaser from 'phaser';
import type { Vec2 } from '../../engine/core/Types';
import { PoliceEntity } from '../../entities/police/PoliceEntity';
import { VehicleEntity, type VehicleControlInput } from '../../entities/vehicle/VehicleEntity';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import { RoadGraph, type CardinalDir } from '../traffic/RoadGraph';
import type { TrafficLightSystem } from '../traffic/TrafficLightSystem';
import { VEHICLE_CATALOG } from '../vehicles/VehicleCatalog';

export interface PoliceUpdateResult {
  nearestPoliceDist: number;
  evadedStar: boolean;
}

interface PoliceWaypoint {
  x: number;
  y: number;
  kind: 'stop_line' | 'turn_arc' | 'lane_exit';
  nodeId: string;
  dir: CardinalDir;
}

interface CruiserNavState {
  nodePath: string[];
  waypoints: PoliceWaypoint[];
  waypointIndex: number;
  lastTravelDir: CardinalDir;
  lastTravelVec: Vec2;
  stuckTimer: number;
  recoverTimer: number;
  recoverSteer: number;
}

export class PoliceSystem {
  private scene: Phaser.Scene;
  private map: CityMapData;
  private roadGraph: RoadGraph;
  private trafficLights: TrafficLightSystem;
  private cruisers: VehicleEntity[] = [];
  private navStates = new Map<string, CruiserNavState>();
  private officers: PoliceEntity[] = [];
  private nextId = 1;

  heat = 0;
  wantedLevel = 0;
  private evadeTimer = 0;
  private readonly evadeDurationPerStar = 7.5;
  private spawnCooldown = 0;

  constructor(
    scene: Phaser.Scene,
    map: CityMapData,
    roadGraph: RoadGraph,
    trafficLights: TrafficLightSystem
  ) {
    this.scene = scene;
    this.map = map;
    this.roadGraph = roadGraph;
    this.trafficLights = trafficLights;
  }

  getCruisers(): VehicleEntity[] {
    return this.cruisers;
  }

  getOfficers(): PoliceEntity[] {
    return this.officers;
  }

  getEvadeRatio(): number {
    if (this.wantedLevel === 0) return 0;
    return Phaser.Math.Clamp(this.evadeTimer / this.evadeDurationPerStar, 0, 1);
  }

  addCrimeHeat(amount: number): number {
    this.heat = Phaser.Math.Clamp(this.heat + amount, 0, 500);
    this.evadeTimer = 0;
    const prev = this.wantedLevel;
    this.recomputeWantedLevel();
    return this.wantedLevel - prev;
  }

  setMinimumWanted(stars: number): void {
    const targetHeat = stars * 100 - 40;
    if (this.heat < targetHeat) {
      this.heat = targetHeat;
      this.recomputeWantedLevel();
    }
  }

  clearWanted(): void {
    this.heat = 0;
    this.wantedLevel = 0;
    this.evadeTimer = 0;
    for (const c of this.cruisers) {
      c.sirenActive = false;
    }
  }

  private recomputeWantedLevel(): void {
    if (this.heat <= 0) this.wantedLevel = 0;
    else if (this.heat < 95) this.wantedLevel = 1;
    else if (this.heat < 190) this.wantedLevel = 2;
    else if (this.heat < 290) this.wantedLevel = 3;
    else if (this.heat < 395) this.wantedLevel = 4;
    else this.wantedLevel = 5;
  }

  update(
    dt: number,
    playerX: number,
    playerY: number,
    playerInVehicle: boolean,
    allVehicles: VehicleEntity[],
    onOfficerFire: (fromX: number, fromY: number, angle: number) => void
  ): PoliceUpdateResult {
    // Ensure 1-2 ambient patrolling cruisers exist around the city, scaling up with wanted stars
    const desiredCruisers = this.wantedLevel === 0 ? 2 : Math.min(5, this.wantedLevel + 1);
    const desiredOfficers = this.wantedLevel === 0 ? 0 : Math.min(5, this.wantedLevel);

    this.spawnCooldown -= dt;
    if (this.spawnCooldown <= 0) {
      if (this.cruisers.length < desiredCruisers) {
        this.spawnCooldown = 1.6;
        this.spawnCruiserNear(playerX, playerY, allVehicles);
      } else if (this.officers.length < desiredOfficers && this.wantedLevel >= 1) {
        this.spawnCooldown = 1.8;
        this.spawnOfficerNear(playerX, playerY);
      }
    }

    let nearestDist = Infinity;

    // Update Police Cruisers
    for (let i = this.cruisers.length - 1; i >= 0; i--) {
      const c = this.cruisers[i];
      const dist = Math.hypot(c.x - playerX, c.y - playerY);

      // If player hijacked this cruiser, hand off cleanly
      if (c.occupant === 'player') {
        this.navStates.delete(c.id);
        this.cruisers.splice(i, 1);
        continue;
      }

      if (c.destroyed || dist > 1600) {
        this.navStates.delete(c.id);
        c.destroy();
        this.cruisers.splice(i, 1);
        continue;
      }

      if (dist < nearestDist) nearestDist = dist;

      c.sirenActive = this.wantedLevel > 0;
      const nav = this.ensureNavState(c);

      if (this.wantedLevel === 0) {
        // Calm lane-following city patrol obeying signals and vehicles ahead
        const ctrl = this.computePatrolControls(dt, c, nav, allVehicles);
        c.updatePhysics(dt, ctrl, this.map.width, this.map.height);
      } else {
        // Active pursuit steering toward player with stuck recovery
        const ctrl = this.computePursuitControls(dt, c, nav, playerX, playerY);
        c.updatePhysics(dt, ctrl, this.map.width, this.map.height);

        // Dismount an officer if close to an on-foot player
        if (!playerInVehicle && dist < 175 && this.officers.length < desiredOfficers + 1) {
          c.vx *= 0.2;
          c.vy *= 0.2;
          const offX = c.x + Math.cos(c.angle + Math.PI / 2) * 24;
          const offY = c.y + Math.sin(c.angle + Math.PI / 2) * 24;
          this.officers.push(
            new PoliceEntity(this.scene, `cop_${this.nextId++}`, 'police', offX, offY, 65)
          );
        }
      }
    }

    // Update Police Officers on foot
    for (let i = this.officers.length - 1; i >= 0; i--) {
      const cop = this.officers[i];
      const dist = Math.hypot(cop.x - playerX, cop.y - playerY);

      if (!cop.alive || dist > 1100 || this.wantedLevel === 0) {
        if (!cop.alive && dist < 900) {
          continue;
        }
        cop.destroy();
        this.officers.splice(i, 1);
        continue;
      }

      if (dist < nearestDist) nearestDist = dist;
      cop.updateAI(dt, playerX, playerY, this.map.width, this.map.height, onOfficerFire);
    }

    // Wanted evasion cooldown when out of police range (> 580 px)
    let evadedStar = false;
    if (this.wantedLevel > 0) {
      if (nearestDist > 580) {
        this.evadeTimer += dt;
        if (this.evadeTimer >= this.evadeDurationPerStar) {
          this.evadeTimer = 0;
          this.heat = Math.max(0, (this.wantedLevel - 1) * 90 - 5);
          const old = this.wantedLevel;
          this.recomputeWantedLevel();
          if (this.wantedLevel < old) {
            evadedStar = true;
          }
        }
      } else {
        this.evadeTimer = Math.max(0, this.evadeTimer - dt * 1.6);
      }
    }

    return {
      nearestPoliceDist: nearestDist,
      evadedStar,
    };
  }

  private ensureNavState(cruiser: VehicleEntity): CruiserNavState {
    let nav = this.navStates.get(cruiser.id);
    if (!nav) {
      nav = {
        nodePath: [],
        waypoints: [],
        waypointIndex: 0,
        lastTravelDir: this.closestCardinalDir(cruiser.angle),
        lastTravelVec: { x: Math.cos(cruiser.angle), y: Math.sin(cruiser.angle) },
        stuckTimer: 0,
        recoverTimer: 0,
        recoverSteer: 0,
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
    const lastNode = this.roadGraph.getNode(lastId) ?? this.roadGraph.findNearestNode(cruiser.x, cruiser.y);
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
    allVehicles: VehicleEntity[]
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

    if ((distNow < (wp.kind === 'turn_arc' ? 32 : 24) || (wp.kind === 'stop_line' && wpFwdInit < -8)) && canAdvanceStop) {
      nav.waypointIndex++;
      if (nav.waypointIndex >= nav.waypoints.length) {
        this.extendPatrolRoute(cruiser, nav);
      }
      wp = nav.waypoints[nav.waypointIndex];
      if (!wp) return { throttle: 0.3, steer: 0, handbrake: false };
    }

    // Check vehicle ahead in lane corridor
    let closestLeadDist = Infinity;
    let leadSpeed = 0;
    for (const other of allVehicles) {
      if (other.id === cruiser.id) continue;
      const dx = other.x - cruiser.x;
      const dy = other.y - cruiser.y;
      if (Math.abs(dx) > 160 || Math.abs(dy) > 160) continue;
      const f = dx * fwdX + dy * fwdY;
      const l = dx * rightX + dy * rightY;
      const minGap = (cruiser.spec.length + other.spec.length) * 0.5;
      const halfW = (cruiser.spec.width + other.spec.width) * 0.5 + 7;
      if (f > minGap * 0.4 && Math.abs(l) < halfW) {
        const headingDot =
          fwdX * Math.cos(other.angle) + fwdY * Math.sin(other.angle);
        if (headingDot < -0.5 && f > 68) continue;
        const net = f - minGap;
        if (net < closestLeadDist) {
          closestLeadDist = net;
          leadSpeed = other.speed;
        }
      }
    }

    const distToWp = Math.hypot(wp.x - cruiser.x, wp.y - cruiser.y);
    const wpFwdNow = (wp.x - cruiser.x) * fwdX + (wp.y - cruiser.y) * fwdY;
    const insideIntersection = wp.kind === 'turn_arc' || wp.kind === 'lane_exit';
    let signalHold = false;
    let signalSlow = false;
    if (wp.kind === 'stop_line' && wpFwdNow >= -8 && distToWp < 125) {
      const sig = this.trafficLights.getVehicleSignal(wp.nodeId, wp.dir);
      if (sig === 'red' || (sig === 'yellow' && distToWp > 26)) {
        signalHold = distToWp < 82;
        signalSlow = true;
      }
    }

    let desiredSpeed = wp.kind === 'turn_arc' ? 135 : 175;
    if (signalSlow) desiredSpeed = Math.min(desiredSpeed, Math.max(0, (distToWp - 18) * 2.2));
    if (signalHold && distToWp < 32) desiredSpeed = 0;

    if (closestLeadDist < 20) {
      desiredSpeed = 0;
    } else if (closestLeadDist < 75) {
      const ratio = Phaser.Math.Clamp((closestLeadDist - 18) / 57, 0, 1);
      desiredSpeed = Math.min(desiredSpeed, leadSpeed + ratio * 75);
    }

    // Stuck recovery so patrol cruisers never stall in intersections or streets
    const stuckLimit = insideIntersection ? 1.25 : 2.2;
    if (!signalHold && ((desiredSpeed > 30 && cruiser.speed < 14) || (insideIntersection && cruiser.speed < 14))) {
      nav.stuckTimer += dt;
      if (nav.stuckTimer > stuckLimit) {
        nav.recoverTimer = 0.85;
        nav.recoverSteer = Math.random() > 0.5 ? 0.7 : -0.7;
        return { throttle: -0.68, steer: nav.recoverSteer, handbrake: false };
      }
    } else {
      nav.stuckTimer = Math.max(0, nav.stuckTimer - dt * 1.5);
    }

    const targetAngle = Math.atan2(wp.y - cruiser.y, wp.x - cruiser.x);
    const diff = Phaser.Math.Angle.Wrap(targetAngle - cruiser.angle);
    const steer = Phaser.Math.Clamp(diff * 2.3, -1, 1);

    let throttle = 0;
    const speedErr = desiredSpeed - cruiser.speed;
    if (desiredSpeed <= 1) throttle = cruiser.speed > 10 ? -0.9 : 0;
    else if (speedErr > 25) throttle = Phaser.Math.Clamp(speedErr / 90, 0.25, 0.78);
    else if (speedErr < -18) throttle = Phaser.Math.Clamp(speedErr / 80, -0.85, -0.15);
    else throttle = 0.12;

    return { throttle, steer, handbrake: false };
  }

  private computePursuitControls(
    dt: number,
    cruiser: VehicleEntity,
    nav: CruiserNavState,
    targetX: number,
    targetY: number
  ): VehicleControlInput {
    if (nav.recoverTimer > 0) {
      nav.recoverTimer -= dt;
      if (nav.recoverTimer <= 0) {
        nav.stuckTimer = 0;
      } else {
        return { throttle: -0.7, steer: nav.recoverSteer, handbrake: false };
      }
    }

    const desired = Math.atan2(targetY - cruiser.y, targetX - cruiser.x);
    const diff = Phaser.Math.Angle.Wrap(desired - cruiser.angle);
    const dist = Math.hypot(targetX - cruiser.x, targetY - cruiser.y);

    if (dist > 110 && cruiser.speed < 14) {
      nav.stuckTimer += dt;
      if (nav.stuckTimer > 1.5) {
        nav.recoverTimer = 0.75;
        nav.recoverSteer = diff >= 0 ? -0.8 : 0.8;
        return { throttle: -0.7, steer: nav.recoverSteer, handbrake: false };
      }
    } else {
      nav.stuckTimer = Math.max(0, nav.stuckTimer - dt * 2);
    }

    const steer = Phaser.Math.Clamp(diff * 2.4, -1, 1);
    const throttle = Math.abs(diff) > 1.7 ? -0.4 : dist < 95 ? 0.35 : 0.92;
    return {
      throttle,
      steer,
      handbrake: Math.abs(diff) > 1.25 && cruiser.speed > 240,
    };
  }

  private spawnCruiserNear(
    playerX: number,
    playerY: number,
    allVehicles: VehicleEntity[]
  ): void {
    if (this.roadGraph.nodeList.length < 2) return;
    const rc = this.map.roadCenters;
    let sx = 0;
    let sy = 0;
    let angle = 0;

    if (rc.length >= 2) {
      const validX = rc.filter((x) => Math.abs(x - playerX) < 1050);
      const validY = rc.filter((y) => Math.abs(y - playerY) < 1050);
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

      const horizontal = Math.random() > 0.5;
      if (horizontal) {
        const ry = validY[Math.floor(Math.random() * validY.length)];
        const midX = pickMidBlockCoord(playerX);
        if (midX === null) return;
        const goRight = Math.random() > 0.5;
        sx = midX;
        sy = goRight ? ry + 26 : ry - 26;
        angle = goRight ? 0 : Math.PI;
      } else {
        const rx = validX[Math.floor(Math.random() * validX.length)];
        const midY = pickMidBlockCoord(playerY);
        if (midY === null) return;
        const goDown = Math.random() > 0.5;
        sx = goDown ? rx - 26 : rx + 26;
        sy = midY;
        angle = goDown ? Math.PI / 2 : -Math.PI / 2;
      }
    } else {
      const candidates = this.roadGraph.nodeList.filter(
        (n) => n.neighbors.length > 0 && Math.hypot(n.x - playerX, n.y - playerY) < 1100
      );
      if (candidates.length === 0) return;
      const nA = candidates[Math.floor(Math.random() * candidates.length)];
      const edge = nA.neighbors[Math.floor(Math.random() * nA.neighbors.length)];
      const nB = this.roadGraph.getNode(edge.nodeId);
      if (!nB) return;
      const dx = nB.x - nA.x;
      const dy = nB.y - nA.y;
      if (Math.hypot(dx, dy) < 75) return;
      angle = Math.atan2(dy, dx);
      const rightX = -Math.sin(angle);
      const rightY = Math.cos(angle);
      const laneOff = this.roadGraph.getLaneOffsetForEdge(edge);
      sx = nA.x + dx * 0.5 + rightX * laneOff;
      sy = nA.y + dy * 0.5 + rightY * laneOff;
    }

    const dist = Math.hypot(sx - playerX, sy - playerY);
    if (dist < 420 || dist > 1250) return;

    for (const v of allVehicles) {
      if (Math.hypot(v.x - sx, v.y - sy) < 130) return;
    }

    const cruiser = new VehicleEntity(
      this.scene,
      `copcar_${this.nextId++}`,
      VEHICLE_CATALOG.police_cruiser,
      sx,
      sy,
      angle,
      'police'
    );
    cruiser.sirenActive = this.wantedLevel > 0;
    this.cruisers.push(cruiser);
    this.ensureNavState(cruiser);
  }

  private spawnOfficerNear(playerX: number, playerY: number): void {
    const a = Math.random() * Math.PI * 2;
    const dist = 420 + Math.random() * 140;
    const ox = Phaser.Math.Clamp(playerX + Math.cos(a) * dist, 60, this.map.width - 60);
    const oy = Phaser.Math.Clamp(playerY + Math.sin(a) * dist, 60, this.map.height - 60);
    this.officers.push(new PoliceEntity(this.scene, `cop_${this.nextId++}`, 'police', ox, oy, 65));
  }

  clearAll(): void {
    for (const c of this.cruisers) c.destroy();
    for (const o of this.officers) o.destroy();
    this.cruisers = [];
    this.navStates.clear();
    this.officers = [];
    this.clearWanted();
  }
}
