import * as THREE from 'three';
import { proceduralMaterialLibrary } from './MaterialLibrary';
import type { ProceduralMaterialKind, RoofStyle } from './ProceduralWorldTypes';

/**
 * Shared unit BufferGeometry cache for multi-part procedural buildings.
 * Reusing scaled unit primitives keeps GPU geometry memory minimal across 1,000+ buildings.
 */
class SharedArchGeometries {
  readonly unitBox = new THREE.BoxGeometry(1, 1, 1);
  readonly unitCyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
  readonly unitCone4 = new THREE.ConeGeometry(0.7071, 1, 4);
  readonly unitGable: THREE.BufferGeometry;

  constructor() {
    // Triangular prism along X axis (span X = -0.5..0.5, Z = -0.5..0.5, Y = 0..1)
    const shape = new THREE.Shape();
    shape.moveTo(-0.5, 0);
    shape.lineTo(0.5, 0);
    shape.lineTo(0, 1);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: 1,
      bevelEnabled: false,
      steps: 1,
    });
    // Extrude is along +Z from 0..1 -> center Z at 0 and rotate so ridge runs along X
    geo.translate(0, 0, -0.5);
    geo.rotateY(Math.PI / 2);
    geo.computeVertexNormals();
    this.unitGable = geo;
  }

  dispose(): void {
    this.unitBox.dispose();
    this.unitCyl.dispose();
    this.unitCone4.dispose();
    this.unitGable.dispose();
  }
}

export const sharedArchGeos = new SharedArchGeometries();

export function addPartBox(
  parent: THREE.Group,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  material: THREE.Material,
  opts?: { castShadow?: boolean; receiveShadow?: boolean; rotY?: number; rotX?: number; rotZ?: number }
): THREE.Mesh {
  const m = new THREE.Mesh(sharedArchGeos.unitBox, material);
  m.scale.set(Math.max(0.5, w), Math.max(0.5, h), Math.max(0.5, d));
  m.position.set(x, y, z);
  if (opts?.rotY) m.rotation.y = opts.rotY;
  if (opts?.rotX) m.rotation.x = opts.rotX;
  if (opts?.rotZ) m.rotation.z = opts.rotZ;
  m.castShadow = opts?.castShadow ?? true;
  m.receiveShadow = opts?.receiveShadow ?? true;
  parent.add(m);
  return m;
}

export function addPartCylinder(
  parent: THREE.Group,
  radius: number,
  h: number,
  x: number,
  y: number,
  z: number,
  material: THREE.Material,
  castShadow = true
): THREE.Mesh {
  const m = new THREE.Mesh(sharedArchGeos.unitCyl, material);
  m.scale.set(radius * 2, Math.max(0.5, h), radius * 2);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

export function addRoof(
  parent: THREE.Group,
  style: RoofStyle,
  w: number,
  d: number,
  baseY: number,
  roofHeight: number,
  roofColor: number,
  roofMaterialKind: ProceduralMaterialKind,
  accentColor: number
): void {
  const roofMat = proceduralMaterialLibrary.getSurfaceMaterial(roofMaterialKind, roofColor, {
    repeatX: Math.max(1, Math.round(w / 24)),
    repeatY: Math.max(1, Math.round(d / 24)),
  });
  const trimMat = proceduralMaterialLibrary.getSolidMaterial(0xe2e8f0, { roughness: 0.78 });

  if (style === 'gable') {
    const overhang = 4;
    const rw = w + overhang;
    const rd = d + overhang;
    const m = new THREE.Mesh(sharedArchGeos.unitGable, roofMat);
    if (w >= d) {
      m.scale.set(rw, roofHeight, rd);
    } else {
      m.rotation.y = Math.PI / 2;
      m.scale.set(rd, roofHeight, rw);
    }
    m.position.set(0, baseY, 0);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);

    // Ridge beam cap (cumeeira)
    const ridgeLen = Math.max(rw, rd) + 1;
    addPartBox(
      parent,
      w >= d ? ridgeLen : 2.6,
      2.2,
      w >= d ? 2.6 : ridgeLen,
      0,
      baseY + roofHeight - 0.5,
      0,
      proceduralMaterialLibrary.getSolidMaterial(roofColor, { roughness: 0.75 }),
      { castShadow: false }
    );
    // Eave trim (beiral)
    addPartBox(parent, rw + 1, 1.8, rd + 1, 0, baseY + 0.6, 0, trimMat, { castShadow: false });
  } else if (style === 'hip') {
    const overhang = 4;
    const rw = w + overhang;
    const rd = d + overhang;
    const m = new THREE.Mesh(sharedArchGeos.unitCone4, roofMat);
    m.rotation.y = Math.PI / 4;
    m.scale.set(rw, roofHeight, rd);
    m.position.set(0, baseY + roofHeight * 0.5, 0);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    addPartBox(parent, rw + 1, 1.8, rd + 1, 0, baseY + 0.8, 0, trimMat, { castShadow: false });
  } else if (style === 'shed') {
    // Tilted single-slope Brazilian fibrocimento/zinco roof
    const slabMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', roofColor, {
      repeatX: 2,
      repeatY: 2,
    });
    addPartBox(parent, w + 3, 2.5, d + 3, 0, baseY + roofHeight * 0.35, 0, slabMat, {
      rotX: -0.14,
    });
  } else if (style === 'sawtooth') {
    const bays = Math.max(2, Math.min(4, Math.floor(w / 28)));
    const bayW = w / bays;
    for (let i = 0; i < bays; i++) {
      const bx = -w * 0.5 + bayW * (i + 0.5);
      const m = new THREE.Mesh(sharedArchGeos.unitGable, roofMat);
      m.scale.set(d + 2, roofHeight * 0.7, bayW);
      m.rotation.y = Math.PI / 2;
      m.position.set(bx, baseY, 0);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
    }
  } else {
    // flat_slab (laje com platibanda)
    const parapetH = Math.max(3, Math.min(6, roofHeight * 0.45));
    const slabMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0x94a3b8, {
      repeatX: Math.max(1, Math.round(w / 32)),
      repeatY: Math.max(1, Math.round(d / 32)),
    });
    const parapetMat = proceduralMaterialLibrary.getSolidMaterial(roofColor, { roughness: 0.76 });
    addPartBox(parent, w + 2, 2.2, d + 2, 0, baseY + 1.1, 0, slabMat);
    const t = 2.4;
    addPartBox(parent, w + 2, parapetH, t, 0, baseY + 2 + parapetH * 0.5, d * 0.5, parapetMat);
    addPartBox(parent, w + 2, parapetH, t, 0, baseY + 2 + parapetH * 0.5, -d * 0.5, parapetMat);
    addPartBox(parent, t, parapetH, d, -w * 0.5, baseY + 2 + parapetH * 0.5, 0, parapetMat);
    addPartBox(parent, t, parapetH, d, w * 0.5, baseY + 2 + parapetH * 0.5, 0, parapetMat);
    // Accent cornice stripe
    addPartBox(
      parent,
      w + 2.8,
      1.5,
      d + 2.8,
      0,
      baseY + 0.4,
      0,
      proceduralMaterialLibrary.getSolidMaterial(accentColor, { roughness: 0.65 }),
      { castShadow: false }
    );
  }
}

