import Phaser from 'phaser';
import type { Vec2 } from '../../engine/core/Types';
import { PoliceEntity } from '../../entities/police/PoliceEntity';
import type { VehicleEntity } from '../../entities/vehicle/VehicleEntity';

export type MissionKind = 'delivery' | 'vehicle_theft' | 'pursuit' | 'transport' | 'combat';

export interface MissionDefinition {
  id: string;
  title: string;
  kind: MissionKind;
  typeLabel: string;
  description: string;
  reward: number;
  timeLimitSec: number | null;
  startPos: Vec2;
  pickupPos?: Vec2;
  dropoffPos?: Vec2;
  targetVehicleSpec?: string;
  minWantedOnObjective?: number;
  enemySpawns?: Vec2[];
}

export interface MissionRuntimeContext {
  playerX: number;
  playerY: number;
  playerInVehicle: boolean;
  playerVehicle: VehicleEntity | null;
  spawnVehicle: (specId: string, x: number, y: number, angle: number) => VehicleEntity;
  setMinimumWanted: (stars: number) => void;
  onEnemyFire: (x: number, y: number, angle: number) => void;
  onMissionComplete: (mission: MissionDefinition) => void;
  onMissionFailed: (mission: MissionDefinition, reason: string) => void;
  onToast: (text: string, tone?: 'info' | 'warning' | 'danger' | 'success') => void;
}

export interface ActiveMissionHudInfo {
  id: string;
  title: string;
  typeLabel: string;
  objectiveText: string;
  timerSec: number | null;
  objectivePos: Vec2 | null;
  targetVehiclePos: Vec2 | null;
  enemyPositions: Vec2[];
}

export class MissionSystem {
  private scene: Phaser.Scene;
  private definitions: MissionDefinition[];
  private completedIds = new Set<string>();

  private activeMission: MissionDefinition | null = null;
  private stage: 0 | 1 | 2 = 0;
  private timerRemaining: number | null = null;

  private targetVehicle: VehicleEntity | null = null;
  private enemies: PoliceEntity[] = [];
  private worldMarkers: Map<string, Phaser.GameObjects.Container> = new Map();
  private objectiveMarker: Phaser.GameObjects.Container | null = null;
  private pursuitAngle = 0;
  private pursuitTurnTimer = 0;

  constructor(scene: Phaser.Scene, definitions: MissionDefinition[]) {
    this.scene = scene;
    this.definitions = definitions;
    this.buildStartMarkers();
  }

  setCompletedIds(ids: string[]): void {
    this.completedIds = new Set(ids);
    this.refreshStartMarkers();
  }

  getCompletedIds(): string[] {
    return Array.from(this.completedIds);
  }

  getCatalogStatus(): Array<{
    id: string;
    title: string;
    typeLabel: string;
    reward: number;
    completed: boolean;
  }> {
    return this.definitions.map((m) => ({
      id: m.id,
      title: m.title,
      typeLabel: m.typeLabel,
      reward: m.reward,
      completed: this.completedIds.has(m.id),
    }));
  }

