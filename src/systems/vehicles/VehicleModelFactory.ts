import * as THREE from 'three';
import { getVehicleSpec, type VehicleSpec } from './VehicleCatalog';
import {
  vehicleTextureFactory,
  type VehiclePaintArchetype,
} from './VehicleTextureFactory';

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

export interface LoftStation {
  x: number;
  yBottom: number;
  yMid: number;
  yShoulder: number;
  yCrown: number;
  wBottom: number;
  wMid: number;
  wShoulder: number;
  wCrown: number;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Generates a closed 3D sculpted automotive hull from longitudinal cross-section stations.
 * UVs map cleanly: U = 0..1 around perimeter (0.5 = top centerline), V = 0..1 rear-to-front.
 */
function makeLoftedShellGeometry(
  stations: LoftStation[],
  closeCaps = true
): THREE.BufferGeometry {
  const n = stations.length;
  // 15 ring vertices per station (closed loop from bottom-center -> +Z side -> top -> -Z side -> bottom-center)
  const ringOrder: Array<{ u: number; sample: (s: LoftStation) => [number, number] }> = [
    { u: 0.0, sample: (s) => [s.yBottom, 0] },
    { u: 0.06, sample: (s) => [s.yBottom + 0.14, s.wBottom] },
    { u: 0.13, sample: (s) => [s.yMid, s.wMid] },
    { u: 0.21, sample: (s) => [lerp(s.yMid, s.yShoulder, 0.72), lerp(s.wMid, s.wShoulder, 0.65)] },
    { u: 0.26, sample: (s) => [s.yShoulder, s.wShoulder] },
    { u: 0.32, sample: (s) => [lerp(s.yShoulder, s.yCrown, 0.64), lerp(s.wShoulder, s.wCrown, 0.52)] },
    { u: 0.40, sample: (s) => [lerp(s.yShoulder, s.yCrown, 0.92), s.wCrown * 0.56] },
    { u: 0.50, sample: (s) => [s.yCrown, 0] },
    { u: 0.60, sample: (s) => [lerp(s.yShoulder, s.yCrown, 0.92), -s.wCrown * 0.56] },
    { u: 0.68, sample: (s) => [lerp(s.yShoulder, s.yCrown, 0.64), -lerp(s.wShoulder, s.wCrown, 0.52)] },
    { u: 0.74, sample: (s) => [s.yShoulder, -s.wShoulder] },
    { u: 0.79, sample: (s) => [lerp(s.yMid, s.yShoulder, 0.72), -lerp(s.wMid, s.wShoulder, 0.65)] },
    { u: 0.87, sample: (s) => [s.yMid, -s.wMid] },
    { u: 0.94, sample: (s) => [s.yBottom + 0.14, -s.wBottom] },
    { u: 1.0, sample: (s) => [s.yBottom, 0] },
  ];

  const ringCount = ringOrder.length;
  const minX = stations[0].x;
  const spanX = Math.max(0.001, stations[n - 1].x - minX);

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < n; i++) {
    const st = stations[i];
    const v = (st.x - minX) / spanX;
    for (let j = 0; j < ringCount; j++) {
      const [y, z] = ringOrder[j].sample(st);
      positions.push(st.x, y, z);
      uvs.push(ringOrder[j].u, v);
    }
  }

  for (let i = 0; i < n - 1; i++) {
    const row0 = i * ringCount;
    const row1 = (i + 1) * ringCount;
    for (let j = 0; j < ringCount - 1; j++) {
      const v00 = row0 + j;
      const v10 = row1 + j;
      const v11 = row1 + j + 1;
      const v01 = row0 + j + 1;
      indices.push(v00, v10, v11);
      indices.push(v00, v11, v01);
    }
  }

  if (closeCaps) {
    // Rear cap (-X outward normal)
    const sRear = stations[0];
    const rearCenterIdx = positions.length / 3;
    positions.push(sRear.x - 0.55, lerp(sRear.yBottom, sRear.yCrown, 0.48), 0);
    uvs.push(0.5, 0.0);
    for (let j = 0; j < ringCount - 1; j++) {
      indices.push(rearCenterIdx, j, j + 1);
    }

    // Front cap (+X outward normal)
    const sFront = stations[n - 1];
    const frontRow = (n - 1) * ringCount;
    const frontCenterIdx = positions.length / 3;
    positions.push(sFront.x + 0.55, lerp(sFront.yBottom, sFront.yCrown, 0.48), 0);
    uvs.push(0.5, 1.0);
    for (let j = 0; j < ringCount - 1; j++) {
      indices.push(frontCenterIdx, frontRow + j + 1, frontRow + j);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a curved, gently crowned rectangular panel (such as a car roof cap or hood insert)
 * with rounded planform corners and planar UVs (u across width, v rear-to-front).
 */
function makeCrownedRoofGeometry(
  xRear: number,
  xFront: number,
  yBase: number,
  thickness: number,
  halfWidthRear: number,
  halfWidthFront: number,
  crownHeight = 0.55
): THREE.BufferGeometry {
  const segX = 6;
  const segZ = 6;
  const stations: LoftStation[] = [];
  for (let ix = 0; ix <= segX; ix++) {
    const tx = ix / segX;
    const x = lerp(xRear, xFront, tx);
    const endTaper = ix === 0 || ix === segX ? 0.86 : 1.0;
    const hw = lerp(halfWidthRear, halfWidthFront, tx) * endTaper;
    const arcLift = Math.sin(tx * Math.PI) * crownHeight * 0.45;
    stations.push({
      x,
      yBottom: yBase,
      yMid: yBase + thickness * 0.45 + arcLift * 0.3,
      yShoulder: yBase + thickness * 0.82 + arcLift * 0.65,
      yCrown: yBase + thickness + crownHeight + arcLift,
      wBottom: hw * 0.98,
      wMid: hw,
      wShoulder: hw * 0.92,
      wCrown: hw * 0.72,
    });
  }
  const geo = makeLoftedShellGeometry(stations, true);

  // Override top UVs cleanly to [0..1] across width & length for roof drip-channel texture
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  const spanX = Math.max(0.001, xFront - xRear);
  const maxW = Math.max(0.001, Math.max(halfWidthRear, halfWidthFront) * 2);
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const pz = pos.getZ(i);
    uv.setXY(i, THREE.MathUtils.clamp(0.5 + pz / maxW, 0, 1), THREE.MathUtils.clamp((px - xRear) / spanX, 0, 1));
  }
  uv.needsUpdate = true;
  void segZ;
  return geo;
}

class VehicleModelFactoryService {
  private sharedGeoCache = new Map<string, SharedGeoBucket>();
  private materialCache = new Map<string, THREE.MeshStandardMaterial>();
  private wheelGeoCache = new Map<string, THREE.BufferGeometry>();
  private contactShadowTexture: THREE.Texture | null = null;
  private contactShadowMat: THREE.MeshBasicMaterial | null = null;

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

  /**
   * Automotive metallic/pearl clearcoat paint material with optional procedural panel shut-lines,
   * metallic flake, normal-mapped seams, and controlled envMapIntensity so highlights don't blow out white.
   */
  private getPaintMat(
    hexColor: string,
    metalness = 0.42,
    roughness = 0.24,
    archetype?: VehiclePaintArchetype
  ): THREE.MeshStandardMaterial {
    const r = Math.min(roughness, 0.34);
    const key = `paint_${hexColor}_${metalness.toFixed(2)}_${r.toFixed(2)}_${archetype ?? 'plain'}`;
    return this.getMaterial(key, () => {
      const pbr = archetype ? vehicleTextureFactory.getBodyShellTextures(archetype) : null;
      // Liveried emergency vehicles keep white albedo canvas un-tinted so blue/gold/red markings stay pure
      const isLiveried =
        pbr !== null &&
        (archetype === 'police_patrol' ||
          archetype === 'police_suv' ||
          archetype === 'samu');
      const baseColor = isLiveried ? new THREE.Color('#ffffff') : new THREE.Color(hexColor);

      return new THREE.MeshPhysicalMaterial({
        color: baseColor,
        map: pbr?.map ?? null,
        normalMap: pbr?.normalMap ?? null,
        ...(pbr ? { normalScale: new THREE.Vector2(0.75, 0.75) } : {}),
        roughnessMap: pbr?.roughnessMap ?? null,
        metalness,
        roughness: pbr ? 1.0 : r,
        clearcoat: 0.92,
        clearcoatRoughness: 0.1,
        envMapIntensity: 0.92,
      });
    });
  }

  private getRoofPaintMat(hexColor: string, withRailsTex = true): THREE.MeshStandardMaterial {
    const key = `roof_paint_${hexColor}_${withRailsTex}`;
    return this.getMaterial(key, () => {
      const pbr = vehicleTextureFactory.getRoofTextures(withRailsTex);
      return new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(hexColor),
        map: pbr?.map ?? null,
        normalMap: pbr?.normalMap ?? null,
        ...(pbr ? { normalScale: new THREE.Vector2(0.65, 0.65) } : {}),
        roughnessMap: pbr?.roughnessMap ?? null,
        metalness: 0.42,
        roughness: pbr ? 1.0 : 0.22,
        clearcoat: 0.94,
        clearcoatRoughness: 0.09,
        envMapIntensity: 0.88,
      });
    });
  }

  private getCargoBoxMat(hexColor = '#e2e8f0'): THREE.MeshStandardMaterial {
    const key = `cargo_box_${hexColor}`;
    return this.getMaterial(key, () => {
      const pbr = vehicleTextureFactory.getCargoBoxTextures();
      return new THREE.MeshStandardMaterial({
        color: new THREE.Color(hexColor),
        map: pbr?.map ?? null,
        normalMap: pbr?.normalMap ?? null,
        ...(pbr ? { normalScale: new THREE.Vector2(0.95, 0.95) } : {}),
        roughnessMap: pbr?.roughnessMap ?? null,
        metalness: 0.25,
        roughness: pbr ? 0.92 : 0.44,
        envMapIntensity: 0.78,
      });
    });
  }