export function addWindowGridOnFace(
  parent: THREE.Group,
  face: 'south' | 'north' | 'east' | 'west',
  faceWidth: number,
  floorY: number,
  floorHeight: number,
  offsetDist: number,
  count: number,
  litRatio = 0.25,
  seed = 1
): void {
  if (count <= 0 || faceWidth < 16) return;
  const frameMat = proceduralMaterialLibrary.getSolidMaterial(0xe2e8f0, { roughness: 0.65 });
  const dayGlass = proceduralMaterialLibrary.getWindowGlassMaterial(false);
  const litGlass = proceduralMaterialLibrary.getWindowGlassMaterial(true);

  const winW = Math.min(8.5, Math.max(4.2, (faceWidth / (count + 1)) * 0.52));
  const winH = Math.min(8.2, floorHeight * 0.48);
  const cy = floorY + floorHeight * 0.55;

  for (let i = 0; i < count; i++) {
    const t = (i + 1) / (count + 1) - 0.5;
    const span = t * (faceWidth - 8);
    const isLit = ((seed + i * 17) % 10) / 10 < litRatio;
    const glassMat = isLit ? litGlass : dayGlass;

    if (face === 'south' || face === 'north') {
      const z = face === 'south' ? offsetDist : -offsetDist;
      const dir = face === 'south' ? 1 : -1;
      addPartBox(parent, winW + 1.4, winH + 1.4, 1.0, span, cy, z + dir * 0.2, frameMat, {
        castShadow: false,
      });
      addPartBox(parent, winW, winH, 0.8, span, cy, z + dir * 0.55, glassMat, {
        castShadow: false,
      });
    } else {
      const x = face === 'east' ? offsetDist : -offsetDist;
      const dir = face === 'east' ? 1 : -1;
      addPartBox(parent, 1.0, winH + 1.4, winW + 1.4, x + dir * 0.2, cy, span, frameMat, {
        castShadow: false,
      });
      addPartBox(parent, 0.8, winH, winW, x + dir * 0.55, cy, span, glassMat, {
        castShadow: false,
      });
    }
  }
}

export function addEntranceDoor(
  parent: THREE.Group,
  x: number,
  z: number,
  doorW: number,
  doorH: number,
  accentColor: number,
  withCanopy = true,
  isGlass = false
): void {
  const doorMat = isGlass
    ? proceduralMaterialLibrary.getWindowGlassMaterial(true)
    : proceduralMaterialLibrary.getSurfaceMaterial('wood', 0x7c4a2d);
  const frameMat = proceduralMaterialLibrary.getSolidMaterial(0x1e293b, { roughness: 0.5 });

  addPartBox(parent, doorW + 2, doorH + 1.5, 1.4, x, doorH * 0.5, z + 0.3, frameMat, {
    castShadow: false,
  });
  addPartBox(parent, doorW, doorH, 1.0, x, doorH * 0.5, z + 0.7, doorMat, {
    castShadow: false,
  });

  if (withCanopy) {
    const canopyMat = proceduralMaterialLibrary.getSolidMaterial(accentColor, { roughness: 0.6 });
    addPartBox(parent, doorW + 8, 1.6, 6.5, x, doorH + 2.2, z + 3.4, canopyMat);
  }
}

