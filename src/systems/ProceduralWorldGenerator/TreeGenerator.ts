import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TreeSpecies } from './ProceduralWorldTypes';

export interface TreeGeometryTemplate {
  species: TreeSpecies;
  trunkGeo: THREE.BufferGeometry;
  canopyGeo: THREE.BufferGeometry;
  defaultCanopyColor: number;
}

function normalizeForMerge(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
  if (!nonIndexed.getAttribute('uv')) {
    const count = nonIndexed.getAttribute('position').count;
    nonIndexed.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  return nonIndexed;
}

function makePositionedBoxOrCyl(
  geo: THREE.BufferGeometry,
  tx: number,
  ty: number,
  tz: number,
  rx = 0,
  ry = 0,
  rz = 0
): THREE.BufferGeometry {
  const g = normalizeForMerge(geo);
  if (rx !== 0) g.rotateX(rx);
  if (ry !== 0) g.rotateY(ry);
  if (rz !== 0) g.rotateZ(rz);
  g.translate(tx, ty, tz);
  return g;
}

/**
 * Builds merged multi-part trunk + branch + volumetric canopy BufferGeometries
 * for Brazilian tree species, suitable for high-speed InstancedMesh rendering.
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
      // Iconic Southern Brazilian Araucaria (Pinheiro-do-Paraná)
      defaultCanopyColor = 0x1e5631;
      trunkParts.push(
        makePositionedBoxOrCyl(new THREE.CylinderGeometry(1.1, 2.1, 28, 7), 0, 14, 0)
      );
      // Candelabra horizontal branches
      for (let i = 0; i < 6; i++) {
        const angle = (i / 6) * Math.PI * 2;
        const bx = Math.cos(angle) * 5.2;
        const bz = Math.sin(angle) * 5.2;
        trunkParts.push(
          makePositionedBoxOrCyl(
            new THREE.CylinderGeometry(0.42, 0.65, 11, 5),
            bx,
            24,
            bz,
            0,
            -angle,
            Math.PI / 2 - 0.35
          )
        );
        canopyParts.push(
          makePositionedBoxOrCyl(
            new THREE.CylinderGeometry(5.6, 3.2, 3.4, 7),
            Math.cos(angle) * 9.5,
            27.5,
            Math.sin(angle) * 9.5
          )
        );
      }
      canopyParts.push(makePositionedBoxOrCyl(new THREE.CylinderGeometry(7.2, 4.5, 3.8, 8), 0, 29.5, 0));
    } else if (species === 'palmeira') {
      defaultCanopyColor = 0x3f8f29;
      // Slightly curved segmented palm trunk
      trunkParts.push(makePositionedBoxOrCyl(new THREE.CylinderGeometry(1.0, 1.8, 12, 7), 0, 6, 0));
      trunkParts.push(
        makePositionedBoxOrCyl(new THREE.CylinderGeometry(0.85, 1.0, 13, 7), 0.7, 18, 0.4, 0.05, 0, -0.07)
      );
      // Crown fronds
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        canopyParts.push(
          makePositionedBoxOrCyl(
            new THREE.ConeGeometry(2.8, 10.5, 5),
            1.2 + Math.cos(a) * 5.4,
            23.8,
            0.7 + Math.sin(a) * 5.4,
            0,
            -a,
            Math.PI / 2 + 0.25
          )
        );
      }
      canopyParts.push(makePositionedBoxOrCyl(new THREE.IcosahedronGeometry(3.2, 1), 1.2, 25.0, 0.7));
    } else if (species === 'ipe_amarelo' || species === 'ipe_roxo') {
      defaultCanopyColor = species === 'ipe_amarelo' ? 0xfacc15 : 0xc084fc;
      trunkParts.push(makePositionedBoxOrCyl(new THREE.CylinderGeometry(1.1, 2.0, 12, 7), 0, 6, 0));
      // Forked limbs
      trunkParts.push(
        makePositionedBoxOrCyl(new THREE.CylinderGeometry(0.6, 1.0, 8, 5), -2.4, 13, 1.2, 0.22, 0, 0.42)
      );
      trunkParts.push(
        makePositionedBoxOrCyl(new THREE.CylinderGeometry(0.6, 1.0, 8, 5), 2.5, 13, -1.1, -0.2, 0, -0.42)
      );
      // Flowering crown clusters
      const lobes: Array<[number, number, number, number]> = [
        [0, 19.5, 0, 6.8],
        [-4.5, 17.5, 2.8, 5.2],
        [4.8, 17.8, -2.5, 5.4],
        [2.2, 18.2, 4.4, 4.8],
        [-3.0, 18.4, -3.8, 4.6],
      ];
      for (const [lx, ly, lz, r] of lobes) {
        canopyParts.push(makePositionedBoxOrCyl(new THREE.IcosahedronGeometry(r, 1), lx, ly, lz));
      }
    } else if (species === 'figueira') {
      defaultCanopyColor = 0x1f6f3b;
      trunkParts.push(makePositionedBoxOrCyl(new THREE.CylinderGeometry(1.7, 3.0, 11, 7), 0, 5.5, 0));
      trunkParts.push(
        makePositionedBoxOrCyl(new THREE.CylinderGeometry(0.9, 1.4, 9, 6), -3.5, 12.5, 1.8, 0.25, 0, 0.52)
      );
      trunkParts.push(
        makePositionedBoxOrCyl(new THREE.CylinderGeometry(0.9, 1.4, 9, 6), 3.6, 12.5, -1.8, -0.25, 0, -0.52)
      );
      const lobes: Array<[number, number, number, number]> = [
        [0, 20.5, 0, 8.6],
        [-6.5, 17.8, 3.2, 6.2],
        [6.5, 18.0, -3.0, 6.4],
        [3.4, 18.2, 5.8, 5.8],
        [-3.8, 18.2, -5.6, 5.8],
      ];
      for (const [lx, ly, lz, r] of lobes) {
        canopyParts.push(makePositionedBoxOrCyl(new THREE.IcosahedronGeometry(r, 1), lx, ly, lz));
      }
    } else {
      // urbana_copa (standard urban shade tree)
      defaultCanopyColor = 0x2d8a4e;
      trunkParts.push(makePositionedBoxOrCyl(new THREE.CylinderGeometry(1.0, 1.8, 13, 7), 0, 6.5, 0));
      trunkParts.push(
        makePositionedBoxOrCyl(new THREE.CylinderGeometry(0.55, 0.85, 6.5, 5), -2.0, 13.5, 0.8, 0.18, 0, 0.4)
      );
      trunkParts.push(
        makePositionedBoxOrCyl(new THREE.CylinderGeometry(0.55, 0.85, 6.5, 5), 2.1, 13.5, -0.8, -0.18, 0, -0.4)
      );
      const lobes: Array<[number, number, number, number]> = [
        [0, 18.5, 0, 6.2],
        [-3.8, 16.5, 2.2, 4.6],
        [3.9, 16.8, -2.0, 4.8],
        [1.4, 16.9, 3.8, 4.3],
      ];
      for (const [lx, ly, lz, r] of lobes) {
        canopyParts.push(makePositionedBoxOrCyl(new THREE.IcosahedronGeometry(r, 1), lx, ly, lz));
      }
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
