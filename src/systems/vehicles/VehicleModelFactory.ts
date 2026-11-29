import * as THREE from 'three';
import { getVehicleSpec, type VehicleSpec } from './VehicleCatalog';

export type VehicleLod = 'near' | 'far';

export interface BuiltVehicleModel {
  root: THREE.Group;
  trailerGroup: THREE.Group | null;
  headlightMeshes: THREE.Mesh[];
  taillightMeshes: THREE.Mesh[];
  beaconLeftMeshes: THREE.Mesh[];
  beaconRightMeshes: THREE.Mesh[];
  bodyMeshes: THREE.Mesh[];
}

interface SharedGeoBucket {
  geos: THREE.BufferGeometry[];
}

function makeSideProfileGeometry(
  points: Array<[number, number]>,
  width: number,
  bevelSize = 0.65,
  bevelThickness = 0.75
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  const innerDepth = Math.max(2, width - bevelThickness * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerDepth,
    bevelEnabled: bevelSize > 0,
    bevelThickness,
    bevelSize,
    bevelSegments: 2,
    curveSegments: 6,
  });
  geo.translate(0, 0, -innerDepth * 0.5);
  geo.computeVertexNormals();
  return geo;
}

class VehicleModelFactoryService {
  private sharedGeoCache = new Map<string, SharedGeoBucket>();
  private materialCache = new Map<string, THREE.MeshStandardMaterial>();
  private wheelGeoCache = new Map<string, THREE.BufferGeometry>();

  private getMaterial(
    key: string,
    factory: () => THREE.MeshStandardMaterial
  ): THREE.MeshStandardMaterial {
    let mat = this.materialCache.get(key);
    if (!mat) {
      mat = factory();
      this.materialCache.set(key, mat);
    }
    return mat;
  }