  private getFireShutterMat(): THREE.MeshStandardMaterial {
    return this.getMaterial('fire_shutter_mat', () => {
      const pbr = vehicleTextureFactory.getFireShutterTextures();
      return new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: pbr?.map ?? null,
        normalMap: pbr?.normalMap ?? null,
        ...(pbr ? { normalScale: new THREE.Vector2(0.9, 0.9) } : {}),
        roughnessMap: pbr?.roughnessMap ?? null,
        metalness: 0.65,
        roughness: pbr ? 0.9 : 0.34,
      });
    });
  }

  private getGravelMat(): THREE.MeshStandardMaterial {
    return this.getMaterial('gravel_load_mat', () => {
      const tex = vehicleTextureFactory.getGravelTexture();
      return new THREE.MeshStandardMaterial({
        color: tex ? 0xffffff : 0x78716c,
        map: tex ?? null,
        metalness: 0.04,
        roughness: 0.95,
      });
    });
  }

  getDestroyedMaterial(): THREE.MeshStandardMaterial {
    return this.getMaterial('destroyed_charred', () =>
      new THREE.MeshStandardMaterial({
        color: 0x1c2026,
        metalness: 0.14,
        roughness: 0.92,
      })
    );
  }

  private getGlassMat(isBus = false): THREE.MeshStandardMaterial {
    const key = isBus ? 'glass_bus' : 'glass_tinted_auto';
    return this.getMaterial(key, () => {
      const tex = isBus
        ? vehicleTextureFactory.getBusWindowsTexture()
        : vehicleTextureFactory.getGlassTexture();
      return new THREE.MeshPhysicalMaterial({
        color: tex ? 0xffffff : 0x0d1928,
        map: tex ?? null,
        metalness: 0.22,
        roughness: 0.07,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        envMapIntensity: 1.45,
      });
    });
  }

  private getTrimMat(): THREE.MeshStandardMaterial {
    return this.getMaterial('trim_black', () =>
      new THREE.MeshStandardMaterial({
        color: 0x181d25,
        metalness: 0.14,
        roughness: 0.68,
      })
    );
  }

  private getGrilleMat(): THREE.MeshStandardMaterial {
    return this.getMaterial('grille_honeycomb_mat', () => {
      const pbr = vehicleTextureFactory.getGrilleTextures();
      return new THREE.MeshStandardMaterial({
        color: pbr ? 0xffffff : 0x11161e,
        map: pbr?.map ?? null,
        normalMap: pbr?.normalMap ?? null,
        roughnessMap: pbr?.roughnessMap ?? null,
        metalness: 0.35,
        roughness: pbr ? 0.95 : 0.55,
      });
    });
  }

  private getPlateMat(): THREE.MeshStandardMaterial {
    return this.getMaterial('plate_mercosul_mat', () => {
      const tex = vehicleTextureFactory.getLicensePlateTexture();
      return new THREE.MeshStandardMaterial({
        color: tex ? 0xffffff : 0xf1f5f9,
        map: tex ?? null,
        metalness: 0.15,
        roughness: 0.42,
      });
    });
  }

  private getTireMat(): THREE.MeshStandardMaterial {
    return this.getMaterial('tire_rubber_tread', () => {
      const pbr = vehicleTextureFactory.getTireTreadTextures();
      return new THREE.MeshStandardMaterial({
        color: pbr ? 0xffffff : 0x14171d,
        map: pbr?.map ?? null,
        normalMap: pbr?.normalMap ?? null,
        ...(pbr ? { normalScale: new THREE.Vector2(0.85, 0.85) } : {}),
        roughnessMap: pbr?.roughnessMap ?? null,
        metalness: 0.04,
        roughness: 0.92,
      });
    });
  }

  private getRimMat(isHeavy = false): THREE.MeshStandardMaterial {
    return this.getMaterial(isHeavy ? 'rim_heavy' : 'rim_alloy', () => {
      const tex = vehicleTextureFactory.getWheelCapTexture(isHeavy);
      return new THREE.MeshStandardMaterial({
        color: tex ? 0xffffff : 0xd1d5db,
        map: tex ?? null,
        metalness: 0.78,
        roughness: 0.24,
        envMapIntensity: 1.15,
      });
    });
  }

  private getChromeMat(): THREE.MeshStandardMaterial {
    return this.getMaterial('chrome_metal', () =>
      new THREE.MeshStandardMaterial({
        color: 0xdbe2ea,
        metalness: 0.9,
        roughness: 0.18,
        envMapIntensity: 1.25,
      })
    );
  }

  private getBedMat(): THREE.MeshStandardMaterial {
    return this.getMaterial('bed_liner', () => {
      const pbr = vehicleTextureFactory.getCargoBoxTextures();
      return new THREE.MeshStandardMaterial({
        color: 0x22262e,
        normalMap: pbr?.normalMap ?? null,
        ...(pbr ? { normalScale: new THREE.Vector2(0.7, 0.7) } : {}),
        metalness: 0.08,
        roughness: 0.88,
      });
    });
  }

  private createHeadlightMat(): THREE.MeshStandardMaterial {
    const texSet = vehicleTextureFactory.getHeadlightTextures();
    return new THREE.MeshStandardMaterial({
      color: texSet ? 0xffffff : 0xfefce8,
      map: texSet?.map ?? null,
      emissive: 0xfef08a,
      emissiveMap: texSet?.emissiveMap ?? null,
      emissiveIntensity: 0.14,
      metalness: 0.35,
      roughness: 0.14,
    });
  }

  private createTaillightMat(): THREE.MeshStandardMaterial {
    const texSet = vehicleTextureFactory.getTaillightTextures();
    return new THREE.MeshStandardMaterial({
      color: texSet ? 0xffffff : 0x991b1b,
      map: texSet?.map ?? null,
      emissive: 0xef4444,
      emissiveMap: texSet?.emissiveMap ?? null,
      emissiveIntensity: 0.16,
      metalness: 0.25,
      roughness: 0.18,
    });
  }

  private createBeaconMat(colorHex: number): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
      color: colorHex,
      emissive: colorHex,
      emissiveIntensity: 0.25,
      metalness: 0.25,
      roughness: 0.14,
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

  private getCylGeo(rt: number, rb: number, h: number, seg = 16): THREE.BufferGeometry {
    const key = `cyl_${rt.toFixed(2)}_${rb.toFixed(2)}_${h.toFixed(2)}_${seg}`;
    let geo = this.wheelGeoCache.get(key);
    if (!geo) {
      geo = new THREE.CylinderGeometry(rt, rb, h, seg);
      this.wheelGeoCache.set(key, geo);
    }
    return geo;
  }

  private getSphereGeo(r: number, wSeg = 12, hSeg = 8): THREE.BufferGeometry {
    const key = `sph_${r.toFixed(2)}_${wSeg}_${hSeg}`;
    let geo = this.wheelGeoCache.get(key);
    if (!geo) {
      geo = new THREE.SphereGeometry(r, wSeg, hSeg);
      this.wheelGeoCache.set(key, geo);
    }
    return geo;
  }

  private getOrCreateGeo(key: string, builder: () => THREE.BufferGeometry): THREE.BufferGeometry {
    let bucket = this.sharedGeoCache.get(key);
    if (!bucket) {
      bucket = { geos: [builder()] };
      this.sharedGeoCache.set(key, bucket);
    }
    return bucket.geos[0];
  }

  private getContactShadowMaterial(): THREE.MeshBasicMaterial {
    if (this.contactShadowMat) return this.contactShadowMat;
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 128;
      const ctx = canvas.getContext('2d');
      if (ctx && typeof ctx.createRadialGradient === 'function') {
        const grad = ctx.createRadialGradient(64, 64, 14, 64, 64, 62);
        grad.addColorStop(0, 'rgba(5, 7, 12, 0.85)');
        grad.addColorStop(0.55, 'rgba(5, 7, 12, 0.56)');
        grad.addColorStop(0.84, 'rgba(5, 7, 12, 0.18)');
        grad.addColorStop(1, 'rgba(5, 7, 12, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 128, 128);
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        this.contactShadowTexture = tex;
        this.contactShadowMat = new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        return this.contactShadowMat;
      }
    }
    this.contactShadowMat = new THREE.MeshBasicMaterial({
      color: 0x05080f,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    return this.contactShadowMat;
  }

  private getShadowPlaneGeo(): THREE.BufferGeometry {
    const key = 'contact_shadow_plane';
    let geo = this.wheelGeoCache.get(key);
    if (!geo) {
      geo = new THREE.PlaneGeometry(1, 1);
      geo.rotateX(-Math.PI * 0.5);
      this.wheelGeoCache.set(key, geo);
    }
    return geo;
  }

  private addContactShadow(parent: THREE.Group, len: number, wid: number): void {
    const shadowPlane = new THREE.Mesh(this.getShadowPlaneGeo(), this.getContactShadowMaterial());
    shadowPlane.scale.set(len * 1.15, 1, wid * 1.25);
    shadowPlane.position.set(0, 0.22, 0);
    shadowPlane.renderOrder = 1;
    parent.add(shadowPlane);
  }

  private addWheel(
    parent: THREE.Group,
    x: number,
    z: number,
    radius: number,
    width: number,
    castShadow: boolean,
    isMoto = false,
    isHeavy = false
  ): void {
    const tireGeo = this.getCylGeo(radius, radius, width, isMoto ? 18 : 16);
    const tire = new THREE.Mesh(tireGeo, this.getTireMat());
    tire.rotation.x = Math.PI * 0.5;
    tire.position.set(x, radius, z);
    tire.castShadow = castShadow;
    parent.add(tire);

    // Textured alloy/heavy wheel face cap covering both outer & inner faces
    const rimGeo = this.getCylGeo(radius * 0.68, radius * 0.68, width + 0.24, 16);
    const faceMat = this.getRimMat(isHeavy);
    const rim = new THREE.Mesh(rimGeo, [this.getChromeMat(), faceMat, faceMat]);
    rim.rotation.x = Math.PI * 0.5;
    rim.position.set(x, radius, z);
    parent.add(rim);

    // Center metallic hub lug cap
    const hubGeo = this.getCylGeo(radius * 0.2, radius * 0.2, width + 0.42, 10);
    const hub = new THREE.Mesh(hubGeo, this.getChromeMat());
    hub.rotation.x = Math.PI * 0.5;
    hub.position.set(x, radius, z);
    parent.add(hub);
  }

  private addAxleWheels(
    parent: THREE.Group,
    x: number,
    halfTrack: number,
    radius: number,
    width: number,
    castShadow: boolean,
    dual = false,
    isHeavy = false
  ): void {
    this.addWheel(parent, x, halfTrack, radius, width, castShadow, false, isHeavy);
    this.addWheel(parent, x, -halfTrack, radius, width, castShadow, false, isHeavy);
    if (dual) {
      this.addWheel(parent, x, halfTrack - width * 1.05, radius, width * 0.9, false, false, isHeavy);
      this.addWheel(parent, x, -halfTrack + width * 1.05, radius, width * 0.9, false, false, isHeavy);
    }
  }

  /**
   * Dark wheel-well arch liners so wheels sit tucked inside shaded fenders instead of floating.
   */
  private addWheelWells(
    parent: THREE.Group,
    axles: number[],
    halfW: number,
    wr: number
  ): void {
    const linerGeo = this.getCylGeo(wr * 1.24, wr * 1.24, 2.2, 12);
    const trim = this.getTrimMat();
    for (const ax of axles) {
      for (const side of [-1, 1]) {
        const well = new THREE.Mesh(linerGeo, trim);
        well.rotation.x = Math.PI * 0.5;
        well.position.set(ax, wr * 1.04, side * (halfW - 1.35));
        parent.add(well);
      }
    }
  }

  private addSculptedBumpersGrilleAndMirrors(
    parent: THREE.Group,
    spec: VehicleSpec,
    frontX: number,
    rearX: number,
    bumperY: number,
    mirrorX: number,
    mirrorY: number,
    castShadow: boolean,
    mirrorMat?: THREE.Material
  ): void {
    const wid = spec.width;
    const halfW = wid * 0.5;
    const trim = this.getTrimMat();

    // Curved front lower valence / chin spoiler (narrower at ends so it follows rounded bumper!)
    const chinGeo = this.getOrCreateGeo(`chin_${spec.id}`, () =>
      makeLoftedShellGeometry(
        [
          { x: frontX - 2.4, yBottom: bumperY - 1.1, yMid: bumperY, yShoulder: bumperY + 1.0, yCrown: bumperY + 1.15, wBottom: halfW * 0.85, wMid: halfW * 0.9, wShoulder: halfW * 0.88, wCrown: halfW * 0.78 },
          { x: frontX - 0.5, yBottom: bumperY - 1.0, yMid: bumperY, yShoulder: bumperY + 1.0, yCrown: bumperY + 1.15, wBottom: halfW * 0.74, wMid: halfW * 0.80, wShoulder: halfW * 0.76, wCrown: halfW * 0.66 },
          { x: frontX + 0.4, yBottom: bumperY - 0.8, yMid: bumperY, yShoulder: bumperY + 0.9, yCrown: bumperY + 1.05, wBottom: halfW * 0.50, wMid: halfW * 0.56, wShoulder: halfW * 0.52, wCrown: halfW * 0.44 },
        ],
        true
      )
    );
    const frontValence = new THREE.Mesh(chinGeo, trim);
    frontValence.castShadow = castShadow;
    parent.add(frontValence);

    // Curved rear diffuser / lower bumper skirt
    const diffGeo = this.getOrCreateGeo(`diff_${spec.id}`, () =>
      makeLoftedShellGeometry(
        [
          { x: rearX - 0.35, yBottom: bumperY - 0.8, yMid: bumperY, yShoulder: bumperY + 1.0, yCrown: bumperY + 1.1, wBottom: halfW * 0.52, wMid: halfW * 0.58, wShoulder: halfW * 0.54, wCrown: halfW * 0.45 },
          { x: rearX + 0.6, yBottom: bumperY - 0.95, yMid: bumperY, yShoulder: bumperY + 1.05, yCrown: bumperY + 1.15, wBottom: halfW * 0.76, wMid: halfW * 0.82, wShoulder: halfW * 0.78, wCrown: halfW * 0.68 },
          { x: rearX + 2.3, yBottom: bumperY - 1.0, yMid: bumperY, yShoulder: bumperY + 1.1, yCrown: bumperY + 1.2, wBottom: halfW * 0.86, wMid: halfW * 0.92, wShoulder: halfW * 0.88, wCrown: halfW * 0.78 },
        ],
        true
      )
    );
    const rearDiffuser = new THREE.Mesh(diffGeo, trim);
    rearDiffuser.castShadow = castShadow;
    parent.add(rearDiffuser);

    // Textured Honeycomb Grille + emblem
    const grille = new THREE.Mesh(this.getBoxGeo(0.9, 2.5, wid * 0.42), this.getGrilleMat());
    grille.position.set(frontX + 0.32, bumperY + 2.55, 0);
    parent.add(grille);

    // Mercosul License plates
    const plateMat = this.getPlateMat();
    const frontPlate = new THREE.Mesh(this.getBoxGeo(0.35, 1.2, 4.3), plateMat);
    frontPlate.position.set(frontX + 0.88, bumperY + 0.45, 0);
    parent.add(frontPlate);

    const rearPlate = new THREE.Mesh(this.getBoxGeo(0.35, 1.2, 4.3), plateMat);
    rearPlate.position.set(rearX - 0.82, bumperY + 0.85, 0);
    parent.add(rearPlate);

    // Sculpted Aero Side Mirrors (mounting stalk + tapered housing)
    const stalkGeo = this.getBoxGeo(0.9, 0.55, 1.4);
    const capGeo = this.getBoxGeo(1.65, 1.25, 2.0);
    const mMat = mirrorMat ?? trim;
    for (const side of [-1, 1]) {
      const stalk = new THREE.Mesh(stalkGeo, trim);
      stalk.position.set(mirrorX, mirrorY - 0.25, side * (halfW * 0.93));
      parent.add(stalk);

      const cap = new THREE.Mesh(capGeo, mMat);
      cap.position.set(mirrorX - 0.25, mirrorY + 0.15, side * (halfW + 0.65));
      cap.rotation.y = side * -0.18;
      parent.add(cap);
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
      const hl = new THREE.Mesh(this.getCylGeo(1.55, 1.55, 1.5, 12), hlMat);
      hl.rotation.z = Math.PI * 0.5;
      hl.position.set(frontX, yHead, 0);
      parent.add(hl);
      hlList.push(hl);

      const tl = new THREE.Mesh(this.getBoxGeo(1.1, 1.2, 2.3), tlMat);
      tl.position.set(rearX, yTail, 0);
      parent.add(tl);
      tlList.push(tl);
      return;
    }

    const lampW = Math.max(3.2, wid * 0.21);
    const lampGeo = this.getBoxGeo(1.6, 1.65, lampW);
    const tailGeo = this.getBoxGeo(1.8, 1.85, lampW * 1.1);
    const zOff = wid * 0.31;

    for (const side of [-1, 1]) {
      // Swept wrap-around headlight following rounded front fender corner!
      const hl = new THREE.Mesh(lampGeo, hlMat);
      hl.position.set(frontX - 0.3, yHead, side * zOff);
      hl.rotation.y = side * -0.34;
      hl.rotation.z = 0.12;
      parent.add(hl);
      hlList.push(hl);

      // Wrap-around taillight curved onto rear quarter panel
      const tl = new THREE.Mesh(tailGeo, tlMat);
      tl.position.set(rearX + 0.3, yTail, side * zOff);
      tl.rotation.y = side * 0.32;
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
    const base = new THREE.Mesh(this.getBoxGeo(3.2, 0.8, wid * 0.62), this.getTrimMat());
    base.position.set(x, y, 0);
    parent.add(base);

    const podW = wid * 0.25;
    const leftColor = style === 'fire' ? 0xef4444 : style === 'samu' ? 0xef4444 : 0x2563eb;
    const rightColor = style === 'fire' ? 0xf8fafc : style === 'samu' ? 0xf59e0b : 0xef4444;

    const leftBeacon = new THREE.Mesh(
      this.getBoxGeo(2.9, 1.45, podW),
      this.createBeaconMat(leftColor)
    );
    leftBeacon.position.set(x, y + 0.82, -wid * 0.16);
    parent.add(leftBeacon);
    leftList.push(leftBeacon);

    const rightBeacon = new THREE.Mesh(
      this.getBoxGeo(2.9, 1.45, podW),
      this.createBeaconMat(rightColor)
    );
    rightBeacon.position.set(x, y + 0.82, wid * 0.16);
    parent.add(rightBeacon);
    rightList.push(rightBeacon);
  }

  /**
   * Builds a sculpted, rounded hatchback / crossover / SUV lower hull + greenhouse + roof + rails + antenna.
   */
  private buildSculptedCar(
    root: THREE.Group,
    spec: VehicleSpec,
    paintMat: THREE.MeshStandardMaterial,
    roofMat: THREE.MeshStandardMaterial,
    glassMat: THREE.MeshStandardMaterial,
    trimMat: THREE.MeshStandardMaterial,
    chromeMat: THREE.MeshStandardMaterial,
    bodyMeshes: THREE.Mesh[],
    headlightMeshes: THREE.Mesh[],
    taillightMeshes: THREE.Mesh[],
    beaconLeftMeshes: THREE.Mesh[],
    beaconRightMeshes: THREE.Mesh[],
    shadow: boolean,
    opts: {
      isSuv?: boolean;
      isUno?: boolean;
      isOnix?: boolean;
      isPolice?: boolean;
      hasBullbar?: boolean;
    }
  ): void {
    const len = spec.length;
    const wid = spec.width;
    const hgt = spec.dimensions.height;
    const halfL = len * 0.5;
    const halfW = wid * 0.5;
    const wr = spec.wheelRadius;
    const wbHalf = spec.dimensions.wheelbase * 0.5;

    const beltY = wr + (opts.isSuv ? 7.6 : opts.isUno ? 6.1 : 6.0);
    const hoodNoseY = wr + (opts.isSuv ? 6.6 : 4.8);
    const cowlX = halfL * (opts.isUno ? 0.44 : 0.39);
    const roofFrontX = halfL * (opts.isSuv ? 0.08 : opts.isUno ? 0.14 : 0.05);
    const roofRearX = -halfL * (opts.isSuv ? 0.82 : opts.isUno ? 0.72 : 0.62);
    const tailBeltX = -halfL * (opts.isSuv ? 0.94 : 0.87);

    // 1. Sculpted organic lower hull (rounded planform, flared wheel arches, sloped curved hood)
    const hullGeo = this.getOrCreateGeo(`sculpt_hull_${spec.id}`, () => {
      const s: LoftStation[] = [
        // Rear bumper tip
        { x: -halfL + 0.5, yBottom: wr * 0.95, yMid: wr * 1.45, yShoulder: beltY - 2.0, yCrown: beltY - 1.5, wBottom: halfW * 0.52, wMid: halfW * 0.62, wShoulder: halfW * 0.58, wCrown: halfW * 0.44 },
        // Rear bumper corner wrap
        { x: -halfL + 2.0, yBottom: wr * 0.82, yMid: wr * 1.5, yShoulder: beltY - 0.5, yCrown: beltY + 0.1, wBottom: halfW * 0.84, wMid: halfW * 0.91, wShoulder: halfW * 0.87, wCrown: halfW * 0.72 },
        // Rear quarter & taillight shoulder
        { x: tailBeltX, yBottom: wr * 0.76, yMid: wr * 1.55, yShoulder: beltY + 0.35, yCrown: beltY + 0.65, wBottom: halfW * 0.94, wMid: halfW * 0.98, wShoulder: halfW * 0.94, wCrown: halfW * 0.82 },
        // Rear wheel arch muscular flare
        { x: -wbHalf, yBottom: wr * 0.74, yMid: wr * 1.5, yShoulder: beltY + 0.4, yCrown: beltY + 0.75, wBottom: halfW * 0.98, wMid: halfW * 1.04, wShoulder: halfW * 0.98, wCrown: halfW * 0.85 },
        // Mid cabin doors (subtle waist tuck)
        { x: 0, yBottom: wr * 0.72, yMid: wr * 1.45, yShoulder: beltY + 0.15, yCrown: beltY + 0.55, wBottom: halfW * 0.95, wMid: halfW * 0.98, wShoulder: halfW * 0.94, wCrown: halfW * 0.82 },
        // Windshield cowl
        { x: cowlX, yBottom: wr * 0.72, yMid: wr * 1.45, yShoulder: beltY, yCrown: beltY + 0.48, wBottom: halfW * 0.96, wMid: halfW * 0.99, wShoulder: halfW * 0.94, wCrown: halfW * 0.81 },
        // Front wheel arch flare
        { x: wbHalf, yBottom: wr * 0.74, yMid: wr * 1.48, yShoulder: lerp(beltY, hoodNoseY, 0.35), yCrown: lerp(beltY, hoodNoseY, 0.28) + 0.6, wBottom: halfW * 0.98, wMid: halfW * 1.04, wShoulder: halfW * 0.97, wCrown: halfW * 0.80 },
        // Sloped front hood taper
        { x: halfL - 3.6, yBottom: wr * 0.78, yMid: wr * 1.42, yShoulder: hoodNoseY, yCrown: hoodNoseY + 0.55, wBottom: halfW * 0.88, wMid: halfW * 0.93, wShoulder: halfW * 0.87, wCrown: halfW * 0.68 },
        // Front bumper wrap corner
        { x: halfL - 1.4, yBottom: wr * 0.84, yMid: wr * 1.35, yShoulder: hoodNoseY - 1.1, yCrown: hoodNoseY - 0.65, wBottom: halfW * 0.74, wMid: halfW * 0.80, wShoulder: halfW * 0.75, wCrown: halfW * 0.58 },
        // Rounded front nose tip
        { x: halfL - 0.15, yBottom: wr * 0.95, yMid: wr * 1.3, yShoulder: hoodNoseY - 2.1, yCrown: hoodNoseY - 1.7, wBottom: halfW * 0.48, wMid: halfW * 0.56, wShoulder: halfW * 0.50, wCrown: halfW * 0.38 },
      ];
      return makeLoftedShellGeometry(s, true);
    });
    const hull = new THREE.Mesh(hullGeo, paintMat);
    hull.castShadow = shadow;
    hull.receiveShadow = shadow;
    root.add(hull);
    bodyMeshes.push(hull);

    // 2. Sculpted Tumblehome Glass Greenhouse (tapered inward toward roof, curved windshield & rear glass)
    const glassGeo = this.getOrCreateGeo(`sculpt_glass_${spec.id}`, () => {
      const ghBottom = beltY - 0.4;
      const ghTop = hgt - 0.45;
      const g: LoftStation[] = [
        { x: tailBeltX + 0.8, yBottom: ghBottom, yMid: ghBottom + 0.6, yShoulder: ghBottom + 1.2, yCrown: ghBottom + 1.6, wBottom: halfW * 0.77, wMid: halfW * 0.76, wShoulder: halfW * 0.73, wCrown: halfW * 0.62 },
        { x: roofRearX + 0.8, yBottom: ghBottom, yMid: lerp(ghBottom, ghTop, 0.45), yShoulder: ghTop - 0.4, yCrown: ghTop, wBottom: halfW * 0.87, wMid: halfW * 0.83, wShoulder: halfW * 0.74, wCrown: halfW * 0.64 },
        { x: lerp(roofRearX, roofFrontX, 0.5), yBottom: ghBottom, yMid: lerp(ghBottom, ghTop, 0.5), yShoulder: ghTop - 0.3, yCrown: ghTop + 0.1, wBottom: halfW * 0.89, wMid: halfW * 0.85, wShoulder: halfW * 0.76, wCrown: halfW * 0.66 },
        { x: roofFrontX - 0.4, yBottom: ghBottom, yMid: lerp(ghBottom, ghTop, 0.48), yShoulder: ghTop - 0.4, yCrown: ghTop, wBottom: halfW * 0.87, wMid: halfW * 0.83, wShoulder: halfW * 0.73, wCrown: halfW * 0.62 },
        { x: cowlX - 0.4, yBottom: ghBottom, yMid: ghBottom + 0.7, yShoulder: ghBottom + 1.2, yCrown: ghBottom + 1.65, wBottom: halfW * 0.78, wMid: halfW * 0.76, wShoulder: halfW * 0.70, wCrown: halfW * 0.56 },
      ];
      return makeLoftedShellGeometry(g, true);
    });
    const glass = new THREE.Mesh(glassGeo, glassMat);
    glass.castShadow = shadow;
    root.add(glass);

    // 3. Crowned Painted Roof Panel (with drip-channel texture) + A/C Pillars framing the glass
    const roofGeo = this.getOrCreateGeo(`sculpt_roof_${spec.id}`, () =>
      makeCrownedRoofGeometry(
        roofRearX - 0.6,
        roofFrontX + 0.8,
        hgt - 0.65,
        0.55,
        halfW * 0.76,
        halfW * 0.73,
        0.48
      )
    );
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.castShadow = shadow;
    root.add(roof);
    bodyMeshes.push(roof);

    // Painted A-pillars & C-pillars bridging beltline to roof corners (gives realistic window framing!)
    const aLen = Math.hypot(cowlX - roofFrontX, hgt - beltY);
    const aPitch = Math.atan2(hgt - beltY, cowlX - roofFrontX);
    const pillarGeo = this.getBoxGeo(aLen * 0.96, 0.85, 1.05);
    for (const side of [-1, 1]) {
      const ap = new THREE.Mesh(pillarGeo, paintMat);
      ap.position.set((cowlX + roofFrontX) * 0.5, (beltY + hgt) * 0.5 - 0.22, side * halfW * 0.79);
      ap.rotation.z = -aPitch;
      ap.rotation.y = side * -0.14;
      root.add(ap);
    }

    const cLen = Math.hypot(roofRearX - tailBeltX, hgt - beltY);
    const cPitch = Math.atan2(hgt - beltY, roofRearX - tailBeltX);
    const cPillarGeo = this.getBoxGeo(cLen * 0.94, 1.4, 1.25);
    for (const side of [-1, 1]) {
      const cp = new THREE.Mesh(cPillarGeo, paintMat);
      cp.position.set((tailBeltX + roofRearX) * 0.5, (beltY + hgt) * 0.5 - 0.18, side * halfW * 0.80);
      cp.rotation.z = Math.PI - cPitch;
      cp.rotation.y = side * 0.14;
      root.add(cp);
    }

    // Longitudinal dark metallic roof rails + rear hatch spoiler lip + shark-fin antenna
    const railLen = (roofFrontX - roofRearX) * 0.86;
    const railGeo = this.getBoxGeo(railLen, 0.52, 0.72);
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(railGeo, trimMat);
      rail.position.set((roofFrontX + roofRearX) * 0.5, hgt + 0.35, side * halfW * 0.58);
      root.add(rail);
    }

    const spoiler = new THREE.Mesh(this.getBoxGeo(1.7, 0.6, wid * 0.66), paintMat);
    spoiler.position.set(roofRearX - 0.7, hgt - 0.1, 0);
    spoiler.rotation.z = 0.14;
    root.add(spoiler);
    bodyMeshes.push(spoiler);

    const antenna = new THREE.Mesh(this.getBoxGeo(1.8, 0.85, 0.45), trimMat);
    antenna.position.set(roofRearX + 2.4, hgt + 0.55, 0);
    antenna.rotation.z = 0.28;
    root.add(antenna);

    if (opts.hasBullbar) {
      const bullBase = new THREE.Mesh(this.getBoxGeo(1.6, 1.2, wid * 0.66), chromeMat);
      bullBase.position.set(halfL + 0.9, wr + 1.8, 0);
      root.add(bullBase);
      const bullTop = new THREE.Mesh(this.getBoxGeo(1.2, 0.85, wid * 0.62), trimMat);
      bullTop.position.set(halfL + 1.0, wr + 4.4, 0);
      root.add(bullTop);
      for (const side of [-1, 1]) {
        const post = new THREE.Mesh(this.getBoxGeo(1.2, 3.6, 0.9), trimMat);
        post.position.set(halfL + 0.9, wr + 3.0, side * wid * 0.22);
        root.add(post);
      }
    }

    if (opts.isPolice) {
      this.addLightbar(root, -len * 0.04, hgt + 0.55, wid, beaconLeftMeshes, beaconRightMeshes, 'police');
    }

    // Wheels tucked in wheel wells
    this.addWheelWells(root, [wbHalf, -wbHalf], halfW, wr);
    this.addAxleWheels(root, wbHalf, halfW - 1.15, wr, opts.isSuv ? 2.95 : 2.65, shadow);
    this.addAxleWheels(root, -wbHalf, halfW - 1.15, wr, opts.isSuv ? 2.95 : 2.65, shadow);

    this.addSculptedBumpersGrilleAndMirrors(
      root,
      spec,
      halfL,
      -halfL,
      wr * 1.15,
      cowlX - 2.6,
      beltY + 0.8,
      shadow,
      opts.isUno ? trimMat : paintMat
    );
    this.addHeadAndTailLights(
      root,
      halfL - 0.1,
      -halfL + 0.1,
      wid,
      wr + (opts.isSuv ? 4.8 : 3.7),
      wr + (opts.isSuv ? 5.1 : 4.3),
      headlightMeshes,
      taillightMeshes
    );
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

    const trimMat = this.getTrimMat();
    const glassMat = this.getGlassMat(false);
    const chromeMat = this.getChromeMat();
    const bedMat = this.getBedMat();
    const len = spec.length;
    const wid = spec.width;
    const hgt = spec.dimensions.height;
    const halfL = len * 0.5;
    const halfW = wid * 0.5;
    const wr = spec.wheelRadius;
    const shadow = castShadow && lod === 'near';

    this.addContactShadow(root, len, wid);

    // === FAST SCULPTED FAR LOD ===
    if (lod === 'far') {
      const paintMat = this.getPaintMat(paintColor, 0.38, 0.26);
      if (spec.id === 'honda_cg_160_titan') {
        const body = new THREE.Mesh(this.getBoxGeo(len * 0.72, hgt * 0.52, wid * 0.5), paintMat);
        body.position.set(0, wr + 3, 0);
        root.add(body);
        bodyMeshes.push(body);
        this.addWheel(root, halfL * 0.6, 0, wr, 2.5, false, true);
        this.addWheel(root, -halfL * 0.6, 0, wr, 2.5, false, true);
        this.addHeadAndTailLights(root, halfL * 0.6, -halfL * 0.65, wid, wr + 5.2, wr + 4.4, headlightMeshes, taillightMeshes, true);
      } else if (spec.isArticulated) {
        const cab = new THREE.Mesh(this.getBoxGeo(26, hgt * 0.76, wid * 0.92), paintMat);
        cab.position.set(halfL - 15, wr + hgt * 0.4, 0);
        root.add(cab);
        bodyMeshes.push(cab);

        const cabGlass = new THREE.Mesh(this.getBoxGeo(12, hgt * 0.28, wid * 0.85), glassMat);
        cabGlass.position.set(halfL - 10, wr + hgt * 0.62, 0);
        root.add(cabGlass);

        trailerGroup = new THREE.Group();
        trailerGroup.position.set(22, 0, 0);
        root.add(trailerGroup);

        const box = new THREE.Mesh(
          this.getBoxGeo(72, hgt * 0.84, wid * 0.96),
          this.getCargoBoxMat('#e2e8f0')
        );
        box.position.set(-40, wr + hgt * 0.48, 0);
        trailerGroup.add(box);
        bodyMeshes.push(box);

        this.addHeadAndTailLights(root, halfL - 1.5, -halfL + 1.5, wid, wr + 3.2, wr + 3.5, headlightMeshes, taillightMeshes);
      } else {
        // Tapered rounded lofted proxy shell so even mid-distance vehicles never look like raw boxes
        const proxyGeo = this.getOrCreateGeo(`far_proxy_${spec.id}`, () =>
          makeLoftedShellGeometry(
            [
              { x: -halfL + 0.6, yBottom: wr * 0.85, yMid: wr * 1.4, yShoulder: wr + hgt * 0.34, yCrown: wr + hgt * 0.38, wBottom: halfW * 0.62, wMid: halfW * 0.72, wShoulder: halfW * 0.68, wCrown: halfW * 0.56 },
              { x: -halfL * 0.68, yBottom: wr * 0.75, yMid: wr * 1.4, yShoulder: wr + hgt * 0.48, yCrown: wr + hgt * 0.54, wBottom: halfW * 0.93, wMid: halfW * 0.98, wShoulder: halfW * 0.92, wCrown: halfW * 0.78 },
              { x: halfL * 0.62, yBottom: wr * 0.75, yMid: wr * 1.4, yShoulder: wr + hgt * 0.46, yCrown: wr + hgt * 0.52, wBottom: halfW * 0.93, wMid: halfW * 0.98, wShoulder: halfW * 0.92, wCrown: halfW * 0.78 },
              { x: halfL - 0.6, yBottom: wr * 0.85, yMid: wr * 1.35, yShoulder: wr + hgt * 0.3, yCrown: wr + hgt * 0.34, wBottom: halfW * 0.58, wMid: halfW * 0.68, wShoulder: halfW * 0.64, wCrown: halfW * 0.52 },
            ],
            true
          )
        );
        const lower = new THREE.Mesh(proxyGeo, paintMat);
        root.add(lower);
        bodyMeshes.push(lower);

        const upperGeo = this.getOrCreateGeo(`far_cabin_${spec.id}`, () =>
          makeLoftedShellGeometry(
            [
              { x: -len * 0.32, yBottom: wr + hgt * 0.42, yMid: wr + hgt * 0.62, yShoulder: wr + hgt * 0.82, yCrown: wr + hgt * 0.86, wBottom: halfW * 0.78, wMid: halfW * 0.74, wShoulder: halfW * 0.68, wCrown: halfW * 0.56 },
              { x: len * 0.22, yBottom: wr + hgt * 0.42, yMid: wr + hgt * 0.62, yShoulder: wr + hgt * 0.82, yCrown: wr + hgt * 0.86, wBottom: halfW * 0.78, wMid: halfW * 0.74, wShoulder: halfW * 0.68, wCrown: halfW * 0.56 },
            ],
            true
          )
        );
        const upper = new THREE.Mesh(upperGeo, glassMat);
        root.add(upper);

        const tireFarMat = this.getTireMat();
        for (const ax of [halfL * 0.56, -halfL * 0.56]) {
          const axle = new THREE.Mesh(this.getCylGeo(wr * 0.95, wr * 0.95, wid * 0.98, 10), tireFarMat);
          axle.rotation.x = Math.PI * 0.5;
          axle.position.set(ax, wr, 0);
          root.add(axle);
        }

        this.addHeadAndTailLights(root, halfL * 0.48, -halfL * 0.48, wid, wr + 3.0, wr + 3.4, headlightMeshes, taillightMeshes);
        if (spec.hasLightbar) {
          const style = spec.emergencyRole === 'fire' ? 'fire' : spec.emergencyRole === 'ambulance' ? 'samu' : 'police';
          this.addLightbar(root, -len * 0.04, wr + hgt * 0.86, wid, beaconLeftMeshes, beaconRightMeshes, style);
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
        const paintMat = this.getPaintMat(paintColor, 0.45, 0.22);
        this.addWheel(root, halfL * 0.62, 0, wr, 2.5, shadow, true);
        this.addWheel(root, -halfL * 0.62, 0, wr, 2.5, shadow, true);

        const engine = new THREE.Mesh(this.getBoxGeo(8.2, 4.8, 5.2), trimMat);
        engine.position.set(0.5, wr + 0.8, 0);
        engine.castShadow = shadow;
        root.add(engine);

        const exhaust = new THREE.Mesh(this.getCylGeo(0.95, 1.15, 13.5, 10), chromeMat);
        exhaust.rotation.z = Math.PI * 0.5 + 0.14;
        exhaust.position.set(-4.2, wr + 0.2, 3.2);
        root.add(exhaust);

        // Sculpted teardrop motorcycle fuel tank
        const tankGeo = this.getOrCreateGeo('moto_tank_loft', () =>
          makeLoftedShellGeometry(
            [
              { x: -2.8, yBottom: wr + 3.0, yMid: wr + 4.4, yShoulder: wr + 5.7, yCrown: wr + 6.2, wBottom: 1.8, wMid: 2.2, wShoulder: 1.9, wCrown: 1.2 },
              { x: 1.5, yBottom: wr + 3.2, yMid: wr + 5.2, yShoulder: wr + 6.8, yCrown: wr + 7.4, wBottom: 2.3, wMid: 2.9, wShoulder: 2.5, wCrown: 1.6 },
              { x: 4.9, yBottom: wr + 3.5, yMid: wr + 5.2, yShoulder: wr + 6.4, yCrown: wr + 6.9, wBottom: 1.9, wMid: 2.4, wShoulder: 2.0, wCrown: 1.3 },
            ],
            true
          )
        );
        const tank = new THREE.Mesh(tankGeo, paintMat);
        tank.position.set(1.6, 0, 0);
        tank.castShadow = shadow;
        root.add(tank);
        bodyMeshes.push(tank);

        const seat = new THREE.Mesh(this.getBoxGeo(9.6, 2.1, 4.4), trimMat);
        seat.position.set(-4.8, wr + 3.9, 0);
        seat.castShadow = shadow;
        root.add(seat);

        const tail = new THREE.Mesh(this.getBoxGeo(5.0, 1.5, 3.4), paintMat);
        tail.position.set(-9.5, wr + 4.3, 0);
        root.add(tail);
        bodyMeshes.push(tail);

        for (const s of [-1, 1]) {
          const fork = new THREE.Mesh(this.getCylGeo(0.5, 0.5, 8.6, 8), chromeMat);
          fork.rotation.z = 0.34;
          fork.position.set(halfL * 0.52, wr + 3.8, s * 1.45);
          root.add(fork);
        }
        const frontFender = new THREE.Mesh(this.getBoxGeo(4.8, 0.95, 2.8), paintMat);
        frontFender.position.set(halfL * 0.62, wr * 1.9 + 0.6, 0);
        root.add(frontFender);

        const bar = new THREE.Mesh(this.getCylGeo(0.45, 0.45, 11.4, 8), trimMat);
        bar.rotation.x = Math.PI * 0.5;
        bar.position.set(halfL * 0.34, wr + 8.0, 0);
        root.add(bar);

        const mirrorGeo = this.getBoxGeo(1.2, 1.0, 2.1);
        for (const s of [-1, 1]) {
          const m = new THREE.Mesh(mirrorGeo, trimMat);
          m.position.set(halfL * 0.36, wr + 9.1, s * 5.2);
          root.add(m);
        }

        const cowl = new THREE.Mesh(this.getBoxGeo(2.6, 2.5, 3.6), paintMat);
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
        const paintMat = this.getPaintMat(paintColor, 0.44, 0.22, 'hatch');
        const roofMat = this.getRoofPaintMat(paintColor, true);
        this.buildSculptedCar(
          root,
          spec,
          paintMat,
          roofMat,
          glassMat,
          trimMat,
          chromeMat,
          bodyMeshes,
          headlightMeshes,
          taillightMeshes,
          beaconLeftMeshes,
          beaconRightMeshes,
          shadow,
          {
            isUno: spec.id === 'fiat_uno',
            isOnix: spec.id === 'chevrolet_onix',
          }
        );
        break;
      }

      case 'viatura_brigada_militar':
      case 'viatura_trailblazer': {
        const isSuv = spec.id === 'viatura_trailblazer';
        const archetype: VehiclePaintArchetype = isSuv ? 'police_suv' : 'police_patrol';
        const policeBodyMat = this.getPaintMat(paintColor, 0.38, 0.24, archetype);
        const policeRoofMat = this.getRoofPaintMat(isSuv ? '#1e293b' : '#f8fafc', true);

        this.buildSculptedCar(
          root,
          spec,
          policeBodyMat,
          policeRoofMat,
          glassMat,
          trimMat,
          chromeMat,
          bodyMeshes,
          headlightMeshes,
          taillightMeshes,
          beaconLeftMeshes,
          beaconRightMeshes,
          shadow,
          {
            isSuv,
            isPolice: true,
            hasBullbar: isSuv,
          }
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
        const paintMat = this.getPaintMat(paintColor, 0.42, 0.24, 'pickup');
        const roofMat = this.getRoofPaintMat(paintColor, true);

        const cabFront = halfL * 0.41;
        const cabBack = isMedium ? -halfL * 0.14 : halfL * 0.02;
        const beltY = wr + (isMedium ? 7.6 : 6.1);
        const noseY = wr + (isMedium ? 6.9 : 5.4);
        const wbHalf = spec.dimensions.wheelbase * 0.5;

        // 1. Sculpted rounded pickup lower hull (curved nose, flared fender arches, tapered rear)
        const hullGeo = this.getOrCreateGeo(`pickup_loft_${spec.id}`, () =>
          makeLoftedShellGeometry(
            [
              { x: -halfL + 0.6, yBottom: wr * 1.0, yMid: wr * 1.6, yShoulder: beltY - 0.8, yCrown: beltY - 0.5, wBottom: halfW * 0.72, wMid: halfW * 0.80, wShoulder: halfW * 0.77, wCrown: halfW * 0.68 },
              { x: -halfL + 2.2, yBottom: wr * 0.88, yMid: wr * 1.65, yShoulder: beltY + 0.1, yCrown: beltY + 0.3, wBottom: halfW * 0.90, wMid: halfW * 0.96, wShoulder: halfW * 0.92, wCrown: halfW * 0.84 },
              { x: -wbHalf, yBottom: wr * 0.85, yMid: wr * 1.6, yShoulder: beltY + 0.2, yCrown: beltY + 0.35, wBottom: halfW * 0.97, wMid: halfW * 1.04, wShoulder: halfW * 0.98, wCrown: halfW * 0.88 },
              { x: cabBack, yBottom: wr * 0.84, yMid: wr * 1.55, yShoulder: beltY + 0.25, yCrown: beltY + 0.45, wBottom: halfW * 0.95, wMid: halfW * 0.98, wShoulder: halfW * 0.94, wCrown: halfW * 0.84 },
              { x: cabFront, yBottom: wr * 0.84, yMid: wr * 1.55, yShoulder: beltY + 0.2, yCrown: beltY + 0.55, wBottom: halfW * 0.96, wMid: halfW * 0.99, wShoulder: halfW * 0.94, wCrown: halfW * 0.82 },
              { x: wbHalf, yBottom: wr * 0.86, yMid: wr * 1.6, yShoulder: lerp(beltY, noseY, 0.35), yCrown: lerp(beltY, noseY, 0.28) + 0.6, wBottom: halfW * 0.98, wMid: halfW * 1.04, wShoulder: halfW * 0.97, wCrown: halfW * 0.80 },
              { x: halfL - 3.6, yBottom: wr * 0.9, yMid: wr * 1.55, yShoulder: noseY, yCrown: noseY + 0.55, wBottom: halfW * 0.88, wMid: halfW * 0.93, wShoulder: halfW * 0.87, wCrown: halfW * 0.68 },
              { x: halfL - 1.3, yBottom: wr * 0.95, yMid: wr * 1.48, yShoulder: noseY - 1.0, yCrown: noseY - 0.5, wBottom: halfW * 0.72, wMid: halfW * 0.78, wShoulder: halfW * 0.74, wCrown: halfW * 0.56 },
              { x: halfL - 0.15, yBottom: wr * 1.05, yMid: wr * 1.4, yShoulder: noseY - 1.8, yCrown: noseY - 1.4, wBottom: halfW * 0.48, wMid: halfW * 0.56, wShoulder: halfW * 0.50, wCrown: halfW * 0.38 },
            ],
            true
          )
        );
        const body = new THREE.Mesh(hullGeo, paintMat);
        body.castShadow = shadow;
        body.receiveShadow = shadow;
        root.add(body);
        bodyMeshes.push(body);

        // 2. Sculpted Tumblehome Pickup Cab Glass + Roof + A/B/C Pillars
        const cabTopFront = cabFront - len * 0.13;
        const cabTopBack = cabBack + 1.0;
        const glassGeo = this.getOrCreateGeo(`pickup_glass_${spec.id}`, () =>
          makeLoftedShellGeometry(
            [
              { x: cabBack, yBottom: beltY - 0.3, yMid: lerp(beltY, hgt, 0.45), yShoulder: hgt - 0.5, yCrown: hgt - 0.35, wBottom: halfW * 0.86, wMid: halfW * 0.82, wShoulder: halfW * 0.74, wCrown: halfW * 0.64 },
              { x: cabTopBack, yBottom: beltY - 0.3, yMid: lerp(beltY, hgt, 0.48), yShoulder: hgt - 0.4, yCrown: hgt - 0.25, wBottom: halfW * 0.87, wMid: halfW * 0.83, wShoulder: halfW * 0.75, wCrown: halfW * 0.66 },
              { x: cabTopFront, yBottom: beltY - 0.3, yMid: lerp(beltY, hgt, 0.48), yShoulder: hgt - 0.4, yCrown: hgt - 0.25, wBottom: halfW * 0.87, wMid: halfW * 0.83, wShoulder: halfW * 0.73, wCrown: halfW * 0.63 },
              { x: cabFront, yBottom: beltY - 0.3, yMid: beltY + 0.8, yShoulder: beltY + 1.4, yCrown: beltY + 1.8, wBottom: halfW * 0.79, wMid: halfW * 0.76, wShoulder: halfW * 0.70, wCrown: halfW * 0.56 },
            ],
            true
          )
        );
        const cabGlass = new THREE.Mesh(glassGeo, glassMat);
        root.add(cabGlass);

        const cabRoofGeo = this.getOrCreateGeo(`pickup_roof_${spec.id}`, () =>
          makeCrownedRoofGeometry(
            cabTopBack - 0.8,
            cabTopFront + 0.8,
            hgt - 0.65,
            0.55,
            halfW * 0.75,
            halfW * 0.72,
            0.42
          )
        );
        const cabRoof = new THREE.Mesh(cabRoofGeo, roofMat);
        cabRoof.castShadow = shadow;
        root.add(cabRoof);
        bodyMeshes.push(cabRoof);

        // A-pillars & Rear Cab Pillars
        const aLen = Math.hypot(cabFront - cabTopFront, hgt - beltY);
        const aPitch = Math.atan2(hgt - beltY, cabFront - cabTopFront);
        const pGeo = this.getBoxGeo(aLen * 0.95, 0.9, 1.1);
        for (const side of [-1, 1]) {
          const ap = new THREE.Mesh(pGeo, paintMat);
          ap.position.set((cabFront + cabTopFront) * 0.5, (beltY + hgt) * 0.5 - 0.2, side * halfW * 0.77);
          ap.rotation.z = -aPitch;
          ap.rotation.y = side * -0.14;
          root.add(ap);
        }

        // Open cargo bed dark textured ribbed liner + protective rails
        const bedLen = Math.max(9, cabBack - -halfL - 2.8);
        const bedCenterX = (-halfL + cabBack) * 0.5 + 0.5;
        const bed = new THREE.Mesh(this.getBoxGeo(bedLen, 1.4, wid * 0.76), bedMat);
        bed.position.set(bedCenterX, beltY + 0.15, 0);
        root.add(bed);

        for (const side of [-1, 1]) {
          const capRail = new THREE.Mesh(this.getBoxGeo(bedLen * 0.96, 0.55, 1.25), trimMat);
          capRail.position.set(bedCenterX, beltY + 0.65, side * halfW * 0.86);
          root.add(capRail);
        }

        // Tubular Santo Antônio rollbar + sidesteps on medium pickups
        if (isMedium) {
          const barMat = spec.id === 'fiat_toro' ? trimMat : chromeMat;
          const topCross = new THREE.Mesh(this.getCylGeo(0.55, 0.55, wid * 0.78, 10), barMat);
          topCross.rotation.x = Math.PI * 0.5;
          topCross.position.set(cabBack - 1.6, hgt - 0.8, 0);
          root.add(topCross);

          for (const side of [-1, 1]) {
            const hoop = new THREE.Mesh(this.getCylGeo(0.55, 0.55, hgt - beltY + 0.4, 10), barMat);
            hoop.position.set(cabBack - 1.6, (hgt + beltY) * 0.5 - 0.4, side * wid * 0.39);
            root.add(hoop);

            const stay = new THREE.Mesh(this.getCylGeo(0.45, 0.45, bedLen * 0.48, 8), barMat);
            stay.rotation.z = Math.PI * 0.5 + 0.38;
            stay.position.set(cabBack - bedLen * 0.25, beltY + 2.4, side * wid * 0.39);
            root.add(stay);

            // Side step running board (estribo)
            const step = new THREE.Mesh(this.getBoxGeo(cabFront - cabBack + 2.0, 0.7, 1.6), trimMat);
            step.position.set((cabFront + cabBack) * 0.5 - 0.5, wr * 0.85, side * (halfW + 0.2));
            root.add(step);
          }
        }

        this.addWheelWells(root, [wbHalf, -wbHalf], halfW, wr);
        this.addAxleWheels(root, wbHalf, halfW - 1.05, wr, 2.95, shadow);
        this.addAxleWheels(root, -wbHalf, halfW - 1.05, wr, 2.95, shadow);
        this.addSculptedBumpersGrilleAndMirrors(
          root,
          spec,
          halfL,
          -halfL,
          wr * 1.25,
          cabFront - 2.8,
          beltY + 0.9,
          shadow,
          paintMat
        );
        this.addHeadAndTailLights(
          root,
          halfL - 0.1,
          -halfL + 0.1,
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
        const vanMat = this.getPaintMat(paintColor, 0.34, 0.26, isSamu ? 'samu' : 'van');
        const wbHalf = spec.dimensions.wheelbase * 0.5;

        // Sculpted aero van hull (curved nose, tapered roof shoulders, rounded rear doors)
        const vanGeo = this.getOrCreateGeo(`van_loft_${spec.id}`, () =>
          makeLoftedShellGeometry(
            [
              { x: -halfL + 0.4, yBottom: wr * 1.0, yMid: wr * 1.6, yShoulder: hgt * 0.82, yCrown: hgt * 0.9, wBottom: halfW * 0.78, wMid: halfW * 0.84, wShoulder: halfW * 0.80, wCrown: halfW * 0.64 },
              { x: -halfL + 2.4, yBottom: wr * 0.82, yMid: wr * 1.6, yShoulder: hgt * 0.9, yCrown: hgt, wBottom: halfW * 0.95, wMid: halfW * 0.99, wShoulder: halfW * 0.93, wCrown: halfW * 0.74 },
              { x: 0, yBottom: wr * 0.78, yMid: wr * 1.6, yShoulder: hgt * 0.91, yCrown: hgt + 0.25, wBottom: halfW * 0.97, wMid: halfW * 1.01, wShoulder: halfW * 0.94, wCrown: halfW * 0.75 },
              { x: halfL * 0.26, yBottom: wr * 0.78, yMid: wr * 1.6, yShoulder: hgt * 0.9, yCrown: hgt, wBottom: halfW * 0.97, wMid: halfW * 1.01, wShoulder: halfW * 0.93, wCrown: halfW * 0.73 },
              { x: halfL * 0.56, yBottom: wr * 0.8, yMid: wr * 1.55, yShoulder: wr + 9.2, yCrown: wr + 9.8, wBottom: halfW * 0.95, wMid: halfW * 0.99, wShoulder: halfW * 0.92, wCrown: halfW * 0.74 },
              { x: halfL - 2.4, yBottom: wr * 0.88, yMid: wr * 1.5, yShoulder: wr + 7.2, yCrown: wr + 7.8, wBottom: halfW * 0.86, wMid: halfW * 0.91, wShoulder: halfW * 0.85, wCrown: halfW * 0.66 },
              { x: halfL - 0.2, yBottom: wr * 1.0, yMid: wr * 1.4, yShoulder: wr + 4.8, yCrown: wr + 5.2, wBottom: halfW * 0.56, wMid: halfW * 0.64, wShoulder: halfW * 0.58, wCrown: halfW * 0.44 },
            ],
            true
          )
        );
        const body = new THREE.Mesh(vanGeo, vanMat);
        body.castShadow = shadow;
        body.receiveShadow = shadow;
        root.add(body);
        bodyMeshes.push(body);

        // Sloped wrap windshield + side cab glass
        const frontGlass = new THREE.Mesh(this.getBoxGeo(7.6, 6.4, wid * 0.84), glassMat);
        frontGlass.rotation.z = -0.58;
        frontGlass.position.set(halfL * 0.40, hgt - 5.2, 0);
        root.add(frontGlass);

        const cabSideGlass = new THREE.Mesh(this.getBoxGeo(11.5, 5.4, wid * 0.99), glassMat);
        cabSideGlass.position.set(halfL * 0.36, hgt - 5.3, 0);
        root.add(cabSideGlass);

        if (isSamu) {
          const ac = new THREE.Mesh(this.getBoxGeo(9.5, 2.1, wid * 0.52), trimMat);
          ac.position.set(-len * 0.08, hgt + 0.85, 0);
          root.add(ac);

          const crossMat = this.getPaintMat('#dc2626', 0.12, 0.38);
          const c1 = new THREE.Mesh(this.getBoxGeo(7.5, 0.35, 2.4), crossMat);
          c1.position.set(-len * 0.28, hgt + 0.2, 0);
          const c2 = new THREE.Mesh(this.getBoxGeo(2.4, 0.35, 7.5), crossMat);
          c2.position.set(-len * 0.28, hgt + 0.2, 0);
          root.add(c1, c2);

          this.addLightbar(
            root,
            halfL * 0.18,
            hgt + 0.75,
            wid,
            beaconLeftMeshes,
            beaconRightMeshes,
            'samu'
          );
        }

        this.addWheelWells(root, [wbHalf, -wbHalf], halfW, wr);
        this.addAxleWheels(root, wbHalf, halfW - 1.0, wr, 3.0, shadow);
        this.addAxleWheels(root, -wbHalf, halfW - 1.0, wr, 3.0, shadow);
        this.addSculptedBumpersGrilleAndMirrors(
          root,
          spec,
          halfL,
          -halfL,
          wr * 1.2,
          halfL * 0.48,
          wr + 10.0,
          shadow,
          trimMat
        );
        this.addHeadAndTailLights(
          root,
          halfL - 0.1,
          -halfL + 0.1,
          wid,
          wr + 4.8,
          wr + 6.0,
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

        const cabMat = this.getPaintMat(
          paintColor,
          0.38,
          0.26,
          isFire ? 'bombeiros' : 'truck_cab'
        );
        const cabStart = halfL - len * 0.29;
        const cabLen = len * 0.28;

        // Heavy steel chassis frame + cylindrical fuel tanks along sides
        const frame = new THREE.Mesh(this.getBoxGeo(len * 0.94, 3.0, wid * 0.56), trimMat);
        frame.position.set(0, wr + 0.8, 0);
        frame.castShadow = shadow;
        root.add(frame);

        for (const side of [-1, 1]) {
          const fuelTank = new THREE.Mesh(this.getCylGeo(2.4, 2.4, 11.0, 12), chromeMat);
          fuelTank.rotation.z = Math.PI * 0.5;
          fuelTank.position.set(cabStart - 9.0, wr + 0.6, side * (halfW * 0.68));
          root.add(fuelTank);
        }

        // Sculpted aero cabover cabin (rounded corner wind deflectors + roof fairing)
        const cabGeo = this.getOrCreateGeo(`cabover_loft_${spec.id}`, () =>
          makeLoftedShellGeometry(
            [
              { x: cabStart, yBottom: wr + 2.0, yMid: hgt * 0.48, yShoulder: hgt * 0.88, yCrown: hgt * 0.94, wBottom: halfW * 0.90, wMid: halfW * 0.95, wShoulder: halfW * 0.91, wCrown: halfW * 0.78 },
              { x: halfL - 5.2, yBottom: wr + 2.0, yMid: hgt * 0.48, yShoulder: hgt * 0.88, yCrown: hgt * 0.94, wBottom: halfW * 0.92, wMid: halfW * 0.97, wShoulder: halfW * 0.91, wCrown: halfW * 0.78 },
              { x: halfL - 1.5, yBottom: wr * 1.4, yMid: hgt * 0.44, yShoulder: hgt * 0.76, yCrown: hgt * 0.80, wBottom: halfW * 0.86, wMid: halfW * 0.92, wShoulder: halfW * 0.86, wCrown: halfW * 0.72 },
              { x: halfL - 0.2, yBottom: wr * 1.5, yMid: wr * 2.2, yShoulder: hgt * 0.42, yCrown: hgt * 0.46, wBottom: halfW * 0.68, wMid: halfW * 0.74, wShoulder: halfW * 0.70, wCrown: halfW * 0.56 },
            ],
            true
          )
        );
        const cab = new THREE.Mesh(cabGeo, cabMat);
        cab.castShadow = shadow;
        cab.receiveShadow = shadow;
        root.add(cab);
        bodyMeshes.push(cab);

        const windshield = new THREE.Mesh(this.getBoxGeo(3.6, 6.4, wid * 0.82), glassMat);
        windshield.rotation.z = -0.14;
        windshield.position.set(halfL - 2.3, hgt * 0.62, 0);
        root.add(windshield);

        const sideCabGlass = new THREE.Mesh(this.getBoxGeo(cabLen * 0.56, 5.2, wid * 0.94), glassMat);
        sideCabGlass.position.set(cabStart + cabLen * 0.44, hgt * 0.62, 0);
        root.add(sideCabGlass);

        // Sun visor (quebra-sol) above windshield
        const visor = new THREE.Mesh(this.getBoxGeo(1.8, 1.0, wid * 0.88), trimMat);
        visor.position.set(halfL - 1.7, hgt * 0.80, 0);
        root.add(visor);

        const cargoLen = len * 0.64;
        const cargoCenterX = -halfL + cargoLen * 0.5 + 1.0;

        if (isBau) {
          const boxMat = this.getCargoBoxMat('#edf2f7');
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
            this.getBoxGeo(cargoLen + 0.3, 2.8, wid + 0.2),
            this.getPaintMat(paintColor, 0.25, 0.35)
          );
          stripe.position.set(cargoCenterX, wr + 9.2, 0);
          root.add(stripe);
        } else if (isDump) {
          const dumpBed = new THREE.Mesh(
            this.getBoxGeo(cargoLen, hgt * 0.45, wid * 0.95),
            this.getPaintMat('#475569', 0.45, 0.48)
          );
          dumpBed.position.set(cargoCenterX, wr + hgt * 0.34, 0);
          dumpBed.castShadow = shadow;
          root.add(dumpBed);
          bodyMeshes.push(dumpBed);

          // Structural steel ribs along dump sides
          for (let rx = -cargoLen * 0.4; rx <= cargoLen * 0.4; rx += cargoLen * 0.2) {
            const rib = new THREE.Mesh(this.getBoxGeo(1.4, hgt * 0.44, wid * 0.99), trimMat);
            rib.position.set(cargoCenterX + rx, wr + hgt * 0.34, 0);
            root.add(rib);
          }

          const gravel = new THREE.Mesh(
            this.getBoxGeo(cargoLen * 0.86, 3.2, wid * 0.78),
            this.getGravelMat()
          );
          gravel.position.set(cargoCenterX - 1.0, wr + hgt * 0.56, 0);
          root.add(gravel);
        } else if (isTank) {
          const tankRadius = wid * 0.44;
          const tankCyl = new THREE.Mesh(
            this.getCylGeo(tankRadius, tankRadius, cargoLen - 4.0, 20),
            chromeMat
          );
          tankCyl.rotation.z = Math.PI * 0.5;
          tankCyl.position.set(cargoCenterX, wr + wid * 0.48 + 1.8, 0);
          tankCyl.castShadow = shadow;
          root.add(tankCyl);
          bodyMeshes.push(tankCyl);

          // Domed elliptical stainless end-caps on tanker
          for (const endX of [cargoCenterX - (cargoLen - 4) * 0.5, cargoCenterX + (cargoLen - 4) * 0.5]) {
            const cap = new THREE.Mesh(this.getSphereGeo(tankRadius, 14, 10), chromeMat);
            cap.scale.set(0.35, 1, 1);
            cap.position.set(endX, wr + wid * 0.48 + 1.8, 0);
            root.add(cap);
          }

          const hazBand = new THREE.Mesh(
            this.getCylGeo(tankRadius * 1.02, tankRadius * 1.02, 7.0, 20),
            this.getPaintMat('#dc2626', 0.25, 0.38)
          );
          hazBand.rotation.z = Math.PI * 0.5;
          hazBand.position.set(cargoCenterX, wr + wid * 0.48 + 1.8, 0);
          root.add(hazBand);

          const catwalk = new THREE.Mesh(this.getBoxGeo(cargoLen * 0.82, 1.2, 5.2), trimMat);
          catwalk.position.set(cargoCenterX, wr + wid * 0.92 + 2.4, 0);
          root.add(catwalk);
        } else if (isFire) {
          const fireBody = new THREE.Mesh(
            this.getBoxGeo(cargoLen, hgt * 0.66, wid * 0.96),
            this.getPaintMat('#dc2626', 0.34, 0.28, 'bombeiros')
          );
          fireBody.position.set(cargoCenterX, wr + hgt * 0.4, 0);
          fireBody.castShadow = shadow;
          root.add(fireBody);
          bodyMeshes.push(fireBody);

          const locker = new THREE.Mesh(
            this.getBoxGeo(cargoLen * 0.78, hgt * 0.42, wid * 0.985),
            this.getFireShutterMat()
          );
          locker.position.set(cargoCenterX, wr + hgt * 0.34, 0);
          root.add(locker);

          const stripe = new THREE.Mesh(
            this.getBoxGeo(len * 0.9, 1.9, wid + 0.3),
            this.getPaintMat('#facc15', 0.2, 0.35)
          );
          stripe.position.set(0, wr + 5.6, 0);
          root.add(stripe);

          const ladder = new THREE.Mesh(this.getBoxGeo(cargoLen * 0.88, 1.8, 6.8), chromeMat);
          ladder.position.set(cargoCenterX, wr + hgt * 0.76, -5.0);
          root.add(ladder);

          const cannon = new THREE.Mesh(this.getCylGeo(1.5, 1.8, 6.2, 10), chromeMat);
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

        this.addAxleWheels(root, halfL - 12.0, halfW - 1.1, wr, 3.3, shadow, false, true);
        this.addAxleWheels(root, -halfL + 16.0, halfW - 1.1, wr, 3.3, shadow, true, true);
        if (isTank || isFire) {
          this.addAxleWheels(root, -halfL + 29.0, halfW - 1.1, wr, 3.3, shadow, true, true);
        }
        this.addSculptedBumpersGrilleAndMirrors(
          root,
          spec,
          halfL,
          -halfL,
          wr * 0.95,
          halfL - 3.5,
          hgt * 0.62,
          shadow,
          trimMat
        );
        this.addHeadAndTailLights(
          root,
          halfL - 0.1,
          -halfL + 0.1,
          wid,
          wr + 3.2,
          wr + 3.8,
          headlightMeshes,
          taillightMeshes
        );
        break;
      }

      case 'scania_r_carreta': {
        const tractorRear = 10;
        const tractorFront = halfL; // +56
        const hitchX = 22;
        const paintMat = this.getPaintMat(paintColor, 0.42, 0.24, 'truck_cab');

        const chassis = new THREE.Mesh(this.getBoxGeo(44, 2.8, wid * 0.56), trimMat);
        chassis.position.set(33, wr + 0.9, 0);
        chassis.castShadow = shadow;
        root.add(chassis);

        for (const side of [-1, 1]) {
          const tank = new THREE.Mesh(this.getCylGeo(2.5, 2.5, 13.0, 12), chromeMat);
          tank.rotation.z = Math.PI * 0.5;
          tank.position.set(22, wr + 0.8, side * (halfW * 0.68));
          root.add(tank);
        }

        const scaniaCabGeo = this.getOrCreateGeo('scania_r_loft_cab', () =>
          makeLoftedShellGeometry(
            [
              { x: 28, yBottom: wr + 2.0, yMid: hgt * 0.48, yShoulder: hgt * 0.92, yCrown: hgt, wBottom: halfW * 0.88, wMid: halfW * 0.94, wShoulder: halfW * 0.90, wCrown: halfW * 0.78 },
              { x: tractorFront - 6.0, yBottom: wr + 2.0, yMid: hgt * 0.48, yShoulder: hgt * 0.92, yCrown: hgt, wBottom: halfW * 0.90, wMid: halfW * 0.96, wShoulder: halfW * 0.90, wCrown: halfW * 0.78 },
              { x: tractorFront - 1.6, yBottom: wr * 1.4, yMid: hgt * 0.44, yShoulder: hgt * 0.82, yCrown: hgt * 0.86, wBottom: halfW * 0.85, wMid: halfW * 0.91, wShoulder: halfW * 0.85, wCrown: halfW * 0.72 },
              { x: tractorFront - 0.2, yBottom: wr * 1.5, yMid: wr * 2.3, yShoulder: hgt * 0.45, yCrown: hgt * 0.50, wBottom: halfW * 0.66, wMid: halfW * 0.72, wShoulder: halfW * 0.68, wCrown: halfW * 0.54 },
            ],
            true
          )
        );
        const scaniaCab = new THREE.Mesh(scaniaCabGeo, paintMat);
        scaniaCab.castShadow = shadow;
        root.add(scaniaCab);
        bodyMeshes.push(scaniaCab);

        const scaniaGlass = new THREE.Mesh(this.getBoxGeo(4.4, 7.2, wid * 0.84), glassMat);
        scaniaGlass.rotation.z = -0.14;
        scaniaGlass.position.set(tractorFront - 2.6, hgt * 0.62, 0);
        root.add(scaniaGlass);

        this.addAxleWheels(root, tractorFront - 11, halfW - 1.1, wr, 3.4, shadow, false, true);
        this.addAxleWheels(root, tractorRear + 9, halfW - 1.1, wr, 3.4, shadow, true, true);

        this.addSculptedBumpersGrilleAndMirrors(
          root,
          spec,
          tractorFront,
          tractorRear,
          wr * 0.95,
          tractorFront - 4.0,
          hgt * 0.66,
          shadow,
          trimMat
        );

        trailerGroup = new THREE.Group();
        trailerGroup.position.set(hitchX, 0, 0);

        const trailerLen = 74;
        const trailerCenterX = -trailerLen * 0.46;
        const trailerBox = new THREE.Mesh(
          this.getBoxGeo(trailerLen, hgt - wr - 3.6, wid * 0.98),
          this.getCargoBoxMat('#eef2f6')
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

        // Side safety underrun rails
        for (const side of [-1, 1]) {
          const guard = new THREE.Mesh(this.getBoxGeo(trailerLen * 0.44, 1.4, 0.8), trimMat);
          guard.position.set(-trailerLen * 0.28, wr * 1.15, side * (halfW - 1.2));
          trailerGroup.add(guard);
        }

        this.addAxleWheels(trailerGroup, -trailerLen * 0.66, halfW - 1.1, wr, 3.2, shadow, true, true);
        this.addAxleWheels(trailerGroup, -trailerLen * 0.78, halfW - 1.1, wr, 3.2, shadow, true, true);
        this.addAxleWheels(trailerGroup, -trailerLen * 0.9, halfW - 1.1, wr, 3.2, shadow, true, true);

        const trailerBumper = new THREE.Mesh(this.getBoxGeo(2.2, 2.5, wid * 0.94), trimMat);
        trailerBumper.position.set(-trailerLen + 3.0, wr * 0.95, 0);
        trailerGroup.add(trailerBumper);

        root.add(trailerGroup);

        const hlMat = this.createHeadlightMat();
        const tlMat = this.createTaillightMat();
        const lampGeo = this.getBoxGeo(1.1, 2.0, 4.6);
        for (const side of [-1, 1]) {
          const hl = new THREE.Mesh(lampGeo, hlMat);
          hl.position.set(tractorFront - 0.15, wr + 3.2, side * wid * 0.34);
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
        const busMat = this.getPaintMat(paintColor, 0.38, 0.24, 'bus');
        const busGlassMat = this.getGlassMat(true);

        // Sculpted aero bus hull with rounded nose, tapered corners, and crowned roof
        const busGeo = this.getOrCreateGeo(`bus_loft_${spec.id}`, () =>
          makeLoftedShellGeometry(
            [
              { x: -halfL + 0.5, yBottom: wr * 1.0, yMid: hgt * 0.45, yShoulder: hgt * 0.88, yCrown: hgt * 0.93, wBottom: halfW * 0.78, wMid: halfW * 0.86, wShoulder: halfW * 0.82, wCrown: halfW * 0.68 },
              { x: -halfL + 3.0, yBottom: wr * 0.85, yMid: hgt * 0.48, yShoulder: hgt * 0.92, yCrown: hgt, wBottom: halfW * 0.95, wMid: halfW * 0.99, wShoulder: halfW * 0.94, wCrown: halfW * 0.78 },
              { x: 0, yBottom: wr * 0.82, yMid: hgt * 0.48, yShoulder: hgt * 0.92, yCrown: hgt + 0.25, wBottom: halfW * 0.97, wMid: halfW * 1.01, wShoulder: halfW * 0.95, wCrown: halfW * 0.79 },
              { x: halfL - 5.5, yBottom: wr * 0.84, yMid: hgt * 0.48, yShoulder: hgt * 0.92, yCrown: hgt, wBottom: halfW * 0.96, wMid: halfW * 1.0, wShoulder: halfW * 0.93, wCrown: halfW * 0.76 },
              { x: halfL - 1.6, yBottom: wr * 0.9, yMid: hgt * 0.45, yShoulder: hgt * 0.84, yCrown: hgt * 0.88, wBottom: halfW * 0.85, wMid: halfW * 0.90, wShoulder: halfW * 0.84, wCrown: halfW * 0.68 },
              { x: halfL - 0.2, yBottom: wr * 1.0, yMid: wr * 2.0, yShoulder: hgt * 0.48, yCrown: hgt * 0.52, wBottom: halfW * 0.62, wMid: halfW * 0.70, wShoulder: halfW * 0.64, wCrown: halfW * 0.50 },
            ],
            true
          )
        );
        const body = new THREE.Mesh(busGeo, busMat);
        body.castShadow = shadow;
        body.receiveShadow = shadow;
        root.add(body);
        bodyMeshes.push(body);

        // Individual framed side passenger windows
        const sideWin = new THREE.Mesh(
          this.getBoxGeo(len * 0.84, hgt * 0.34, wid * 0.985),
          busGlassMat
        );
        sideWin.position.set(-len * 0.02, hgt * 0.66, 0);
        root.add(sideWin);

        const frontWin = new THREE.Mesh(
          this.getBoxGeo(2.8, hgt * (isCoach ? 0.46 : 0.42), wid * 0.84),
          glassMat
        );
        frontWin.rotation.z = -0.1;
        frontWin.position.set(halfL - 1.5, hgt * 0.64, 0);
        root.add(frontWin);

        const destMat = this.getPaintMat('#f59e0b', 0.2, 0.3);
        const destSign = new THREE.Mesh(this.getBoxGeo(1.0, 2.0, wid * 0.46), destMat);
        destSign.position.set(halfL - 1.1, hgt * 0.85, 0);
        root.add(destSign);

        const acMat = this.getPaintMat('#cbd5e1', 0.25, 0.42);
        for (const ox of [-len * 0.2, len * 0.14]) {
          const ac = new THREE.Mesh(this.getBoxGeo(14, 2.1, wid * 0.50), acMat);
          ac.position.set(ox, hgt + 0.85, 0);
          root.add(ac);
        }

        const stripe = new THREE.Mesh(
          this.getBoxGeo(len * 0.9, 2.2, wid + 0.2),
          this.getPaintMat(spec.secondaryColor, 0.25, 0.35)
        );
        stripe.position.set(0, wr + 5.8, 0);
        root.add(stripe);

        this.addAxleWheels(root, halfL - 20, halfW - 1.0, wr, 3.3, shadow, false, true);
        this.addAxleWheels(root, -halfL + 22, halfW - 1.0, wr, 3.3, shadow, true, true);
        if (isCoach) {
          this.addAxleWheels(root, -halfL + 10, halfW - 1.0, wr, 3.1, shadow, false, true);
        }
        this.addSculptedBumpersGrilleAndMirrors(
          root,
          spec,
          halfL,
          -halfL,
          wr * 1.1,
          halfL + 0.4,
          hgt * 0.62,
          shadow,
          trimMat
        );
        this.addHeadAndTailLights(
          root,
          halfL - 0.1,
          -halfL + 0.1,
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
    this.contactShadowTexture?.dispose();
    this.contactShadowTexture = null;
    this.contactShadowMat?.dispose();
    this.contactShadowMat = null;
    vehicleTextureFactory.disposeAll();
  }
}

export const vehicleModelFactory = new VehicleModelFactoryService();
