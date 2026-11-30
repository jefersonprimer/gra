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
  redBulbs: THREE.Mesh[];
  yellowBulbs: THREE.Mesh[];
  greenBulbs: THREE.Mesh[];
  overheadGlowSprite?: THREE.Sprite;
  pedWalkBulb?: THREE.Mesh;
  pedStopBulb?: THREE.Mesh;
  lastState?: SignalColor;
}

function prep(geo: THREE.BufferGeometry, tx = 0, ty = 0, tz = 0): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (!g.getAttribute('uv')) {
    const count = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (!g.getAttribute('uv2')) {
    g.setAttribute('uv2', (g.getAttribute('uv') as THREE.BufferAttribute).clone());
  }
  g.translate(tx, ty, tz);
  return g;
}

/**
 * Generates procedural traffic infrastructure scaled to 1m ≈ 11u:
 * - Functional 3-state realistic cantilever traffic signals (arm clearance y = 46–48u so 34u trucks fit underneath)
 * - Traffic signs (PARE, speed limits) at 24u pole height
 * - Street name signs
 * - Speed bumps (lombadas) and raised crosswalks
 */
export class ProceduralTrafficObjectGenerator {
  private signalBaseConcreteGeo: THREE.BufferGeometry | null = null;
  private signalPoleMetalGeo: THREE.BufferGeometry | null = null;
  private signalReflectiveBandGeo: THREE.BufferGeometry | null = null;
  private signalBackplateGeo: THREE.BufferGeometry | null = null;
  private signalHousingGeo: THREE.BufferGeometry | null = null;
  private signalHoodGeo: THREE.BufferGeometry | null = null;
  private signalBezelGeo: THREE.BufferGeometry | null = null;
  private signalBulbGeo: THREE.BufferGeometry | null = null;
  private signalTopBulbGeo: THREE.BufferGeometry | null = null;
  private signalVertHousingGeo: THREE.BufferGeometry | null = null;
  private signalVertBackplateGeo: THREE.BufferGeometry | null = null;
  private signalVertBulbGeo: THREE.BufferGeometry | null = null;
  private signalPedHousingGeo: THREE.BufferGeometry | null = null;
  private signalPedBulbGeo: THREE.BufferGeometry | null = null;
  private glowSpriteTex: THREE.CanvasTexture | null = null;
  private glowSpriteMats: Partial<Record<SignalColor, THREE.SpriteMaterial>> = {};

  private speedBumpGeo: THREE.BufferGeometry | null = null;
  private crosswalkBarGeo: THREE.BufferGeometry | null = null;
  private signPoleGeo: THREE.BufferGeometry | null = null;
  private signFaceStopGeo: THREE.BufferGeometry | null = null;
  private signFaceRoundGeo: THREE.BufferGeometry | null = null;
  private streetSignPlateGeo: THREE.BufferGeometry | null = null;

  private getSignalGlowMaterial(color: SignalColor): THREE.SpriteMaterial {
    const existing = this.glowSpriteMats[color];
    if (existing) return existing;

    if (!this.glowSpriteTex && typeof document !== 'undefined') {
      const s = 64;
      const c = document.createElement('canvas');
      c.width = s;
      c.height = s;
      const g = c.getContext('2d');
      if (g) {
        const half = s * 0.5;
        const grad = g.createRadialGradient(half, half, 0, half, half, half);
        grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.95)');
        grad.addColorStop(0.26, 'rgba(255, 255, 255, 0.62)');
        grad.addColorStop(0.58, 'rgba(255, 255, 255, 0.18)');
        grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
        g.fillStyle = grad;
        g.fillRect(0, 0, s, s);
      }
      this.glowSpriteTex = new THREE.CanvasTexture(c);
      this.glowSpriteTex.needsUpdate = true;
    }

