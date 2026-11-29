import Phaser from 'phaser';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import { proceduralWorldGenerator } from '../ProceduralWorldGenerator/ProceduralWorldGenerator';
import type { CardinalDir } from './RoadGraph';

export type SignalColor = 'green' | 'yellow' | 'red';

interface IntersectionSignalState {
  nodeId: string;
  x: number;
  y: number;
  phaseOffset: number;
  ewSignal: SignalColor;
  nsSignal: SignalColor;
  pedCanCrossHorizontalRoad: boolean; // Crosswalks on left/right of intersection (vertical walk)
  pedCanCrossVerticalRoad: boolean;   // Crosswalks on top/bottom of intersection (horizontal walk)
  visualGroup: Phaser.GameObjects.Container | null;
  ewPods: Array<{ red: Phaser.GameObjects.Arc; yellow: Phaser.GameObjects.Arc; green: Phaser.GameObjects.Arc }>;
  nsPods: Array<{ red: Phaser.GameObjects.Arc; yellow: Phaser.GameObjects.Arc; green: Phaser.GameObjects.Arc }>;
}

const CYCLE_EW_GREEN = 7.0;
const CYCLE_EW_YELLOW = 2.0;
const CYCLE_ALL_RED_1 = 1.0;
const CYCLE_NS_GREEN = 7.0;
const CYCLE_NS_YELLOW = 2.0;
const CYCLE_ALL_RED_2 = 1.0;
const TOTAL_CYCLE =
  CYCLE_EW_GREEN +
  CYCLE_EW_YELLOW +
  CYCLE_ALL_RED_1 +
  CYCLE_NS_GREEN +
  CYCLE_NS_YELLOW +
  CYCLE_ALL_RED_2;

/**
 * Synchronized urban traffic light & pedestrian crosswalk controller.
 * Reads custom `map.trafficSignals` when defined, or initializes signals at all Liberty Bay intersections.
 */
export class TrafficLightSystem {
  private scene: Phaser.Scene;
  private map: CityMapData;
  private signals = new Map<string, IntersectionSignalState>();
  private simTime = 0;

  constructor(scene: Phaser.Scene, map: CityMapData) {
    this.scene = scene;
    this.map = map;

    if (Array.isArray(map.trafficSignals)) {
      for (const s of map.trafficSignals) {
        this.signals.set(s.nodeId, {
          nodeId: s.nodeId,
          x: s.x,
          y: s.y,
          phaseOffset: s.phaseOffsetSec,
          ewSignal: 'green',
          nsSignal: 'red',
          pedCanCrossHorizontalRoad: false,
          pedCanCrossVerticalRoad: true,
          visualGroup: null,
          ewPods: [],
          nsPods: [],
        });
      }
      return;
    }

    for (const n of map.roadNodes) {
      // Staggered green-wave phase offset across blocks
      const phaseOffset = ((n.col + n.row) % 4) * 3.5;
      this.signals.set(n.id, {
        nodeId: n.id,
        x: n.x,
        y: n.y,
        phaseOffset,
        ewSignal: 'green',
        nsSignal: 'red',
        pedCanCrossHorizontalRoad: false,
        pedCanCrossVerticalRoad: true,
        visualGroup: null,
        ewPods: [],
        nsPods: [],
      });
    }
  }

