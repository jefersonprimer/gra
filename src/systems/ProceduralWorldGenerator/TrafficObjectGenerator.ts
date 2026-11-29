import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SignalColor } from '../traffic/TrafficLightSystem';
import { addPartBox, addPartCylinder } from './BuildingParts';
import { proceduralMaterialLibrary } from './MaterialLibrary';
import type { ProceduralUrbanObjectPlacement } from './ProceduralWorldTypes';

export interface LiveTrafficSignalVisual {
  nodeId: string;
  axis: 'ew' | 'ns';
  group: THREE.Group;
  redBulb: THREE.Mesh;
  yellowBulb: THREE.Mesh;
  greenBulb: THREE.Mesh;
  lastState?: SignalColor;
}

function prep(geo: THREE.BufferGeometry, tx = 0, ty = 0, tz = 0): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (!g.getAttribute('uv')) {
    const count = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  g.translate(tx, ty, tz);
  return g;
}

/**
 * Generates procedural traffic infrastructure:
 * - Functional 3-state traffic signals synced with TrafficLightSystem
 * - Traffic signs (PARE, speed limits, one-way)
 * - Street name signs
 * - Speed bumps (lombadas) and raised crosswalks
 */
export class ProceduralTrafficObjectGenerator {
  private sharedBulbGeo = new THREE.SphereGeometry(0.85, 8, 8);
  private sharedSignalHousingGeo = new THREE.BoxGeometry(2.2, 5.4, 2.0);
  private sharedSignalPostGeo = new THREE.CylinderGeometry(0.55, 0.75, 19.5, 6);
  private sharedSignalArmGeo = new THREE.CylinderGeometry(0.42, 0.5, 11.0, 6);
  private speedBumpGeo: THREE.BufferGeometry | null = null;
  private crosswalkBarGeo: THREE.BufferGeometry | null = null;
  private signPoleGeo: THREE.BufferGeometry | null = null;
  private signFaceStopGeo: THREE.BufferGeometry | null = null;
  private signFaceRoundGeo: THREE.BufferGeometry | null = null;
  private streetSignPlateGeo: THREE.BufferGeometry | null = null;

  buildFunctionalTrafficSignal(obj: ProceduralUrbanObjectPlacement): LiveTrafficSignalVisual {
    const group = new THREE.Group();
    const metalMat = proceduralMaterialLibrary.getSolidMaterial(0x334155, {
      metalness: 0.65,
      roughness: 0.38,
    });
    const housingMat = proceduralMaterialLibrary.getSolidMaterial(0x0f172a, { roughness: 0.6 });

    const post = new THREE.Mesh(this.sharedSignalPostGeo, metalMat);
    post.position.set(0, 9.75, 0);
    post.castShadow = true;
    group.add(post);

    const arm = new THREE.Mesh(this.sharedSignalArmGeo, metalMat);
    arm.rotation.z = -Math.PI / 2;
    arm.position.set(5.2, 18.8, 0);
    arm.castShadow = true;
    group.add(arm);

    const housing = new THREE.Mesh(this.sharedSignalHousingGeo, housingMat);
    housing.position.set(8.6, 17.5, 0);
    housing.castShadow = true;
    group.add(housing);

    const offMat = proceduralMaterialLibrary.getSignalBulbMaterial('off');
    const redBulb = new THREE.Mesh(this.sharedBulbGeo, proceduralMaterialLibrary.getSignalBulbMaterial('red'));
    redBulb.position.set(8.6, 19.1, 0.9);
    const yellowBulb = new THREE.Mesh(this.sharedBulbGeo, offMat);
    yellowBulb.position.set(8.6, 17.5, 0.9);
    const greenBulb = new THREE.Mesh(this.sharedBulbGeo, offMat);
    greenBulb.position.set(8.6, 15.9, 0.9);
    group.add(redBulb, yellowBulb, greenBulb);

    group.rotation.y = -obj.rotation;
    group.position.set(obj.x, 0, obj.y);

    return {
      nodeId: obj.signalNodeId ?? obj.id,
      axis: obj.signalAxis ?? 'ew',
      group,
      redBulb,
      yellowBulb,
      greenBulb,
    };
  }

  updateSignalVisual(vis: LiveTrafficSignalVisual, color: SignalColor): void {
    if (vis.lastState === color) return;
    vis.lastState = color;
    const offMat = proceduralMaterialLibrary.getSignalBulbMaterial('off');
    vis.redBulb.material = color === 'red' ? proceduralMaterialLibrary.getSignalBulbMaterial('red') : offMat;
    vis.yellowBulb.material =
      color === 'yellow' ? proceduralMaterialLibrary.getSignalBulbMaterial('yellow') : offMat;
    vis.greenBulb.material =
      color === 'green' ? proceduralMaterialLibrary.getSignalBulbMaterial('green') : offMat;
  }

  getSpeedBumpGeometry(): THREE.BufferGeometry {
    if (this.speedBumpGeo) return this.speedBumpGeo;
    const base = prep(new THREE.CylinderGeometry(1.4, 1.8, 22, 6), 0, 0.5, 0);
    base.rotateX(Math.PI / 2);
    this.speedBumpGeo = base;
    this.speedBumpGeo.computeVertexNormals();
    return this.speedBumpGeo;
  }

