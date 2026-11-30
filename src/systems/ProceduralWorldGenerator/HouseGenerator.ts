import * as THREE from 'three';
import {
  addAcCondenserUnits,
  addBalcony,
  addBrazilianWaterTank,
  addEntranceDoor,
  addPartBox,
  addPartCylinder,
  addPerimeterWalls,
  addRoof,
  addRooftopAntenna,
  addWindowGridOnFace,
} from './BuildingParts';
import { proceduralMaterialLibrary } from './MaterialLibrary';
import type { LodTier, ProceduralBuildingPlacement } from './ProceduralWorldTypes';

/**
 * Generates 7 distinct, realistically proportioned Brazilian residential houses (1m ≈ 11 units):
 * - house_small (casa simples de bairro)
 * - house_medium (casa térrea tradicional com varanda frontal)
 * - house_large (residência ampla com volumes articulados em L)
 * - house_sobrado (sobrado de 2 pavimentos com sacada e pergolado)
 * - house_garage (casa com garagem lateral e portão basculante)
 * - house_walled (casa murada com portão de grade e calçada interna)
 * - house_yard (casa com quintal gramado e varanda nos fundos)
 */
export function buildProceduralHouse(
  b: ProceduralBuildingPlacement,
  lod: LodTier = 'near'
): THREE.Group {
  const group = new THREE.Group();
  const isSobrado = b.archetype === 'house_sobrado' || b.floors >= 2;
  const floors = isSobrado ? Math.max(2, b.floors) : 1;
  const variant = b.variantStyle ?? (b.seed % 3);

  // Lot footprint vs house body
  const lotW = Math.max(26, b.w);
  const lotD = Math.max(24, b.d);
  const marginX = b.hasWalls || b.hasYard ? Math.min(9, lotW * 0.14) : 2.5;
  const marginD = b.hasWalls || b.hasYard ? Math.min(11, lotD * 0.17) : 2.5;

  const garageW = b.hasGarage && lotW > 34 ? Math.min(26, lotW * 0.34) : 0;
  const bodyW = Math.max(20, lotW - marginX * 2 - (garageW > 0 ? garageW * 0.58 : 0));
  const bodyD = Math.max(18, lotD - marginD * 2);
  const bodyX = garageW > 0 ? -garageW * 0.28 : 0;
  const bodyZ = b.hasYard ? -marginD * 0.28 : 0;

  // Real-world metric scale aligned with ~22.9u characters: 1 floor = 35u (~2.7m), plinth = 2.8u
  const floorH = 35.0;
  const plinthH = 2.8;
  const totalWallH = floors * floorH;
  const roofH =
    b.roofStyle === 'flat_slab'
      ? 6.5
      : Math.min(24, Math.max(13, Math.min(bodyW, bodyD) * 0.38));

  const wallMat = proceduralMaterialLibrary.getSurfaceMaterial(b.wallMaterial, b.wallColor, {
    repeatX: Math.max(1, Math.round(bodyW / 24)),
    repeatY: floors,
  });
  const accentWallMat = proceduralMaterialLibrary.getSurfaceMaterial(
    b.wallMaterial === 'brick' ? 'wall' : 'brick',
    b.wallColor,
    { repeatX: 2, repeatY: 1 }
  );
  const plinthMat = proceduralMaterialLibrary.getSurfaceMaterial('stone', 0x64748b, {
    repeatX: 3,
    repeatY: 1,
  });

  // 1. Yard / patio ground pad (quintal gramado + calçada + entrada de garagem)
  if (b.hasYard || b.hasWalls) {
    const grassMat = proceduralMaterialLibrary.getSurfaceMaterial('grass', 0x5ca446, {
      repeatX: 4,
      repeatY: 4,
    });
    const patioMat = proceduralMaterialLibrary.getSurfaceMaterial('sidewalk', 0xd6d2c8, {
      repeatX: 3,
      repeatY: 3,
    });
    addPartBox(group, lotW, 0.9, lotD, 0, 0.45, 0, grassMat, { castShadow: false });
    addPartBox(
      group,
      Math.max(16, bodyW * 0.46),
      1.15,
      marginD + 6,
      garageW > 0 ? bodyX + bodyW * 0.35 : bodyX,
      0.62,
      lotD * 0.5 - (marginD + 6) * 0.48,
      patioMat,
      { castShadow: false }
    );
    // Backyard pool or brick patio terrace on spacious residential lots (matches Ref #4)
    if (lod === 'near' && (b.archetype === 'house_large' || b.archetype === 'house_yard') && lotD > 42) {
      const poolWaterMat = proceduralMaterialLibrary.getSolidMaterial(0x0284c7, {
        roughness: 0.14,
        metalness: 0.12,
      });
      const deckW = Math.min(26, lotW * 0.42);
      const deckD = Math.min(16, marginD * 1.1);
      addPartBox(group, deckW, 1.15, deckD, -lotW * 0.16, 0.62, -lotD * 0.5 + deckD * 0.65, patioMat, {
        castShadow: false,
      });
      if (b.seed % 2 === 0) {
        addPartBox(
          group,
          deckW * 0.72,
          1.28,
          deckD * 0.64,
          -lotW * 0.16,
          0.68,
          -lotD * 0.5 + deckD * 0.65,
          poolWaterMat,
          { castShadow: false }
        );
      }
    }
  }

  // 2. Foundation plinth (baldrame) + main house body
  addPartBox(group, bodyW + 2.0, plinthH, bodyD + 2.0, bodyX, plinthH * 0.5, bodyZ, plinthMat);

  const bodyGroup = new THREE.Group();
  bodyGroup.position.set(bodyX, 0, bodyZ);
  group.add(bodyGroup);

  addPartBox(bodyGroup, bodyW, totalWallH, bodyD, 0, plinthH + totalWallH * 0.5, 0, wallMat);

  // Articulated side/front projecting bay (L-wing or modern volume relief on larger houses)
  const hasWing =
    (b.archetype === 'house_large' || b.archetype === 'house_sobrado' || variant === 1) &&
    bodyW > 26 &&
    bodyD > 20;
  const wingD = hasWing ? Math.min(6.0, Math.max(3.6, marginD * 0.55)) : 0;
  if (hasWing) {
    const wingW = bodyW * 0.42;
    const wingH = floors === 2 && variant === 2 ? floorH * 1.05 : totalWallH - 0.8;
    addPartBox(
      bodyGroup,
      wingW,
      wingH,
      wingD,
      -bodyW * 0.25,
      plinthH + 0.4 + wingH * 0.5,
      bodyD * 0.5 + wingD * 0.4,
      accentWallMat
    );
  }

  // Corner pilasters (cunhais) for architectural relief
  const pilasterMat = proceduralMaterialLibrary.getSolidMaterial(0xf1f5f9, { roughness: 0.76 });
  if (lod === 'near') {
    const px = bodyW * 0.5 - 0.8;
    const pz = bodyD * 0.5 - 0.8;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addPartBox(
          bodyGroup,
          2.2,
          totalWallH + 0.6,
          2.2,
          sx * px,
          plinthH + totalWallH * 0.5,
          sz * pz,
          pilasterMat,
          { castShadow: false }
        );
      }
    }
  }

  // 3. Doors & windows at realistic human scale (doorH = 27.5u vs ~22.9u human)
  const winCountFront = Math.max(1, Math.min(3, Math.floor(bodyW / 18)));
  const winCountSide = Math.max(1, Math.min(3, Math.floor(bodyD / 18)));
  const doorW = Math.min(12.5, Math.max(9.5, bodyW * 0.25));
  const doorH = 27.5;
  const frontZ = hasWing ? bodyD * 0.5 + wingD * 0.9 : bodyD * 0.5;

  // Front veranda / alpendre with columns on traditional & medium/yard houses
  const hasVeranda =
    (b.archetype === 'house_medium' || b.archetype === 'house_yard' || b.archetype === 'house_large') &&
    !hasWing &&
    bodyW >= 24;
  if (hasVeranda && lod === 'near') {
    const verD = 8.5;
    const verW = bodyW * 0.64;
    const verX = bodyW * 0.1;
    addPartBox(bodyGroup, verW, 1.4, verD, verX, plinthH + 0.3, bodyD * 0.5 + verD * 0.5, plinthMat, {
      castShadow: false,
    });
    const colMat = proceduralMaterialLibrary.getSolidMaterial(0xf8fafc, { roughness: 0.65 });
    const postH = floorH - 3.5;
    addPartCylinder(bodyGroup, 0.95, postH, verX - verW * 0.44, plinthH + postH * 0.5, bodyD * 0.5 + verD - 1.2, colMat);
    addPartCylinder(bodyGroup, 0.95, postH, verX + verW * 0.44, plinthH + postH * 0.5, bodyD * 0.5 + verD - 1.2, colMat);
    addPartBox(
      bodyGroup,
      verW + 1.5,
      1.8,
      verD + 1.4,
      verX,
      plinthH + postH + 0.8,
      bodyD * 0.5 + verD * 0.5,
      proceduralMaterialLibrary.getSurfaceMaterial(b.roofMaterial, b.roofColor),
      { rotX: 0.15 }
    );
  }

  addEntranceDoor(bodyGroup, -bodyW * 0.18, frontZ, doorW, doorH, b.accentColor, !hasVeranda, false, {
    lod,
    baseY: plinthH,
  });

  const useShutters = b.hasShutter ?? (b.seed % 3 !== 0);
  const useGrilles = b.archetype === 'house_small' || b.archetype === 'house_walled' || b.seed % 4 === 0;

  for (let fl = 0; fl < floors; fl++) {
    const fy = plinthH + fl * floorH;
    const southExclude =
      hasWing
        ? { center: -bodyW * 0.25, width: bodyW * 0.44 }
        : fl === 0
          ? { center: -bodyW * 0.18, width: doorW }
          : undefined;
    addWindowGridOnFace(
      bodyGroup,
      'south',
      bodyW,
      fy,
      floorH,
      bodyD * 0.5,
      fl === 0 ? Math.max(1, winCountFront - 1) : winCountFront,
      0.32,
      b.seed + fl,
      { hasShutter: useShutters, hasGrille: useGrilles && fl === 0, lod, shutterColor: b.accentColor, excludeSpan: southExclude }
    );
    addWindowGridOnFace(
      bodyGroup,
      'north',
      bodyW,
      fy,
      floorH,
      bodyD * 0.5,
      winCountFront,
      0.22,
      b.seed + 11 + fl,
      { hasShutter: useShutters, hasGrille: useGrilles && fl === 0, lod, shutterColor: b.accentColor }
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
      b.seed + 23 + fl,
      { lod }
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
      b.seed + 37 + fl,
      { lod }
    );

    if (fl > 0) {
      // Inter-floor slab cornice band
      addPartBox(
        bodyGroup,
        bodyW + 2.2,
        2.0,
        bodyD + 2.2,
        0,
        fy,
        0,
        proceduralMaterialLibrary.getSolidMaterial(b.accentColor, { roughness: 0.7 }),
        { castShadow: false }
      );
    }
  }

  // Sobrado balcony
  if ((isSobrado || b.hasBalcony) && bodyW > 22) {
    addBalcony(
      bodyGroup,
      bodyW * 0.14,
      plinthH + floorH + 0.5,
      bodyD * 0.5 + 4.4,
      bodyW * 0.48,
      8.8,
      0x334155,
      lod
    );
  }

  // 4. Roof + gutters/downspouts + water tank / chimney / AC / TV antenna
  const roofBaseY = plinthH + totalWallH;
  addRoof(
    bodyGroup,
    b.roofStyle,
    bodyW,
    bodyD,
    roofBaseY,
    roofH,
    b.roofColor,
    b.roofMaterial,
    b.accentColor,
    { hasGutter: b.hasGutter ?? true, lod }
  );

  if (b.roofStyle === 'flat_slab') {
    addBrazilianWaterTank(bodyGroup, -bodyW * 0.1, roofBaseY + 2.8, -bodyD * 0.1);
  } else if (lod === 'near' && b.seed % 3 === 0) {
    // Brick chimney with cap
    const chH = roofH + 7.5;
    addPartBox(
      bodyGroup,
      4.5,
      chH,
      4.5,
      bodyW * 0.26,
      roofBaseY + chH * 0.38,
      -bodyD * 0.2,
      proceduralMaterialLibrary.getSurfaceMaterial('brick', 0xb45309)
    );
    addPartBox(
      bodyGroup,
      5.6,
      1.2,
      5.6,
      bodyW * 0.26,
      roofBaseY + chH * 0.88,
      -bodyD * 0.2,
      plinthMat,
      { castShadow: false }
    );
  }

  if (lod === 'near') {
    if (b.seed % 2 === 0 && bodyW > 24) {
      addAcCondenserUnits(bodyGroup, bodyW * 0.5 + 2.2, plinthH + 17.5, 0, 1);
    }
    if (b.seed % 3 === 1 && b.roofStyle !== 'flat_slab') {
      // Rooftop solar collector array (aquecedor / painel solar) mounted cleanly proud of pitched roof
      const solarFrame = proceduralMaterialLibrary.getArchitecturalMetalMaterial(0xcbd5e1);
      const solarGlass = proceduralMaterialLibrary.getSolidMaterial(0x0f2744, {
        roughness: 0.12,
        metalness: 0.75,
      });
      const tilt = 0.34;
      const sx = -bodyW * 0.16;
      const sy = roofBaseY + roofH * 0.68 + 1.4;
      const sz = bodyD * 0.18;
      const nOffY = Math.cos(tilt) * 0.58;
      const nOffZ = Math.sin(tilt) * 0.58;
      addPartBox(bodyGroup, 13.5, 0.8, 8.5, sx, sy, sz, solarFrame, { rotX: tilt, castShadow: false });
      addPartBox(bodyGroup, 12.6, 0.45, 7.6, sx, sy + nOffY, sz + nOffZ, solarGlass, { rotX: tilt, castShadow: false });
    }
    if (b.seed % 4 === 1) {
      addRooftopAntenna(bodyGroup, -bodyW * 0.28, roofBaseY + roofH * 0.65, -bodyD * 0.22, 14, false);
    }
  }

  // 5. Attached Garage (garagem lateral coberta)
  if (garageW > 0) {
    const gD = Math.max(18, bodyD * 0.82);
    const gH = 29.5; // clearance for SUV/pickup
    const gx = bodyX + bodyW * 0.5 + garageW * 0.45;
    const gz = bodyZ + bodyD * 0.08;
    addPartBox(group, garageW, gH, gD, gx, plinthH + gH * 0.5, gz, wallMat);
    addRoof(
      group,
      'shed',
      garageW,
      gD,
      plinthH + gH,
      6.5,
      b.roofColor,
      b.roofMaterial,
      b.accentColor,
      { hasGutter: lod === 'near', lod }
    );
    // Slatted garage roller/tilt door (portão basculante)
    const rollerMat = proceduralMaterialLibrary.getArchitecturalMetalMaterial(0x475569);
    const doorSurfW = garageW * 0.8;
    const doorSurfH = 24.5;
    addPartBox(group, doorSurfW, doorSurfH, 1.4, gx, plinthH + doorSurfH * 0.5, gz + gD * 0.5 + 0.35, rollerMat, {
      castShadow: false,
    });
    if (lod === 'near') {
      const slatMat = proceduralMaterialLibrary.getSolidMaterial(0x1e293b, { roughness: 0.55 });
      for (let s = 1; s <= 4; s++) {
        addPartBox(
          group,
          doorSurfW - 0.8,
          0.55,
          0.45,
          gx,
          plinthH + (s / 5) * doorSurfH,
          gz + gD * 0.5 + 1.15,
          slatMat,
          { castShadow: false }
        );
      }
    }
  }

  // 6. Perimeter walls / fences (muros e portão)
  if (b.hasWalls) {
    addPerimeterWalls(group, lotW, lotD, b.wallColor, b.accentColor, lod);
  }

  group.rotation.y = -b.rotation;
  group.position.set(b.x, 0, b.y);
  return group;
}