    const tint = color === 'red' ? 0xff3b30 : color === 'yellow' ? 0xfde047 : 0x22f570;
    const mat = new THREE.SpriteMaterial({
      map: this.glowSpriteTex ?? undefined,
      color: tint,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      toneMapped: false,
    });
    this.glowSpriteMats[color] = mat;
    return mat;
  }

  private ensureSignalGeometries(): void {
    if (this.signalBaseConcreteGeo) return;

    // 1. Concrete octagonal footing plinth (grounded at y = 0)
    this.signalBaseConcreteGeo = prep(new THREE.CylinderGeometry(2.4, 2.9, 2.2, 8), 0, 1.1, 0);

    // 2. Galvanized steel mast (~50u tall), cabinet, gusset, curved cantilever arm (y = 46–47.5u)
    const metalParts: THREE.BufferGeometry[] = [];
    metalParts.push(prep(new THREE.CylinderGeometry(1.8, 2.0, 1.8, 10), 0, 3.0, 0));
    metalParts.push(prep(new THREE.CylinderGeometry(0.85, 1.35, 44.5, 10), 0, 25.5, 0));
    metalParts.push(prep(new THREE.CylinderGeometry(1.1, 1.1, 1.2, 10), 0, 48.2, 0));
    metalParts.push(prep(new THREE.ConeGeometry(1.0, 1.8, 10), 0, 49.7, 0));
    // Roadside controller cabinet on rear/side of mast
    metalParts.push(prep(new THREE.BoxGeometry(3.4, 7.2, 2.8), -1.8, 10.5, 0));
    // Gusset bracket
    const gusset = new THREE.BoxGeometry(5.5, 0.9, 0.9);
    gusset.rotateZ(0.45);
    metalParts.push(prep(gusset, 2.4, 43.2, 0));

    // Curved cantilever mast arm reaching over roadway (+X) at 46.5u clearance
    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.3, 44.8, 0),
      new THREE.Vector3(5.5, 47.2, 0),
      new THREE.Vector3(14.5, 47.6, 0),
      new THREE.Vector3(24.5, 47.4, 0),
    ]);
    metalParts.push(prep(new THREE.TubeGeometry(armCurve, 14, 0.68, 8, false)));
    metalParts.push(prep(new THREE.CylinderGeometry(0.48, 0.48, 2.2, 8), 18.0, 46.2, 0));
    metalParts.push(prep(new THREE.BoxGeometry(2.6, 0.75, 0.85), 1.4, 30.0, 0));

    this.signalPoleMetalGeo = mergeGeometries(metalParts, false);
    this.signalPoleMetalGeo.computeVertexNormals();
    metalParts.forEach((p) => p.dispose());

    // 3. Reflective band & overhead contrast backplate border
    this.signalReflectiveBandGeo = prep(new THREE.CylinderGeometry(1.38, 1.42, 2.4, 10), 0, 6.2, 0);

    this.signalBackplateGeo = prep(new THREE.BoxGeometry(12.2, 4.8, 0.5), 0, 0, 0);
    this.signalHousingGeo = prep(new THREE.BoxGeometry(11.0, 3.8, 3.0), 0, 0, 0);

    const hood = new THREE.CylinderGeometry(1.48, 1.54, 1.05, 12, 1, true, -Math.PI * 0.45, Math.PI * 0.9);
    hood.rotateX(Math.PI / 2);
    this.signalHoodGeo = prep(hood, 0, 0.48, 0.38);

    const bezel = new THREE.TorusGeometry(1.44, 0.2, 8, 16);
    this.signalBezelGeo = prep(bezel, 0, 0, 0);

    const bulb = new THREE.SphereGeometry(1.38, 12, 10);
    bulb.scale(1, 1, 0.85);
    this.signalBulbGeo = prep(bulb, 0, 0, 0);

    // Top-ridge convex LED domes so 56° overhead camera reads Red/Yellow/Green on both EW & NS axes
    const topBulb = new THREE.SphereGeometry(1.18, 12, 8);
    topBulb.scale(1.05, 0.62, 1.05);
    this.signalTopBulbGeo = prep(topBulb, 0, 0, 0);

    // Secondary vertical repeater housing on mast
    this.signalVertBackplateGeo = prep(new THREE.BoxGeometry(3.6, 8.4, 0.45), 0, 0, 0);
    this.signalVertHousingGeo = prep(new THREE.BoxGeometry(2.9, 7.6, 2.5), 0, 0, 0);
    const vBulb = new THREE.SphereGeometry(1.08, 10, 8);
    vBulb.scale(1, 1, 0.78);
    this.signalVertBulbGeo = prep(vBulb, 0, 0, 0);

    // Pedestrian Walk / Don't Walk indicator at human eye level (~18u)
    this.signalPedHousingGeo = prep(new THREE.BoxGeometry(2.4, 4.0, 2.0), 0, 0, 0);
    this.signalPedBulbGeo = prep(new THREE.BoxGeometry(1.25, 1.15, 0.45), 0, 0, 0);
  }

  buildFunctionalTrafficSignal(obj: ProceduralUrbanObjectPlacement): LiveTrafficSignalVisual {
    this.ensureSignalGeometries();
    const group = new THREE.Group();

    const concreteMat = proceduralMaterialLibrary.getSolidMaterial(0x64748b, {
      roughness: 0.9,
      metalness: 0.04,
    });
    const poleMetalMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(0x334155);
    const housingMat = proceduralMaterialLibrary.getSolidMaterial(0x111827, {
      metalness: 0.35,
      roughness: 0.56,
    });
    const visorMat = proceduralMaterialLibrary.getSolidMaterial(0x090d16, {
      metalness: 0.25,
      roughness: 0.68,
      side: THREE.DoubleSide,
    });
    const yellowTrimMat = proceduralMaterialLibrary.getSolidMaterial(0xeab308, {
      metalness: 0.15,
      roughness: 0.42,
    });

    const plinth = new THREE.Mesh(this.signalBaseConcreteGeo!, concreteMat);
    plinth.receiveShadow = true;
    plinth.castShadow = true;

    const poleMesh = new THREE.Mesh(this.signalPoleMetalGeo!, poleMetalMat);
    poleMesh.castShadow = true;
    poleMesh.receiveShadow = true;

    const bandMesh = new THREE.Mesh(this.signalReflectiveBandGeo!, yellowTrimMat);

    group.add(plinth, poleMesh, bandMesh);

    const redBulbs: THREE.Mesh[] = [];
    const yellowBulbs: THREE.Mesh[] = [];
    const greenBulbs: THREE.Mesh[] = [];

    const offRedMat = proceduralMaterialLibrary.getSignalBulbMaterial('off-red');
    const offYellowMat = proceduralMaterialLibrary.getSignalBulbMaterial('off-yellow');
    const offGreenMat = proceduralMaterialLibrary.getSignalBulbMaterial('off-green');

    // Main double-sided overhead cantilever head (x = 18.0, y = 45.0)
    const overheadHead = new THREE.Group();
    overheadHead.position.set(18.0, 45.0, 0);

    const backplate = new THREE.Mesh(this.signalBackplateGeo!, yellowTrimMat);
    const mainHousing = new THREE.Mesh(this.signalHousingGeo!, housingMat);
    mainHousing.castShadow = true;
    overheadHead.add(backplate, mainHousing);

    const slotX = [-3.4, 0, 3.4];
    for (let i = 0; i < 3; i++) {
      const lx = slotX[i];
      const mat =
        i === 0 ? proceduralMaterialLibrary.getSignalBulbMaterial('red') : i === 1 ? offYellowMat : offGreenMat;

      // Top-edge optical dome visible from steep overhead camera on both EW and NS arms
      const topLens = new THREE.Mesh(this.signalTopBulbGeo!, mat);
      topLens.position.set(lx, 2.02, 0);
      overheadHead.add(topLens);
      if (i === 0) redBulbs.push(topLens);
      else if (i === 1) yellowBulbs.push(topLens);
      else greenBulbs.push(topLens);

      for (const faceSign of [1, -1]) {
        const bezel = new THREE.Mesh(this.signalBezelGeo!, housingMat);
        bezel.position.set(lx, 0, faceSign * 1.55);

        const hood = new THREE.Mesh(this.signalHoodGeo!, visorMat);
        hood.position.set(lx, 0, faceSign * 1.48);
        if (faceSign < 0) hood.rotation.y = Math.PI;

        const lens = new THREE.Mesh(this.signalBulbGeo!, mat);
        lens.position.set(lx, 0, faceSign * 1.66);

        overheadHead.add(bezel, hood, lens);
        if (i === 0) redBulbs.push(lens);
        else if (i === 1) yellowBulbs.push(lens);
        else greenBulbs.push(lens);
      }
    }

    // Active optical bloom halo over the currently lit slot (visible from any angle)
    const overheadGlowSprite = new THREE.Sprite(this.getSignalGlowMaterial('red'));
    overheadGlowSprite.scale.set(9.5, 9.5, 1);
    overheadGlowSprite.position.set(-3.4, 2.6, 0);
    overheadHead.add(overheadGlowSprite);

    group.add(overheadHead);

    // Secondary vertical repeater head on mast (x = 2.6, y = 30.0)
    const vertHead = new THREE.Group();
    vertHead.position.set(2.6, 30.0, 0);
    const vBack = new THREE.Mesh(this.signalVertBackplateGeo!, yellowTrimMat);
    const vBox = new THREE.Mesh(this.signalVertHousingGeo!, housingMat);
    vBox.castShadow = true;
    vertHead.add(vBack, vBox);

    const slotY = [2.3, 0, -2.3];
    for (const faceSign of [1, -1]) {
      for (let i = 0; i < 3; i++) {
        const mat = i === 0 ? proceduralMaterialLibrary.getSignalBulbMaterial('red') : i === 1 ? offYellowMat : offGreenMat;
        const vLens = new THREE.Mesh(this.signalVertBulbGeo!, mat);
        vLens.position.set(0, slotY[i], faceSign * 1.38);
        vertHead.add(vLens);
        if (i === 0) redBulbs.push(vLens);
        else if (i === 1) yellowBulbs.push(vLens);
        else greenBulbs.push(vLens);
      }
    }
    group.add(vertHead);

    // Pedestrian Walk / Don't Walk box at human eye height (y = 18.0)
    const pedBox = new THREE.Mesh(this.signalPedHousingGeo!, housingMat);
    pedBox.position.set(1.8, 18.0, 0.35);
    const pedStopBulb = new THREE.Mesh(this.signalPedBulbGeo!, offRedMat);
    pedStopBulb.position.set(1.8, 18.9, 1.38);
    const pedWalkBulb = new THREE.Mesh(this.signalPedBulbGeo!, proceduralMaterialLibrary.getSignalBulbMaterial('green'));
    pedWalkBulb.position.set(1.8, 17.1, 1.38);
    group.add(pedBox, pedStopBulb, pedWalkBulb);

    group.scale.setScalar(obj.scale || 1);
    group.rotation.y = -obj.rotation;
    group.position.set(obj.x, 0, obj.y);

    return {
      nodeId: obj.signalNodeId ?? obj.id,
      axis: obj.signalAxis ?? 'ew',
      group,
      redBulb: redBulbs[0],
      yellowBulb: yellowBulbs[0],
      greenBulb: greenBulbs[0],
      redBulbs,
      yellowBulbs,
      greenBulbs,
      overheadGlowSprite,
      pedWalkBulb,
      pedStopBulb,
    };
  }

  updateSignalVisual(vis: LiveTrafficSignalVisual, color: SignalColor): void {
    if (vis.lastState === color) return;
    vis.lastState = color;

    const redMat =
      color === 'red'
        ? proceduralMaterialLibrary.getSignalBulbMaterial('red')
        : proceduralMaterialLibrary.getSignalBulbMaterial('off-red');
    const yellowMat =
      color === 'yellow'
        ? proceduralMaterialLibrary.getSignalBulbMaterial('yellow')
        : proceduralMaterialLibrary.getSignalBulbMaterial('off-yellow');
    const greenMat =
      color === 'green'
        ? proceduralMaterialLibrary.getSignalBulbMaterial('green')
        : proceduralMaterialLibrary.getSignalBulbMaterial('off-green');

    for (let i = 0; i < vis.redBulbs.length; i++) vis.redBulbs[i].material = redMat;
    for (let i = 0; i < vis.yellowBulbs.length; i++) vis.yellowBulbs[i].material = yellowMat;
    for (let i = 0; i < vis.greenBulbs.length; i++) vis.greenBulbs[i].material = greenMat;

    if (vis.overheadGlowSprite) {
      vis.overheadGlowSprite.material = this.getSignalGlowMaterial(color);
      vis.overheadGlowSprite.position.x = color === 'red' ? -3.4 : color === 'yellow' ? 0 : 3.4;
    }

    if (vis.pedWalkBulb && vis.pedStopBulb) {
      const pedCanGo = color === 'red';
      vis.pedWalkBulb.material = pedCanGo
        ? proceduralMaterialLibrary.getSignalBulbMaterial('green')
        : proceduralMaterialLibrary.getSignalBulbMaterial('off-green');
      vis.pedStopBulb.material = pedCanGo
        ? proceduralMaterialLibrary.getSignalBulbMaterial('off-red')
        : proceduralMaterialLibrary.getSignalBulbMaterial('red');
    }
  }

  getSpeedBumpGeometry(): THREE.BufferGeometry {
    if (this.speedBumpGeo) return this.speedBumpGeo;
    const base = prep(new THREE.CylinderGeometry(1.6, 2.2, 26, 6), 0, 0.55, 0);
    base.rotateX(Math.PI / 2);
    this.speedBumpGeo = base;
    this.speedBumpGeo.computeVertexNormals();
    return this.speedBumpGeo;
  }

  getCrosswalkGeometry(): THREE.BufferGeometry {
    if (this.crosswalkBarGeo) return this.crosswalkBarGeo;
    const bars: THREE.BufferGeometry[] = [];
    for (let i = -2; i <= 2; i++) {
      bars.push(prep(new THREE.BoxGeometry(3.2, 0.3, 16.5), i * 6.2, 0.15, 0));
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
      this.signPoleGeo = prep(new THREE.CylinderGeometry(0.45, 0.56, 23.0, 6), 0, 11.5, 0);
      const oct = new THREE.CylinderGeometry(3.4, 3.4, 0.55, 8);
      oct.rotateX(Math.PI / 2);
      this.signFaceStopGeo = prep(oct, 0, 22.0, 0.45);

      const disc = new THREE.CylinderGeometry(3.1, 3.1, 0.55, 14);
      disc.rotateX(Math.PI / 2);
      this.signFaceRoundGeo = prep(disc, 0, 22.0, 0.45);

      this.streetSignPlateGeo = prep(new THREE.BoxGeometry(10.5, 2.8, 0.65), 0, 22.5, 0);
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
    const poleMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(0x94a3b8);

    if (obj.kind === 'traffic_sign') {
      addPartCylinder(group, 0.5, 23.0, 0, 11.5, 0, poleMat);
      const isStop = (obj.variant ?? 'PARE') === 'PARE';
      const faceMat = proceduralMaterialLibrary.getSolidMaterial(isStop ? 0xdc2626 : 0xfacc15, {
        roughness: 0.4,
      });
      const geos = this.getTrafficSignGeometries();
      const face = new THREE.Mesh(isStop ? geos.stopFaceGeo : geos.roundFaceGeo, faceMat);
      group.add(face);
    } else if (obj.kind === 'street_sign') {
      addPartCylinder(group, 0.5, 23.0, 0, 11.5, 0, poleMat);
      const plateMat = proceduralMaterialLibrary.getSolidMaterial(0x1d4ed8, { roughness: 0.45 });
      addPartBox(group, 10.5, 2.8, 0.65, 0, 22.5, 0, plateMat);
      addPartBox(group, 10.5, 2.8, 0.65, 0, 19.2, 0, plateMat, { rotY: Math.PI / 2 });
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
    this.signalBaseConcreteGeo?.dispose();
    this.signalPoleMetalGeo?.dispose();
    this.signalReflectiveBandGeo?.dispose();
    this.signalBackplateGeo?.dispose();
    this.signalHousingGeo?.dispose();
    this.signalHoodGeo?.dispose();
    this.signalBezelGeo?.dispose();
    this.signalBulbGeo?.dispose();
    this.signalTopBulbGeo?.dispose();
    this.signalVertHousingGeo?.dispose();
    this.signalVertBackplateGeo?.dispose();
    this.signalVertBulbGeo?.dispose();
    this.signalPedHousingGeo?.dispose();
    this.signalPedBulbGeo?.dispose();
    this.glowSpriteTex?.dispose();
    Object.values(this.glowSpriteMats).forEach((m) => m?.dispose());
    this.signalBaseConcreteGeo = null;
    this.signalPoleMetalGeo = null;
    this.signalReflectiveBandGeo = null;
    this.signalBackplateGeo = null;
    this.signalHousingGeo = null;
    this.signalHoodGeo = null;
    this.signalBezelGeo = null;
    this.signalBulbGeo = null;
    this.signalTopBulbGeo = null;
    this.signalVertHousingGeo = null;
    this.signalVertBackplateGeo = null;
    this.signalVertBulbGeo = null;
    this.signalPedHousingGeo = null;
    this.signalPedBulbGeo = null;
    this.glowSpriteTex = null;
    this.glowSpriteMats = {};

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
