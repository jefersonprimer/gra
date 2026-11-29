import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { addPartBox, addPartCylinder } from './BuildingParts';
import { proceduralMaterialLibrary } from './MaterialLibrary';
import type { ProceduralUrbanObjectPlacement } from './ProceduralWorldTypes';

function prepGeo(
  geo: THREE.BufferGeometry,
  tx = 0,
  ty = 0,
  tz = 0,
  rx = 0,
  ry = 0,
  rz = 0
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (!g.getAttribute('uv')) {
    const count = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (rx !== 0) g.rotateX(rx);
  if (ry !== 0) g.rotateY(ry);
  if (rz !== 0) g.rotateZ(rz);
  g.translate(tx, ty, tz);
  return g;
}

export interface DualPartTemplate {
  primaryGeo: THREE.BufferGeometry;
  accentGeo: THREE.BufferGeometry;
}

/**
 * Generates procedural urban street furniture & infrastructure:
 * streetlights, hydrants, trash bins, benches, walls, fences, gates,
 * bus shelters, power boxes, and storm drain manholes.
 */
export class ProceduralRoadObjectGenerator {
  private templates = new Map<string, DualPartTemplate>();

  getStreetlightTemplate(): DualPartTemplate {
    const key = 'streetlight';
    const ex = this.templates.get(key);
    if (ex) return ex;
    const poleParts = [
      prepGeo(new THREE.CylinderGeometry(0.65, 1.0, 2.2, 6), 0, 1.1, 0),
      prepGeo(new THREE.CylinderGeometry(0.45, 0.65, 22, 6), 0, 12.2, 0),
      prepGeo(new THREE.CylinderGeometry(0.32, 0.4, 7.5, 6), 3.4, 22.8, 0, 0, 0, -Math.PI / 2 + 0.18),
    ];
    const lampParts = [
      prepGeo(new THREE.BoxGeometry(3.2, 0.9, 1.8), 6.6, 23.2, 0),
    ];
    const tpl = {
      primaryGeo: mergeGeometries(poleParts, false),
      accentGeo: mergeGeometries(lampParts, false),
    };
    tpl.primaryGeo.computeVertexNormals();
    tpl.accentGeo.computeVertexNormals();
    poleParts.forEach((p) => p.dispose());
    lampParts.forEach((p) => p.dispose());
    this.templates.set(key, tpl);
    return tpl;
  }

  getHydrantTemplate(): DualPartTemplate {
    const key = 'hydrant';
    const ex = this.templates.get(key);
    if (ex) return ex;
    const bodyParts = [
      prepGeo(new THREE.CylinderGeometry(1.4, 1.6, 4.4, 8), 0, 2.2, 0),
      prepGeo(new THREE.CylinderGeometry(1.7, 1.4, 1.1, 8), 0, 4.8, 0),
      prepGeo(new THREE.CylinderGeometry(0.6, 0.6, 3.6, 6), 0, 3.0, 0, 0, 0, Math.PI / 2),
    ];
    const capParts = [
      prepGeo(new THREE.CylinderGeometry(0.6, 0.9, 1.0, 6), 0, 5.6, 0),
    ];
    const tpl = {
      primaryGeo: mergeGeometries(bodyParts, false),
      accentGeo: mergeGeometries(capParts, false),
    };
    tpl.primaryGeo.computeVertexNormals();
    tpl.accentGeo.computeVertexNormals();
    bodyParts.forEach((p) => p.dispose());
    capParts.forEach((p) => p.dispose());
    this.templates.set(key, tpl);
    return tpl;
  }

  getTrashBinTemplate(): DualPartTemplate {
    const key = 'trash_bin';
    const ex = this.templates.get(key);
    if (ex) return ex;
    const bodyParts = [
      prepGeo(new THREE.CylinderGeometry(1.4, 1.2, 4.2, 8), 0, 2.5, 0),
      prepGeo(new THREE.CylinderGeometry(0.28, 0.32, 3.0, 6), 1.6, 1.5, 0),
    ];
    const lidParts = [
      prepGeo(new THREE.CylinderGeometry(1.55, 1.55, 0.7, 8), 0, 4.9, 0),
    ];
    const tpl = {
      primaryGeo: mergeGeometries(bodyParts, false),
      accentGeo: mergeGeometries(lidParts, false),
    };
    tpl.primaryGeo.computeVertexNormals();
    tpl.accentGeo.computeVertexNormals();
    bodyParts.forEach((p) => p.dispose());
    lidParts.forEach((p) => p.dispose());
    this.templates.set(key, tpl);
    return tpl;
  }

  getBenchTemplate(): DualPartTemplate {
    const key = 'bench';
    const ex = this.templates.get(key);
    if (ex) return ex;
    const woodParts = [
      prepGeo(new THREE.BoxGeometry(10.5, 0.7, 3.4), 0, 2.5, 0),
      prepGeo(new THREE.BoxGeometry(10.5, 2.6, 0.7), 0, 4.2, -1.4, -0.15, 0, 0),
    ];
    const legParts = [
      prepGeo(new THREE.BoxGeometry(0.8, 2.6, 3.2), -4.2, 1.3, 0),
      prepGeo(new THREE.BoxGeometry(0.8, 2.6, 3.2), 4.2, 1.3, 0),
    ];
    const tpl = {
      primaryGeo: mergeGeometries(woodParts, false),
      accentGeo: mergeGeometries(legParts, false),
    };
    tpl.primaryGeo.computeVertexNormals();
    tpl.accentGeo.computeVertexNormals();
    woodParts.forEach((p) => p.dispose());
    legParts.forEach((p) => p.dispose());
    this.templates.set(key, tpl);
    return tpl;
  }

  getPowerBoxTemplate(): DualPartTemplate {
    const key = 'power_box';
    const ex = this.templates.get(key);
    if (ex) return ex;
    const boxParts = [
      prepGeo(new THREE.BoxGeometry(5.6, 0.8, 4.4), 0, 0.4, 0),
      prepGeo(new THREE.BoxGeometry(4.8, 6.4, 3.6), 0, 4.0, 0),
    ];
    const accentParts = [
      prepGeo(new THREE.BoxGeometry(1.4, 1.4, 0.3), 0, 5.0, 1.9),
    ];
    const tpl = {
      primaryGeo: mergeGeometries(boxParts, false),
      accentGeo: mergeGeometries(accentParts, false),
    };
    tpl.primaryGeo.computeVertexNormals();
    tpl.accentGeo.computeVertexNormals();
    boxParts.forEach((p) => p.dispose());
    accentParts.forEach((p) => p.dispose());
    this.templates.set(key, tpl);
    return tpl;
  }

  getManholeTemplate(): DualPartTemplate {
    const key = 'manhole';
    const ex = this.templates.get(key);
    if (ex) return ex;
    const rimParts = [
      prepGeo(new THREE.CylinderGeometry(3.4, 3.5, 0.45, 12), 0, 0.22, 0),
    ];
    const capParts = [
      prepGeo(new THREE.CylinderGeometry(2.8, 2.8, 0.55, 12), 0, 0.28, 0),
    ];
    const tpl = {
      primaryGeo: mergeGeometries(rimParts, false),
      accentGeo: mergeGeometries(capParts, false),
    };
    tpl.primaryGeo.computeVertexNormals();
    tpl.accentGeo.computeVertexNormals();
    rimParts.forEach((p) => p.dispose());
    capParts.forEach((p) => p.dispose());
    this.templates.set(key, tpl);
    return tpl;
  }

  getBusShelterTemplate(): DualPartTemplate {
    const key = 'bus_shelter';
    const ex = this.templates.get(key);
    if (ex) return ex;
    const frameParts = [
      prepGeo(new THREE.BoxGeometry(18, 0.7, 7.2), 0, 0.35, 0), // concrete pad
      prepGeo(new THREE.BoxGeometry(1.1, 11.2, 1.1), -7.8, 5.6, -2.5),
      prepGeo(new THREE.BoxGeometry(1.1, 11.2, 1.1), 7.8, 5.6, -2.5),
      prepGeo(new THREE.BoxGeometry(16.6, 7.6, 0.6), 0, 5.0, -2.8), // back wind panel
      prepGeo(new THREE.BoxGeometry(12.0, 0.8, 2.6), 0, 2.4, -1.2), // bench seat
    ];
    const roofParts = [
      prepGeo(new THREE.BoxGeometry(18.5, 1.1, 8.6), 0, 11.6, 0.5, 0.08, 0, 0),
      prepGeo(new THREE.BoxGeometry(1.2, 4.2, 1.2), 8.2, 13.8, 1.5), // route sign cube
    ];
    const tpl = {
      primaryGeo: mergeGeometries(frameParts, false),
      accentGeo: mergeGeometries(roofParts, false),
    };
    tpl.primaryGeo.computeVertexNormals();
    tpl.accentGeo.computeVertexNormals();
    frameParts.forEach((p) => p.dispose());
    roofParts.forEach((p) => p.dispose());
    this.templates.set(key, tpl);
    return tpl;
  }

  buildStandaloneObject(obj: ProceduralUrbanObjectPlacement): THREE.Group {
    const group = new THREE.Group();
    const len = obj.length ?? 28;
    const s = obj.scale || 1;

    if (obj.kind === 'wall') {
      const mat = proceduralMaterialLibrary.getSurfaceMaterial(
        'wall',
        obj.colorOverride ?? 0xe2e8f0,
        { repeatX: Math.max(1, Math.round(len / 18)), repeatY: 1 }
      );
      const capMat = proceduralMaterialLibrary.getSolidMaterial(0x94a3b8);
      addPartBox(group, len, 7.5, 2.2, 0, 3.75, 0, mat);
      addPartBox(group, len + 0.6, 1.0, 2.8, 0, 7.8, 0, capMat, { castShadow: false });
    } else if (obj.kind === 'fence') {
      const postMat = proceduralMaterialLibrary.getSolidMaterial(0x334155, { metalness: 0.45 });
      const railMat = proceduralMaterialLibrary.getSolidMaterial(obj.colorOverride ?? 0x64748b, {
        metalness: 0.5,
      });
      const posts = Math.max(2, Math.floor(len / 8) + 1);
      for (let i = 0; i < posts; i++) {
        const px = ((i / (posts - 1)) - 0.5) * len;
        addPartBox(group, 1.0, 6.8, 1.0, px, 3.4, 0, postMat);
      }
      addPartBox(group, len, 0.7, 0.6, 0, 2.0, 0, railMat, { castShadow: false });
      addPartBox(group, len, 0.7, 0.6, 0, 5.6, 0, railMat, { castShadow: false });
    } else if (obj.kind === 'gate') {
      const pillarMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0xcbd5e1);
      const barMat = proceduralMaterialLibrary.getSolidMaterial(obj.colorOverride ?? 0x1e293b, {
        metalness: 0.6,
      });
      addPartBox(group, 2.6, 8.8, 2.6, -len * 0.5, 4.4, 0, pillarMat);
      addPartBox(group, 2.6, 8.8, 2.6, len * 0.5, 4.4, 0, pillarMat);
      addPartBox(group, len - 2.6, 6.8, 0.9, 0, 3.6, 0, barMat);
    } else {
      // Fallback: wrap template
      const tpl =
        obj.kind === 'streetlight'
          ? this.getStreetlightTemplate()
          : obj.kind === 'hydrant'
            ? this.getHydrantTemplate()
            : obj.kind === 'trash_bin'
              ? this.getTrashBinTemplate()
              : obj.kind === 'bench'
                ? this.getBenchTemplate()
                : obj.kind === 'bus_shelter'
                  ? this.getBusShelterTemplate()
                  : obj.kind === 'power_box'
                    ? this.getPowerBoxTemplate()
                    : this.getManholeTemplate();
      const primaryColor =
        obj.kind === 'hydrant'
          ? 0xdc2626
          : obj.kind === 'bench'
            ? 0x92400e
            : obj.kind === 'streetlight'
              ? 0x475569
              : 0x64748b;
      const accentColor =
        obj.kind === 'streetlight'
          ? 0xfef08a
          : obj.kind === 'bus_shelter'
            ? 0x0284c7
            : 0x1e293b;
      const m1 = new THREE.Mesh(
        tpl.primaryGeo,
        proceduralMaterialLibrary.getSolidMaterial(obj.colorOverride ?? primaryColor, {
          metalness: obj.kind === 'streetlight' ? 0.55 : 0.15,
        })
      );
      const m2 = new THREE.Mesh(
        tpl.accentGeo,
        proceduralMaterialLibrary.getSolidMaterial(accentColor, {
          emissive: obj.kind === 'streetlight' ? 0xfacc15 : 0x000000,
          emissiveIntensity: obj.kind === 'streetlight' ? 0.85 : 0,
        })
      );
      m1.castShadow = obj.kind !== 'manhole';
      m1.receiveShadow = true;
      group.add(m1, m2);
    }

    group.scale.setScalar(s);
    group.rotation.y = -obj.rotation;
    group.position.set(obj.x, 0, obj.y);
    return group;
  }

  disposeAll(): void {
    this.templates.forEach((tpl) => {
      tpl.primaryGeo.dispose();
      tpl.accentGeo.dispose();
    });
    this.templates.clear();
  }
}

export const proceduralRoadObjectGenerator = new ProceduralRoadObjectGenerator();
