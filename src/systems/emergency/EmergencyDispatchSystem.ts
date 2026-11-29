import Phaser from 'phaser';
import type { Vec2 } from '../../engine/core/Types';
import { VehicleEntity, type VehicleControlInput } from '../../entities/vehicle/VehicleEntity';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import type { RoadGraph } from '../traffic/RoadGraph';
import type { TrafficLightSystem } from '../traffic/TrafficLightSystem';
import { VEHICLE_CATALOG } from '../vehicles/VehicleCatalog';

export type EmergencyServiceKind = 'fire' | 'ambulance';

interface ActiveEmergencyUnit {
  kind: EmergencyServiceKind;
  vehicle: VehicleEntity;
  target: Vec2;
  nodePath: string[];
  pathIndex: number;
  phase: 'responding' | 'on_scene' | 'returning';
  sceneTimer: number;
  stuckTimer: number;
  recoverTimer: number;
}

export class EmergencyDispatchSystem {
  private scene: Phaser.Scene;
  private map: CityMapData;
  private roadGraph: RoadGraph;
  private trafficLights: TrafficLightSystem;
  private units: ActiveEmergencyUnit[] = [];
  private nextId = 1;
  private fireCooldown = 0;
  private medicalCooldown = 0;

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

  getVehicles(): VehicleEntity[] {
    return this.units.map((u) => u.vehicle);
  }

  reportFireIncident(x: number, y: number, allVehicles: VehicleEntity[]): boolean {
    if (this.fireCooldown > 0) return false;
    const activeFire = this.units.filter((u) => u.kind === 'fire' && !u.vehicle.destroyed);
    if (activeFire.length >= 2) return false;
    this.fireCooldown = 7;
    return this.dispatchUnit('fire', x, y, allVehicles);
  }

  reportMedicalIncident(x: number, y: number, allVehicles: VehicleEntity[]): boolean {
    if (this.medicalCooldown > 0) return false;
    const activeAmb = this.units.filter((u) => u.kind === 'ambulance' && !u.vehicle.destroyed);
    if (activeAmb.length >= 2) return false;
    this.medicalCooldown = 7;
    return this.dispatchUnit('ambulance', x, y, allVehicles);
  }

  private dispatchUnit(
    kind: EmergencyServiceKind,
    targetX: number,
    targetY: number,
    allVehicles: VehicleEntity[]
  ): boolean {
    if (this.roadGraph.nodeList.length < 2) return false;

    const anchor = kind === 'ambulance' ? this.map.hospitalPos : this.map.policeStationPos;
    const anchorDist = Math.hypot(anchor.x - targetX, anchor.y - targetY);

    let spawnNode = null as (typeof this.roadGraph.nodeList)[number] | null;
    if (anchorDist >= 260 && anchorDist <= 1150) {
      spawnNode = this.roadGraph.findNearestNode(anchor.x, anchor.y);
    }
    if (!spawnNode) {
      const candidates = this.roadGraph.nodeList.filter((n) => {
        const d = Math.hypot(n.x - targetX, n.y - targetY);
        return d >= 340 && d <= 960 && n.neighbors.length > 0;
      });
      if (candidates.length > 0) {
        spawnNode = candidates[Math.floor(Math.random() * candidates.length)];
      }
    }
    if (!spawnNode || spawnNode.neighbors.length === 0) return false;

    const edge = spawnNode.neighbors[0];
    const nextNode = this.roadGraph.getNode(edge.nodeId);
    if (!nextNode) return false;

    const dx = nextNode.x - spawnNode.x;
    const dy = nextNode.y - spawnNode.y;
    const angle = Math.atan2(dy, dx);
    const rightX = -Math.sin(angle);
    const rightY = Math.cos(angle);
    const laneOff = this.roadGraph.getLaneOffsetForEdge(edge);
    const sx = Phaser.Math.Clamp(spawnNode.x + dx * 0.35 + rightX * laneOff, 40, this.map.width - 40);
    const sy = Phaser.Math.Clamp(spawnNode.y + dy * 0.35 + rightY * laneOff, 40, this.map.height - 40);

    if (allVehicles.some((v) => Math.hypot(v.x - sx, v.y - sy) < 95)) {
      return false;
    }

    const spec =
      kind === 'fire'
        ? VEHICLE_CATALOG.caminhao_bombeiros
        : VEHICLE_CATALOG.ambulancia_samu;
    const occupant = kind === 'fire' ? 'firefighter' : 'paramedic';

    const veh = new VehicleEntity(
      this.scene,
      `emg_${kind}_${this.nextId++}`,
      spec,
      sx,
      sy,
      angle,
      occupant
    );
    veh.sirenActive = true;
    veh.headlightsMode = 'on';

    const goalNode = this.roadGraph.findNearestNode(targetX, targetY);
    const path = this.roadGraph.findRoute(spawnNode.id, goalNode.id);

    this.units.push({
      kind,
      vehicle: veh,
      target: { x: targetX, y: targetY },
      nodePath: path.length >= 2 ? path : [spawnNode.id, goalNode.id],
      pathIndex: 1,
      phase: 'responding',
      sceneTimer: kind === 'fire' ? 6.5 : 5.5,
      stuckTimer: 0,
      recoverTimer: 0,
    });
    return true;
  }