  update(dt: number, focusX: number, focusY: number): void {
    this.simTime += dt;

    this.signals.forEach((sig) => {
      const t = (this.simTime + sig.phaseOffset) % TOTAL_CYCLE;

      if (t < CYCLE_EW_GREEN) {
        sig.ewSignal = 'green';
        sig.nsSignal = 'red';
        sig.pedCanCrossVerticalRoad = true;
        sig.pedCanCrossHorizontalRoad = false;
      } else if (t < CYCLE_EW_GREEN + CYCLE_EW_YELLOW) {
        sig.ewSignal = 'yellow';
        sig.nsSignal = 'red';
        sig.pedCanCrossVerticalRoad = false;
        sig.pedCanCrossHorizontalRoad = false;
      } else if (t < CYCLE_EW_GREEN + CYCLE_EW_YELLOW + CYCLE_ALL_RED_1) {
        sig.ewSignal = 'red';
        sig.nsSignal = 'red';
        sig.pedCanCrossVerticalRoad = false;
        sig.pedCanCrossHorizontalRoad = false;
      } else if (t < CYCLE_EW_GREEN + CYCLE_EW_YELLOW + CYCLE_ALL_RED_1 + CYCLE_NS_GREEN) {
        sig.ewSignal = 'red';
        sig.nsSignal = 'green';
        sig.pedCanCrossVerticalRoad = false;
        sig.pedCanCrossHorizontalRoad = true;
      } else if (
        t <
        CYCLE_EW_GREEN + CYCLE_EW_YELLOW + CYCLE_ALL_RED_1 + CYCLE_NS_GREEN + CYCLE_NS_YELLOW
      ) {
        sig.ewSignal = 'red';
        sig.nsSignal = 'yellow';
        sig.pedCanCrossVerticalRoad = false;
        sig.pedCanCrossHorizontalRoad = false;
      } else {
        sig.ewSignal = 'red';
        sig.nsSignal = 'red';
        sig.pedCanCrossVerticalRoad = false;
        sig.pedCanCrossHorizontalRoad = false;
      }

      // 3D cantilever semáforos handle visuals when WebGL viewport is mounted;
      // only render compact 2D fallback housings if Three.js viewport is unavailable.
      const has3DViewport = proceduralWorldGenerator.isViewportMounted();
      if (has3DViewport) {
        if (sig.visualGroup) {
          sig.visualGroup.destroy();
          sig.visualGroup = null;
          sig.ewPods = [];
          sig.nsPods = [];
        }
        return;
      }

      const dist = Math.hypot(sig.x - focusX, sig.y - focusY);
      if (dist < 900) {
        if (!sig.visualGroup) {
          this.createSignalVisuals(sig);
        }
        sig.visualGroup!.setVisible(true);
        const applyState = (
          pods: Array<{ red: Phaser.GameObjects.Arc; yellow: Phaser.GameObjects.Arc; green: Phaser.GameObjects.Arc }>,
          state: SignalColor
        ) => {
          for (const p of pods) {
            p.red.setFillStyle(state === 'red' ? 0xef4444 : 0x3b0d0d, state === 'red' ? 1 : 0.65);
            p.yellow.setFillStyle(state === 'yellow' ? 0xfacc15 : 0x3f2e05, state === 'yellow' ? 1 : 0.65);
            p.green.setFillStyle(state === 'green' ? 0x22c55e : 0x072b16, state === 'green' ? 1 : 0.65);
          }
        };
        applyState(sig.ewPods, sig.ewSignal);
        applyState(sig.nsPods, sig.nsSignal);
      } else if (sig.visualGroup) {
        sig.visualGroup.setVisible(false);
      }
    });
  }

  getVehicleSignal(nodeId: string, travelDir: CardinalDir): SignalColor {
    const sig = this.signals.get(nodeId);
    if (!sig) return 'green';
    return travelDir === 0 || travelDir === 2 ? sig.ewSignal : sig.nsSignal;
  }

  getSignalAxisState(nodeId: string, axis: 'ew' | 'ns'): SignalColor {
    const sig = this.signals.get(nodeId);
    if (!sig) return 'green';
    return axis === 'ew' ? sig.ewSignal : sig.nsSignal;
  }

  canPedestrianCross(nodeId: string, crossingAxis: 'horizontal_road' | 'vertical_road'): boolean {
    const sig = this.signals.get(nodeId);
    if (!sig) return true;
    return crossingAxis === 'horizontal_road'
      ? sig.pedCanCrossHorizontalRoad
      : sig.pedCanCrossVerticalRoad;
  }

  private createSignalVisuals(sig: IntersectionSignalState): void {
    const halfRw = this.map.roadWidth * 0.5 + 12;
    const container = this.scene.add.container(sig.x, sig.y).setDepth(15);

    const makeHousing = (x: number, y: number, horizontal: boolean) => {
      const box = this.scene.add.rectangle(
        x,
        y,
        horizontal ? 13 : 5.5,
        horizontal ? 5.5 : 13,
        0x111827,
        0.95
      );
      box.setStrokeStyle(1, 0xeab308, 0.85);
      const d = 3.8;
      const red = this.scene.add.circle(horizontal ? x - d : x, horizontal ? y : y - d, 1.5, 0xef4444, 1);
      const yellow = this.scene.add.circle(x, y, 1.5, 0x3f2e05, 0.7);
      const green = this.scene.add.circle(horizontal ? x + d : x, horizontal ? y : y + d, 1.5, 0x072b16, 0.7);
      container.add([box, red, yellow, green]);
      return { red, yellow, green };
    };

    sig.ewPods.push(makeHousing(-halfRw, halfRw, true), makeHousing(halfRw, -halfRw, true));
    sig.nsPods.push(makeHousing(-halfRw, -halfRw, false), makeHousing(halfRw, halfRw, false));

    sig.visualGroup = container;
  }

  destroyAll(): void {
    this.signals.forEach((s) => {
      s.visualGroup?.destroy();
      s.visualGroup = null;
      s.ewPods = [];
      s.nsPods = [];
    });
  }
}
