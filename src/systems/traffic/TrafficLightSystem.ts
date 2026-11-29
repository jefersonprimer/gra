import Phaser from 'phaser';
import type { CityMapData } from '../../world/districts/DistrictTypes';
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
  ewPods: Phaser.GameObjects.Arc[];
  nsPods: Phaser.GameObjects.Arc[];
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

      // Render signal indicator pods only for intersections within camera neighborhood
      const dist = Math.hypot(sig.x - focusX, sig.y - focusY);
      if (dist < 900) {
        if (!sig.visualGroup) {
          this.createSignalVisuals(sig);
        }
        sig.visualGroup!.setVisible(true);
        const ewHex = this.colorToHex(sig.ewSignal);
        const nsHex = this.colorToHex(sig.nsSignal);
        sig.ewPods.forEach((p) => p.setFillStyle(ewHex, 0.95));
        sig.nsPods.forEach((p) => p.setFillStyle(nsHex, 0.95));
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

  private colorToHex(c: SignalColor): number {
    if (c === 'green') return 0x22c55e;
    if (c === 'yellow') return 0xfacc15;
    return 0xef4444;
  }

  private createSignalVisuals(sig: IntersectionSignalState): void {
    const halfRw = this.map.roadWidth * 0.5 + 5;
    const container = this.scene.add.container(sig.x, sig.y).setDepth(15);

    const makePod = (x: number, y: number) => {
      const housing = this.scene.add.circle(x, y, 5.5, 0x0f172a, 0.95);
      housing.setStrokeStyle(1, 0x475569, 0.9);
      const bulb = this.scene.add.circle(x, y, 3.6, 0x22c55e, 0.95);
      container.add([housing, bulb]);
      return bulb;
    };

    sig.ewPods.push(makePod(-halfRw, halfRw), makePod(halfRw, -halfRw));
    sig.nsPods.push(makePod(-halfRw, -halfRw), makePod(halfRw, halfRw));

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
