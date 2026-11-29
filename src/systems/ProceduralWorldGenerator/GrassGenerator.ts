import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

function prep(geo: THREE.BufferGeometry, tx: number, ty: number, tz: number, ry = 0, rx = 0): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (!g.getAttribute('uv')) {
    const count = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (rx !== 0) g.rotateX(rx);
  if (ry !== 0) g.rotateY(ry);
  g.translate(tx, ty, tz);
  return g;
}

/**
 * Generates merged BufferGeometry templates for grass tufts, bushes, flower beds,
 * and ornamental sidewalk planters for InstancedMesh + wind shader rendering.
 */
export class ProceduralGrassGenerator {
  private bushGeo: THREE.BufferGeometry | null = null;
  private grassTuftGeo: THREE.BufferGeometry | null = null;
  private flowerStemGeo: THREE.BufferGeometry | null = null;
  private flowerHeadGeo: THREE.BufferGeometry | null = null;
  private planterBaseGeo: THREE.BufferGeometry | null = null;
  private planterFoliageGeo: THREE.BufferGeometry | null = null;

  getBushGeometry(): THREE.BufferGeometry {
    if (this.bushGeo) return this.bushGeo;
    const parts = [
      prep(new THREE.IcosahedronGeometry(4.2, 1), 0, 3.2, 0),
      prep(new THREE.IcosahedronGeometry(3.1, 1), -2.8, 2.4, 1.5),
      prep(new THREE.IcosahedronGeometry(3.0, 1), 2.7, 2.5, -1.4),
    ];
    this.bushGeo = mergeGeometries(parts, false);
    this.bushGeo.computeVertexNormals();
    parts.forEach((p) => p.dispose());
    return this.bushGeo;
  }

  getGrassTuftGeometry(): THREE.BufferGeometry {
    if (this.grassTuftGeo) return this.grassTuftGeo;
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const tilt = 0.28 + (i % 2) * 0.14;
      parts.push(
        prep(
          new THREE.ConeGeometry(0.9, 5.2, 4),
          Math.cos(a) * 1.4,
          2.4,
          Math.sin(a) * 1.4,
          a,
          tilt
        )
      );
    }
    this.grassTuftGeo = mergeGeometries(parts, false);
    this.grassTuftGeo.computeVertexNormals();
    parts.forEach((p) => p.dispose());
    return this.grassTuftGeo;
  }

  getFlowerGeometries(): { stemGeo: THREE.BufferGeometry; headGeo: THREE.BufferGeometry } {
    if (this.flowerStemGeo && this.flowerHeadGeo) {
      return { stemGeo: this.flowerStemGeo, headGeo: this.flowerHeadGeo };
    }
    const stems: THREE.BufferGeometry[] = [];
    const heads: THREE.BufferGeometry[] = [];
    const offsets: Array<[number, number, number]> = [
      [-1.5, 3.0, -1.2],
      [1.4, 3.4, -0.8],
      [-0.4, 2.8, 1.5],
      [1.8, 2.6, 1.3],
    ];
    for (const [ox, h, oz] of offsets) {
      stems.push(prep(new THREE.CylinderGeometry(0.18, 0.24, h, 4), ox, h * 0.5, oz));
      heads.push(prep(new THREE.DodecahedronGeometry(0.9, 0), ox, h + 0.4, oz));
    }
    this.flowerStemGeo = mergeGeometries(stems, false);
    this.flowerHeadGeo = mergeGeometries(heads, false);
    this.flowerStemGeo.computeVertexNormals();
    this.flowerHeadGeo.computeVertexNormals();
    stems.forEach((s) => s.dispose());
    heads.forEach((h) => h.dispose());
    return { stemGeo: this.flowerStemGeo, headGeo: this.flowerHeadGeo };
  }

  getOrnamentalPlanterGeometries(): { baseGeo: THREE.BufferGeometry; foliageGeo: THREE.BufferGeometry } {
    if (this.planterBaseGeo && this.planterFoliageGeo) {
      return { baseGeo: this.planterBaseGeo, foliageGeo: this.planterFoliageGeo };
    }
    const baseParts = [
      prep(new THREE.BoxGeometry(8.2, 3.2, 8.2), 0, 1.6, 0),
      prep(new THREE.BoxGeometry(9.0, 0.9, 9.0), 0, 3.4, 0),
    ];
    const foliageParts = [
      prep(new THREE.IcosahedronGeometry(3.4, 1), 0, 6.2, 0),
      prep(new THREE.IcosahedronGeometry(2.4, 1), -2.1, 5.2, 1.4),
      prep(new THREE.IcosahedronGeometry(2.3, 1), 2.1, 5.2, -1.2),
    ];
    this.planterBaseGeo = mergeGeometries(baseParts, false);
    this.planterFoliageGeo = mergeGeometries(foliageParts, false);
    this.planterBaseGeo.computeVertexNormals();
    this.planterFoliageGeo.computeVertexNormals();
    baseParts.forEach((b) => b.dispose());
    foliageParts.forEach((f) => f.dispose());
    return { baseGeo: this.planterBaseGeo, foliageGeo: this.planterFoliageGeo };
  }

  disposeAll(): void {
    this.bushGeo?.dispose();
    this.grassTuftGeo?.dispose();
    this.flowerStemGeo?.dispose();
    this.flowerHeadGeo?.dispose();
    this.planterBaseGeo?.dispose();
    this.planterFoliageGeo?.dispose();
    this.bushGeo = null;
    this.grassTuftGeo = null;
    this.flowerStemGeo = null;
    this.flowerHeadGeo = null;
    this.planterBaseGeo = null;
    this.planterFoliageGeo = null;
  }
}

export const proceduralGrassGenerator = new ProceduralGrassGenerator();
