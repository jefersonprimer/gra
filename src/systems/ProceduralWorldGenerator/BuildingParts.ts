import * as THREE from 'three';
import { proceduralMaterialLibrary } from './MaterialLibrary';
import type { LodTier, ProceduralMaterialKind, RoofStyle } from './ProceduralWorldTypes';

function ensureUv2(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const uv = geo.getAttribute('uv');
  if (uv && !geo.getAttribute('uv2')) {
    geo.setAttribute('uv2', uv.clone());
  }
  return geo;
}

/**
 * Shared unit BufferGeometry cache for multi-part procedural buildings.
 * Every primitive carries uv2 so Three.js aoMap binds cleanly across all meshes.
 */
class SharedArchGeometries {
  readonly unitBox = ensureUv2(new THREE.BoxGeometry(1, 1, 1));
  readonly unitCyl = ensureUv2(new THREE.CylinderGeometry(0.5, 0.5, 1, 14));
  readonly unitCone4 = ensureUv2(new THREE.ConeGeometry(0.7071, 1, 4));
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
    this.unitGable = ensureUv2(geo);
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
  m.scale.set(Math.max(0.35, w), Math.max(0.35, h), Math.max(0.35, d));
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
  m.scale.set(Math.max(0.25, radius * 2), Math.max(0.35, h), Math.max(0.25, radius * 2));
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
  accentColor: number,
  opts?: { hasGutter?: boolean; lod?: LodTier }
): void {
  const lod = opts?.lod ?? 'near';
  const showDetail = lod === 'near';
  const hasGutter = (opts?.hasGutter ?? true) && showDetail;

  const roofMat = proceduralMaterialLibrary.getSurfaceMaterial(roofMaterialKind, roofColor, {
    repeatX: Math.max(2, Math.round(w / 18)),
    repeatY: Math.max(2, Math.round(d / 18)),
  });
  const trimMat = proceduralMaterialLibrary.getSolidMaterial(0xf1f5f9, { roughness: 0.72 });
  const gutterMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(0x475569);

  if (style === 'gable') {
    const overhang = 6.8;
    const rw = w + overhang;
    const rd = d + overhang;
    const m = new THREE.Mesh(sharedArchGeos.unitGable, roofMat);
    const ridgeAlongX = w >= d;
    if (ridgeAlongX) {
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
    const ridgeLen = (ridgeAlongX ? rw : rd) + 1.2;
    addPartBox(
      parent,
      ridgeAlongX ? ridgeLen : 3.2,
      2.4,
      ridgeAlongX ? 3.2 : ridgeLen,
      0,
      baseY + roofHeight - 0.2,
      0,
      proceduralMaterialLibrary.getSolidMaterial(roofColor, { roughness: 0.7 }),
      { castShadow: false }
    );
    // Fascia & soffit trim (beiral / testeira)
    addPartBox(parent, rw + 1.2, 2.0, rd + 1.2, 0, baseY + 0.5, 0, trimMat, { castShadow: false });

    // Rain gutters (calhas) & vertical corner downspouts (tubos de queda)
    if (hasGutter) {
      if (ridgeAlongX) {
        for (const sz of [-1, 1]) {
          const gz = sz * (rd * 0.5 + 0.8);
          addPartBox(parent, rw + 0.8, 1.3, 1.4, 0, baseY - 0.1, gz, gutterMat, { castShadow: false });
          // Corner downspout along +X wall edge
          addPartCylinder(parent, 0.52, baseY - 1.0, w * 0.5 + 0.5, (baseY - 1.0) * 0.5 + 0.5, sz * (d * 0.5 + 0.3), gutterMat, false);
        }
      } else {
        for (const sx of [-1, 1]) {
          const gx = sx * (rw * 0.5 + 0.8);
          addPartBox(parent, 1.4, 1.3, rd + 0.8, gx, baseY - 0.1, 0, gutterMat, { castShadow: false });
          addPartCylinder(parent, 0.52, baseY - 1.0, sx * (w * 0.5 + 0.3), (baseY - 1.0) * 0.5 + 0.5, d * 0.5 + 0.5, gutterMat, false);
        }
      }
    }
  } else if (style === 'hip') {
    const overhang = 7.0;
    const rw = w + overhang;
    const rd = d + overhang;
    const m = new THREE.Mesh(sharedArchGeos.unitCone4, roofMat);
    m.rotation.y = Math.PI / 4;
    m.scale.set(rw, roofHeight, rd);
    m.position.set(0, baseY + roofHeight * 0.5, 0);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    addPartBox(parent, rw + 1.2, 2.1, rd + 1.2, 0, baseY + 0.7, 0, trimMat, { castShadow: false });
    // Apex finial cap
    addPartBox(
      parent,
      3.4,
      2.2,
      3.4,
      0,
      baseY + roofHeight - 0.3,
      0,
      proceduralMaterialLibrary.getSolidMaterial(roofColor, { roughness: 0.7 }),
      { castShadow: false }
    );

    if (hasGutter) {
      addPartBox(parent, rw + 1.8, 1.2, 1.3, 0, baseY - 0.1, rd * 0.5 + 0.7, gutterMat, { castShadow: false });
      addPartBox(parent, rw + 1.8, 1.2, 1.3, 0, baseY - 0.1, -rd * 0.5 - 0.7, gutterMat, { castShadow: false });
      addPartCylinder(parent, 0.52, baseY - 1.0, w * 0.5 + 0.4, (baseY - 1.0) * 0.5 + 0.5, d * 0.5 + 0.4, gutterMat, false);
      addPartCylinder(parent, 0.52, baseY - 1.0, -w * 0.5 - 0.4, (baseY - 1.0) * 0.5 + 0.5, -d * 0.5 - 0.4, gutterMat, false);
    }
  } else if (style === 'shed') {
    // Tilted single-slope Brazilian fibrocimento / zinco roof with rafters & eave gutter
    const slabMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', roofColor, {
      repeatX: Math.max(2, Math.round(w / 20)),
      repeatY: Math.max(2, Math.round(d / 20)),
    });
    addPartBox(parent, w + 5.5, 2.6, d + 5.5, 0, baseY + roofHeight * 0.36, 0, slabMat, {
      rotX: -0.14,
    });
    if (showDetail) {
      addPartBox(parent, w + 6.0, 1.4, 2.2, 0, baseY + 0.2, d * 0.5 + 2.2, trimMat, { castShadow: false });
      if (hasGutter) {
        addPartBox(parent, w + 6.2, 1.2, 1.3, 0, baseY - 0.6, d * 0.5 + 3.0, gutterMat, { castShadow: false });
        addPartCylinder(parent, 0.5, baseY - 1.2, w * 0.5 + 0.4, (baseY - 1.2) * 0.5 + 0.4, d * 0.5 + 0.4, gutterMat, false);
      }
    }
  } else if (style === 'sawtooth') {
    const bays = Math.max(2, Math.min(4, Math.floor(w / 28)));
    const bayW = w / bays;
    const glassMat = proceduralMaterialLibrary.getWindowGlassMaterial(false);
    for (let i = 0; i < bays; i++) {
      const bx = -w * 0.5 + bayW * (i + 0.5);
      const m = new THREE.Mesh(sharedArchGeos.unitGable, roofMat);
      m.scale.set(d + 2.5, roofHeight * 0.72, bayW);
      m.rotation.y = Math.PI / 2;
      m.position.set(bx, baseY, 0);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
      if (showDetail) {
        addPartBox(parent, 0.9, 2.2, d * 0.85, bx + bayW * 0.16, baseY + roofHeight * 0.38, 0, glassMat, {
          castShadow: false,
        });
      }
    }
  } else {
    // flat_slab (laje com platibanda + pingadeira + cornice)
    const parapetH = Math.max(4.5, Math.min(9.5, roofHeight * 0.55));
    const slabMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0x64748b, {
      repeatX: Math.max(2, Math.round(w / 28)),
      repeatY: Math.max(2, Math.round(d / 28)),
    });
    const parapetMat = proceduralMaterialLibrary.getSurfaceMaterial('wall', roofColor, {
      repeatX: Math.max(2, Math.round(w / 24)),
      repeatY: 1,
    });
    const copingMat = proceduralMaterialLibrary.getSolidMaterial(0xcbd5e1, { roughness: 0.6 });

    addPartBox(parent, w + 2.4, 2.8, d + 2.4, 0, baseY + 1.4, 0, slabMat);
    const t = 2.8;
    const innerParapetD = Math.max(2, d - t);
    addPartBox(parent, w + 2.4, parapetH, t, 0, baseY + 2.4 + parapetH * 0.5, d * 0.5, parapetMat);
    addPartBox(parent, w + 2.4, parapetH, t, 0, baseY + 2.4 + parapetH * 0.5, -d * 0.5, parapetMat);
    addPartBox(parent, t, parapetH, innerParapetD, -w * 0.5, baseY + 2.4 + parapetH * 0.5, 0, parapetMat);
    addPartBox(parent, t, parapetH, innerParapetD, w * 0.5, baseY + 2.4 + parapetH * 0.5, 0, parapetMat);

    if (showDetail) {
      // Stone/concrete parapet coping cap (rufo / pingadeira)
      const capY = baseY + 2.5 + parapetH;
      const innerCapD = Math.max(2, d - (t + 1.0));
      addPartBox(parent, w + 3.4, 1.0, t + 1.0, 0, capY, d * 0.5, copingMat, { castShadow: false });
      addPartBox(parent, w + 3.4, 1.0, t + 1.0, 0, capY, -d * 0.5, copingMat, { castShadow: false });
      addPartBox(parent, t + 1.0, 1.0, innerCapD, -w * 0.5, capY, 0, copingMat, { castShadow: false });
      addPartBox(parent, t + 1.0, 1.0, innerCapD, w * 0.5, capY, 0, copingMat, { castShadow: false });
    }

    // Accent cornice stripe
    addPartBox(
      parent,
      w + 3.2,
      1.8,
      d + 3.2,
      0,
      baseY + 0.5,
      0,
      proceduralMaterialLibrary.getSolidMaterial(accentColor, { roughness: 0.6 }),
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
  seed = 1,
  opts?: {
    hasShutter?: boolean;
    hasGrille?: boolean;
    lod?: LodTier;
    shutterColor?: number;
    frameColor?: number;
    excludeSpan?: { center: number; width: number };
  }
): void {
  if (count <= 0 || faceWidth < 18) return;
  const lod = opts?.lod ?? 'near';
  const showTrim = lod === 'near';

  const frameMat = proceduralMaterialLibrary.getSolidMaterial(opts?.frameColor ?? 0xe2e8f0, { roughness: 0.6 });
  const sillMat = proceduralMaterialLibrary.getSolidMaterial(0xcbd5e1, { roughness: 0.72 });
  const shutterMat = proceduralMaterialLibrary.getSurfaceMaterial('wood', opts?.shutterColor ?? 0x5c3a21);
  const grilleMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(0x1e293b);
  const dayGlass = proceduralMaterialLibrary.getWindowGlassMaterial(false);
  const litGlass = proceduralMaterialLibrary.getWindowGlassMaterial(true);

  const winW = Math.min(14.0, Math.max(7.4, (faceWidth / (count + 1)) * 0.52));
  const winH = Math.min(16.5, floorHeight * 0.48);
  const cy = floorY + floorHeight * 0.56;

  const blindMat = proceduralMaterialLibrary.getSolidMaterial(0xdbe2ea, { roughness: 0.72 });
  const excl = opts?.excludeSpan;

  for (let i = 0; i < count; i++) {
    const t = (i + 1) / (count + 1) - 0.5;
    const span = t * (faceWidth - 11);
    if (excl && Math.abs(span - excl.center) < (excl.width + winW) * 0.5 + 1.5) {
      continue;
    }
    const isLit = ((seed + i * 17) % 10) / 10 < litRatio;
    const glassMat = isLit ? litGlass : dayGlass;
    const hasBlind = showTrim && !isLit && (seed + i * 7) % 3 === 0;

    if (face === 'south' || face === 'north') {
      const z = face === 'south' ? offsetDist : -offsetDist;
      const dir = face === 'south' ? 1 : -1;
      // Moldura (outer backing casing seated on wall)
      addPartBox(parent, winW + 2.4, winH + 2.4, 0.7, span, cy, z + dir * 0.25, frameMat, {
        castShadow: false,
      });
      // Glass pane stepped cleanly proud of outer casing
      addPartBox(parent, winW - 0.6, winH - 0.6, 0.45, span, cy, z + dir * 0.78, glassMat, {
        castShadow: false,
      });

      if (showTrim) {
        if (hasBlind) {
          addPartBox(parent, winW - 1.2, winH * 0.34, 0.25, span, cy + winH * 0.25, z + dir * 1.0, blindMat, {
            castShadow: false,
          });
        }
        // Protruding sill (peitoril) + top lintel (verga)
        addPartBox(parent, winW + 3.2, 1.3, 2.2, span, cy - winH * 0.5 - 1.0, z + dir * 0.95, sillMat, {
          castShadow: false,
        });
        addPartBox(parent, winW + 2.8, 1.1, 1.4, span, cy + winH * 0.5 + 0.95, z + dir * 0.6, frameMat, {
          castShadow: false,
        });
        // Central vertical mullion & horizontal transom bar proud of glass & blind
        addPartBox(parent, 0.7, winH, 0.4, span, cy, z + dir * 1.35, frameMat, { castShadow: false });
        if (winH > 12) {
          addPartBox(parent, winW - 0.4, 0.55, 0.4, span, cy + winH * 0.12, z + dir * 1.35, frameMat, {
            castShadow: false,
          });
        }

        // Security iron grille bars (grades brasileiras)
        if (opts?.hasGrille) {
          addPartBox(parent, 0.4, winH - 0.8, 0.4, span - winW * 0.25, cy, z + dir * 1.52, grilleMat, {
            castShadow: false,
          });
          addPartBox(parent, 0.4, winH - 0.8, 0.4, span + winW * 0.25, cy, z + dir * 1.52, grilleMat, {
            castShadow: false,
          });
          addPartBox(parent, winW - 0.6, 0.4, 0.4, span, cy, z + dir * 1.58, grilleMat, {
            castShadow: false,
          });
        }
        // Wooden shutters (venezianas) flanking window
        if (opts?.hasShutter && faceWidth / (count + 1) > winW + 4.5) {
          const shW = Math.min(3.4, winW * 0.36);
          addPartBox(parent, shW, winH + 0.4, 0.8, span - winW * 0.5 - 1.2 - shW * 0.5, cy, z + dir * 0.45, shutterMat, {
            castShadow: false,
          });
          addPartBox(parent, shW, winH + 0.4, 0.8, span + winW * 0.5 + 1.2 + shW * 0.5, cy, z + dir * 0.45, shutterMat, {
            castShadow: false,
          });
        }
      }
    } else {
      const x = face === 'east' ? offsetDist : -offsetDist;
      const dir = face === 'east' ? 1 : -1;
      addPartBox(parent, 0.7, winH + 2.4, winW + 2.4, x + dir * 0.25, cy, span, frameMat, {
        castShadow: false,
      });
      addPartBox(parent, 0.45, winH - 0.6, winW - 0.6, x + dir * 0.78, cy, span, glassMat, {
        castShadow: false,
      });
      if (showTrim) {
        addPartBox(parent, 2.2, 1.3, winW + 3.2, x + dir * 0.95, cy - winH * 0.5 - 1.0, span, sillMat, {
          castShadow: false,
        });
        addPartBox(parent, 0.55, winH, 0.7, x + dir * 1.18, cy, span, frameMat, { castShadow: false });
      }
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
  isGlass = false,
  opts?: { lod?: LodTier; baseY?: number }
): void {
  const lod = opts?.lod ?? 'near';
  const baseY = opts?.baseY ?? 0;
  const doorMat = isGlass
    ? proceduralMaterialLibrary.getWindowGlassMaterial(true)
    : proceduralMaterialLibrary.getSurfaceMaterial('wood', 0x6b3e26);
  const frameMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(0x1e293b);
  const stepMat = proceduralMaterialLibrary.getSurfaceMaterial('stone', 0x94a3b8);
  const brassMat = proceduralMaterialLibrary.getSolidMaterial(0xeab308, { metalness: 0.85, roughness: 0.25 });

  // Threshold concrete/stone step
  addPartBox(parent, doorW + 4.5, 1.4, 4.0, x, baseY + 0.7, z + 1.8, stepMat, { castShadow: false });

  // Door jambs & lintel frame (behind leaf)
  addPartBox(parent, doorW + 2.6, doorH + 1.8, 1.2, x, baseY + doorH * 0.5 + 0.7, z + 0.65, frameMat, {
    castShadow: false,
  });
  // Door leaf cleanly stepped forward
  addPartBox(parent, doorW, doorH, 0.8, x, baseY + doorH * 0.5 + 0.7, z + 1.35, doorMat, {
    castShadow: false,
  });

  if (lod === 'near') {
    // Handle & vertical seam / transom detail
    addPartBox(parent, 0.6, 2.4, 0.5, x + doorW * 0.34, baseY + doorH * 0.45 + 0.7, z + 1.95, brassMat, {
      castShadow: false,
    });
    if (isGlass && doorW > 11) {
      addPartBox(parent, 0.7, doorH - 0.5, 0.5, x, baseY + doorH * 0.5 + 0.7, z + 1.7, frameMat, {
        castShadow: false,
      });
    }
  }

  if (withCanopy) {
    const canopyMat = proceduralMaterialLibrary.getSolidMaterial(accentColor, { roughness: 0.52 });
    const canopyY = baseY + doorH + 2.8;
    addPartBox(parent, doorW + 10, 1.8, 8.5, x, canopyY, z + 4.4, canopyMat);
    if (lod === 'near') {
      // Diagonal canopy tie-rods
      addPartBox(parent, 0.55, 0.55, 6.5, x - doorW * 0.42, canopyY + 2.2, z + 3.0, frameMat, {
        rotX: 0.62,
        castShadow: false,
      });
      addPartBox(parent, 0.55, 0.55, 6.5, x + doorW * 0.42, canopyY + 2.2, z + 3.0, frameMat, {
        rotX: 0.62,
        castShadow: false,
      });
    }
  }
}

export function addBalcony(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  w: number,
  depth: number,
  railColor = 0x334155,
  lod: LodTier = 'near'
): void {
  const slabMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0xe2e8f0);
  const railMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(railColor);
  const glassRail = proceduralMaterialLibrary.getWindowGlassMaterial(false);

  // Balcony structural slab
  addPartBox(parent, w, 2.0, depth, x, y, z, slabMat);
  // Top handrail bar (guarda-corpo ~12.5u)
  const railH = 12.5;
  addPartBox(parent, w, 1.0, 1.0, x, y + railH, z + depth * 0.42, railMat, { castShadow: false });
  addPartBox(parent, 1.0, 1.0, depth, x - w * 0.46, y + railH, z, railMat, { castShadow: false });
  addPartBox(parent, 1.0, 1.0, depth, x + w * 0.46, y + railH, z, railMat, { castShadow: false });

  if (lod === 'near') {
    // Glass parapet infill + vertical metal posts
    addPartBox(parent, w - 1.6, railH - 2.2, 0.45, x, y + railH * 0.5, z + depth * 0.42, glassRail, {
      castShadow: false,
    });
    const postCount = Math.max(3, Math.floor(w / 9));
    for (let i = 0; i < postCount; i++) {
      const px = x + ((i / (postCount - 1)) - 0.5) * (w - 1.4);
      addPartBox(parent, 0.75, railH - 0.4, 0.75, px, y + railH * 0.5, z + depth * 0.42, railMat, {
        castShadow: false,
      });
    }
  } else {
    addPartBox(parent, w, railH * 0.55, 0.8, x, y + railH * 0.45, z + depth * 0.42, railMat, {
      castShadow: false,
    });
  }
}

export function addBrazilianWaterTank(parent: THREE.Group, x: number, y: number, z: number): void {
  // Classic Brazilian blue polyethylene water tank (caixa d'água) on concrete stand
  const plinthMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0xcbd5e1);
  const tankMat = proceduralMaterialLibrary.getSolidMaterial(0x0284c7, {
    roughness: 0.35,
    metalness: 0.08,
  });
  const lidMat = proceduralMaterialLibrary.getSolidMaterial(0x0369a1, { roughness: 0.4 });
  addPartBox(parent, 11.5, 5.5, 11.5, x, y + 2.75, z, plinthMat);
  addPartCylinder(parent, 5.8, 9.2, x, y + 10.1, z, tankMat);
  addPartCylinder(parent, 6.2, 1.6, x, y + 15.2, z, lidMat, false);
}