export function addBalcony(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  w: number,
  depth: number,
  railColor = 0x334155
): void {
  const slabMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0xe2e8f0);
  const railMat = proceduralMaterialLibrary.getSolidMaterial(railColor, {
    metalness: 0.45,
    roughness: 0.4,
  });
  addPartBox(parent, w, 1.4, depth, x, y, z, slabMat);
  addPartBox(parent, w, 3.6, 0.9, x, y + 2.4, z + depth * 0.46, railMat, { castShadow: false });
  addPartBox(parent, 0.9, 3.6, depth, x - w * 0.46, y + 2.4, z, railMat, { castShadow: false });
  addPartBox(parent, 0.9, 3.6, depth, x + w * 0.46, y + 2.4, z, railMat, { castShadow: false });
}

export function addBrazilianWaterTank(parent: THREE.Group, x: number, y: number, z: number): void {
  // Classic Brazilian blue polyethylene water tank (caixa d'água) on concrete stand
  const plinthMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0xcbd5e1);
  const tankMat = proceduralMaterialLibrary.getSolidMaterial(0x0284c7, {
    roughness: 0.38,
    metalness: 0.08,
  });
  const lidMat = proceduralMaterialLibrary.getSolidMaterial(0x0369a1, { roughness: 0.4 });
  addPartBox(parent, 6.5, 3.5, 6.5, x, y + 1.75, z, plinthMat);
  addPartCylinder(parent, 3.4, 5.2, x, y + 6.1, z, tankMat);
  addPartCylinder(parent, 3.6, 1.1, x, y + 9.0, z, lidMat, false);
}

export function addAcCondenserUnits(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  count: number
): void {
  const metalMat = proceduralMaterialLibrary.getSolidMaterial(0xdbe4ee, {
    roughness: 0.5,
    metalness: 0.25,
  });
  const fanMat = proceduralMaterialLibrary.getSolidMaterial(0x1e293b, { roughness: 0.8 });
  for (let i = 0; i < count; i++) {
    const ux = x + i * 6.5;
    addPartBox(parent, 4.6, 3.2, 3.4, ux, y + 1.6, z, metalMat);
    addPartCylinder(parent, 1.1, 0.5, ux, y + 1.7, z + 1.75, fanMat, false);
  }
}

export function addSignBoard(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  bgColor: number,
  stripeColor: number
): void {
  const bgMat = proceduralMaterialLibrary.getSolidMaterial(bgColor, {
    roughness: 0.45,
    emissive: bgColor,
    emissiveIntensity: 0.14,
  });
  const stripeMat = proceduralMaterialLibrary.getSolidMaterial(stripeColor, {
    roughness: 0.4,
    emissive: stripeColor,
    emissiveIntensity: 0.2,
  });
  addPartBox(parent, w, h, 1.4, x, y, z, bgMat);
  addPartBox(parent, w - 2, h * 0.26, 1.6, x, y + h * 0.25, z + 0.1, stripeMat, {
    castShadow: false,
  });
}

export function addPerimeterWalls(
  parent: THREE.Group,
  lotW: number,
  lotD: number,
  wallColor: number,
  gateColor = 0x334155
): void {
  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial('wall', wallColor, {
    repeatX: 3,
    repeatY: 1,
  });
  const capMat = proceduralMaterialLibrary.getSolidMaterial(0x94a3b8, { roughness: 0.8 });
  const gateMat = proceduralMaterialLibrary.getSolidMaterial(gateColor, {
    metalness: 0.45,
    roughness: 0.4,
  });
  const wallH = 6.5;
  const thick = 2.0;

  // Back wall
  addPartBox(parent, lotW, wallH, thick, 0, wallH * 0.5, -lotD * 0.5, wallMat);
  // Left & Right walls
  addPartBox(parent, thick, wallH, lotD, -lotW * 0.5, wallH * 0.5, 0, wallMat);
  addPartBox(parent, thick, wallH, lotD, lotW * 0.5, wallH * 0.5, 0, wallMat);
  // Front wall with front gate opening (portão)
  const gateW = Math.min(18, lotW * 0.34);
  const segW = Math.max(4, (lotW - gateW) * 0.5);
  addPartBox(parent, segW, wallH, thick, -lotW * 0.5 + segW * 0.5, wallH * 0.5, lotD * 0.5, wallMat);
  addPartBox(parent, segW, wallH, thick, lotW * 0.5 - segW * 0.5, wallH * 0.5, lotD * 0.5, wallMat);
  // Metal gate (portão de grade)
  addPartBox(parent, gateW, wallH * 0.88, 1.0, 0, wallH * 0.44, lotD * 0.5, gateMat);
  addPartBox(parent, lotW, 1.0, thick + 0.8, 0, wallH + 0.3, -lotD * 0.5, capMat, {
    castShadow: false,
  });
}
