import * as THREE from 'three';
import {
  addAcCondenserUnits,
  addBalcony,
  addBrazilianWaterTank,
  addEntranceDoor,
  addPartBox,
  addPerimeterWalls,
  addRoof,
  addWindowGridOnFace,
} from './BuildingParts';
import { proceduralMaterialLibrary } from './MaterialLibrary';
import type { ProceduralBuildingPlacement } from './ProceduralWorldTypes';

/**
 * Generates multi-part Brazilian residential houses:
 * - Small/medium/large single-story houses (casas térreas)
 * - Two-story sobrados with balconies
 * - Houses with attached garage + driveway
 * - Houses with perimeter walls/fences (muros/portões) and backyards (quintais)
 */
export function buildProceduralHouse(b: ProceduralBuildingPlacement): THREE.Group {
  const group = new THREE.Group();
  const isSobrado = b.archetype === 'house_sobrado' || b.floors >= 2;
  const floors = isSobrado ? Math.max(2, b.floors) : 1;

  // Lot footprint vs house body (leave yard/walls margin when applicable)
  const lotW = Math.max(22, b.w);
  const lotD = Math.max(22, b.d);
  const marginX = b.hasWalls || b.hasYard ? Math.min(8, lotW * 0.14) : 2;
  const marginD = b.hasWalls || b.hasYard ? Math.min(10, lotD * 0.18) : 2;

  const garageW = b.hasGarage && lotW > 30 ? Math.min(16, lotW * 0.32) : 0;
  const bodyW = Math.max(16, lotW - marginX * 2 - (garageW > 0 ? garageW * 0.6 : 0));
  const bodyD = Math.max(16, lotD - marginD * 2);
  const bodyX = garageW > 0 ? -garageW * 0.28 : 0;
  const bodyZ = b.hasYard ? -marginD * 0.25 : 0;

  const floorH = 11.5;
  const totalWallH = floors * floorH;
  const roofH = b.roofStyle === 'flat_slab' ? 4 : Math.min(11, Math.max(6, Math.min(bodyW, bodyD) * 0.28));

  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial(b.wallMaterial, b.wallColor, {
    repeatX: Math.max(1, Math.round(bodyW / 26)),
    repeatY: floors,
  });
  const plinthMat = proceduralMaterialLibrary.getSurfaceMaterial('stone', 0x94a3b8, {
    repeatX: 2,
    repeatY: 1,
  });

  // 1. Yard / patio ground pad (quintal / calçada interna)
  if (b.hasYard || b.hasWalls) {
    const grassMat = proceduralMaterialLibrary.getSurfaceMaterial('grass', 0x4b7f42, {
      repeatX: 2,
      repeatY: 2,
    });
    const patioMat = proceduralMaterialLibrary.getSurfaceMaterial('sidewalk', 0xcbd5e1, {
      repeatX: 2,
      repeatY: 2,
    });
    addPartBox(group, lotW, 0.8, lotD, 0, 0.4, 0, grassMat, { castShadow: false });
    addPartBox(
      group,
      Math.max(10, bodyW * 0.45),
      1.0,
      marginD + 4,
      bodyX,
      0.55,
      bodyZ + bodyD * 0.5 + marginD * 0.4,
      patioMat,
      { castShadow: false }
    );
  }

  // 2. Foundation plinth (baldrame) + main house volume
  addPartBox(group, bodyW + 1.4, 2.0, bodyD + 1.4, bodyX, 1.0, bodyZ, plinthMat);

  const bodyGroup = new THREE.Group();
  bodyGroup.position.set(bodyX, 0, bodyZ);
  group.add(bodyGroup);

  addPartBox(bodyGroup, bodyW, totalWallH, bodyD, 0, totalWallH * 0.5 + 1.5, 0, wallMat);

  // Subtle corner pilasters (cunhais)
  const pilasterMat = proceduralMaterialLibrary.getSolidMaterial(0xf1f5f9, { roughness: 0.78 });
  const px = bodyW * 0.5 - 0.6;
  const pz = bodyD * 0.5 - 0.6;
  addPartBox(bodyGroup, 1.8, totalWallH + 0.5, 1.8, -px, totalWallH * 0.5 + 1.5, -pz, pilasterMat, {
    castShadow: false,
  });
  addPartBox(bodyGroup, 1.8, totalWallH + 0.5, 1.8, px, totalWallH * 0.5 + 1.5, -pz, pilasterMat, {
    castShadow: false,
  });
  addPartBox(bodyGroup, 1.8, totalWallH + 0.5, 1.8, -px, totalWallH * 0.5 + 1.5, pz, pilasterMat, {
    castShadow: false,
  });
  addPartBox(bodyGroup, 1.8, totalWallH + 0.5, 1.8, px, totalWallH * 0.5 + 1.5, pz, pilasterMat, {
    castShadow: false,
  });

  // 3. Doors & windows per floor
  const winCountFront = Math.max(1, Math.min(4, Math.floor(bodyW / 14)));
  const winCountSide = Math.max(1, Math.min(3, Math.floor(bodyD / 14)));

  addEntranceDoor(
    bodyGroup,
    -bodyW * 0.18,
    bodyD * 0.5,
    Math.min(7, bodyW * 0.22),
    8.2,
    b.accentColor,
    true,
    false
  );

  for (let fl = 0; fl < floors; fl++) {
    const fy = 1.5 + fl * floorH;
    addWindowGridOnFace(
      bodyGroup,
      'south',
      bodyW,
      fy,
      floorH,
      bodyD * 0.5,
      fl === 0 ? Math.max(1, winCountFront - 1) : winCountFront,
      0.28,
      b.seed + fl
    );
    addWindowGridOnFace(
      bodyGroup,
      'north',
      bodyW,
      fy,
      floorH,
      bodyD * 0.5,
      winCountFront,
      0.2,
      b.seed + 11 + fl
    );
    addWindowGridOnFace(
      bodyGroup,
      'east',
      bodyD,
      fy,
      floorH,
      bodyW * 0.5,
      winCountSide,
      0.2,
      b.seed + 23 + fl
    );
    addWindowGridOnFace(
      bodyGroup,
      'west',
      bodyD,
      fy,
      floorH,
      bodyW * 0.5,
      winCountSide,
      0.2,
      b.seed + 37 + fl
    );

    if (fl > 0) {
      // Inter-floor cornice band
      addPartBox(
        bodyGroup,
        bodyW + 1.5,
        1.2,
        bodyD + 1.5,
        0,
        fy,
        0,
        proceduralMaterialLibrary.getSolidMaterial(b.accentColor, { roughness: 0.72 }),
        { castShadow: false }
      );
    }
  }

  // Sobrado balcony
  if ((isSobrado || b.hasBalcony) && bodyW > 20) {
    addBalcony(bodyGroup, bodyW * 0.12, 1.5 + floorH, bodyD * 0.5 + 3.2, bodyW * 0.48, 6.4);
  }

  // 4. Roof + Brazilian water tank / chimney / AC
  const roofBaseY = 1.5 + totalWallH;
  addRoof(
    bodyGroup,
    b.roofStyle,
    bodyW,
    bodyD,
    roofBaseY,
    roofH,
    b.roofColor,
    b.roofMaterial,
    b.accentColor
  );

  if (b.roofStyle === 'flat_slab') {
    addBrazilianWaterTank(bodyGroup, -bodyW * 0.22, roofBaseY + 2.2, -bodyD * 0.18);
  } else if (b.seed % 3 === 0) {
    // Brick chimney
    addPartBox(
      bodyGroup,
      3.5,
      roofH + 3.5,
      3.5,
      bodyW * 0.28,
      roofBaseY + (roofH + 3.5) * 0.35,
      -bodyD * 0.2,
      proceduralMaterialLibrary.getSurfaceMaterial('brick', 0xb45309)
    );
  }

  if (b.seed % 2 === 0 && bodyW > 22) {
    addAcCondenserUnits(bodyGroup, bodyW * 0.5 + 1.6, 5.5, 0, 1);
  }

  // 5. Attached Garage (garagem lateral coberta)
  if (garageW > 0) {
    const gD = Math.max(14, bodyD * 0.78);
    const gH = 10.2;
    const gx = bodyX + bodyW * 0.5 + garageW * 0.45;
    const gz = bodyZ + bodyD * 0.08;
    addPartBox(group, garageW, gH, gD, gx, gH * 0.5 + 1.2, gz, wallMat);
    addRoof(
      group,
      'shed',
      garageW,
      gD,
      gH + 1.2,
      3.5,
      b.roofColor,
      b.roofMaterial,
      b.accentColor
    );
    // Garage roller door (portão basculante)
    const rollerMat = proceduralMaterialLibrary.getSolidMaterial(0x475569, {
      metalness: 0.45,
      roughness: 0.45,
    });
    addPartBox(group, garageW * 0.78, 7.6, 1.2, gx, 4.8, gz + gD * 0.5 + 0.3, rollerMat, {
      castShadow: false,
    });
  }

  // 6. Perimeter walls / fences (muros e portão)
  if (b.hasWalls) {
    addPerimeterWalls(group, lotW, lotD, b.wallColor, b.accentColor);
  }

  group.rotation.y = -b.rotation;
  group.position.set(b.x, 0, b.y);
  return group;
}