  private getPaintMat(hexColor: string, metalness = 0.36, roughness = 0.32): THREE.MeshStandardMaterial {
    return this.getMaterial(`paint_${hexColor}_${metalness}_${roughness}`, () =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(hexColor),
        metalness,
        roughness,
      })
    );
  }

  getDestroyedMaterial(): THREE.MeshStandardMaterial {
    return this.getMaterial('destroyed_charred', () =>
      new THREE.MeshStandardMaterial({
        color: 0x1f242b,
        metalness: 0.15,
        roughness: 0.92,
      })
    );
  }

  private getGlassMat(): THREE.MeshStandardMaterial {
    return this.getMaterial('glass_tinted', () =>
      new THREE.MeshStandardMaterial({
        color: 0x101c2c,
        metalness: 0.78,
        roughness: 0.14,
      })
    );
  }

  private getTrimMat(): THREE.MeshStandardMaterial {
    return this.getMaterial('trim_black', () =>
      new THREE.MeshStandardMaterial({
        color: 0x181d25,
        metalness: 0.12,
        roughness: 0.78,
      })
    );
  }

  private getTireMat(): THREE.MeshStandardMaterial {
    return this.getMaterial('tire_rubber', () =>
      new THREE.MeshStandardMaterial({
        color: 0x111419,
        metalness: 0.04,
        roughness: 0.9,
      })
    );
  }

  private getRimMat(): THREE.MeshStandardMaterial {
    return this.getMaterial('rim_alloy', () =>
      new THREE.MeshStandardMaterial({
        color: 0xd1d5db,
        metalness: 0.85,
        roughness: 0.24,
      })
    );
  }

  private getChromeMat(): THREE.MeshStandardMaterial {
    return this.getMaterial('chrome_metal', () =>
      new THREE.MeshStandardMaterial({
        color: 0xe2e8f0,
        metalness: 0.92,
        roughness: 0.14,
      })
    );
  }

  private getBedMat(): THREE.MeshStandardMaterial {
    return this.getMaterial('bed_liner', () =>
      new THREE.MeshStandardMaterial({
        color: 0x1c1f24,
        metalness: 0.08,
        roughness: 0.88,
      })
    );
  }

  private createHeadlightMat(): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
      color: 0xfefce8,
      emissive: 0xfef08a,
      emissiveIntensity: 0.12,
      metalness: 0.3,
      roughness: 0.18,
    });
  }

  private createTaillightMat(): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
      color: 0x991b1b,
      emissive: 0xef4444,
      emissiveIntensity: 0.14,
      metalness: 0.25,
      roughness: 0.24,
    });
  }

  private createBeaconMat(colorHex: number): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
      color: colorHex,
      emissive: colorHex,
      emissiveIntensity: 0.2,
      metalness: 0.2,
      roughness: 0.15,
    });
  }

  private getBoxGeo(w: number, h: number, d: number): THREE.BufferGeometry {
    const key = `box_${w.toFixed(2)}_${h.toFixed(2)}_${d.toFixed(2)}`;
    let geo = this.wheelGeoCache.get(key);
    if (!geo) {
      geo = new THREE.BoxGeometry(w, h, d);
      this.wheelGeoCache.set(key, geo);
    }
    return geo;
  }

  private getCylGeo(rt: number, rb: number, h: number, seg = 14): THREE.BufferGeometry {
    const key = `cyl_${rt.toFixed(2)}_${rb.toFixed(2)}_${h.toFixed(2)}_${seg}`;
    let geo = this.wheelGeoCache.get(key);
    if (!geo) {
      geo = new THREE.CylinderGeometry(rt, rb, h, seg);
      this.wheelGeoCache.set(key, geo);
    }
    return geo;
  }

  private getOrCreateProfile(key: string, builder: () => THREE.BufferGeometry): THREE.BufferGeometry {
    let bucket = this.sharedGeoCache.get(key);
    if (!bucket) {
      bucket = { geos: [builder()] };
      this.sharedGeoCache.set(key, bucket);
    }
    return bucket.geos[0];
  }

  private addWheel(
    parent: THREE.Group,
    x: number,
    z: number,
    radius: number,
    width: number,
    castShadow: boolean,
    isMoto = false
  ): void {
    const tireGeo = this.getCylGeo(radius, radius, width, isMoto ? 16 : 12);
    const tire = new THREE.Mesh(tireGeo, this.getTireMat());
    tire.rotation.x = Math.PI * 0.5;
    tire.position.set(x, radius, z);
    tire.castShadow = castShadow;
    parent.add(tire);

    const rimGeo = this.getCylGeo(radius * 0.58, radius * 0.58, width + 0.35, 10);
    const rim = new THREE.Mesh(rimGeo, this.getRimMat());
    rim.rotation.x = Math.PI * 0.5;
    rim.position.set(x, radius, z);
    parent.add(rim);
  }

  private addAxleWheels(
    parent: THREE.Group,
    x: number,
    halfTrack: number,
    radius: number,
    width: number,
    castShadow: boolean,
    dual = false
  ): void {
    this.addWheel(parent, x, halfTrack, radius, width, castShadow);
    this.addWheel(parent, x, -halfTrack, radius, width, castShadow);
    if (dual) {
      this.addWheel(parent, x, halfTrack - width * 1.05, radius, width * 0.9, false);
      this.addWheel(parent, x, -halfTrack + width * 1.05, radius, width * 0.9, false);
    }
  }

  private addBumpersGrilleAndMirrors(
    parent: THREE.Group,
    spec: VehicleSpec,
    frontX: number,
    rearX: number,
    bumperY: number,
    mirrorX: number,
    mirrorY: number,
    castShadow: boolean
  ): void {
    const wid = spec.width;
    const trim = this.getTrimMat();

    const frontBumper = new THREE.Mesh(this.getBoxGeo(2.2, 2.8, wid * 0.94), trim);
    frontBumper.position.set(frontX - 0.6, bumperY, 0);
    frontBumper.castShadow = castShadow;
    parent.add(frontBumper);

    const rearBumper = new THREE.Mesh(this.getBoxGeo(2.0, 2.7, wid * 0.94), trim);
    rearBumper.position.set(rearX + 0.6, bumperY, 0);
    rearBumper.castShadow = castShadow;
    parent.add(rearBumper);

    // Front grille
    const grille = new THREE.Mesh(this.getBoxGeo(0.9, 2.5, wid * 0.46), trim);
    grille.position.set(frontX - 0.1, bumperY + 2.6, 0);
    parent.add(grille);

    // License plates
    const plateMat = this.getPaintMat('#f8fafc', 0.1, 0.5);
    const frontPlate = new THREE.Mesh(this.getBoxGeo(0.4, 1.3, 4.4), plateMat);
    frontPlate.position.set(frontX + 0.45, bumperY + 0.3, 0);
    parent.add(frontPlate);

    const rearPlate = new THREE.Mesh(this.getBoxGeo(0.4, 1.3, 4.4), plateMat);
    rearPlate.position.set(rearX - 0.45, bumperY + 0.6, 0);
    parent.add(rearPlate);

    // Side mirrors
    const mirrorGeo = this.getBoxGeo(1.7, 1.4, 2.3);
    for (const side of [-1, 1]) {
      const m = new THREE.Mesh(mirrorGeo, trim);
      m.position.set(mirrorX, mirrorY, side * (wid * 0.5 + 1.0));
      parent.add(m);
    }
  }

  private addHeadAndTailLights(
    parent: THREE.Group,
    frontX: number,
    rearX: number,
    wid: number,
    yHead: number,
    yTail: number,
    hlList: THREE.Mesh[],
    tlList: THREE.Mesh[],
    isMoto = false
  ): void {
    const hlMat = this.createHeadlightMat();
    const tlMat = this.createTaillightMat();

    if (isMoto) {
      const hl = new THREE.Mesh(this.getCylGeo(1.6, 1.6, 1.4, 10), hlMat);
      hl.rotation.z = Math.PI * 0.5;
      hl.position.set(frontX, yHead, 0);
      parent.add(hl);
      hlList.push(hl);

      const tl = new THREE.Mesh(this.getBoxGeo(1.1, 1.2, 2.2), tlMat);
      tl.position.set(rearX, yTail, 0);
      parent.add(tl);
      tlList.push(tl);
      return;
    }

    const lampGeo = this.getBoxGeo(1.0, 1.8, Math.max(3.0, wid * 0.19));
    const tailGeo = this.getBoxGeo(1.0, 1.9, Math.max(3.2, wid * 0.22));
    const zOff = wid * 0.33;

    for (const side of [-1, 1]) {
      const hl = new THREE.Mesh(lampGeo, hlMat);
      hl.position.set(frontX, yHead, side * zOff);
      parent.add(hl);
      hlList.push(hl);

      const tl = new THREE.Mesh(tailGeo, tlMat);
      tl.position.set(rearX, yTail, side * zOff);
      parent.add(tl);
      tlList.push(tl);
    }
  }

  private addLightbar(
    parent: THREE.Group,
    x: number,
    y: number,
    wid: number,
    leftList: THREE.Mesh[],
    rightList: THREE.Mesh[],
    style: 'police' | 'fire' | 'samu'
  ): void {
    const base = new THREE.Mesh(this.getBoxGeo(3.2, 0.9, wid * 0.62), this.getTrimMat());
    base.position.set(x, y, 0);
    parent.add(base);

    const podW = wid * 0.25;
    const leftColor = style === 'fire' ? 0xef4444 : style === 'samu' ? 0xef4444 : 0x2563eb;
    const rightColor = style === 'fire' ? 0xf8fafc : style === 'samu' ? 0xf59e0b : 0xef4444;

    const leftBeacon = new THREE.Mesh(
      this.getBoxGeo(2.8, 1.5, podW),
      this.createBeaconMat(leftColor)
    );
    leftBeacon.position.set(x, y + 0.9, -wid * 0.16);
    parent.add(leftBeacon);
    leftList.push(leftBeacon);

    const rightBeacon = new THREE.Mesh(
      this.getBoxGeo(2.8, 1.5, podW),
      this.createBeaconMat(rightColor)
    );
    rightBeacon.position.set(x, y + 0.9, wid * 0.16);
    parent.add(rightBeacon);
    rightList.push(rightBeacon);
  }

  buildVehicleModel(
    specId: string,
    paintColor: string,
    lod: VehicleLod,
    castShadow = true
  ): BuiltVehicleModel {
    const spec = getVehicleSpec(specId);
    const root = new THREE.Group();
    const headlightMeshes: THREE.Mesh[] = [];
    const taillightMeshes: THREE.Mesh[] = [];
    const beaconLeftMeshes: THREE.Mesh[] = [];
    const beaconRightMeshes: THREE.Mesh[] = [];
    const bodyMeshes: THREE.Mesh[] = [];
    let trailerGroup: THREE.Group | null = null;

    const paintMat = this.getPaintMat(paintColor);
    const trimMat = this.getTrimMat();
    const glassMat = this.getGlassMat();
    const chromeMat = this.getChromeMat();
    const bedMat = this.getBedMat();
    const len = spec.length;
    const wid = spec.width;
    const hgt = spec.dimensions.height;
    const halfL = len * 0.5;
    const halfW = wid * 0.5;
    const wr = spec.wheelRadius;
    const shadow = castShadow && lod === 'near';

    // === FAST FAR LOD ===
    if (lod === 'far') {
      if (spec.id === 'honda_cg_160_titan') {
        const body = new THREE.Mesh(this.getBoxGeo(len * 0.72, hgt * 0.55, wid * 0.55), paintMat);
        body.position.set(0, wr + 3, 0);
        root.add(body);
        bodyMeshes.push(body);
        this.addWheel(root, halfL * 0.6, 0, wr, 2.6, false, true);
        this.addWheel(root, -halfL * 0.6, 0, wr, 2.6, false, true);
        this.addHeadAndTailLights(root, halfL * 0.6, -halfL * 0.65, wid, wr + 5.2, wr + 4.4, headlightMeshes, taillightMeshes, true);
      } else if (spec.isArticulated) {
        const cab = new THREE.Mesh(this.getBoxGeo(26, hgt * 0.78, wid * 0.94), paintMat);
        cab.position.set(halfL - 15, wr + hgt * 0.4, 0);
        root.add(cab);
        bodyMeshes.push(cab);

        const cabGlass = new THREE.Mesh(this.getBoxGeo(12, hgt * 0.28, wid * 0.86), glassMat);
        cabGlass.position.set(halfL - 10, wr + hgt * 0.62, 0);
        root.add(cabGlass);

        trailerGroup = new THREE.Group();
        trailerGroup.position.set(22, 0, 0);
        root.add(trailerGroup);

        const box = new THREE.Mesh(
          this.getBoxGeo(72, hgt * 0.84, wid * 0.96),
          this.getPaintMat(spec.secondaryColor, 0.2, 0.45)
        );
        box.position.set(-40, wr + hgt * 0.48, 0);
        trailerGroup.add(box);
        bodyMeshes.push(box);

        this.addHeadAndTailLights(root, halfL - 1.5, -halfL + 1.5, wid, wr + 3.2, wr + 3.5, headlightMeshes, taillightMeshes);
      } else {
        const lower = new THREE.Mesh(this.getBoxGeo(len * 0.96, hgt * 0.52, wid * 0.94), paintMat);
        lower.position.set(0, wr + hgt * 0.24, 0);
        root.add(lower);
        bodyMeshes.push(lower);
        const upper = new THREE.Mesh(this.getBoxGeo(len * 0.56, hgt * 0.36, wid * 0.8), glassMat);
        upper.position.set(-len * 0.04, wr + hgt * 0.64, 0);
        root.add(upper);

        const tireFarMat = this.getTireMat();
        for (const ax of [halfL * 0.58, -halfL * 0.58]) {
          const axle = new THREE.Mesh(this.getBoxGeo(wr * 1.9, wr * 1.9, wid * 1.01), tireFarMat);
          axle.position.set(ax, wr, 0);
          root.add(axle);
        }

        this.addHeadAndTailLights(root, halfL * 0.48, -halfL * 0.48, wid, wr + 3.0, wr + 3.4, headlightMeshes, taillightMeshes);
        if (spec.hasLightbar) {
          const style = spec.emergencyRole === 'fire' ? 'fire' : spec.emergencyRole === 'ambulance' ? 'samu' : 'police';
          this.addLightbar(root, -len * 0.04, wr + hgt * 0.84, wid, beaconLeftMeshes, beaconRightMeshes, style);
        }
      }
      return {
        root,
        trailerGroup,
        headlightMeshes,
        taillightMeshes,
        beaconLeftMeshes,
        beaconRightMeshes,
        bodyMeshes,
      };
    }

    // === DETAILED NEAR LOD PER MODEL ===
    switch (spec.id) {
      case 'honda_cg_160_titan': {
        this.addWheel(root, halfL * 0.62, 0, wr, 2.5, shadow, true);
        this.addWheel(root, -halfL * 0.62, 0, wr, 2.5, shadow, true);

        // Engine & frame core
        const engine = new THREE.Mesh(this.getBoxGeo(8.2, 4.8, 5.2), trimMat);
        engine.position.set(0.5, wr + 0.8, 0);
        engine.castShadow = shadow;
        root.add(engine);

        // Chrome exhaust muffler on right (+Z)
        const exhaust = new THREE.Mesh(this.getCylGeo(0.95, 1.15, 13.5, 8), chromeMat);
        exhaust.rotation.z = Math.PI * 0.5 + 0.14;
        exhaust.position.set(-4.2, wr + 0.2, 3.2);
        root.add(exhaust);

        // Sculpted Honda CG fuel tank
        const tankGeo = this.getOrCreateProfile('moto_tank', () =>
          makeSideProfileGeometry(
            [
              [-2.5, 0],
              [4.2, 0.3],
              [5.4, 2.8],
              [3.2, 4.2],
              [-1.4, 3.6],
              [-3.2, 1.3],
            ],
            5.6,
            0.65,
            0.7
          )
        );
        const tank = new THREE.Mesh(tankGeo, paintMat);
        tank.position.set(2.2, wr + 3.1, 0);
        tank.castShadow = shadow;
        root.add(tank);
        bodyMeshes.push(tank);

        // Dual seat
        const seat = new THREE.Mesh(this.getBoxGeo(9.8, 2.2, 4.5), trimMat);
        seat.position.set(-4.8, wr + 3.9, 0);
        seat.castShadow = shadow;
        root.add(seat);

        // Rear fairing tail & mudguard
        const tail = new THREE.Mesh(this.getBoxGeo(5.0, 1.6, 3.6), paintMat);
        tail.position.set(-9.5, wr + 4.3, 0);
        root.add(tail);
        bodyMeshes.push(tail);

        // Front forks + fender
        for (const s of [-1, 1]) {
          const fork = new THREE.Mesh(this.getCylGeo(0.5, 0.5, 8.6, 6), chromeMat);
          fork.rotation.z = 0.34;
          fork.position.set(halfL * 0.52, wr + 3.8, s * 1.45);
          root.add(fork);
        }
        const frontFender = new THREE.Mesh(this.getBoxGeo(4.8, 1.0, 2.9), paintMat);
        frontFender.position.set(halfL * 0.62, wr * 1.9 + 0.6, 0);
        root.add(frontFender);

        // Wide handlebar + mirrors
        const bar = new THREE.Mesh(this.getCylGeo(0.45, 0.45, 11.4, 6), trimMat);
        bar.rotation.x = Math.PI * 0.5;
        bar.position.set(halfL * 0.34, wr + 8.0, 0);
        root.add(bar);

        const mirrorGeo = this.getBoxGeo(1.2, 1.0, 2.1);
        for (const s of [-1, 1]) {
          const m = new THREE.Mesh(mirrorGeo, trimMat);
          m.position.set(halfL * 0.36, wr + 9.1, s * 5.2);
          root.add(m);
        }

        // Front dash fairing
        const cowl = new THREE.Mesh(this.getBoxGeo(2.8, 2.6, 3.8), paintMat);
        cowl.position.set(halfL * 0.56, wr + 6.4, 0);
        root.add(cowl);

        this.addHeadAndTailLights(
          root,
          halfL * 0.68,
          -halfL * 0.88,
          wid,
          wr + 6.2,
          wr + 4.5,
          headlightMeshes,
          taillightMeshes,
          true
        );
        break;
      }

      case 'fiat_uno':
      case 'vw_gol':
      case 'chevrolet_onix': {
        const isUno = spec.id === 'fiat_uno';
        const isOnix = spec.id === 'chevrolet_onix';
        const bodyGeo = this.getOrCreateProfile(`hatch_${spec.id}`, () =>
          makeSideProfileGeometry(
            isUno
              ? [
                  [-halfL + 1, wr * 0.7],
                  [halfL - 1, wr * 0.7],
                  [halfL, wr * 1.3],
                  [halfL - 2, wr + 5.6],
                  [halfL * 0.46, wr + 6.3],
                  [halfL * 0.16, hgt],
                  [-halfL * 0.72, hgt],
                  [-halfL + 1.2, wr + 5.8],
                  [-halfL, wr * 1.3],
                ]
              : isOnix
                ? [
                    [-halfL + 1, wr * 0.7],
                    [halfL - 1.5, wr * 0.7],
                    [halfL, wr * 1.3],
                    [halfL - 2.2, wr + 5.3],
                    [halfL * 0.42, wr + 6.5],
                    [halfL * 0.04, hgt],
                    [-halfL * 0.6, hgt - 0.3],
                    [-halfL + 1.4, wr + 6.8],
                    [-halfL, wr * 1.4],
                  ]
                : [
                    [-halfL + 1, wr * 0.7],
                    [halfL - 1, wr * 0.7],
                    [halfL, wr * 1.25],
                    [halfL - 2, wr + 5.2],
                    [halfL * 0.44, wr + 6.3],
                    [halfL * 0.08, hgt],
                    [-halfL * 0.65, hgt - 0.2],
                    [-halfL + 1.5, wr + 6.4],
                    [-halfL, wr * 1.3],
                  ],
            wid,
            0.7,
            0.8
          )
        );
        const body = new THREE.Mesh(bodyGeo, paintMat);
        body.castShadow = shadow;
        body.receiveShadow = shadow;
        root.add(body);
        bodyMeshes.push(body);

        // Cabin glass wrap
        const glassGeo = this.getOrCreateProfile(`hatch_glass_${spec.id}`, () =>
          makeSideProfileGeometry(
            [
              [-halfL * 0.68, wr + 6.8],
              [halfL * 0.41, wr + 6.8],
              [halfL * 0.11, hgt - 0.7],
              [-halfL * 0.58, hgt - 0.7],
            ],
            wid * 0.87,
            0.3,
            0.4
          )
        );
        const glass = new THREE.Mesh(glassGeo, glassMat);
        root.add(glass);

        // Roof panel on top of glass wrap
        const roof = new THREE.Mesh(
          this.getBoxGeo(len * 0.36, 0.9, wid * 0.76),
          paintMat
        );
        roof.position.set(-len * 0.11, hgt - 0.1, 0);
        root.add(roof);
        bodyMeshes.push(roof);

        this.addAxleWheels(root, spec.dimensions.wheelbase * 0.5, halfW - 1.1, wr, 2.7, shadow);
        this.addAxleWheels(root, -spec.dimensions.wheelbase * 0.5, halfW - 1.1, wr, 2.7, shadow);
        this.addBumpersGrilleAndMirrors(
          root,
          spec,
          halfL,
          -halfL,
          wr * 1.15,
          halfL * 0.27,
          wr + 6.6,
          shadow
        );
        this.addHeadAndTailLights(
          root,
          halfL - 0.2,
          -halfL + 0.2,
          wid,
          wr + 3.8,
          wr + 4.4,
          headlightMeshes,
          taillightMeshes
        );
        break;
      }

      case 'vw_saveiro':
      case 'fiat_strada':
      case 'toyota_hilux':
      case 'chevrolet_s10':
      case 'fiat_toro': {
        const isMedium =
          spec.id === 'toyota_hilux' || spec.id === 'chevrolet_s10' || spec.id === 'fiat_toro';
        const cabFront = halfL * 0.42;
        const cabBack = isMedium ? -halfL * 0.14 : halfL * 0.02;

        // Lower chassis + hood + bed outer walls
        const bodyGeo = this.getOrCreateProfile(`pickup_body_${spec.id}`, () =>
          makeSideProfileGeometry(
            [
              [-halfL + 1, wr * 0.8],
              [halfL - 1.2, wr * 0.8],
              [halfL, wr * 1.45],
              [halfL - 1.8, wr + (isMedium ? 7.2 : 6.0)],
              [cabFront, wr + (isMedium ? 8.1 : 6.6)],
              [-halfL + 0.6, wr + (isMedium ? 7.8 : 6.5)],
              [-halfL, wr * 1.5],
            ],
            wid,
            0.7,
            0.8
          )
        );
        const body = new THREE.Mesh(bodyGeo, paintMat);
        body.castShadow = shadow;
        body.receiveShadow = shadow;
        root.add(body);
        bodyMeshes.push(body);

        // Cabin upper greenhouse
        const cabGeo = this.getOrCreateProfile(`pickup_cab_${spec.id}`, () =>
          makeSideProfileGeometry(
            [
              [cabBack, wr + (isMedium ? 7.6 : 6.1)],
              [cabFront, wr + (isMedium ? 7.6 : 6.1)],
              [cabFront - len * 0.15, hgt],
              [cabBack + 1.2, hgt],
            ],
            wid * 0.88,
            0.45,
            0.5
          )
        );
        const cab = new THREE.Mesh(cabGeo, paintMat);
        cab.castShadow = shadow;
        root.add(cab);
        bodyMeshes.push(cab);

        const cabGlass = new THREE.Mesh(
          this.getBoxGeo(cabFront - cabBack - 2.6, hgt - wr - 8.2, wid * 0.89),
          glassMat
        );
        cabGlass.position.set((cabFront + cabBack) * 0.5 - 1.2, (hgt + wr + 7.2) * 0.5, 0);
        root.add(cabGlass);

        // Open cargo bed interior recessed dark liner
        const bedLen = cabBack - -halfL - 2.6;
        const bed = new THREE.Mesh(
          this.getBoxGeo(Math.max(10, bedLen), 2.2, wid * 0.8),
          bedMat
        );
        bed.position.set((-halfL + cabBack) * 0.5 + 0.5, wr + (isMedium ? 7.2 : 5.9), 0);
        root.add(bed);

        // Rollbar / Santo Antônio for Hilux, S10 & Toro
        if (isMedium) {
          const bar = new THREE.Mesh(this.getBoxGeo(1.6, 4.2, wid * 0.84), trimMat);
          bar.position.set(cabBack - 1.5, wr + 9.2, 0);
          root.add(bar);
        }

        this.addAxleWheels(root, spec.dimensions.wheelbase * 0.5, halfW - 1.0, wr, 3.0, shadow);
        this.addAxleWheels(root, -spec.dimensions.wheelbase * 0.5, halfW - 1.0, wr, 3.0, shadow);
        this.addBumpersGrilleAndMirrors(
          root,
          spec,
          halfL,
          -halfL,
          wr * 1.25,
          cabFront - 3.0,
          wr + 8.6,
          shadow
        );
        this.addHeadAndTailLights(
          root,
          halfL - 0.2,
          -halfL + 0.2,
          wid,
          wr + 4.8,
          wr + 5.0,
          headlightMeshes,
          taillightMeshes
        );
        break;
      }

      case 'renault_master':
      case 'ambulancia_samu': {
        const isSamu = spec.id === 'ambulancia_samu';
        const vanGeo = this.getOrCreateProfile(`van_${spec.id}`, () =>
          makeSideProfileGeometry(
            [
              [-halfL + 1, wr * 0.75],
              [halfL - 1, wr * 0.75],
              [halfL, wr * 1.4],
              [halfL - 1.8, wr + 7.0],
              [halfL * 0.56, wr + 8.8],
              [halfL * 0.24, hgt],
              [-halfL + 1.8, hgt],
              [-halfL, wr * 1.6],
            ],
            wid,
            0.75,
            0.85
          )
        );
        const body = new THREE.Mesh(vanGeo, paintMat);
        body.castShadow = shadow;
        body.receiveShadow = shadow;
        root.add(body);
        bodyMeshes.push(body);

        // Front windshield + cab side glass
        const frontGlass = new THREE.Mesh(this.getBoxGeo(6.8, 6.2, wid * 0.86), glassMat);
        frontGlass.rotation.z = -0.52;
        frontGlass.position.set(halfL * 0.4, hgt - 5.2, 0);
        root.add(frontGlass);

        const cabSideGlass = new THREE.Mesh(this.getBoxGeo(11.0, 5.4, wid + 0.35), glassMat);
        cabSideGlass.position.set(halfL * 0.38, hgt - 5.2, 0);
        root.add(cabSideGlass);

        if (isSamu) {
          // SAMU 192 red/orange/yellow high-visibility livery
          const redStripe = new THREE.Mesh(
            this.getBoxGeo(len * 0.72, 2.8, wid + 0.35),
            this.getPaintMat('#dc2626', 0.2, 0.4)
          );
          redStripe.position.set(-len * 0.1, wr + 6.5, 0);
          root.add(redStripe);

          const orangeStripe = new THREE.Mesh(
            this.getBoxGeo(len * 0.65, 1.5, wid + 0.4),
            this.getPaintMat('#f97316', 0.2, 0.4)
          );
          orangeStripe.position.set(-len * 0.1, wr + 9.2, 0);
          root.add(orangeStripe);

          // Roof medical cross + AC unit
          const ac = new THREE.Mesh(this.getBoxGeo(9.5, 2.2, wid * 0.55), trimMat);
          ac.position.set(-len * 0.08, hgt + 0.9, 0);
          root.add(ac);

          const crossMat = this.getPaintMat('#dc2626', 0.1, 0.4);
          const c1 = new THREE.Mesh(this.getBoxGeo(7.5, 0.4, 2.4), crossMat);
          c1.position.set(-len * 0.26, hgt + 0.2, 0);
          const c2 = new THREE.Mesh(this.getBoxGeo(2.4, 0.4, 7.5), crossMat);
          c2.position.set(-len * 0.26, hgt + 0.2, 0);
          root.add(c1, c2);

          this.addLightbar(
            root,
            halfL * 0.2,
            hgt + 0.8,
            wid,
            beaconLeftMeshes,
            beaconRightMeshes,
            'samu'
          );
        }

        this.addAxleWheels(root, spec.dimensions.wheelbase * 0.5, halfW - 1.0, wr, 3.0, shadow);
        this.addAxleWheels(root, -spec.dimensions.wheelbase * 0.5, halfW - 1.0, wr, 3.0, shadow);
        this.addBumpersGrilleAndMirrors(
          root,
          spec,
          halfL,
          -halfL,
          wr * 1.2,
          halfL * 0.48,
          wr + 10.0,
          shadow
        );
        this.addHeadAndTailLights(
          root,
          halfL - 0.2,
          -halfL + 0.2,
          wid,
          wr + 4.8,
          wr + 6.0,
          headlightMeshes,
          taillightMeshes
        );
        break;
      }

      case 'viatura_brigada_militar':
      case 'viatura_trailblazer': {
        const isSuv = spec.id === 'viatura_trailblazer';
        const bmBlueMat = this.getPaintMat('#1e3a8a', 0.35, 0.35);
        const bmGoldMat = this.getPaintMat('#eab308', 0.3, 0.4);
        const bmRedMat = this.getPaintMat('#dc2626', 0.25, 0.4);
        const bmWhiteMat = this.getPaintMat('#f8fafc', 0.32, 0.32);

        const bodyGeo = this.getOrCreateProfile(`bm_${spec.id}`, () =>
          makeSideProfileGeometry(
            isSuv
              ? [
                  [-halfL + 1, wr * 0.8],
                  [halfL - 1, wr * 0.8],
                  [halfL, wr * 1.45],
                  [halfL - 2.0, wr + 7.2],
                  [halfL * 0.42, wr + 8.0],
                  [halfL * 0.08, hgt],
                  [-halfL + 2.2, hgt],
                  [-halfL, wr * 1.6],
                ]
              : [
                  [-halfL + 1, wr * 0.75],
                  [halfL - 1, wr * 0.75],
                  [halfL, wr * 1.3],
                  [halfL - 2.0, wr + 5.4],
                  [halfL * 0.38, wr + 6.4],
                  [halfL * 0.04, hgt],
                  [-halfL * 0.56, hgt],
                  [-halfL * 0.8, wr + 6.2],
                  [-halfL, wr * 1.4],
                ],
            wid,
            0.7,
            0.8
          )
        );
        const body = new THREE.Mesh(bodyGeo, isSuv ? paintMat : bmWhiteMat);
        body.castShadow = shadow;
        body.receiveShadow = shadow;
        root.add(body);
        bodyMeshes.push(body);

        // Glass cabin wrap
        const glassBand = new THREE.Mesh(
          this.getBoxGeo(isSuv ? len * 0.62 : len * 0.48, hgt - wr - 8.2, wid * 0.88),
          glassMat
        );
        glassBand.position.set(-len * 0.08, (hgt + wr + 6.8) * 0.5, 0);
        root.add(glassBand);

        // Roof panel + Brigada Militar blue/gold/red side livery
        const roof = new THREE.Mesh(
          this.getBoxGeo(isSuv ? len * 0.52 : len * 0.32, 0.9, wid * 0.78),
          bmWhiteMat
        );
        roof.position.set(-len * 0.1, hgt - 0.1, 0);
        root.add(roof);

        const doorStripe = new THREE.Mesh(
          this.getBoxGeo(len * 0.52, 2.6, wid + 0.35),
          bmBlueMat
        );
        doorStripe.position.set(-len * 0.04, wr + (isSuv ? 4.4 : 3.5), 0);
        root.add(doorStripe);

        const goldPin = new THREE.Mesh(
          this.getBoxGeo(len * 0.6, 0.85, wid + 0.4),
          bmGoldMat
        );
        goldPin.position.set(-len * 0.02, wr + (isSuv ? 6.0 : 4.9), 0);
        root.add(goldPin);

        const hoodBadge = new THREE.Mesh(this.getBoxGeo(5.5, 0.4, 7.0), bmRedMat);
        hoodBadge.position.set(halfL * 0.64, wr + (isSuv ? 7.6 : 5.8), 0);
        root.add(hoodBadge);

        if (isSuv) {
          // Trailblazer heavy steel bullbar
          const bull = new THREE.Mesh(this.getBoxGeo(2.4, 5.0, wid * 0.68), trimMat);
          bull.position.set(halfL + 1.0, wr + 3.2, 0);
          root.add(bull);
        }

        this.addLightbar(
          root,
          -len * 0.03,
          hgt + 0.6,
          wid,
          beaconLeftMeshes,
          beaconRightMeshes,
          'police'
        );

        this.addAxleWheels(root, spec.dimensions.wheelbase * 0.5, halfW - 1.0, wr, 2.9, shadow);
        this.addAxleWheels(root, -spec.dimensions.wheelbase * 0.5, halfW - 1.0, wr, 2.9, shadow);
        this.addBumpersGrilleAndMirrors(
          root,
          spec,
          halfL,
          -halfL,
          wr * 1.2,
          halfL * 0.28,
          wr + (isSuv ? 8.6 : 6.8),
          shadow
        );
        this.addHeadAndTailLights(
          root,
          halfL - 0.2,
          -halfL + 0.2,
          wid,
          wr + (isSuv ? 4.8 : 3.8),
          wr + (isSuv ? 5.0 : 4.4),
          headlightMeshes,
          taillightMeshes
        );
        break;
      }

      case 'mb_atego_bau':
      case 'mb_atego_cacamba':
      case 'vw_constellation_tanque':
      case 'caminhao_bombeiros': {
        const isBau = spec.id === 'mb_atego_bau';
        const isDump = spec.id === 'mb_atego_cacamba';
        const isTank = spec.id === 'vw_constellation_tanque';
        const isFire = spec.id === 'caminhao_bombeiros';

        const cabStart = halfL - len * 0.29;
        const cabLen = len * 0.28;

        // Steel chassis frame rails
        const frame = new THREE.Mesh(this.getBoxGeo(len * 0.94, 3.0, wid * 0.58), trimMat);
        frame.position.set(0, wr + 0.8, 0);
        frame.castShadow = shadow;
        root.add(frame);

        // Cabover truck cabin
        const cabGeo = this.getOrCreateProfile(`cabover_${spec.id}`, () =>
          makeSideProfileGeometry(
            [
              [cabStart, wr + 2.0],
              [halfL - 0.8, wr + 2.0],
              [halfL, wr * 1.8],
              [halfL - 1.2, hgt * 0.78],
              [halfL - 4.2, hgt * 0.92],
              [cabStart + 1.0, hgt * 0.92],
            ],
            wid * 0.95,
            0.7,
            0.8
          )
        );
        const cab = new THREE.Mesh(cabGeo, paintMat);
        cab.castShadow = shadow;
        cab.receiveShadow = shadow;
        root.add(cab);
        bodyMeshes.push(cab);

        const windshield = new THREE.Mesh(
          this.getBoxGeo(4.2, 6.2, wid * 0.86),
          glassMat
        );
        windshield.position.set(halfL - 2.3, hgt * 0.62, 0);
        root.add(windshield);

        const sideCabGlass = new THREE.Mesh(
          this.getBoxGeo(cabLen * 0.55, 5.2, wid * 0.96),
          glassMat
        );
        sideCabGlass.position.set(cabStart + cabLen * 0.45, hgt * 0.62, 0);
        root.add(sideCabGlass);

        // Implement behind cab
        const cargoLen = len * 0.64;
        const cargoCenterX = -halfL + cargoLen * 0.5 + 1.0;

        if (isBau) {
          const boxMat = this.getPaintMat('#f8fafc', 0.16, 0.42);
          const box = new THREE.Mesh(
            this.getBoxGeo(cargoLen, hgt - wr - 1.6, wid * 0.98),
            boxMat
          );
          box.position.set(cargoCenterX, (hgt + wr + 2.2) * 0.5, 0);
          box.castShadow = shadow;
          box.receiveShadow = shadow;
          root.add(box);
          bodyMeshes.push(box);

          const stripe = new THREE.Mesh(
            this.getBoxGeo(cargoLen + 0.3, 3.0, wid + 0.2),
            this.getPaintMat(spec.secondaryColor, 0.2, 0.4)
          );
          stripe.position.set(cargoCenterX, wr + 9.0, 0);
          root.add(stripe);
        } else if (isDump) {
          const dumpBed = new THREE.Mesh(
            this.getBoxGeo(cargoLen, hgt * 0.46, wid * 0.95),
            this.getPaintMat('#475569', 0.45, 0.52)
          );
          dumpBed.position.set(cargoCenterX, wr + hgt * 0.34, 0);
          dumpBed.castShadow = shadow;
          root.add(dumpBed);
          bodyMeshes.push(dumpBed);

          // Recessed cargo cavity + gravel load
          const gravel = new THREE.Mesh(
            this.getBoxGeo(cargoLen * 0.86, 3.0, wid * 0.78),
            this.getPaintMat('#78716c', 0.05, 0.95)
          );
          gravel.position.set(cargoCenterX - 1.0, wr + hgt * 0.56, 0);
          root.add(gravel);
        } else if (isTank) {
          const tankCyl = new THREE.Mesh(
            this.getCylGeo(wid * 0.44, wid * 0.44, cargoLen, 16),
            chromeMat
          );
          tankCyl.rotation.z = Math.PI * 0.5;
          tankCyl.position.set(cargoCenterX, wr + wid * 0.48 + 1.8, 0);
          tankCyl.castShadow = shadow;
          root.add(tankCyl);
          bodyMeshes.push(tankCyl);

          const hazBand = new THREE.Mesh(
            this.getCylGeo(wid * 0.45, wid * 0.45, 7.0, 16),
            this.getPaintMat('#dc2626', 0.2, 0.45)
          );
          hazBand.rotation.z = Math.PI * 0.5;
          hazBand.position.set(cargoCenterX, wr + wid * 0.48 + 1.8, 0);
          root.add(hazBand);

          const catwalk = new THREE.Mesh(this.getBoxGeo(cargoLen * 0.82, 1.2, 5.0), trimMat);
          catwalk.position.set(cargoCenterX, wr + wid * 0.92 + 2.4, 0);
          root.add(catwalk);
        } else if (isFire) {
          // CBMRS Bombeiros body + lockers + roof ladder + water monitor
          const fireBody = new THREE.Mesh(
            this.getBoxGeo(cargoLen, hgt * 0.66, wid * 0.96),
            this.getPaintMat('#dc2626', 0.34, 0.32)
          );
          fireBody.position.set(cargoCenterX, wr + hgt * 0.4, 0);
          fireBody.castShadow = shadow;
          root.add(fireBody);
          bodyMeshes.push(fireBody);

          // Metallic roll-up equipment lockers on sides
          const locker = new THREE.Mesh(
            this.getBoxGeo(cargoLen * 0.78, hgt * 0.42, wid * 0.98),
            this.getRimMat()
          );
          locker.position.set(cargoCenterX, wr + hgt * 0.34, 0);
          root.add(locker);

          // White safety stripe
          const stripe = new THREE.Mesh(
            this.getBoxGeo(len * 0.92, 2.2, wid + 0.3),
            this.getPaintMat('#f8fafc', 0.15, 0.4)
          );
          stripe.position.set(0, wr + 5.4, 0);
          root.add(stripe);

          // Extension ladder + water turret on roof
          const ladder = new THREE.Mesh(this.getBoxGeo(cargoLen * 0.88, 2.0, 7.0), chromeMat);
          ladder.position.set(cargoCenterX, wr + hgt * 0.76, -5.0);
          root.add(ladder);

          const cannon = new THREE.Mesh(this.getCylGeo(1.6, 1.8, 6.0, 8), chromeMat);
          cannon.rotation.z = Math.PI * 0.4;
          cannon.position.set(cargoCenterX + 4.0, wr + hgt * 0.78, 5.0);
          root.add(cannon);

          this.addLightbar(
            root,
            halfL - 5.5,
            hgt * 0.95,
            wid,
            beaconLeftMeshes,
            beaconRightMeshes,
            'fire'
          );
        }

        this.addAxleWheels(root, halfL - 12.0, halfW - 1.1, wr, 3.3, shadow, false);
        this.addAxleWheels(root, -halfL + 16.0, halfW - 1.1, wr, 3.3, shadow, true);
        if (isTank || isFire) {
          this.addAxleWheels(root, -halfL + 29.0, halfW - 1.1, wr, 3.3, shadow, true);
        }
        this.addBumpersGrilleAndMirrors(
          root,
          spec,
          halfL,
          -halfL,
          wr * 0.95,
          halfL - 3.5,
          hgt * 0.62,
          shadow
        );
        this.addHeadAndTailLights(
          root,
          halfL - 0.2,
          -halfL + 0.2,
          wid,
          wr + 3.2,
          wr + 3.8,
          headlightMeshes,
          taillightMeshes
        );
        break;
      }

      case 'scania_r_carreta': {
        // Total length 112: tractor nose at +56, fifth wheel hitch at +22, trailer back at -56
        const tractorRear = 10;
        const tractorFront = halfL; // +56
        const hitchX = 22;

        // Tractor chassis
        const chassis = new THREE.Mesh(this.getBoxGeo(44, 2.8, wid * 0.56), trimMat);
        chassis.position.set(33, wr + 0.9, 0);
        chassis.castShadow = shadow;
        root.add(chassis);

        // Scania R high-roof aero cab
        const scaniaCabGeo = this.getOrCreateProfile('scania_r_cab', () =>
          makeSideProfileGeometry(
            [
              [28, wr + 2.0],
              [tractorFront - 0.6, wr + 2.0],
              [tractorFront, wr * 1.8],
              [tractorFront - 1.5, hgt * 0.85],
              [tractorFront - 6.0, hgt],
              [29, hgt],
            ],
            wid * 0.94,
            0.7,
            0.8
          )
        );
        const scaniaCab = new THREE.Mesh(scaniaCabGeo, paintMat);
        scaniaCab.castShadow = shadow;
        root.add(scaniaCab);
        bodyMeshes.push(scaniaCab);

        const scaniaGlass = new THREE.Mesh(
          this.getBoxGeo(4.8, 7.2, wid * 0.86),
          glassMat
        );
        scaniaGlass.position.set(tractorFront - 2.6, hgt * 0.62, 0);
        root.add(scaniaGlass);

        // Tractor wheels
        this.addAxleWheels(root, tractorFront - 11, halfW - 1.1, wr, 3.4, shadow, false);
        this.addAxleWheels(root, tractorRear + 9, halfW - 1.1, wr, 3.4, shadow, true);

        this.addBumpersGrilleAndMirrors(
          root,
          spec,
          tractorFront,
          tractorRear,
          wr * 0.95,
          tractorFront - 4.0,
          hgt * 0.66,
          shadow
        );

        // Articulated Semi-Trailer Group pivoted at fifth wheel (x = hitchX)
        trailerGroup = new THREE.Group();
        trailerGroup.position.set(hitchX, 0, 0);

        const trailerLen = 74; // spans local +2 to -72 (world +24 to -50..-56)
        const trailerCenterX = -trailerLen * 0.46;
        const trailerBoxMat = this.getPaintMat('#f1f5f9', 0.14, 0.45);
        const trailerBox = new THREE.Mesh(
          this.getBoxGeo(trailerLen, hgt - wr - 3.6, wid * 0.98),
          trailerBoxMat
        );
        trailerBox.position.set(trailerCenterX, (hgt + wr + 4.4) * 0.5, 0);
        trailerBox.castShadow = shadow;
        trailerBox.receiveShadow = shadow;
        trailerGroup.add(trailerBox);
        bodyMeshes.push(trailerBox);

        const trailerBand = new THREE.Mesh(
          this.getBoxGeo(trailerLen + 0.3, 3.4, wid + 0.2),
          paintMat
        );
        trailerBand.position.set(trailerCenterX, wr + 11.5, 0);
        trailerGroup.add(trailerBand);

        // Triple rear trailer axles
        this.addAxleWheels(trailerGroup, -trailerLen * 0.66, halfW - 1.1, wr, 3.2, shadow, true);
        this.addAxleWheels(trailerGroup, -trailerLen * 0.78, halfW - 1.1, wr, 3.2, shadow, true);
        this.addAxleWheels(trailerGroup, -trailerLen * 0.9, halfW - 1.1, wr, 3.2, shadow, true);

        const trailerBumper = new THREE.Mesh(this.getBoxGeo(2.2, 2.5, wid * 0.94), trimMat);
        trailerBumper.position.set(-trailerLen + 3.0, wr * 0.95, 0);
        trailerGroup.add(trailerBumper);

        root.add(trailerGroup);

        // Headlights on tractor front, taillights on trailer rear
        const hlMat = this.createHeadlightMat();
        const tlMat = this.createTaillightMat();
        const lampGeo = this.getBoxGeo(1.0, 2.0, 4.6);
        for (const side of [-1, 1]) {
          const hl = new THREE.Mesh(lampGeo, hlMat);
          hl.position.set(tractorFront - 0.2, wr + 3.2, side * wid * 0.34);
          root.add(hl);
          headlightMeshes.push(hl);

          const tl = new THREE.Mesh(lampGeo, tlMat);
          tl.position.set(-trailerLen + 2.2, wr + 4.4, side * wid * 0.34);
          trailerGroup.add(tl);
          taillightMeshes.push(tl);
        }
        break;
      }

      case 'marcopolo_torino':
      case 'marcopolo_paradiso': {
        const isCoach = spec.id === 'marcopolo_paradiso';
        const busGeo = this.getOrCreateProfile(`bus_${spec.id}`, () =>
          makeSideProfileGeometry(
            [
              [-halfL + 1.2, wr * 0.8],
              [halfL - 1.2, wr * 0.8],
              [halfL, wr * 1.4],
              [halfL - (isCoach ? 1.8 : 0.8), hgt * 0.92],
              [halfL - 5.5, hgt],
              [-halfL + 3.0, hgt],
              [-halfL, hgt * 0.92],
              [-halfL, wr * 1.6],
            ],
            wid,
            0.7,
            0.8
          )
        );
        const body = new THREE.Mesh(busGeo, paintMat);
        body.castShadow = shadow;
        body.receiveShadow = shadow;
        root.add(body);
        bodyMeshes.push(body);

        // Long continuous side passenger windows
        const sideWin = new THREE.Mesh(
          this.getBoxGeo(len * 0.84, hgt * 0.34, wid + 0.35),
          glassMat
        );
        sideWin.position.set(-len * 0.02, hgt * 0.66, 0);
        root.add(sideWin);

        // Panoramic front windshield
        const frontWin = new THREE.Mesh(
          this.getBoxGeo(2.8, hgt * (isCoach ? 0.46 : 0.42), wid * 0.88),
          glassMat
        );
        frontWin.position.set(halfL - 1.4, hgt * 0.64, 0);
        root.add(frontWin);

        // LED Destination Display Board
        const destMat = this.getPaintMat('#f59e0b', 0.2, 0.3);
        const destSign = new THREE.Mesh(this.getBoxGeo(1.0, 2.0, wid * 0.48), destMat);
        destSign.position.set(halfL - 1.0, hgt * 0.86, 0);
        root.add(destSign);

        // Roof AC & Emergency hatches
        const acMat = this.getPaintMat('#e2e8f0', 0.2, 0.5);
        for (const ox of [-len * 0.2, len * 0.14]) {
          const ac = new THREE.Mesh(this.getBoxGeo(14, 2.2, wid * 0.52), acMat);
          ac.position.set(ox, hgt + 0.9, 0);
          root.add(ac);
        }

        // Secondary fleet stripe
        const stripe = new THREE.Mesh(
          this.getBoxGeo(len * 0.94, 2.4, wid + 0.3),
          this.getPaintMat(spec.secondaryColor, 0.25, 0.4)
        );
        stripe.position.set(0, wr + 5.8, 0);
        root.add(stripe);

        this.addAxleWheels(root, halfL - 20, halfW - 1.0, wr, 3.3, shadow, false);
        this.addAxleWheels(root, -halfL + 22, halfW - 1.0, wr, 3.3, shadow, true);
        if (isCoach) {
          this.addAxleWheels(root, -halfL + 10, halfW - 1.0, wr, 3.1, shadow, false);
        }
        this.addBumpersGrilleAndMirrors(
          root,
          spec,
          halfL,
          -halfL,
          wr * 1.1,
          halfL + 0.6,
          hgt * 0.62,
          shadow
        );
        this.addHeadAndTailLights(
          root,
          halfL - 0.2,
          -halfL + 0.2,
          wid,
          wr + 3.6,
          wr + 5.2,
          headlightMeshes,
          taillightMeshes
        );
        break;
      }
    }

    return {
      root,
      trailerGroup,
      headlightMeshes,
      taillightMeshes,
      beaconLeftMeshes,
      beaconRightMeshes,
      bodyMeshes,
    };
  }

  disposeAll(): void {
    this.sharedGeoCache.forEach((b) => {
      for (const g of b.geos) g.dispose();
    });
    this.sharedGeoCache.clear();
    this.wheelGeoCache.forEach((g) => g.dispose());
    this.wheelGeoCache.clear();
    this.materialCache.forEach((m) => m.dispose());
    this.materialCache.clear();
  }
}

export const vehicleModelFactory = new VehicleModelFactoryService();
