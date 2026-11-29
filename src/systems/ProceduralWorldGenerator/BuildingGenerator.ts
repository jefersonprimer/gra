import * as THREE from 'three';
import { buildProceduralHighrise } from './ApartmentGenerator';
import { addPartBox, sharedArchGeos } from './BuildingParts';
import { buildProceduralCommercial } from './CommercialGenerator';
import { buildProceduralHouse } from './HouseGenerator';
import { proceduralMaterialLibrary } from './MaterialLibrary';
import type { LodTier, ProceduralBuildingPlacement } from './ProceduralWorldTypes';
import { buildProceduralPublicBuilding } from './PublicBuildingGenerator';

/**
 * Orchestrates multi-part procedural 3D building construction across all categories
 * (Residential, Commercial, Public, Towers/Apartments) across 3 LOD tiers ('near', 'mid', 'far').
 */
export class ProceduralBuildingGenerator {
  buildBuilding(placement: ProceduralBuildingPlacement, lod: LodTier = 'near'): THREE.Group {
    if (lod === 'far') {
      return this.buildFarLodProxy(placement);
    }

    switch (placement.category) {
      case 'residential':
        return buildProceduralHouse(placement, lod);
      case 'commercial':
        return buildProceduralCommercial(placement, lod);
      case 'public':
        return buildProceduralPublicBuilding(placement, lod);
      case 'highrise':
        return buildProceduralHighrise(placement, lod);
      default:
        return buildProceduralHouse(placement, lod);
    }
  }

  private buildFarLodProxy(b: ProceduralBuildingPlacement): THREE.Group {
    const group = new THREE.Group();
    const w = Math.max(16, b.w);
    const d = Math.max(16, b.d);
    const h = Math.max(24, b.heightPx);
    const bodyMat = proceduralMaterialLibrary.getSolidMaterial(b.wallColor, { roughness: 0.84 });
    const roofMat = proceduralMaterialLibrary.getSolidMaterial(b.roofColor, { roughness: 0.78 });

    addPartBox(group, w, h, d, 0, h * 0.5, 0, bodyMat, { castShadow: false });

    if (b.roofStyle === 'gable') {
      const roofH = Math.min(20, Math.max(10, Math.min(w, d) * 0.35));
      const m = new THREE.Mesh(sharedArchGeos.unitGable, roofMat);
      if (w >= d) {
        m.scale.set(w + 4, roofH, d + 4);
      } else {
        m.rotation.y = Math.PI / 2;
        m.scale.set(d + 4, roofH, w + 4);
      }
      m.position.set(0, h, 0);
      m.castShadow = false;
      m.receiveShadow = true;
      group.add(m);
    } else if (b.roofStyle === 'hip') {
      const roofH = Math.min(20, Math.max(10, Math.min(w, d) * 0.35));
      const m = new THREE.Mesh(sharedArchGeos.unitCone4, roofMat);
      m.rotation.y = Math.PI / 4;
      m.scale.set(w + 4, roofH, d + 4);
      m.position.set(0, h + roofH * 0.5, 0);
      m.castShadow = false;
      m.receiveShadow = true;
      group.add(m);
    } else {
      addPartBox(group, w + 2.5, 5.5, d + 2.5, 0, h + 2.75, 0, roofMat, { castShadow: false });
      if (b.category === 'highrise') {
        addPartBox(group, w * 0.34, 14, d * 0.34, -w * 0.12, h + 11, -d * 0.1, bodyMat, {
          castShadow: false,
        });
      }
    }

    group.rotation.y = -b.rotation;
    group.position.set(b.x, 0, b.y);
    return group;
  }
}

export const proceduralBuildingGenerator = new ProceduralBuildingGenerator();
