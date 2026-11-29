import type { Vec2 } from '../../engine/core/Types';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import { GpsPathfinder } from './GpsPathfinder';
import { GpsRoadGraph } from './GpsRoadGraph';
import type { GpsHudSnapshot, GpsWaypoint } from './GpsTypes';
import { WaypointManager } from './WaypointManager';

const OFF_ROUTE_THRESHOLD_PX = 94;
const RECALC_COOLDOWN_SEC = 0.9;
const ARRIVAL_PIN_RADIUS_PX = 54;
const ARRIVAL_CURB_RADIUS_PX = 42;

function closestPointOnPolyline(
  px: number,
  py: number,
  pts: Vec2[]
): { segIndex: number; projX: number; projY: number; dist: number } {
  let bestSeg = 0;
  let bestX = pts[0].x;
  let bestY = pts[0].y;
  let bestDistSq = Infinity;

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 1e-6) {
      t = ((px - a.x) * dx + (py - a.y) * dy) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
    }
    const qx = a.x + dx * t;
    const qy = a.y + dy * t;
    const dSq = (px - qx) * (px - qx) + (py - qy) * (py - qy);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestSeg = i;
      bestX = qx;
      bestY = qy;
    }
  }

  return {
    segIndex: bestSeg,
    projX: bestX,
    projY: bestY,
    dist: Math.sqrt(bestDistSq),
  };
}

function computeNextTurnInstruction(
  pts: Vec2[],
  pixelsPerMeter: number,
  destinationName: string | null
): string | null {
  if (pts.length < 2) return null;
  let accumPx = 0;

  for (let i = 0; i < pts.length - 2; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const p2 = pts[i + 2];
    const v1x = p1.x - p0.x;
    const v1y = p1.y - p0.y;
    const v2x = p2.x - p1.x;
    const v2y = p2.y - p1.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    accumPx += l1;
    if (l1 < 4 || l2 < 4) continue;

    const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)));
    const angleDeg = (Math.acos(dot) * 180) / Math.PI;
    if (angleDeg >= 36) {
      const cross = v1x * v2y - v1y * v2x;
      const distM = Math.max(5, Math.round(accumPx / pixelsPerMeter));
      const turnDir =
        angleDeg >= 125
          ? 'Retorno'
          : cross > 0
            ? 'Vire à direita'
            : 'Vire à esquerda';
      return `${turnDir} em ${distM}m`;
    }
  }

  const totalPx = pts.reduce(
    (sum, pt, idx) =>
      idx === 0 ? 0 : sum + Math.hypot(pt.x - pts[idx - 1].x, pt.y - pts[idx - 1].y),
    0
  );
  const remM = Math.max(1, Math.round(totalPx / pixelsPerMeter));
  if (remM <= 45) {
    return destinationName ? `Chegando a ${destinationName}` : 'Destino à frente';
  }
  return `Siga em frente (${remM}m)`;
}

/**
 * Central GPS controller coordinating RoadGraph, WaypointManager, and A* Pathfinding.
 * Handles dynamic route trimming as the player moves, off-route detection,
 * throttled recalculation, and arrival detection without per-frame pathfinding overhead.
 */
export class GPSManager {
  readonly graph: GpsRoadGraph;
  readonly waypoints: WaypointManager;
  readonly pathfinder: GpsPathfinder;

  private routePoints: Vec2[] = [];
  private reachable = false;
  private offRoute = false;
  private arrived = false;
  private currentStreetName: string | null = null;
  private nextInstruction: string | null = null;
  private remainingDistanceM = 0;
  private directionAngle: number | null = null;

  private routeVersion = 0;
  private recalcCooldown = 0;
  private streetCheckTimer = 0;
  private lastTrimAnchor: Vec2 | null = null;
  private onArrivedCb?: (waypoint: GpsWaypoint) => void;

  constructor(map: CityMapData, onArrived?: (waypoint: GpsWaypoint) => void) {
    this.graph = new GpsRoadGraph(map);
    this.waypoints = new WaypointManager(map.width, map.height, this.graph);
    this.pathfinder = new GpsPathfinder(this.graph);
    this.onArrivedCb = onArrived;
  }

  setDestination(
    destX: number,
    destY: number,
    playerPos: Vec2,
    inVehicle: boolean,
    label?: string | null
  ): GpsHudSnapshot {
    const wp = this.waypoints.setWaypoint(destX, destY, label);
    this.arrived = false;
    this.offRoute = false;
    this.recalcCooldown = RECALC_COOLDOWN_SEC;
    this.computeRouteFrom(playerPos, inVehicle);
    return this.getSnapshot();
  }

  clearDestination(): GpsHudSnapshot {
    this.waypoints.clearWaypoint();
    this.routePoints = [];
    this.reachable = false;
    this.offRoute = false;
    this.arrived = false;
    this.nextInstruction = null;
    this.remainingDistanceM = 0;
    this.directionAngle = null;
    this.lastTrimAnchor = null;
    this.routeVersion++;
    return this.getSnapshot();
  }

  recalculate(playerPos: Vec2, inVehicle: boolean): void {
    if (!this.waypoints.hasWaypoint()) return;
    this.computeRouteFrom(playerPos, inVehicle);
  }

