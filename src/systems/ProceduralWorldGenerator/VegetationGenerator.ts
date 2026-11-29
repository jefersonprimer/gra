import * as THREE from 'three';
import { proceduralGrassGenerator } from './GrassGenerator';
import { proceduralMaterialLibrary } from './MaterialLibrary';
import type { ProceduralVegetationPlacement, TreeSpecies } from './ProceduralWorldTypes';
import { proceduralTreeGenerator } from './TreeGenerator';

/**
 * Coordinates vegetation rendering (standalone single objects or InstancedMesh chunk batches)
 * across trees, bushes, hedges, grass tufts, flower beds, and ornamental planters.
 */
export class ProceduralVegetationGenerator {
  buildSingleVegetation(v: ProceduralVegetationPlacement): THREE.Group {
    const group = new THREE.Group();
    const s = v.scale;
    const hs = v.heightScale;

    if (v.kind === 'tree' || v.kind === 'forest_cluster') {
      const species: TreeSpecies = v.species ?? 'urbana_copa';
      const tpl = proceduralTreeGenerator.getTemplate(species);
      const trunkMat = proceduralMaterialLibrary.getBarkMaterial(0x5c3d28);
      const canopyMat = proceduralMaterialLibrary.getFoliageMaterial(
        v.tintColor || tpl.defaultCanopyColor,
        1.5,
        true
      );

      const trunk = new THREE.Mesh(tpl.trunkGeo, trunkMat);
      trunk.castShadow = true;
      trunk.receiveShadow = true;
      const canopy = new THREE.Mesh(tpl.canopyGeo, canopyMat);
      canopy.castShadow = true;
      canopy.receiveShadow = true;
      group.add(trunk, canopy);
    } else if (v.kind === 'bush') {
      const geo = proceduralGrassGenerator.getBushGeometry();
      const mat = proceduralMaterialLibrary.getFoliageMaterial(v.tintColor || 0x2f855a, 1.1, true);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    } else if (v.kind === 'hedge') {
      const geo = proceduralGrassGenerator.getHedgeGeometry();
      const mat = proceduralMaterialLibrary.getFoliageMaterial(v.tintColor || 0x166534, 0.7, true);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    } else if (v.kind === 'grass_tuft') {
      const geo = proceduralGrassGenerator.getGrassTuftGeometry();
      const mat = proceduralMaterialLibrary.getGrassBladeMaterial(v.tintColor || 0x4d9b42);
      const mesh = new THREE.Mesh(geo, mat);
      group.add(mesh);
    } else if (v.kind === 'flower_bed') {
      const { stemGeo, headGeo } = proceduralGrassGenerator.getFlowerGeometries();
      const stemMesh = new THREE.Mesh(
        stemGeo,
        proceduralMaterialLibrary.getGrassBladeMaterial(0x3f8f29)
      );
      const headMesh = new THREE.Mesh(
        headGeo,
        proceduralMaterialLibrary.getFoliageMaterial(v.tintColor || 0xf43f5e, 1.8, true)
      );
      group.add(stemMesh, headMesh);
    } else {
      // ornamental_pot
      const { baseGeo, foliageGeo } = proceduralGrassGenerator.getOrnamentalPlanterGeometries();
      const baseMesh = new THREE.Mesh(
        baseGeo,
        proceduralMaterialLibrary.getSurfaceMaterial('concrete', 0xcbd5e1)
      );
      const folMesh = new THREE.Mesh(
        foliageGeo,
        proceduralMaterialLibrary.getFoliageMaterial(v.tintColor || 0x16a34a, 0.9, true)
      );
      baseMesh.castShadow = true;
      folMesh.castShadow = true;
      group.add(baseMesh, folMesh);
    }

    group.scale.set(s, s * hs, s);
    group.rotation.y = -v.rotation;
    group.position.set(v.x, 0, v.y);
    return group;
  }
}

export const proceduralVegetationGenerator = new ProceduralVegetationGenerator();
