import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { addPartBox } from './BuildingParts';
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
  if (!g.getAttribute('uv2')) {
    g.setAttribute('uv2', (g.getAttribute('uv') as THREE.BufferAttribute).clone());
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
 * Generates procedural urban street furniture & infrastructure scaled to 1m ≈ 11u:
 * streetlights (~64u / ~6m tall), hydrants (~9.5u), trash bins (~11u), benches (~20u),
 * walls (~18.5u), fences (~16.5u), gates (~20u), bus shelters (~24u tall), power boxes, manholes.
 */
export class ProceduralRoadObjectGenerator {
  private templates = new Map<string, DualPartTemplate>();

  getStreetlightTemplate(): DualPartTemplate {
    const key = 'streetlight';
    const ex = this.templates.get(key);
    if (ex) return ex;
    const poleParts = [
      prepGeo(new THREE.CylinderGeometry(1.15, 1.6, 4.5, 8), 0, 2.25, 0),
      prepGeo(new THREE.CylinderGeometry(0.68, 1.05, 58.0, 8), 0, 32.0, 0),
      prepGeo(new THREE.CylinderGeometry(0.45, 0.62, 16.0, 6), 7.2, 62.0, 0, 0, 0, -Math.PI / 2 + 0.18),
    ];
    const lampParts = [
      prepGeo(new THREE.BoxGeometry(5.6, 1.4, 2.8), 14.2, 63.4, 0),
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
      prepGeo(new THREE.CylinderGeometry(2.1, 2.4, 7.2, 8), 0, 3.6, 0),
      prepGeo(new THREE.CylinderGeometry(2.6, 2.1, 1.6, 8), 0, 7.8, 0),
      prepGeo(new THREE.CylinderGeometry(0.9, 0.9, 5.4, 6), 0, 5.0, 0, 0, 0, Math.PI / 2),
    ];
    const capParts = [
      prepGeo(new THREE.CylinderGeometry(0.95, 1.4, 1.6, 6), 0, 9.2, 0),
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
      prepGeo(new THREE.CylinderGeometry(2.3, 1.9, 8.2, 8), 0, 5.2, 0),
      prepGeo(new THREE.CylinderGeometry(0.45, 0.5, 6.0, 6), 2.7, 3.0, 0),
    ];
    const lidParts = [
      prepGeo(new THREE.CylinderGeometry(2.5, 2.5, 1.3, 8), 0, 9.8, 0),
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
      prepGeo(new THREE.BoxGeometry(19.0, 1.2, 6.2), 0, 4.8, 0),
      prepGeo(new THREE.BoxGeometry(19.0, 4.8, 1.1), 0, 8.2, -2.5, -0.15, 0, 0),
    ];
    const legParts = [
      prepGeo(new THREE.BoxGeometry(1.4, 4.8, 5.8), -7.6, 2.4, 0),
      prepGeo(new THREE.BoxGeometry(1.4, 4.8, 5.8), 7.6, 2.4, 0),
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
      prepGeo(new THREE.BoxGeometry(9.2, 1.4, 7.2), 0, 0.7, 0),
      prepGeo(new THREE.BoxGeometry(8.0, 12.5, 6.0), 0, 7.6, 0),
    ];
    const accentParts = [
      prepGeo(new THREE.BoxGeometry(2.4, 2.4, 0.5), 0, 9.6, 3.2),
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
      prepGeo(new THREE.CylinderGeometry(4.4, 4.6, 0.45, 12), 0, 0.22, 0),
    ];
    const capParts = [
      prepGeo(new THREE.CylinderGeometry(3.6, 3.6, 0.55, 12), 0, 0.28, 0),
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
      prepGeo(new THREE.BoxGeometry(34, 1.2, 13.5), 0, 0.6, 0), // concrete pad
      prepGeo(new THREE.BoxGeometry(1.6, 27.5, 1.6), -14.5, 13.75, -4.5),
      prepGeo(new THREE.BoxGeometry(1.6, 27.5, 1.6), 14.5, 13.75, -4.5),
      prepGeo(new THREE.BoxGeometry(31.0, 19.5, 0.8), 0, 12.0, -5.0), // back wind panel
      prepGeo(new THREE.BoxGeometry(22.0, 1.2, 4.8), 0, 5.2, -2.2), // bench seat
    ];
    const roofParts = [
      prepGeo(new THREE.BoxGeometry(35.5, 1.8, 15.5), 0, 28.4, 0.8, 0.08, 0, 0),
      prepGeo(new THREE.BoxGeometry(2.2, 7.5, 2.2), 15.5, 32.6, 2.5), // route sign cube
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
    const len = obj.length ?? 36;
    const s = obj.scale || 1;

    if (obj.kind === 'wall') {
      const mat = proceduralMaterialLibrary.getSurfaceMaterial(
        'wall',
        obj.colorOverride ?? 0xe2e8f0,
        { repeatX: Math.max(1, Math.round(len / 18)), repeatY: 1 }
      );
      const capMat = proceduralMaterialLibrary.getSolidMaterial(0x94a3b8);
      addPartBox(group, len, 21.5, 2.6, 0, 10.75, 0, mat);
      addPartBox(group, len + 0.8, 1.4, 3.4, 0, 22.2, 0, capMat, { castShadow: false });
    } else if (obj.kind === 'fence') {
      const postMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(0x334155);
      const railMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(obj.colorOverride ?? 0x64748b);
      const posts = Math.max(2, Math.floor(len / 10) + 1);
      for (let i = 0; i < posts; i++) {
        const px = ((i / (posts - 1)) - 0.5) * len;
        addPartBox(group, 1.2, 18.0, 1.2, px, 9.0, 0, postMat);
      }
      addPartBox(group, len, 1.0, 0.8, 0, 5.0, 0, railMat, { castShadow: false });
      addPartBox(group, len, 1.0, 0.8, 0, 16.0, 0, railMat, { castShadow: false });
    } else if (obj.kind === 'gate') {
      const pillarMat = proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0xcbd5e1);
      const barMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(obj.colorOverride ?? 0x1e293b);
      addPartBox(group, 3.6, 23.5, 3.6, -len * 0.5, 11.75, 0, pillarMat);
      addPartBox(group, 3.6, 23.5, 3.6, len * 0.5, 11.75, 0, pillarMat);
      addPartBox(group, len - 3.6, 20.0, 1.2, 0, 10.2, 0, barMat);
    } else {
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
        obj.kind === 'streetlight'
          ? proceduralMaterialLibrary.getStreetLampBulbMaterial()
          : proceduralMaterialLibrary.getSolidMaterial(accentColor)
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