  getCrosswalkGeometry(): THREE.BufferGeometry {
    if (this.crosswalkBarGeo) return this.crosswalkBarGeo;
    const bars: THREE.BufferGeometry[] = [];
    for (let i = -2; i <= 2; i++) {
      bars.push(prep(new THREE.BoxGeometry(2.6, 0.28, 13.5), i * 5.2, 0.14, 0));
    }
    this.crosswalkBarGeo = mergeGeometries(bars, false);
    this.crosswalkBarGeo.computeVertexNormals();
    bars.forEach((b) => b.dispose());
    return this.crosswalkBarGeo;
  }

  getTrafficSignGeometries(): {
    poleGeo: THREE.BufferGeometry;
    stopFaceGeo: THREE.BufferGeometry;
    roundFaceGeo: THREE.BufferGeometry;
    streetPlateGeo: THREE.BufferGeometry;
  } {
    if (!this.signPoleGeo) {
      this.signPoleGeo = prep(new THREE.CylinderGeometry(0.32, 0.4, 11.5, 6), 0, 5.75, 0);
      const oct = new THREE.CylinderGeometry(2.3, 2.3, 0.45, 8);
      oct.rotateX(Math.PI / 2);
      this.signFaceStopGeo = prep(oct, 0, 11.0, 0.35);

      const disc = new THREE.CylinderGeometry(2.1, 2.1, 0.45, 14);
      disc.rotateX(Math.PI / 2);
      this.signFaceRoundGeo = prep(disc, 0, 11.0, 0.35);

      this.streetSignPlateGeo = prep(new THREE.BoxGeometry(7.2, 2.0, 0.5), 0, 11.2, 0);
    }
    return {
      poleGeo: this.signPoleGeo,
      stopFaceGeo: this.signFaceStopGeo!,
      roundFaceGeo: this.signFaceRoundGeo!,
      streetPlateGeo: this.streetSignPlateGeo!,
    };
  }

  buildStandaloneTrafficObject(obj: ProceduralUrbanObjectPlacement): THREE.Group {
    const group = new THREE.Group();
    const poleMat = proceduralMaterialLibrary.getSolidMaterial(0x94a3b8, { metalness: 0.6 });

    if (obj.kind === 'traffic_sign') {
      addPartCylinder(group, 0.36, 11.5, 0, 5.75, 0, poleMat);
      const isStop = (obj.variant ?? 'PARE') === 'PARE';
      const faceMat = proceduralMaterialLibrary.getSolidMaterial(isStop ? 0xdc2626 : 0xfacc15, {
        roughness: 0.4,
      });
      const geos = this.getTrafficSignGeometries();
      const face = new THREE.Mesh(isStop ? geos.stopFaceGeo : geos.roundFaceGeo, faceMat);
      group.add(face);
    } else if (obj.kind === 'street_sign') {
      addPartCylinder(group, 0.36, 11.5, 0, 5.75, 0, poleMat);
      const plateMat = proceduralMaterialLibrary.getSolidMaterial(0x1d4ed8, { roughness: 0.45 });
      addPartBox(group, 7.6, 2.2, 0.5, 0, 11.2, 0, plateMat);
      addPartBox(group, 7.6, 2.2, 0.5, 0, 9.4, 0, plateMat, { rotY: Math.PI / 2 });
    } else if (obj.kind === 'speed_bump') {
      const bump = new THREE.Mesh(
        this.getSpeedBumpGeometry(),
        proceduralMaterialLibrary.getSolidMaterial(0xeab308, { roughness: 0.72 })
      );
      group.add(bump);
    } else if (obj.kind === 'crosswalk') {
      const cw = new THREE.Mesh(
        this.getCrosswalkGeometry(),
        proceduralMaterialLibrary.getSolidMaterial(0xf8fafc, { roughness: 0.78 })
      );
      group.add(cw);
    }

    group.scale.setScalar(obj.scale || 1);
    group.rotation.y = -obj.rotation;
    group.position.set(obj.x, 0, obj.y);
    return group;
  }

  disposeAll(): void {
    this.sharedBulbGeo.dispose();
    this.sharedSignalHousingGeo.dispose();
    this.sharedSignalPostGeo.dispose();
    this.sharedSignalArmGeo.dispose();
    this.speedBumpGeo?.dispose();
    this.crosswalkBarGeo?.dispose();
    this.signPoleGeo?.dispose();
    this.signFaceStopGeo?.dispose();
    this.signFaceRoundGeo?.dispose();
    this.streetSignPlateGeo?.dispose();
    this.speedBumpGeo = null;
    this.crosswalkBarGeo = null;
    this.signPoleGeo = null;
    this.signFaceStopGeo = null;
    this.signFaceRoundGeo = null;
    this.streetSignPlateGeo = null;
  }
}

export const proceduralTrafficObjectGenerator = new ProceduralTrafficObjectGenerator();