  update(
    dt: number,
    playerX: number,
    playerY: number,
    allVehicles: VehicleEntity[]
  ): { nearestEmergencySirenDist: number } {
    if (this.fireCooldown > 0) this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    if (this.medicalCooldown > 0) this.medicalCooldown = Math.max(0, this.medicalCooldown - dt);

    let nearestEmergencySirenDist = Infinity;

    for (let i = this.units.length - 1; i >= 0; i--) {
      const unit = this.units[i];
      const veh = unit.vehicle;

      // Release AI control if player hijacked or destroyed the vehicle
      if (veh.occupant === 'player' || veh.destroyed) {
        if (veh.destroyed) {
          this.units.splice(i, 1);
        }
        continue;
      }

      if (veh.sirenActive) {
        const dPlayer = Math.hypot(veh.x - playerX, veh.y - playerY);
        if (dPlayer < nearestEmergencySirenDist) nearestEmergencySirenDist = dPlayer;
      }

      if (unit.phase === 'returning' && Math.hypot(veh.x - playerX, veh.y - playerY) > 1350) {
        veh.destroy();
        this.units.splice(i, 1);
        continue;
      }

      const ctrl = this.computeUnitControls(dt, unit, allVehicles);
      veh.updatePhysics(dt, ctrl, this.map.width, this.map.height);
    }

    return { nearestEmergencySirenDist };
  }

  private computeUnitControls(
    dt: number,
    unit: ActiveEmergencyUnit,
    allVehicles: VehicleEntity[]
  ): VehicleControlInput {
    const veh = unit.vehicle;

    if (unit.recoverTimer > 0) {
      unit.recoverTimer -= dt;
      return { throttle: -0.6, steer: 0.65, handbrake: false };
    }

    if (unit.phase === 'on_scene') {
      unit.sceneTimer -= dt;
      if (unit.sceneTimer <= 0) {
        unit.phase = 'returning';
        veh.sirenActive = false;
        const currNode = this.roadGraph.findNearestNode(veh.x, veh.y);
        const exitNode = this.roadGraph.pickRandomDestination(currNode.id, 4);
        const exitPath = this.roadGraph.findRoute(currNode.id, exitNode.id);
        unit.nodePath = exitPath.length >= 2 ? exitPath : [currNode.id, exitNode.id];
        unit.pathIndex = 1;
      }
      return { throttle: veh.speed > 8 ? -0.8 : 0, steer: 0, handbrake: true };
    }

    if (unit.phase === 'responding') {
      const distGoal = Math.hypot(unit.target.x - veh.x, unit.target.y - veh.y);
      if (distGoal < 105) {
        unit.phase = 'on_scene';
        return { throttle: -0.9, steer: 0, handbrake: true };
      }
    }

    let wpPos: Vec2 = unit.target;
    const wpNodeId = unit.nodePath[unit.pathIndex];
    const wpNode = wpNodeId ? this.roadGraph.getNode(wpNodeId) : undefined;
    if (wpNode) {
      wpPos = { x: wpNode.x, y: wpNode.y };
      if (Math.hypot(wpPos.x - veh.x, wpPos.y - veh.y) < 55) {
        unit.pathIndex++;
        if (unit.pathIndex >= unit.nodePath.length) {
          if (unit.phase === 'responding') {
            unit.phase = 'on_scene';
            return { throttle: -0.9, steer: 0, handbrake: true };
          } else {
            const curr = this.roadGraph.findNearestNode(veh.x, veh.y);
            const nextDest = this.roadGraph.pickRandomDestination(curr.id, 4);
            unit.nodePath = this.roadGraph.findRoute(curr.id, nextDest.id);
            unit.pathIndex = 1;
          }
        }
      }
    }

    const fwdX = Math.cos(veh.angle);
    const fwdY = Math.sin(veh.angle);
    const rightX = -fwdY;
    const rightY = fwdX;

    // Obstacle yield / steer around blocked vehicles
    let slowDown = false;
    let avoidSteer = 0;
    for (let i = 0; i < allVehicles.length; i++) {
      const other = allVehicles[i];
      if (other.id === veh.id) continue;
      const dx = other.x - veh.x;
      const dy = other.y - veh.y;
      const f = dx * fwdX + dy * fwdY;
      const l = dx * rightX + dy * rightY;
      const minGap = (veh.spec.length + other.spec.length) * 0.5;
      if (f > minGap * 0.4 && f < minGap + 56 && Math.abs(l) < (veh.spec.width + other.spec.width) * 0.5 + 10) {
        if (f < minGap + 20) slowDown = true;
        avoidSteer = l >= 0 ? -0.55 : 0.55;
        break;
      }
    }

    // Returning units with sirens off yield at red lights
    if (unit.phase === 'returning' && wpNode) {
      const sig = this.trafficLights.getVehicleSignal(wpNode.id, 0);
      if (sig === 'red' && Math.hypot(wpNode.x - veh.x, wpNode.y - veh.y) < 95) {
        slowDown = true;
      }
    }

    if (!slowDown && veh.speed < 12) {
      unit.stuckTimer += dt;
      if (unit.stuckTimer > 1.8) {
        unit.stuckTimer = 0;
        unit.recoverTimer = 0.75;
        return { throttle: -0.6, steer: 0.65, handbrake: false };
      }
    } else {
      unit.stuckTimer = 0;
    }

    const desiredAngle = Math.atan2(wpPos.y - veh.y, wpPos.x - veh.x);
    const diff = Phaser.Math.Angle.Wrap(desiredAngle - veh.angle);
    const steer = Phaser.Math.Clamp(diff * 2.2 + avoidSteer, -1, 1);

    const targetSpeed = slowDown
      ? 0
      : unit.phase === 'responding'
        ? Math.min(260, veh.spec.maxSpeed * 0.76)
        : Math.min(180, veh.spec.maxSpeed * 0.56);

    const throttle =
      targetSpeed <= 1
        ? veh.speed > 12
          ? -0.85
          : 0
        : veh.speed < targetSpeed
          ? 0.78
          : 0.15;

    return { throttle, steer, handbrake: false };
  }

  clearAll(): void {
    for (const u of this.units) {
      u.vehicle.destroy();
    }
    this.units = [];
  }
}