  getActiveInfo(): ActiveMissionHudInfo | null {
    if (!this.activeMission) return null;
    const m = this.activeMission;
    let objectiveText = m.description;
    let objectivePos: Vec2 | null = null;

    if (m.kind === 'delivery') {
      if (this.stage === 1 && m.pickupPos) {
        objectiveText = 'Recolha a maleta no ponto marcado.';
        objectivePos = m.pickupPos;
      } else if (m.dropoffPos) {
        objectiveText = 'Entregue a maleta no destino!';
        objectivePos = m.dropoffPos;
      }
    } else if (m.kind === 'vehicle_theft') {
      if (this.stage === 1 && this.targetVehicle) {
        objectiveText = `Roube o veículo alvo (${this.targetVehicle.spec.name}).`;
        objectivePos = { x: this.targetVehicle.x, y: this.targetVehicle.y };
      } else if (m.dropoffPos) {
        objectiveText = 'Leve o veículo roubado até a garagem!';
        objectivePos = m.dropoffPos;
      }
    } else if (m.kind === 'pursuit') {
      objectiveText = 'Persiga e destrua o carro do informante!';
      if (this.targetVehicle) {
        objectivePos = { x: this.targetVehicle.x, y: this.targetVehicle.y };
      }
    } else if (m.kind === 'transport') {
      if (this.stage === 1 && m.pickupPos) {
        objectiveText = 'Vá de carro buscar o passageiro VIP.';
        objectivePos = m.pickupPos;
      } else if (m.dropoffPos) {
        objectiveText = 'Leve o VIP ao destino e despiste a polícia!';
        objectivePos = m.dropoffPos;
      }
    } else if (m.kind === 'combat') {
      const aliveCount = this.enemies.filter((e) => e.alive).length;
      objectiveText = `Elimine os alvos armados (${aliveCount} restantes).`;
      const firstAlive = this.enemies.find((e) => e.alive);
      if (firstAlive) objectivePos = { x: firstAlive.x, y: firstAlive.y };
    }

    return {
      id: m.id,
      title: m.title,
      typeLabel: m.typeLabel,
      objectiveText,
      timerSec: this.timerRemaining,
      objectivePos,
      targetVehiclePos:
        this.targetVehicle && !this.targetVehicle.destroyed
          ? { x: this.targetVehicle.x, y: this.targetVehicle.y }
          : null,
      enemyPositions: this.enemies.filter((e) => e.alive).map((e) => ({ x: e.x, y: e.y })),
    };
  }

  getStartMarkers(): Array<{ id: string; title: string; x: number; y: number }> {
    if (this.activeMission) return [];
    return this.definitions.map((m) => ({
      id: m.id,
      title: m.title,
      x: m.startPos.x,
      y: m.startPos.y,
    }));
  }

  getMissionEnemies(): PoliceEntity[] {
    return this.enemies;
  }

  isActive(): boolean {
    return this.activeMission !== null;
  }

  startMissionById(id: string, ctx: MissionRuntimeContext): boolean {
    if (this.activeMission) return false;
    const def = this.definitions.find((d) => d.id === id);
    if (!def) return false;

    this.cleanupActiveEntities();
    this.activeMission = def;
    this.stage = 1;
    this.timerRemaining = def.timeLimitSec;
    this.refreshStartMarkers();

    if (def.kind === 'vehicle_theft' && def.pickupPos) {
      this.targetVehicle = ctx.spawnVehicle(
        def.targetVehicleSpec ?? 'chevrolet_onix',
        def.pickupPos.x,
        def.pickupPos.y,
        0
      );
      this.targetVehicle.missionTag = def.id;
    } else if (def.kind === 'pursuit' && def.pickupPos) {
      this.targetVehicle = ctx.spawnVehicle(
        def.targetVehicleSpec ?? 'toyota_hilux',
        def.pickupPos.x,
        def.pickupPos.y,
        0
      );
      this.targetVehicle.occupant = 'mission_target';
      this.targetVehicle.missionTag = def.id;
      this.pursuitAngle = 0;
      this.pursuitTurnTimer = 2.0;
    } else if (def.kind === 'combat' && def.enemySpawns) {
      def.enemySpawns.forEach((pos, idx) => {
        const enemy = new PoliceEntity(
          this.scene,
          `gang_${def.id}_${idx}`,
          'gang',
          pos.x,
          pos.y,
          75
        );
        this.enemies.push(enemy);
      });
    }

    this.createObjectiveMarker();
    ctx.onToast(`Missão iniciada: ${def.title}`, 'info');
    return true;
  }

  abortMission(): void {
    this.cleanupActiveEntities();
    this.activeMission = null;
    this.stage = 0;
    this.timerRemaining = null;
    this.refreshStartMarkers();
  }

