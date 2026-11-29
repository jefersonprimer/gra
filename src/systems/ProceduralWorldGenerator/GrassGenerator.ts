import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createSeededRng } from './TextureGenerator';

function ensureAttrs(geo: THREE.BufferGeometry, bottomShade = 0.58, topShade = 1.04): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.getAttribute('position');
  const count = pos.count;
  if (!g.getAttribute('uv')) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (!g.getAttribute('uv2')) {
    g.setAttribute('uv2', (g.getAttribute('uv') as THREE.BufferAttribute).clone());
  }
  if (!g.getAttribute('color')) {
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < count; i++) {
      const y = pos.getY(i);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const span = Math.max(0.01, maxY - minY);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const t = (pos.getY(i) - minY) / span;
      const s = bottomShade + (topShade - bottomShade) * t;
      colors[i * 3] = s * 0.98;
      colors[i * 3 + 1] = s;
      colors[i * 3 + 2] = s * 0.94;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  return g;
}

function makeOrganicShrubTuft(
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
  seed: number
): THREE.BufferGeometry {
  const rng = createSeededRng(seed);
  const base = new THREE.IcosahedronGeometry(1, 2);
  const g = base.index ? base.toNonIndexed() : base.clone();
  base.dispose();

  const pos = g.getAttribute('position');
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  const p1 = rng() * Math.PI * 2;
  const p2 = rng() * Math.PI * 2;

  for (let i = 0; i < count; i++) {
    const nx = pos.getX(i);
    const ny = pos.getY(i);
    const nz = pos.getZ(i);
    const n = Math.sin(nx * 4.5 + p1) * Math.cos(ny * 3.8 + p2) * Math.sin(nz * 4.2 + p1);
    const disp = 1 + n * 0.25;
    pos.setXYZ(
      i,
      cx + nx * rx * disp,
      Math.max(0.1, cy + ny * ry * disp),
      cz + nz * rz * disp
    );
    const hNorm = Math.max(0, Math.min(1, (ny + 1) * 0.5));
    const shade = 0.54 + hNorm * 0.5 + n * 0.06;
    colors[i * 3] = shade * 0.96;
    colors[i * 3 + 1] = shade * 1.02;
    colors[i * 3 + 2] = shade * 0.92;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return ensureAttrs(g);
}

function createCurvedGrassBlade(angle: number, ox: number, oz: number, height: number, width: number): THREE.BufferGeometry {
  const segs = 3;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const dx = Math.cos(angle);
  const dz = Math.sin(angle);
  const px = -dz;
  const pz = dx;

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const w = width * (1 - t * 0.92);
    const lean = t * t * height * 0.36;
    const y = Math.sin(t * Math.PI * 0.52) * height;
    const cx = ox + dx * lean;
    const cz = oz + dz * lean;
    const shade = 0.45 + t * 0.62;

    positions.push(cx - px * w, y, cz - pz * w);
    positions.push(cx + px * w, y, cz + pz * w);
    uvs.push(0, t, 1, t);
    colors.push(shade * 0.94, shade * 1.02, shade * 0.9, shade * 0.94, shade * 1.02, shade * 0.9);
  }

  for (let i = 0; i < segs; i++) {
    const r0 = i * 2;
    const r1 = (i + 1) * 2;
    indices.push(r0, r1, r0 + 1, r1, r1 + 1, r0 + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return ensureAttrs(geo);
}

/**
 * Generates organic BufferGeometry templates for bushes, hedges (cercas vivas),
 * curved grass tufts, botanical flower beds, and sidewalk planters with uv2 + vertex AO.
 */
export class ProceduralGrassGenerator {
  private bushGeo: THREE.BufferGeometry | null = null;
  private hedgeGeo: THREE.BufferGeometry | null = null;
  private grassTuftGeo: THREE.BufferGeometry | null = null;
  private flowerStemGeo: THREE.BufferGeometry | null = null;
  private flowerHeadGeo: THREE.BufferGeometry | null = null;
  private planterBaseGeo: THREE.BufferGeometry | null = null;
  private planterFoliageGeo: THREE.BufferGeometry | null = null;

  getBushGeometry(): THREE.BufferGeometry {
    if (this.bushGeo) return this.bushGeo;
    const parts = [
      makeOrganicShrubTuft(0, 5.2, 0, 7.2, 5.8, 7.2, 301),
      makeOrganicShrubTuft(-5.0, 4.0, 2.6, 5.2, 4.2, 5.0, 302),
      makeOrganicShrubTuft(4.8, 4.2, -2.4, 5.0, 4.4, 5.0, 303),
      makeOrganicShrubTuft(1.8, 3.8, 4.6, 4.4, 3.8, 4.4, 304),
    ];
    this.bushGeo = mergeGeometries(parts, false);
    this.bushGeo.computeVertexNormals();
    parts.forEach((p) => p.dispose());
    return this.bushGeo;
  }

  getHedgeGeometry(): THREE.BufferGeometry {
    if (this.hedgeGeo) return this.hedgeGeo;
    const parts = [
      makeOrganicShrubTuft(-9.0, 6.2, 0, 7.2, 6.8, 5.2, 401),
      makeOrganicShrubTuft(0, 6.6, 0.3, 8.0, 7.2, 5.4, 402),
      makeOrganicShrubTuft(9.0, 6.2, -0.2, 7.2, 6.8, 5.2, 403),
    ];
    this.hedgeGeo = mergeGeometries(parts, false);
    this.hedgeGeo.computeVertexNormals();
    parts.forEach((p) => p.dispose());
    return this.hedgeGeo;
  }

  getGrassTuftGeometry(): THREE.BufferGeometry {
    if (this.grassTuftGeo) return this.grassTuftGeo;
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + (i % 2) * 0.2;
      const rad = i < 3 ? 0.6 : 1.9;
      const h = 6.2 + (i % 3) * 1.9;
      parts.push(createCurvedGrassBlade(a, Math.cos(a) * rad, Math.sin(a) * rad, h, 0.65));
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
      [-2.2, 4.4, -1.6],
      [2.0, 5.0, -1.2],
      [-0.6, 4.0, 2.2],
      [2.5, 3.8, 1.9],
      [-2.4, 3.6, 1.2],
    ];
    offsets.forEach(([ox, h, oz], idx) => {
      const stem = new THREE.CylinderGeometry(0.24, 0.32, h, 5);
      stem.translate(ox, h * 0.5, oz);
      stems.push(ensureAttrs(stem, 0.55, 0.98));
      stem.dispose();

      // Basal leaves
      stems.push(createCurvedGrassBlade(idx * 1.4, ox, oz, h * 0.55, 0.55));
      stems.push(createCurvedGrassBlade(idx * 1.4 + 2.4, ox, oz, h * 0.5, 0.5));

      heads.push(makeOrganicShrubTuft(ox, h + 0.5, oz, 1.4, 0.9, 1.4, 500 + idx));
    });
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
    const potBody = new THREE.BoxGeometry(11.5, 5.2, 11.5);
    potBody.translate(0, 2.6, 0);
    const potRim = new THREE.BoxGeometry(12.8, 1.3, 12.8);
    potRim.translate(0, 5.6, 0);
    const baseParts = [ensureAttrs(potBody, 0.7, 1.0), ensureAttrs(potRim, 0.85, 1.0)];
    potBody.dispose();
    potRim.dispose();

    const foliageParts = [
      makeOrganicShrubTuft(0, 9.8, 0, 5.2, 4.4, 5.2, 601),
      makeOrganicShrubTuft(-3.2, 8.2, 2.2, 3.5, 3.2, 3.5, 602),
      makeOrganicShrubTuft(3.2, 8.2, -2.0, 3.4, 3.2, 3.4, 603),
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
    this.hedgeGeo?.dispose();
    this.grassTuftGeo?.dispose();
    this.flowerStemGeo?.dispose();
    this.flowerHeadGeo?.dispose();
    this.planterBaseGeo?.dispose();
    this.planterFoliageGeo?.dispose();
    this.bushGeo = null;
    this.hedgeGeo = null;
    this.grassTuftGeo = null;
    this.flowerStemGeo = null;
    this.flowerHeadGeo = null;
    this.planterBaseGeo = null;
    this.planterFoliageGeo = null;
  }
}

export const proceduralGrassGenerator = new ProceduralGrassGenerator();