  update(dt: number, playerX: number, playerY: number, inVehicle: boolean): boolean {
    this.streetCheckTimer -= dt;
    if (this.streetCheckTimer <= 0) {
      this.streetCheckTimer = 0.35;
      const near = this.graph.projectPointToNearestEdge(playerX, playerY, false);
      this.currentStreetName = near && near.dist < 110 ? near.streetName : null;
    }

    const wp = this.waypoints.getWaypoint();
    if (!wp) return false;

    // 1. Check arrival at destination pin (or curb right next to off-road building pin)
    const distToPin = Math.hypot(playerX - wp.x, playerY - wp.y);
    const distToCurb = Math.hypot(playerX - wp.snappedX, playerY - wp.snappedY);
    const pinFromCurb = Math.hypot(wp.x - wp.snappedX, wp.y - wp.snappedY);
    const arrivedNow =
      distToPin <= ARRIVAL_PIN_RADIUS_PX ||
      (pinFromCurb > 24 && distToCurb <= ARRIVAL_CURB_RADIUS_PX);

    if (arrivedNow) {
      const completedWp = wp;
      this.waypoints.clearWaypoint();
      this.routePoints = [];
      this.reachable = false;
      this.offRoute = false;
      this.arrived = true;
      this.remainingDistanceM = 0;
      this.nextInstruction = 'Destino alcançado';
      this.directionAngle = null;
      this.lastTrimAnchor = null;
      this.routeVersion++;
      this.onArrivedCb?.(completedWp);
      return true;
    }

    if (this.recalcCooldown > 0) {
      this.recalcCooldown = Math.max(0, this.recalcCooldown - dt);
    }

    // 2. If currently unreachable or empty, retry occasionally
    if (!this.reachable || this.routePoints.length < 2) {
      if (this.recalcCooldown <= 0) {
        this.recalcCooldown = RECALC_COOLDOWN_SEC;
        this.computeRouteFrom({ x: playerX, y: playerY }, inVehicle);
        return true;
      }
      return false;
    }

    // 3. Measure distance to current route polyline & trim passed segments
    const closest = closestPointOnPolyline(playerX, playerY, this.routePoints);
    if (closest.dist > OFF_ROUTE_THRESHOLD_PX) {
      this.offRoute = true;
      if (this.recalcCooldown <= 0) {
        this.recalcCooldown = RECALC_COOLDOWN_SEC;
        this.computeRouteFrom({ x: playerX, y: playerY }, inVehicle);
        return true;
      }
      this.directionAngle = Math.atan2(wp.y - playerY, wp.x - playerX);
      return false;
    }

    this.offRoute = false;

    // Trim passed polyline vertices cleanly behind player
    const trimmed = closest.segIndex > 0;
    const movedAnchor =
      !this.lastTrimAnchor ||
      Math.hypot(closest.projX - this.lastTrimAnchor.x, closest.projY - this.lastTrimAnchor.y) >= 6;

    if (trimmed || movedAnchor) {
      const nextPts: Vec2[] = [
        { x: closest.projX, y: closest.projY },
        ...this.routePoints.slice(closest.segIndex + 1),
      ];
      if (nextPts.length >= 2) {
        this.routePoints = nextPts;
        this.lastTrimAnchor = { x: closest.projX, y: closest.projY };
        this.refreshMetrics(playerX, playerY, wp);
        this.routeVersion++;
        return true;
      }
    }

    return false;
  }

  getRouteVersion(): number {
    return this.routeVersion;
  }

  getSnapshot(): GpsHudSnapshot {
    const wp = this.waypoints.getWaypoint();
    return {
      active: wp !== null,
      reachable: this.reachable,
      arrived: this.arrived,
      offRoute: this.offRoute,
      waypoint: wp ? { ...wp } : null,
      routePoints: this.routePoints.map((p) => ({ ...p })),
      remainingDistanceM: this.remainingDistanceM,
      currentStreetName: this.currentStreetName,
      destinationStreetName: wp?.streetName ?? null,
      nextInstruction: this.nextInstruction,
      directionAngle: this.directionAngle,
    };
  }

  private computeRouteFrom(playerPos: Vec2, inVehicle: boolean): void {
    const wp = this.waypoints.getWaypoint();
    if (!wp) return;

    const result = this.pathfinder.findRoute(
      playerPos,
      { x: wp.x, y: wp.y },
      {
        respectOneway: inVehicle,
        allowReverseOnewayFallback: true,
        reverseOnewayPenalty: 4.5,
      }
    );

    const startNear = this.graph.projectPointToNearestEdge(playerPos.x, playerPos.y, false);
    this.currentStreetName = startNear && startNear.dist < 110 ? startNear.streetName : null;

    this.reachable = result.reachable;
    this.offRoute = false;
    this.routePoints = result.points;
    this.lastTrimAnchor = result.points.length > 0 ? { ...result.points[0] } : null;
    this.refreshMetrics(playerPos.x, playerPos.y, wp);
    this.routeVersion++;
  }

  private refreshMetrics(playerX: number, playerY: number, wp: GpsWaypoint): void {
    if (!this.reachable || this.routePoints.length < 2) {
      const straightPx = Math.hypot(wp.x - playerX, wp.y - playerY);
      this.remainingDistanceM = Math.max(1, Math.round(straightPx / this.graph.pixelsPerMeter));
      this.directionAngle = Math.atan2(wp.y - playerY, wp.x - playerX);
      this.nextInstruction = 'Sem ligação viária direta';
      return;
    }

    let totalPx = 0;
    for (let i = 1; i < this.routePoints.length; i++) {
      totalPx += Math.hypot(
        this.routePoints[i].x - this.routePoints[i - 1].x,
        this.routePoints[i].y - this.routePoints[i - 1].y
      );
    }
    this.remainingDistanceM = Math.max(1, Math.round(totalPx / this.graph.pixelsPerMeter));
    this.directionAngle = Math.atan2(
      this.routePoints[1].y - playerY,
      this.routePoints[1].x - playerX
    );
    this.nextInstruction = computeNextTurnInstruction(
      this.routePoints,
      this.graph.pixelsPerMeter,
      wp.label ?? wp.streetName
    );
  }
}