  update(dt: number, ctx: MissionRuntimeContext, worldWidth: number, worldHeight: number): void {
    // Check if player walks/drives into any start marker when idle
    if (!this.activeMission) {
      for (const def of this.definitions) {
        const d = Math.hypot(ctx.playerX - def.startPos.x, ctx.playerY - def.startPos.y);
        if (d < 36) {
          this.startMissionById(def.id, ctx);
          break;
        }
      }
      return;
    }

    const m = this.activeMission;

    if (this.timerRemaining !== null) {
      this.timerRemaining -= dt;
      if (this.timerRemaining <= 0) {
        this.fail(m, 'O tempo acabou!', ctx);
        return;
      }
    }

    // Update objective marker visual position
    const info = this.getActiveInfo();
    if (this.objectiveMarker && info?.objectivePos) {
      this.objectiveMarker.setVisible(true);
      this.objectiveMarker.setPosition(info.objectivePos.x, info.objectivePos.y);
    } else if (this.objectiveMarker) {
      this.objectiveMarker.setVisible(false);
    }

    if (m.kind === 'delivery') {
      if (this.stage === 1 && m.pickupPos) {
        if (Math.hypot(ctx.playerX - m.pickupPos.x, ctx.playerY - m.pickupPos.y) < 42) {
          this.stage = 2;
          ctx.onToast('Maleta recolhida! Leve ao ponto de entrega.', 'success');
        }
      } else if (this.stage === 2 && m.dropoffPos) {
        if (Math.hypot(ctx.playerX - m.dropoffPos.x, ctx.playerY - m.dropoffPos.y) < 48) {
          this.complete(m, ctx);
        }
      }
    } else if (m.kind === 'vehicle_theft') {
      if (!this.targetVehicle || this.targetVehicle.destroyed) {
        this.fail(m, 'O veículo alvo foi destruído!', ctx);
        return;
      }
      if (this.stage === 1) {
        if (ctx.playerVehicle?.id === this.targetVehicle.id) {
          this.stage = 2;
          ctx.setMinimumWanted(m.minWantedOnObjective ?? 1);
          ctx.onToast('Veículo roubado! Leve-o até a garagem.', 'warning');
        }
      } else if (this.stage === 2 && m.dropoffPos) {
        if (
          ctx.playerVehicle?.id === this.targetVehicle.id &&
          Math.hypot(this.targetVehicle.x - m.dropoffPos.x, this.targetVehicle.y - m.dropoffPos.y) < 56
        ) {
          this.complete(m, ctx);
        }
      }
    } else if (m.kind === 'pursuit') {
      if (!this.targetVehicle) return;
      if (this.targetVehicle.destroyed) {
        this.complete(m, ctx);
        return;
      }
      // Drive fleeing target vehicle away from player along city
      this.pursuitTurnTimer -= dt;
      if (this.pursuitTurnTimer <= 0) {
        this.pursuitTurnTimer = 1.4 + Math.random() * 1.4;
        const awayAngle = Math.atan2(
          this.targetVehicle.y - ctx.playerY,
          this.targetVehicle.x - ctx.playerX
        );
        // Stay away from map edges
        if (
          this.targetVehicle.x < 350 ||
          this.targetVehicle.x > worldWidth - 350 ||
          this.targetVehicle.y < 350 ||
          this.targetVehicle.y > worldHeight - 350
        ) {
          this.pursuitAngle = Math.atan2(
            worldHeight * 0.5 - this.targetVehicle.y,
            worldWidth * 0.5 - this.targetVehicle.x
          );
        } else {
          this.pursuitAngle = awayAngle + (Math.random() - 0.5) * 0.9;
        }
      }
      const diff = Phaser.Math.Angle.Wrap(this.pursuitAngle - this.targetVehicle.angle);
      this.targetVehicle.updatePhysics(
        dt,
        {
          throttle: 0.78,
          steer: Phaser.Math.Clamp(diff * 2.1, -1, 1),
          handbrake: false,
        },
        worldWidth,
        worldHeight
      );
    } else if (m.kind === 'transport') {
      if (this.stage === 1 && m.pickupPos) {
        if (
          ctx.playerInVehicle &&
          Math.hypot(ctx.playerX - m.pickupPos.x, ctx.playerY - m.pickupPos.y) < 52
        ) {
          this.stage = 2;
          ctx.setMinimumWanted(m.minWantedOnObjective ?? 2);
          ctx.onToast('VIP embarcou! Atenção: polícia em alerta!', 'warning');
        }
      } else if (this.stage === 2 && m.dropoffPos) {
        if (
          ctx.playerInVehicle &&
          Math.hypot(ctx.playerX - m.dropoffPos.x, ctx.playerY - m.dropoffPos.y) < 54
        ) {
          this.complete(m, ctx);
        }
      }
    } else if (m.kind === 'combat') {
      let alive = 0;
      for (const enemy of this.enemies) {
        if (!enemy.alive) continue;
        alive++;
        enemy.updateAI(dt, ctx.playerX, ctx.playerY, worldWidth, worldHeight, ctx.onEnemyFire);
      }
      if (alive === 0) {
        this.complete(m, ctx);
      }
    }
  }

