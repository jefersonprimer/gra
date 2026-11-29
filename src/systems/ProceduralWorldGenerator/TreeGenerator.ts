import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TreeSpecies } from './ProceduralWorldTypes';
import { createSeededRng } from './TextureGenerator';

export interface TreeGeometryTemplate {
  species: TreeSpecies;
  trunkGeo: THREE.BufferGeometry;
  canopyGeo: THREE.BufferGeometry;
  defaultCanopyColor: number;
}

function normalizeGeo(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.getAttribute('position');
  const count = pos.count;
  if (!g.getAttribute('uv')) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (!g.getAttribute('uv2')) {
    g.setAttribute('uv2', (g.getAttribute('uv') as THREE.BufferAttribute).clone());
  }
  return g;
}

/**
 * Builds a smoothly tapered organic limb/trunk along a 3D Catmull-Rom curve.
 * Eliminates blocky cylinder-joint seams and provides natural root flare -> branch taper.
 */
function createTaperedTube(
  points: THREE.Vector3[],
  rStart: number,
  rEnd: number,
  tubularSegs = 8,
  radialSegs = 7,
  rootFlare = 0
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(tubularSegs, false);

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const P = new THREE.Vector3();
  const N = new THREE.Vector3();
  const B = new THREE.Vector3();
  const V = new THREE.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const u = i / tubularSegs;
    curve.getPointAt(u, P);
    N.copy(frames.normals[i]);
    B.copy(frames.binormals[i]);

    const flare = rootFlare > 0 ? Math.pow(Math.max(0, 1 - u * 4.5), 2) * rootFlare : 0;
    const baseR = rStart * (1 - u) + rEnd * u + flare;

    for (let j = 0; j <= radialSegs; j++) {
      const v = j / radialSegs;
      const theta = v * Math.PI * 2;
      const sin = Math.sin(theta);
      const cos = -Math.cos(theta);
      // Slight fluted root ribbing near base when rootFlare > 0
      const rib =
        rootFlare > 0 && u < 0.28
          ? 1 + 0.16 * (1 - u / 0.28) * Math.cos(theta * 5)
          : 1;
      const r = baseR * rib;

      V.x = P.x + r * (cos * N.x + sin * B.x);
      V.y = P.y + r * (cos * N.y + sin * B.y);
      V.z = P.z + r * (cos * N.z + sin * B.z);
      positions.push(V.x, V.y, V.z);
      uvs.push(v * 2, u * 3);
    }
  }

  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = (radialSegs + 1) * i + j;
      const b = (radialSegs + 1) * (i + 1) + j;
      const c = (radialSegs + 1) * (i + 1) + (j + 1);
      const d = (radialSegs + 1) * i + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return normalizeGeo(geo);
}

/**
 * Generates an organic perturbed foliage cluster (NO smooth/bare spheres or icosahedrons)
 * with baked vertex AO (darker sheltered core/underside -> sunlit upper outer crown).
 */
