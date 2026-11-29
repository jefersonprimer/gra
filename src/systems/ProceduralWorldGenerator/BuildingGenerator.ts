import * as THREE from 'three';
import { buildProceduralHighrise } from './ApartmentGenerator';
import { sharedArchGeos } from './BuildingParts';
import { buildProceduralCommercial } from './CommercialGenerator';
import { buildProceduralHouse } from './HouseGenerator';
import { proceduralMaterialLibrary } from './MaterialLibrary';
import type { LodTier, ProceduralBuildingPlacement } from './ProceduralWorldTypes';
import { buildProceduralPublicBuilding } from './PublicBuildingGenerator';

/**
 * Orchestrates multi-part procedural 3D building construction across all categories
 * (Residential, Commercial, Public, Towers/Apartments) plus simplified LOD proxies.
 */
export class ProceduralBuildingGenerator {
  buildBuilding(placement: ProceduralBuildingPlacement, lod: LodTier = 'near'): THREE.Group {
    if (lod === 'far') {
      return this.buildFarLodProxy(placement);
    }

    switch (placement.category) {
      case 'residential':
        return buildProceduralHouse(placement);
      case 'commercial':
        return buildProceduralCommercial(placement);
      case 'public':
        return buildProceduralPublicBuilding(placement);
      case 'highrise':
        return buildProceduralHighrise(placement);
      default:
        return buildProceduralHouse(placement);
    }
  }

  private buildFarLodProxy(b: ProceduralBuildingPlacement): THREE.Group {
    const group = new THREE.Group();
    const h = Math.max(10, b.heightPx);
    const bodyMat = proceduralMaterialLibrary.getSolidMaterial(b.wallColor, { roughness: 0.85 });
    const roofMat = proceduralMaterialLibrary.getSolidMaterial(b.roofColor, { roughness: 0.8 });

    const body = new THREE.Mesh(sharedArchGeos.unitBox, bodyMat);
    body.scale.set(Math.max(12, b.w), h, Math.max(12, b.d));
    body.position.set(0, h * 0.5, 0);
    body.castShadow = false;
    body.receiveShadow = true;
    group.add(body);

    const roof = new THREE.Mesh(sharedArchGeos.unitBox, roofMat);
    roof.scale.set(Math.max(12, b.w) + 1.5, 3, Math.max(12, b.d) + 1.5);
    roof.position.set(0, h + 1.5, 0);
    roof.castShadow = false;
    group.add(roof);

    group.rotation.y = -b.rotation;
    group.position.set(b.x, 0, b.y);
    return group;
  }
}

export const proceduralBuildingGenerator = new ProceduralBuildingGenerator();