  private complete(m: MissionDefinition, ctx: MissionRuntimeContext): void {
    this.completedIds.add(m.id);
    this.cleanupActiveEntities();
    this.activeMission = null;
    this.stage = 0;
    this.timerRemaining = null;
    this.refreshStartMarkers();
    ctx.onMissionComplete(m);
  }

  private fail(m: MissionDefinition, reason: string, ctx: MissionRuntimeContext): void {
    this.cleanupActiveEntities();
    this.activeMission = null;
    this.stage = 0;
    this.timerRemaining = null;
    this.refreshStartMarkers();
    ctx.onMissionFailed(m, reason);
  }

  private buildStartMarkers(): void {
    for (const def of this.definitions) {
      const container = this.scene.add.container(def.startPos.x, def.startPos.y).setDepth(8);
      const ring = this.scene.add.circle(0, 0, 22, 0xfacc15, 0.22);
      ring.setStrokeStyle(2.5, 0xfacc15, 0.95);
      const core = this.scene.add.circle(0, 0, 7, 0xfacc15, 0.95);
      const label = this.scene.add
        .text(0, -32, def.title.toUpperCase(), {
          fontFamily: 'Barlow Condensed, sans-serif',
          fontSize: '13px',
          fontStyle: 'bold',
          color: '#fef08a',
          backgroundColor: 'rgba(15, 23, 42, 0.78)',
          padding: { x: 6, y: 2 },
        })
        .setOrigin(0.5);

      container.add([ring, core, label]);
      this.scene.tweens.add({
        targets: ring,
        scale: 1.24,
        alpha: 0.45,
        duration: 900,
        yoyo: true,
        repeat: -1,
      });
      this.worldMarkers.set(def.id, container);
    }
    this.refreshStartMarkers();
  }

  private refreshStartMarkers(): void {
    const hideAll = this.activeMission !== null;
    this.worldMarkers.forEach((container) => {
      container.setVisible(!hideAll);
    });
  }

  private createObjectiveMarker(): void {
    this.objectiveMarker?.destroy();
    const container = this.scene.add.container(0, 0).setDepth(9);
    const ring = this.scene.add.circle(0, 0, 28, 0x22d3ee, 0.2);
    ring.setStrokeStyle(3, 0x22d3ee, 0.95);
    const core = this.scene.add.circle(0, 0, 8, 0x22d3ee, 0.9);
    container.add([ring, core]);
    this.scene.tweens.add({
      targets: ring,
      scale: 1.28,
      duration: 650,
      yoyo: true,
      repeat: -1,
    });
    this.objectiveMarker = container;
  }

  private cleanupActiveEntities(): void {
    for (const e of this.enemies) e.destroy();
    this.enemies = [];
    if (this.targetVehicle) {
      this.targetVehicle.missionTag = null;
      this.targetVehicle = null;
    }
    this.objectiveMarker?.destroy();
    this.objectiveMarker = null;
  }

  clearAll(): void {
    this.abortMission();
  }
}
