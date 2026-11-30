import type { Rect, Vec2 } from '../../engine/core/Types';
import { resolveCircleVsRects } from '../../engine/physics/CollisionResolver';
import type { VehicleControlInput, VehicleEntity } from '../../entities/vehicle/VehicleEntity';
import type { RoadGraph } from '../traffic/RoadGraph';
import type { TrafficLightSystem } from '../traffic/TrafficLightSystem';
import type { EmergencyResponderActor, EmergencyUnit } from './EmergencyTypes';

function wrapAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export class EmergencyNavHelper {
  private roadGraph: RoadGraph;
  private trafficLights: TrafficLightSystem;
  private worldWidth: number;
  private worldHeight: number;
  private queryWalls: (x: number, y: number, r: number) => Rect[];

  constructor(
    roadGraph: RoadGraph,
    trafficLights: TrafficLightSystem,
    worldWidth: number,
    worldHeight: number,
    queryWalls: (x: number, y: number, r: number) => Rect[]
  ) {
    this.roadGraph = roadGraph;
    this.trafficLights = trafficLights;
    this.worldWidth = worldWidth;
    this.worldHeight = worldHeight;
    this.queryWalls = queryWalls;
  }

  planRoute(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    blockedEdgeKeys?: Set<string>
  ): string[] {
    if (this.roadGraph.nodeList.length === 0) return [];
    const startNode = this.roadGraph.findNearestNode(fromX, fromY);
    const goalNode = this.roadGraph.findNearestNode(toX, toY);
    if (!startNode || !goalNode) return [];
    const path = this.roadGraph.findRoute(startNode.id, goalNode.id, undefined, blockedEdgeKeys);
    return path.length >= 1 ? path : [startNode.id, goalNode.id];
  }

  /**
   * Finds a safe road-aligned spawn point near the unit's base station (or nearest node if out of road bounds).
   */
  resolveBaseSpawn(
    basePos: Vec2,
    targetX: number,
    targetY: number,
    allVehicles: VehicleEntity[]
  ): { x: number; y: number; angle: number; startNodeId: string } | null {
    if (this.roadGraph.nodeList.length < 2) {
      const ang = Math.atan2(targetY - basePos.y, targetX - basePos.x);
      return {
        x: clamp(basePos.x, 48, this.worldWidth - 48),
        y: clamp(basePos.y, 48, this.worldHeight - 48),
        angle: ang,
        startNodeId: '',
      };
    }

    const baseNode = this.roadGraph.findNearestNode(basePos.x, basePos.y);
    const tryNodes = [baseNode];

    // If base road spawn is crowded, also check adjacent nodes
    for (const edge of baseNode.neighbors) {
      const nb = this.roadGraph.getNode(edge.nodeId);
      if (nb) tryNodes.push(nb);
    }

    for (const node of tryNodes) {
      if (node.neighbors.length === 0) continue;
      // Pick neighbor pointing generally toward target when possible
      let bestEdge = node.neighbors[0];
      let bestDot = -Infinity;
      const toTgtX = targetX - node.x;
      const toTgtY = targetY - node.y;
      const toTgtLen = Math.hypot(toTgtX, toTgtY) || 1;
      for (const e of node.neighbors) {
        const nb = this.roadGraph.getNode(e.nodeId);
        if (!nb) continue;
        const dx = nb.x - node.x;
        const dy = nb.y - node.y;
        const dLen = Math.hypot(dx, dy) || 1;
        const dot = (dx / dLen) * (toTgtX / toTgtLen) + (dy / dLen) * (toTgtY / toTgtLen);
        if (dot > bestDot) {
          bestDot = dot;
          bestEdge = e;
        }
      }

      const nextNode = this.roadGraph.getNode(bestEdge.nodeId);
      if (!nextNode) continue;
      const dx = nextNode.x - node.x;
      const dy = nextNode.y - node.y;
      const segLen = Math.hypot(dx, dy) || 1;
      const angle = Math.atan2(dy, dx);
      const rightX = -Math.sin(angle);
      const rightY = Math.cos(angle);
      const laneOff = this.roadGraph.getLaneOffsetForEdge(bestEdge);
      const t = Math.min(0.45, 72 / segLen);
      const sx = clamp(node.x + dx * t + rightX * laneOff, 42, this.worldWidth - 42);
      const sy = clamp(node.y + dy * t + rightY * laneOff, 42, this.worldHeight - 42);

      const blocked = allVehicles.some((v) => !v.destroyed && Math.hypot(v.x - sx, v.y - sy) < 64);
      if (!blocked) {
        return { x: sx, y: sy, angle, startNodeId: node.id };
      }
    }

    // Fallback: slightly offset from baseNode
    const fallbackNext = this.roadGraph.getNode(baseNode.neighbors[0]?.nodeId ?? '');
    const ang = fallbackNext
      ? Math.atan2(fallbackNext.y - baseNode.y, fallbackNext.x - baseNode.x)
      : Math.atan2(targetY - baseNode.y, targetX - baseNode.x);
    return {
      x: clamp(baseNode.x + Math.cos(ang) * 48, 42, this.worldWidth - 42),
      y: clamp(baseNode.y + Math.sin(ang) * 48, 42, this.worldHeight - 42),
      angle: ang,
      startNodeId: baseNode.id,
    };
  }

  /**
   * Computes lane-aware emergency driving controls, handles blocked-street detour replanning,
   * obeys red lights when siren is OFF, and brakes cleanly on scene arrival.
   */
  computeDrivingControls(
    dt: number,
    unit: EmergencyUnit,
    goalPos: Vec2,
    allVehicles: VehicleEntity[],
    parkRadius: number
  ): { controls: VehicleControlInput; arrived: boolean; rerouted: boolean } {
    const veh = unit.vehicle;
    let rerouted = false;

    if (unit.recoverTimer > 0) {
      unit.recoverTimer -= dt;
      return {
        controls: { throttle: -0.65, steer: unit.detourCount % 2 === 0 ? 0.72 : -0.72, handbrake: false },
        arrived: false,
        rerouted: false,
      };
    }

    const distToGoal = Math.hypot(goalPos.x - veh.x, goalPos.y - veh.y);
    if (distToGoal <= parkRadius) {
      return {
        controls: { throttle: veh.speed > 8 ? -0.9 : 0, steer: 0, handbrake: true },
        arrived: true,
        rerouted: false,
      };
    }

    // Check progress every 1.2s; if blocked for >1.8s, mark current edge blocked and reroute!
    unit.progressCheckTimer += dt;
    if (unit.progressCheckTimer >= 1.2) {
      const moved = Math.hypot(veh.x - unit.lastProgressPos.x, veh.y - unit.lastProgressPos.y);
      unit.lastProgressPos = { x: veh.x, y: veh.y };
      unit.progressCheckTimer = 0;

      if (moved < 18 && veh.speed < 22) {
        unit.stuckTimer += 1.2;
      } else {
        unit.stuckTimer = 0;
      }
    }

    if (unit.stuckTimer >= 2.4) {
      unit.stuckTimer = 0;
      unit.recoverTimer = 0.68;
      // Mark current segment as blocked and compute alternate route around blockage
      const prevNodeId = unit.nodePath[Math.max(0, unit.pathIndex - 1)];
      const nextNodeId = unit.nodePath[unit.pathIndex];
      if (prevNodeId && nextNodeId && prevNodeId !== nextNodeId) {
        unit.blockedEdgeKeys.add(`${prevNodeId}->${nextNodeId}`);
        const newPath = this.planRoute(veh.x, veh.y, goalPos.x, goalPos.y, unit.blockedEdgeKeys);
        if (newPath.length >= 2) {
          unit.nodePath = newPath;
          unit.pathIndex = 1;
          unit.detourCount++;
          rerouted = true;
        }
      }
      return {
        controls: { throttle: -0.65, steer: 0.7, handbrake: false },
        arrived: false,
        rerouted,
      };
    }

    // Determine active waypoint (road graph lane-shifted node or direct final approach)
    let wpPos: Vec2 = goalPos;
    const wpNodeId = unit.nodePath[unit.pathIndex];
    const prevNodeId = unit.nodePath[Math.max(0, unit.pathIndex - 1)];
    const wpNode = wpNodeId ? this.roadGraph.getNode(wpNodeId) : undefined;
    const prevNode = prevNodeId ? this.roadGraph.getNode(prevNodeId) : undefined;

    if (wpNode && distToGoal > parkRadius + 90) {
      let laneX = wpNode.x;
      let laneY = wpNode.y;
      if (prevNode && prevNode.id !== wpNode.id) {
        const edge = this.roadGraph.getEdge(prevNode.id, wpNode.id);
        const laneOff = this.roadGraph.getLaneOffsetForEdge(edge);
        const dir = this.roadGraph.getUnitVectorBetween(prevNode, wpNode);
        const rx = -dir.y;
        const ry = dir.x;
        laneX += rx * laneOff;
        laneY += ry * laneOff;
      }
      wpPos = { x: laneX, y: laneY };
      if (Math.hypot(wpPos.x - veh.x, wpPos.y - veh.y) < 52) {
        unit.pathIndex++;
        if (unit.pathIndex >= unit.nodePath.length) {
          wpPos = goalPos;
        }
      }
    }

    const fwdX = Math.cos(veh.angle);
    const fwdY = Math.sin(veh.angle);
    const rightX = -fwdY;
    const rightY = fwdX;

    // Obstacle sensing: avoid vehicles & solid buildings/barriers with speed-scaled braking
    let slowDown = false;
    let speedCap = Infinity;
    let avoidSteer = 0;
    let blockedAheadByObstacle = false;
    const brakingDist = (veh.speed * veh.speed) / (2 * Math.max(210, veh.spec.braking * 0.85));

    for (let i = 0; i < allVehicles.length; i++) {
      const other = allVehicles[i];
      if (other.id === veh.id) continue;
      const dx = other.x - veh.x;
      const dy = other.y - veh.y;
      if (Math.abs(dx) > 210 || Math.abs(dy) > 210) continue;
      const f = dx * fwdX + dy * fwdY;
      const l = dx * rightX + dy * rightY;
      const minGap = (veh.spec.length + other.spec.length) * 0.5;
      const halfW = (veh.spec.width + other.spec.width) * 0.5 + 8;
      const stopDist = minGap + 24 + veh.speed * 0.28 + brakingDist;
      if (f > minGap * 0.35 && f < stopDist + 28 && Math.abs(l) < halfW) {
        const headingDot = fwdX * Math.cos(other.angle) + fwdY * Math.sin(other.angle);
        const sameLaneHeadOn = Math.abs(l) < (veh.spec.width + other.spec.width) * 0.45 + 3;
        if (headingDot < -0.55 && !sameLaneHeadOn && f > 72) continue;
        const net = f - minGap;
        if (net < 20) {
          slowDown = true;
        } else {
          const ratio = clamp((net - 18) / Math.max(24, stopDist - minGap), 0, 1);
          const leadSpd = headingDot > 0.25 ? other.speed : 0;
          speedCap = Math.min(speedCap, leadSpd + ratio * 75);
        }
        avoidSteer = l >= 0 ? -0.58 : 0.58;
        if (other.speed < 10 && f < minGap + 42) {
          blockedAheadByObstacle = true;
        }
        break;
      }
    }

    // Check solid buildings/walls/barriers using closest point on rect (works accurately for huge buildings)
    const wallLookDist = Math.max(60, veh.spec.length * 0.72 + veh.speed * 0.28);
    const probeX = veh.x + fwdX * (veh.spec.length * 0.35);
    const probeY = veh.y + fwdY * (veh.spec.length * 0.35);
    const aheadWalls = this.queryWalls(
      veh.x + fwdX * wallLookDist * 0.38,
      veh.y + fwdY * wallLookDist * 0.38,
      wallLookDist + veh.collisionRadius + 24
    );
    if (aheadWalls.length > 0) {
      let wallSteer = 0;
      const frontHalf = veh.spec.length * 0.5;
      const safeHalfW = veh.spec.width * 0.5 + 7;
      for (let w = 0; w < aheadWalls.length; w++) {
        const box = aheadWalls[w];
        const cx = clamp(probeX, box.x, box.x + box.w);
        const cy = clamp(probeY, box.y, box.y + box.h);
        const f = (cx - veh.x) * fwdX + (cy - veh.y) * fwdY;
        const l = (cx - veh.x) * rightX + (cy - veh.y) * rightY;
        if (f > frontHalf * 0.25 && f < wallLookDist && Math.abs(l) < safeHalfW) {
          const clearance = Math.max(0, f - frontHalf);
          const urgency = 1 - clearance / Math.max(1, wallLookDist - frontHalf);
          wallSteer += (l >= 0 ? -1 : 1) * (0.55 + urgency * 0.65);
          if (clearance < 16) {
            slowDown = true;
            blockedAheadByObstacle = true;
          } else {
            speedCap = Math.min(speedCap, Math.max(25, (clearance - 6) * 2.1));
          }
        } else if (f > -frontHalf * 0.35 && f <= frontHalf * 0.45 && Math.abs(l) < safeHalfW + 3) {
          wallSteer += (l >= 0 ? -1 : 1) * 0.45;
        }
      }
      if (wallSteer !== 0) {
        avoidSteer = clamp(avoidSteer * 0.4 + wallSteer, -0.95, 0.95);
      }
    }

    if (blockedAheadByObstacle && prevNodeId && wpNodeId && !unit.blockedEdgeKeys.has(`${prevNodeId}->${wpNodeId}`)) {
      unit.stuckTimer += dt * 1.6;
    }

    // Non-emergency return obeys traffic lights cleanly
    if (!veh.sirenActive && wpNode) {
      const sig = this.trafficLights.getVehicleSignal(wpNode.id, 0);
      if (sig === 'red' && Math.hypot(wpNode.x - veh.x, wpNode.y - veh.y) < 88) {
        slowDown = true;
      }
    }

    const desiredAngle = Math.atan2(wpPos.y - veh.y, wpPos.x - veh.x);
    const diff = wrapAngle(desiredAngle - veh.angle);
    const steer = clamp(diff * 2.25 + avoidSteer, -1, 1);

    const maxResponseSpeed = veh.sirenActive
      ? Math.min(275, veh.spec.maxSpeed * 0.8)
      : Math.min(180, veh.spec.maxSpeed * 0.56);

    const approachFactor = distToGoal < parkRadius + 80 ? clamp((distToGoal - parkRadius * 0.6) / 80, 0.3, 1) : 1;
    const targetSpeed = slowDown ? 0 : Math.min(maxResponseSpeed * approachFactor, speedCap);

    const throttle =
      targetSpeed <= 1
        ? veh.speed > 8
          ? -1.0
          : 0
        : veh.speed < targetSpeed - 12
          ? 0.8
          : veh.speed > targetSpeed + 14
            ? -0.55
            : 0.14;

    return {
      controls: { throttle, steer, handbrake: slowDown && veh.speed > 65 },
      arrived: false,
      rerouted,
    };
  }

  /**
   * Moves a foot responder (paramedic, firefighter, police officer) toward targetX/Y
   * while steering cleanly around walls, buildings, and vehicles.
   */
  stepFootResponder(
    dt: number,
    actor: EmergencyResponderActor,
    targetX: number,
    targetY: number,
    speed: number,
    allVehicles: VehicleEntity[],
    stopDist = 18
  ): boolean {
    const dx = targetX - actor.x;
    const dy = targetY - actor.y;
    const dist = Math.hypot(dx, dy);

    if (dist <= stopDist) {
      actor.angle = Math.atan2(dy, dx);
      return true;
    }

    const dirX = dx / dist;
    const dirY = dy / dist;
    let steerX = dirX;
    let steerY = dirY;

    // Sidestep solid buildings & props
    const walls = this.queryWalls(actor.x, actor.y, 28);
    for (let i = 0; i < walls.length; i++) {
      const b = walls[i];
      const cx = b.x + b.w * 0.5;
      const cy = b.y + b.h * 0.5;
      const ox = actor.x - cx;
      const oy = actor.y - cy;
      const d = Math.hypot(ox, oy) || 1;
      const safeR = Math.max(b.w, b.h) * 0.5 + 16;
      if (d < safeR) {
        const w = (safeR - d) / safeR;
        const nx = ox / d;
        const ny = oy / d;
        steerX += nx * w * 1.4;
        steerY += ny * w * 1.4;
        // Tangential slide around wall edge
        const cross = -ny * dirX + nx * dirY;
        const side = cross >= 0 ? 1 : -1;
        steerX += -ny * side * w * 1.25;
        steerY += nx * side * w * 1.25;
      }
    }

    // Sidestep vehicles
    for (let i = 0; i < allVehicles.length; i++) {
      const v = allVehicles[i];
      const ox = actor.x - v.x;
      const oy = actor.y - v.y;
      const d = Math.hypot(ox, oy) || 1;
      const safeR = v.collisionRadius + 14;
      if (d < safeR) {
        const w = (safeR - d) / safeR;
        const nx = ox / d;
        const ny = oy / d;
        steerX += nx * w * 1.3;
        steerY += ny * w * 1.3;
        const cross = -ny * dirX + nx * dirY;
        const side = cross >= 0 ? 1 : -1;
        steerX += -ny * side * w * 1.1;
        steerY += nx * side * w * 1.1;
      }
    }

    const sLen = Math.hypot(steerX, steerY) || 1;
    const stepDist = Math.min(dist, speed * dt);
    actor.x = clamp(actor.x + (steerX / sLen) * stepDist, 16, this.worldWidth - 16);
    actor.y = clamp(actor.y + (steerY / sLen) * stepDist, 16, this.worldHeight - 16);
    actor.angle = Math.atan2(steerY, steerX);

    // Hard resolve against solid boxes
    const postWalls = this.queryWalls(actor.x, actor.y, 16);
    const push = resolveCircleVsRects(actor.x, actor.y, 9, postWalls);
    if (push.collided) {
      actor.x = clamp(actor.x + push.pushX, 16, this.worldWidth - 16);
      actor.y = clamp(actor.y + push.pushY, 16, this.worldHeight - 16);
    }

    return Math.hypot(targetX - actor.x, targetY - actor.y) <= stopDist;
  }
}