function createOrganicFoliageTuft(
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
  seed: number,
  aoBottom = 0.56,
  aoTop = 1.06,
  detail = 2
): THREE.BufferGeometry {
  const rng = createSeededRng(seed);
  const base = new THREE.IcosahedronGeometry(1, detail);
  const g = normalizeGeo(base.index ? base.toNonIndexed() : base.clone());
  base.dispose();

  const pos = g.getAttribute('position');
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  const p1 = rng() * Math.PI * 2;
  const p2 = rng() * Math.PI * 2;
  const p3 = rng() * Math.PI * 2;

  for (let i = 0; i < count; i++) {
    const nx = pos.getX(i);
    const ny = pos.getY(i);
    const nz = pos.getZ(i);

    // Multi-frequency organic leaf-clump perturbation
    const n1 = Math.sin(nx * 4.3 + p1) * Math.cos(ny * 3.7 + p2) * Math.sin(nz * 4.1 + p3);
    const n2 = Math.cos((nx + nz) * 6.5 + p2) * 0.5;
    const disp = 1.0 + n1 * 0.24 + n2 * 0.11;
    // Slight underside flattening for natural gravity settle
    const ySquash = ny < 0 ? 0.84 : 1.04;

    const px = cx + nx * rx * disp;
    const py = cy + ny * ry * disp * ySquash;
    const pz = cz + nz * rz * disp;
    pos.setXYZ(i, px, py, pz);

    // Baked vertex AO + sunlit variation
    const hNorm = Math.max(0, Math.min(1, (ny + 1) * 0.5));
    const shade = aoBottom + (aoTop - aoBottom) * Math.pow(hNorm, 0.85) + n1 * 0.06;
    const clamped = Math.max(0.42, Math.min(1.12, shade));
    colors[i * 3] = clamped * (0.97 + n2 * 0.04);
    colors[i * 3 + 1] = clamped * (1.0 + n1 * 0.04);
    colors[i * 3 + 2] = clamped * (0.94 - n1 * 0.03);
  }

  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * Generates an arched tapering botanical palm frond ribbon with vertex AO gradient.
 */
function createPalmFrond(angle: number, originX: number, originY: number, originZ: number, len: number, seed: number): THREE.BufferGeometry {
  const segs = 7;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const dirX = Math.cos(angle);
  const dirZ = Math.sin(angle);
  const perpX = -dirZ;
  const perpZ = dirX;
  const droopBias = 0.85 + (seed % 5) * 0.07;

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const reach = t * len;
    const archY = Math.sin(t * Math.PI * 0.78) * (len * 0.26) - t * t * len * 0.28 * droopBias;
    const halfW = Math.sin(Math.pow(t, 0.55) * Math.PI) * (len * 0.16) + 0.5;
    const shade = 0.55 + Math.sin(t * Math.PI * 0.7) * 0.48;

    const cx = originX + dirX * reach;
    const cy = originY + archY;
    const cz = originZ + dirZ * reach;

    // 3 vertices across frond cross-section (V-fold midrib)
    positions.push(cx - perpX * halfW, cy - halfW * 0.28, cz - perpZ * halfW);
    positions.push(cx, cy + 0.65, cz);
    positions.push(cx + perpX * halfW, cy - halfW * 0.28, cz + perpZ * halfW);

    uvs.push(0, t, 0.5, t, 1, t);
    colors.push(
      shade * 0.85, shade * 0.9, shade * 0.82,
      shade * 1.06, shade * 1.08, shade * 0.98,
      shade * 0.85, shade * 0.9, shade * 0.82
    );
  }

  for (let i = 0; i < segs; i++) {
    const r0 = i * 3;
    const r1 = (i + 1) * 3;
    indices.push(r0, r1, r0 + 1, r1, r1 + 1, r0 + 1);
    indices.push(r0 + 1, r1 + 1, r0 + 2, r1 + 1, r1 + 2, r0 + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return normalizeGeo(geo);
}

/**
 * Builds organically articulated, realistically proportioned Brazilian tree templates (65–130u tall)
 * with curved tapered trunks, surface root flares, forked primary/secondary branches,
 * and multi-layered perturbed foliage crowns with baked vertex AO.
 */
export class ProceduralTreeGenerator {
  private templates = new Map<TreeSpecies, TreeGeometryTemplate>();

  getTemplate(species: TreeSpecies): TreeGeometryTemplate {
    const existing = this.templates.get(species);
    if (existing) return existing;

    const trunkParts: THREE.BufferGeometry[] = [];
    const canopyParts: THREE.BufferGeometry[] = [];
    let defaultCanopyColor = 0x2f855a;

    if (species === 'araucaria') {
      // Iconic Southern Brazilian Araucaria (Pinheiro-do-Paraná, ~118u ≈ 11m tall)
      defaultCanopyColor = 0x1e5631;
      trunkParts.push(
        createTaperedTube(
          [
            new THREE.Vector3(0, 0, 0),
            new THREE.Vector3(0.6, 36, -0.4),
            new THREE.Vector3(-0.5, 74, 0.5),
            new THREE.Vector3(0, 108, 0),
          ],
          4.4,
          1.7,
          9,
          8,
          2.4
        )
      );
      // Candelabra upward-sweeping branches + flat umbrella needle pads
      const branchCount = 7;
      for (let i = 0; i < branchCount; i++) {
        const angle = (i / branchCount) * Math.PI * 2 + 0.15;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const tierY = 82 + (i % 2) * 8;
        const reach = 24 + (i % 3) * 4;
        trunkParts.push(
          createTaperedTube(
            [
              new THREE.Vector3(0, tierY, 0),
              new THREE.Vector3(cos * reach * 0.48, tierY + 5.5, sin * reach * 0.48),
              new THREE.Vector3(cos * reach * 0.88, tierY + 17.5, sin * reach * 0.88),
            ],
            1.45,
            0.48,
            5,
            5
          )
        );
        canopyParts.push(
          createOrganicFoliageTuft(
            cos * reach * 0.9,
            tierY + 21.0,
            sin * reach * 0.9,
            15.5,
            5.2,
            15.5,
            700 + i * 19,
            0.55,
            1.05,
            2
          )
        );
      }
      // Crown apex needle shelf
      canopyParts.push(createOrganicFoliageTuft(0, 114, 0, 21, 6.2, 21, 799, 0.62, 1.08, 2));
    } else if (species === 'palmeira') {
      // Palmeira Imperial (~96u tall)
      defaultCanopyColor = 0x3f8f29;
      trunkParts.push(
        createTaperedTube(
          [
            new THREE.Vector3(0, 0, 0),
            new THREE.Vector3(1.5, 28, 0.8),
            new THREE.Vector3(2.8, 58, 1.4),
            new THREE.Vector3(2.2, 86, 1.0),
          ],
          3.4,
          1.6,
          9,
          8,
          1.4
        )
      );
      // Green crownshaft collar
      canopyParts.push(createOrganicFoliageTuft(2.2, 85, 1.0, 2.6, 5.2, 2.6, 811, 0.68, 0.96, 1));
      const frondCount = 9;
      for (let i = 0; i < frondCount; i++) {
        const a = (i / frondCount) * Math.PI * 2;
        const len = 24 + (i % 2) * 4;
        canopyParts.push(createPalmFrond(a, 2.2, 87.5, 1.0, len, 820 + i));
        if (i % 2 === 0) {
          canopyParts.push(createPalmFrond(a + 0.25, 2.2, 89.2, 1.0, len * 0.72, 850 + i));
        }
      }
    } else if (species === 'pinheiro') {
      // Pinheiro / Cipreste Sulista (~105u tall conical tiered boughs)
      defaultCanopyColor = 0x1b4d3e;
      trunkParts.push(
        createTaperedTube(
          [
            new THREE.Vector3(0, 0, 0),
            new THREE.Vector3(0.4, 34, -0.3),
            new THREE.Vector3(-0.3, 68, 0.2),
            new THREE.Vector3(0, 96, 0),
          ],
          3.8,
          0.9,
          8,
          7,
          1.8
        )
      );
      const tiers = [
        { y: 34, r: 22, h: 12 },
        { y: 50, r: 19, h: 11 },
        { y: 66, r: 15.5, h: 10 },
        { y: 81, r: 11.5, h: 9 },
        { y: 95, r: 7.2, h: 8.5 },
      ];
      tiers.forEach((tier, tIdx) => {
        const lobes = tIdx < 3 ? 4 : 3;
        for (let k = 0; k < lobes; k++) {
          const a = (k / lobes) * Math.PI * 2 + tIdx * 0.7;
          const off = tier.r * 0.36;
          canopyParts.push(
            createOrganicFoliageTuft(
              Math.cos(a) * off,
              tier.y,
              Math.sin(a) * off,
              tier.r * 0.72,
              tier.h,
              tier.r * 0.72,
              900 + tIdx * 31 + k,
              0.5,
              1.05,
              2
            )
          );
        }
      });
    } else if (species === 'ipe_amarelo' || species === 'ipe_roxo') {
      // Flowering Brazilian Ipê (~78u tall, gnarled forked limbs + billowing blossoms)
      defaultCanopyColor = species === 'ipe_amarelo' ? 0xfacc15 : 0xc084fc;
      trunkParts.push(
        createTaperedTube(
          [
            new THREE.Vector3(0, 0, 0),
            new THREE.Vector3(-0.9, 14, 0.6),
            new THREE.Vector3(0.5, 32, -0.4),
          ],
          4.2,
          2.4,
          7,
          7,
          2.2
        )
      );
      const limbs: Array<[number, number, number, number, number, number]> = [
        [-11, 50, 6, -18, 60, 9],
        [12, 51, -5, 19, 61, -8],
        [2, 52, 11, 5, 62, 18],
        [-5, 48, -10, -8, 58, -16],
      ];
      limbs.forEach(([mx, my, mz, tx, ty, tz], idx) => {
        trunkParts.push(
          createTaperedTube(
            [
              new THREE.Vector3(0.4, 30, -0.3),
              new THREE.Vector3(mx, my, mz),
              new THREE.Vector3(tx, ty, tz),
            ],
            1.7,
            0.55,
            5,
            5
          )
        );
        canopyParts.push(
          createOrganicFoliageTuft(tx, ty + 4, tz, 15.5, 11.5, 15.5, 1100 + idx * 23, 0.58, 1.08, 2)
        );
        canopyParts.push(
          createOrganicFoliageTuft(mx * 0.9, my + 7, mz * 0.9, 12.5, 9.5, 12.5, 1200 + idx * 17, 0.54, 1.04, 2)
        );
      });
      canopyParts.push(createOrganicFoliageTuft(0, 66, 0, 17, 13, 17, 1301, 0.62, 1.1, 2));
    } else if (species === 'figueira') {
      // Grand Spreading Brazilian Figueira (~95u tall, wide buttressed trunk + spreading crown)
      defaultCanopyColor = 0x1f6f3b;
      trunkParts.push(
        createTaperedTube(
          [
            new THREE.Vector3(0, 0, 0),
            new THREE.Vector3(1.2, 15, -0.8),
            new THREE.Vector3(0, 34, 0),
          ],
          6.8,
          3.6,
          7,
          8,
          3.6
        )
      );
      const boughs: Array<[number, number, number, number, number, number]> = [
        [-16, 48, 8, -28, 60, 14],
        [17, 49, -7, 29, 61, -12],
        [7, 50, 16, 13, 62, 26],
        [-9, 49, -15, -16, 60, -25],
      ];
      boughs.forEach(([mx, my, mz, tx, ty, tz], idx) => {
        trunkParts.push(
          createTaperedTube(
            [
              new THREE.Vector3(0, 32, 0),
              new THREE.Vector3(mx, my, mz),
              new THREE.Vector3(tx, ty, tz),
            ],
            2.4,
            0.75,
            5,
            6
          )
        );
        // Aerial prop root tendril descending partway on alternating boughs
        if (idx % 2 === 0) {
          trunkParts.push(
            createTaperedTube(
              [
                new THREE.Vector3(mx * 0.92, my - 1, mz * 0.92),
                new THREE.Vector3(mx * 0.95, 22, mz * 0.95),
                new THREE.Vector3(mx * 0.98, 0, mz * 0.98),
              ],
              0.42,
              0.32,
              4,
            4
            )
          );
        }
        canopyParts.push(
          createOrganicFoliageTuft(tx, ty + 5, tz, 19.5, 13.5, 19.5, 1400 + idx * 29, 0.52, 1.04, 2)
        );
        canopyParts.push(
          createOrganicFoliageTuft(mx, my + 8, mz, 15.5, 11.0, 15.5, 1500 + idx * 19, 0.5, 1.02, 2)
        );
      });
      canopyParts.push(createOrganicFoliageTuft(0, 72, 0, 23, 15, 23, 1599, 0.58, 1.08, 2));
    } else {
      // urbana_copa (standard urban sidewalk shade tree, ~72u ≈ 6.8m tall)
      defaultCanopyColor = 0x2d8a4e;
      trunkParts.push(
        createTaperedTube(
          [
            new THREE.Vector3(0, 0, 0),
            new THREE.Vector3(0.6, 15, 0.4),
            new THREE.Vector3(-0.3, 33, -0.3),
          ],
          3.6,
          2.0,
          6,
          7,
          1.8
        )
      );
      const branches: Array<[number, number, number]> = [
        [-13, 50, 7],
        [14, 51, -6],
        [4, 52, 13],
        [-6, 49, -12],
      ];
      branches.forEach(([bx, by, bz], idx) => {
        trunkParts.push(
          createTaperedTube(
            [
              new THREE.Vector3(0, 31, 0),
              new THREE.Vector3(bx * 0.55, 42, bz * 0.55),
              new THREE.Vector3(bx, by, bz),
            ],
            1.4,
            0.5,
            4,
            5
          )
        );
        canopyParts.push(
          createOrganicFoliageTuft(bx, by + 4, bz, 14.0, 10.5, 14.0, 1700 + idx * 23, 0.54, 1.05, 2)
        );
      });
      canopyParts.push(createOrganicFoliageTuft(0, 58, 0, 16.5, 12.5, 16.5, 1799, 0.6, 1.08, 2));
    }

    const trunkGeo = mergeGeometries(trunkParts, false);
    const canopyGeo = mergeGeometries(canopyParts, false);
    trunkGeo.computeVertexNormals();
    canopyGeo.computeVertexNormals();

    for (const g of trunkParts) g.dispose();
    for (const g of canopyParts) g.dispose();

    const tpl: TreeGeometryTemplate = {
      species,
      trunkGeo,
      canopyGeo,
      defaultCanopyColor,
    };
    this.templates.set(species, tpl);
    return tpl;
  }

  disposeAll(): void {
    this.templates.forEach((tpl) => {
      tpl.trunkGeo.dispose();
      tpl.canopyGeo.dispose();
    });
    this.templates.clear();
  }
}

export const proceduralTreeGenerator = new ProceduralTreeGenerator();