export function addAcCondenserUnits(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  count: number
): void {
  const metalMat = proceduralMaterialLibrary.getSolidMaterial(0xe2e8f0, {
    roughness: 0.42,
    metalness: 0.25,
  });
  const fanMat = proceduralMaterialLibrary.getSolidMaterial(0x0f172a, { roughness: 0.75 });
  const bracketMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(0x475569);

  for (let i = 0; i < count; i++) {
    const ux = x + i * 10.5;
    addPartBox(parent, 7.6, 5.2, 4.4, ux, y + 2.6, z, metalMat);
    addPartCylinder(parent, 1.8, 0.6, ux - 1.0, y + 2.6, z + 2.25, fanMat, false);
    addPartBox(parent, 0.6, 4.2, 3.6, ux - 2.4, y - 0.6, z - 0.6, bracketMat, { castShadow: false });
    addPartBox(parent, 0.6, 4.2, 3.6, ux + 2.4, y - 0.6, z - 0.6, bracketMat, { castShadow: false });
  }
}

export function addRooftopAntenna(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  height = 24,
  withBeacon = false
): void {
  const metalMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(0x94a3b8);
  addPartCylinder(parent, 0.55, height, x, y + height * 0.5, z, metalMat, false);
  addPartBox(parent, 7.5, 0.5, 0.5, x, y + height * 0.75, z, metalMat, { castShadow: false });
  addPartBox(parent, 5.2, 0.45, 0.45, x, y + height * 0.88, z, metalMat, { castShadow: false });
  if (withBeacon) {
    const beaconMat = proceduralMaterialLibrary.getSignEmissiveMaterial(0xef4444, 0xff2d20, 0.3, 2.0);
    addPartCylinder(parent, 0.85, 1.4, x, y + height + 0.7, z, beaconMat, false);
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
  stripeColor: number,
  label?: string
): void {
  const trimMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(0x1e293b);
  // Backing trim cabinet: z - 1.2 .. z + 0.2
  addPartBox(parent, w + 1.8, h + 1.8, 1.4, x, y, z - 0.5, trimMat, { castShadow: false });

  // Illuminated sign face: z - 0.05 .. z + 0.95 (0.75u proud of trim front so zero Z-fighting!)
  if (label && label.trim().length > 0) {
    const textMat = proceduralMaterialLibrary.getSignTextMaterial(label, bgColor, stripeColor);
    addPartBox(parent, w, h, 1.0, x, y, z + 0.45, textMat);
    return;
  }

  const bgMat = proceduralMaterialLibrary.getSignEmissiveMaterial(bgColor, bgColor, 0.05, 0.78);
  const stripeMat = proceduralMaterialLibrary.getSignEmissiveMaterial(
    stripeColor,
    stripeColor,
    0.1,
    1.35
  );
  addPartBox(parent, w, h, 1.0, x, y, z + 0.45, bgMat);
  addPartBox(parent, w - 3.0, h * 0.28, 0.45, x, y + h * 0.24, z + 0.98, stripeMat, {
    castShadow: false,
  });
}

export function addPerimeterWalls(
  parent: THREE.Group,
  lotW: number,
  lotD: number,
  wallColor: number,
  gateColor = 0x334155,
  lod: LodTier = 'near'
): void {
  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial('wall', wallColor, {
    repeatX: 4,
    repeatY: 1,
  });
  const capMat = proceduralMaterialLibrary.getSolidMaterial(0xcbd5e1, { roughness: 0.72 });
  const gateMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(gateColor);
  const wallH = 19.5; // crisp ~1.6m neighborhood masonry wall
  const thick = 2.6;

  // Back wall
  addPartBox(parent, lotW, wallH, thick, 0, wallH * 0.5, -lotD * 0.5, wallMat);
  // Left & Right walls trimmed clear of front/back edges
  addPartBox(parent, thick, wallH, Math.max(4, lotD - thick), -lotW * 0.5, wallH * 0.5, 0, wallMat);
  addPartBox(parent, thick, wallH, Math.max(4, lotD - thick), lotW * 0.5, wallH * 0.5, 0, wallMat);

  // Front wall with front driveway gate (portão)
  const gateW = Math.min(30, lotW * 0.36);
  const segW = Math.max(4, (lotW - gateW) * 0.5);
  addPartBox(parent, segW, wallH, thick, -lotW * 0.5 + segW * 0.5, wallH * 0.5, lotD * 0.5, wallMat);
  addPartBox(parent, segW, wallH, thick, lotW * 0.5 - segW * 0.5, wallH * 0.5, lotD * 0.5, wallMat);

  // Slatted metal gate (portão de grade)
  addPartBox(parent, gateW, 1.3, 1.4, 0, wallH * 0.85, lotD * 0.5, gateMat, { castShadow: false });
  addPartBox(parent, gateW, 1.3, 1.4, 0, 2.2, lotD * 0.5, gateMat, { castShadow: false });
  if (lod === 'near') {
    const bars = Math.max(5, Math.floor(gateW / 3.0));
    for (let i = 0; i < bars; i++) {
      const gx = ((i / (bars - 1)) - 0.5) * (gateW - 1.6);
      addPartBox(parent, 0.75, wallH * 0.84, 0.75, gx, wallH * 0.44, lotD * 0.5, gateMat, {
        castShadow: false,
      });
    }
    // Gateposts with stone caps
    addPartBox(parent, 3.8, wallH + 2.8, 3.8, -gateW * 0.5, (wallH + 2.8) * 0.5, lotD * 0.5, wallMat);
    addPartBox(parent, 3.8, wallH + 2.8, 3.8, gateW * 0.5, (wallH + 2.8) * 0.5, lotD * 0.5, wallMat);
    addPartBox(parent, 4.6, 1.2, 4.6, -gateW * 0.5, wallH + 3.1, lotD * 0.5, capMat, { castShadow: false });
    addPartBox(parent, 4.6, 1.2, 4.6, gateW * 0.5, wallH + 3.1, lotD * 0.5, capMat, { castShadow: false });
    // Continuous coping cap along all 3 perimeter walls (rufo de muro)
    addPartBox(parent, lotW + 0.8, 1.2, thick + 1.0, 0, wallH + 0.6, -lotD * 0.5, capMat, {
      castShadow: false,
    });
    addPartBox(parent, thick + 1.0, 1.2, lotD + 0.8, -lotW * 0.5, wallH + 0.6, 0, capMat, {
      castShadow: false,
    });
    addPartBox(parent, thick + 1.0, 1.2, lotD + 0.8, lotW * 0.5, wallH + 0.6, 0, capMat, {
      castShadow: false,
    });
  } else {
    addPartBox(parent, gateW, wallH * 0.82, 1.0, 0, wallH * 0.42, lotD * 0.5, gateMat, {
      castShadow: false,
    });
  }
}
