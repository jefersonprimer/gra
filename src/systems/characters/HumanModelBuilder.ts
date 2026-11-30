import * as THREE from 'three';
import type {
  CharacterArchetype,
  CharacterLod,
  CharacterWeaponProp,
} from './CharacterTypes';
import {
  createStandardizedHumanRig,
  type StandardizedHumanRig,
} from './HumanSkeleton';
import { humanTextureFactory } from './HumanTextureFactory';

export interface BuiltHumanModel {
  rig: StandardizedHumanRig;
  lod: CharacterLod;
  archetypeId: string;
  bodyMaterials: THREE.MeshStandardMaterial[];
  flashMeshes: THREE.Mesh[];
}

class HumanModelBuilderService {
  private geoCache = new Map<string, THREE.BufferGeometry>();
  private matCache = new Map<string, THREE.MeshStandardMaterial>();
  private weaponTemplateCache = new Map<CharacterWeaponProp, THREE.Group>();

  private getGeo(key: string, builder: () => THREE.BufferGeometry): THREE.BufferGeometry {
    let g = this.geoCache.get(key);
    if (!g) {
      g = builder();
      this.geoCache.set(key, g);
    }
    return g;
  }

  private getMat(
    key: string,
    factory: () => THREE.MeshStandardMaterial
  ): THREE.MeshStandardMaterial {
    let m = this.matCache.get(key);
    if (!m) {
      m = factory();
      this.matCache.set(key, m);
    }
    return m;
  }

  private getSkinMat(color: string): THREE.MeshStandardMaterial {
    return this.getMat(`skin_${color}`, () => {
      const map = humanTextureFactory.getSkinTexture(color);
      return new THREE.MeshStandardMaterial({
        color: map ? 0xffffff : new THREE.Color(color),
        map,
        roughness: 0.72,
        metalness: 0.02,
      });
    });
  }

  private getHairMat(color: string): THREE.MeshStandardMaterial {
    return this.getMat(`hair_${color}`, () => {
      const map = humanTextureFactory.getHairTexture(color);
      return new THREE.MeshStandardMaterial({
        color: map ? 0xffffff : new THREE.Color(color),
        map,
        roughness: 0.86,
        metalness: 0.04,
      });
    });
  }

  private getFabricMat(
    color: string,
    accent: string,
    pattern: CharacterArchetype['topPattern'],
    roughness = 0.84,
    metalness = 0.04
  ): THREE.MeshStandardMaterial {
    return this.getMat(
      `fab_${color}_${accent}_${pattern}_${roughness.toFixed(2)}_${metalness.toFixed(2)}`,
      () => {
        const map = humanTextureFactory.getFabricTexture(color, accent, pattern);
        return new THREE.MeshStandardMaterial({
          color: map ? 0xffffff : new THREE.Color(color),
          map,
          roughness,
          metalness,
        });
      }
    );
  }

  private getTrimMat(hex: string, roughness = 0.6, metalness = 0.18): THREE.MeshStandardMaterial {
    return this.getMat(`trim_${hex}_${roughness}_${metalness}`, () =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(hex),
        roughness,
        metalness,
      })
    );
  }

  private getSculptedHeadGeo(r: number, segs: number): THREE.BufferGeometry {
    return this.getGeo(`head_${r.toFixed(2)}_${segs}`, () => {
      // Lathe profile from chin/jaw base up to cranium crown
      const pts: THREE.Vector2[] = [
        new THREE.Vector2(0.0, -r * 0.92),
        new THREE.Vector2(r * 0.44, -r * 0.86),
        new THREE.Vector2(r * 0.72, -r * 0.56),
        new THREE.Vector2(r * 0.88, -r * 0.16),
        new THREE.Vector2(r * 0.94, r * 0.25),
        new THREE.Vector2(r * 0.84, r * 0.66),
        new THREE.Vector2(r * 0.54, r * 0.92),
        new THREE.Vector2(0.0, r * 1.02),
      ];
      const geo = new THREE.LatheGeometry(pts, segs);
      geo.scale(1.04, 1.05, 0.86);
      geo.computeVertexNormals();
      return geo;
    });
  }

  private getTorsoProfileGeo(
    wBottom: number,
    wMid: number,
    wTop: number,
    height: number,
    depthRatio: number,
    segs: number
  ): THREE.BufferGeometry {
    const key = `torso_${wBottom.toFixed(2)}_${wMid.toFixed(2)}_${wTop.toFixed(2)}_${height.toFixed(2)}_${depthRatio.toFixed(2)}_${segs}`;
    return this.getGeo(key, () => {
      const pts: THREE.Vector2[] = [
        new THREE.Vector2(0.01, 0),
        new THREE.Vector2(wBottom, height * 0.04),
        new THREE.Vector2(wMid, height * 0.48),
        new THREE.Vector2(wTop, height * 0.92),
        new THREE.Vector2(wTop * 0.68, height),
        new THREE.Vector2(0.01, height),
      ];
      const geo = new THREE.LatheGeometry(pts, segs);
      geo.scale(depthRatio, 1.0, 1.0);
      geo.computeVertexNormals();
      return geo;
    });
  }

  private getTaperLimbGeo(rTop: number, rBot: number, len: number, segs: number): THREE.BufferGeometry {
    const key = `limb_${rTop.toFixed(2)}_${rBot.toFixed(2)}_${len.toFixed(2)}_${segs}`;
    return this.getGeo(key, () => {
      const g = new THREE.CylinderGeometry(rTop, rBot, len, segs);
      g.translate(0, -len * 0.5, 0);
      return g;
    });
  }

  private getSphereGeo(r: number, wSeg: number, hSeg: number): THREE.BufferGeometry {
    const key = `sph_${r.toFixed(2)}_${wSeg}_${hSeg}`;
    return this.getGeo(key, () => new THREE.SphereGeometry(r, wSeg, hSeg));
  }

  private getBoxGeo(w: number, h: number, d: number): THREE.BufferGeometry {
    const key = `box_${w.toFixed(2)}_${h.toFixed(2)}_${d.toFixed(2)}`;
    return this.getGeo(key, () => new THREE.BoxGeometry(w, h, d));
  }

  private getCylGeo(rt: number, rb: number, h: number, segs = 10): THREE.BufferGeometry {
    const key = `cyl_${rt.toFixed(2)}_${rb.toFixed(2)}_${h.toFixed(2)}_${segs}`;
    return this.getGeo(key, () => new THREE.CylinderGeometry(rt, rb, h, segs));
  }

  private getCapGeo(r: number, len: number, segs = 8): THREE.BufferGeometry {
    const key = `cap_${r.toFixed(2)}_${len.toFixed(2)}_${segs}`;
    return this.getGeo(key, () => new THREE.CapsuleGeometry(r, len, 4, segs));
  }

  buildHumanModel(
    archetype: CharacterArchetype,
    lod: CharacterLod,
    castShadow = true
  ): BuiltHumanModel {
    const rig = createStandardizedHumanRig(archetype);
    const dim = rig.dimensions;
    const isNear = lod === 'near';
    const segs = isNear ? 12 : 7;
    const shadow = castShadow && isNear;

    const skinMat = this.getSkinMat(archetype.skinColor);
    const hairMat = this.getHairMat(archetype.hairColor);
    const topRough =
      archetype.topPattern === 'leather'
        ? 0.42
        : archetype.topPattern === 'reflective_band'
          ? 0.55
          : 0.85;
    const topMat = this.getFabricMat(
      archetype.topColor,
      archetype.topAccentColor,
      archetype.topPattern,
      topRough,
      archetype.topPattern === 'leather' ? 0.14 : 0.04
    );
    const innerShirtMat = this.getTrimMat(archetype.topAccentColor, 0.86, 0.02);
    const bottomMat = this.getFabricMat(
      archetype.bottomColor,
      archetype.topAccentColor,
      archetype.bottomPattern,
      0.86,
      0.03
    );
    const shoeMat = this.getTrimMat(
      archetype.shoeColor,
      archetype.shoeStyle === 'dress_shoes' ? 0.34 : 0.65,
      archetype.shoeStyle === 'dress_shoes' ? 0.15 : 0.05
    );
    const soleMat = this.getTrimMat('#09090b', 0.92, 0.02);

    const flashMeshes: THREE.Mesh[] = [];
    const registerMesh = (m: THREE.Mesh, shadowCaster = shadow): THREE.Mesh => {
      m.castShadow = shadowCaster;
      m.receiveShadow = isNear;
      flashMeshes.push(m);
      return m;
    };

    const s = archetype.heightScale;
    const tS = archetype.torsoScale;
    const buildFactor =
      archetype.build === 'stocky'
        ? 1.12
        : archetype.build === 'athletic'
          ? 1.05
          : archetype.build === 'slim'
            ? 0.88
            : archetype.build === 'elder'
              ? 0.98
              : 1.0;

    // =========================================================================
    // 1. HIPS / PELVIS & LOWER WAIST (Spine)
    // =========================================================================
    const pelvisW = 1.48 * archetype.hipScale * buildFactor;
    const pelvisGeo = this.getTorsoProfileGeo(
      pelvisW * 0.96,
      pelvisW * 1.04,
      pelvisW * 0.88,
      1.65 * s,
      0.72,
      segs
    );
    const pelvisMesh = registerMesh(new THREE.Mesh(pelvisGeo, bottomMat));
    pelvisMesh.position.y = -0.85 * s;
    rig.bones.Hips.add(pelvisMesh);

    // Optional Skirt Geometry attached to Hips
    if (archetype.bottomStyle === 'skirt') {
      const skirtLen = archetype.id === 'civ_elder_f' ? 4.4 * s : 3.2 * s;
      const skirtGeo = this.getCylGeo(pelvisW * 0.98, pelvisW * 1.38, skirtLen, segs);
      const skirtMesh = registerMesh(new THREE.Mesh(skirtGeo, bottomMat));
      skirtMesh.scale.set(0.78, 1, 1);
      skirtMesh.position.y = -skirtLen * 0.48;
      rig.bones.Hips.add(skirtMesh);
    }

    // Lower Spine / Waist
    const waistBottom = pelvisW * 0.86;
    const waistMid = (archetype.gender === 'female' ? 1.14 : 1.32) * tS * buildFactor;
    const waistTop = 1.46 * tS * buildFactor;
    const lowerTorsoMat = archetype.topStyle === 'suit_coat' || archetype.topStyle === 'jacket_open'
      ? topMat
      : topMat;
    const spineMesh = registerMesh(
      new THREE.Mesh(
        this.getTorsoProfileGeo(waistBottom, waistMid, waistTop, dim.spineLen + 0.35 * s, 0.72, segs),
        lowerTorsoMat
      )
    );
    spineMesh.position.y = -0.15 * s;
    rig.bones.Spine.add(spineMesh);

    // =========================================================================
    // 2. CHEST / RIB-CAGE & LAYERED GARMENT GEOMETRY
    // =========================================================================
    const chestW = 1.66 * archetype.shoulderScale * buildFactor;
    const chestGeo = this.getTorsoProfileGeo(
      waistTop * 0.98,
      chestW,
      chestW * 0.96,
      dim.chestLen + 0.15 * s,
      0.70,
      segs
    );
    const chestMesh = registerMesh(
      new THREE.Mesh(
        chestGeo,
        archetype.topStyle === 'jacket_open' ? innerShirtMat : topMat
      )
    );
    rig.bones.Chest.add(chestMesh);

    // Distinct 3D Outer Garment Layering on Chest
    if (archetype.topStyle === 'jacket_open' || archetype.topStyle === 'suit_coat') {
      // Left and right jacket panels + collar lapels
      for (const side of [-1, 1]) {
        const panel = registerMesh(
          new THREE.Mesh(
            this.getBoxGeo(chestW * 0.72, dim.chestLen * 0.96, chestW * 0.44),
            topMat
          )
        );
        panel.position.set(0.12 * s, dim.chestLen * 0.49, side * chestW * 0.56);
        rig.bones.Chest.add(panel);

        if (isNear) {
          const lapel = registerMesh(
            new THREE.Mesh(this.getBoxGeo(0.28 * s, dim.chestLen * 0.55, 0.38 * s), topMat),
            false
          );
          lapel.position.set(chestW * 0.68, dim.chestLen * 0.68, side * 0.42 * s);
          lapel.rotation.x = side * 0.28;
          rig.bones.Chest.add(lapel);
        }
      }
      // Jacket back
      const backPanel = registerMesh(
        new THREE.Mesh(
          this.getBoxGeo(chestW * 0.58, dim.chestLen * 0.98, chestW * 1.68),
          topMat
        )
      );
      backPanel.position.set(-chestW * 0.32, dim.chestLen * 0.5, 0);
      rig.bones.Chest.add(backPanel);
    } else if (archetype.topStyle === 'hoodie') {
      // Folded 3D hood resting at back of shoulders + kangaroo pocket
      const hood = registerMesh(
        new THREE.Mesh(this.getCapGeo(0.68 * s, 1.15 * s, 8), topMat)
      );
      hood.rotation.x = Math.PI * 0.5;
      hood.position.set(-chestW * 0.58, dim.chestLen * 0.92, 0);
      rig.bones.Chest.add(hood);

      if (isNear) {
        const pocket = registerMesh(
          new THREE.Mesh(this.getBoxGeo(0.26 * s, 0.9 * s, 1.55 * s), topMat),
          false
        );
        pocket.position.set(chestW * 0.66, 0.25 * s, 0);
        rig.bones.Spine.add(pocket);
      }
    } else if (archetype.topStyle === 'vest_tactical') {
      // Tactical ballistic plate carrier + chest magazine pouches
      const plate = registerMesh(
        new THREE.Mesh(
          this.getBoxGeo(chestW * 1.48, dim.chestLen * 0.84, chestW * 1.62),
          this.getTrimMat('#18181b', 0.72, 0.15)
        )
      );
      plate.position.set(0.05 * s, dim.chestLen * 0.52, 0);
      rig.bones.Chest.add(plate);

      if (isNear) {
        for (const pz of [-0.6, 0, 0.6]) {
          const pouch = registerMesh(
            new THREE.Mesh(
              this.getBoxGeo(0.38 * s, 0.72 * s, 0.42 * s),
              this.getTrimMat('#27272a', 0.78, 0.12)
            ),
            false
          );
          pouch.position.set(chestW * 0.84, dim.chestLen * 0.28, pz * s);
          rig.bones.Chest.add(pouch);
        }
      }
    } else if (archetype.topStyle === 'winter_coat') {
      // Quilted collar + lower coat skirt
      const collar = registerMesh(
        new THREE.Mesh(this.getCylGeo(0.88 * s, 0.98 * s, 0.75 * s, 10), topMat)
      );
      collar.position.set(0, dim.chestLen * 0.98, 0);
      rig.bones.Chest.add(collar);

      const coatTail = registerMesh(
        new THREE.Mesh(
          this.getCylGeo(pelvisW * 1.12, pelvisW * 1.24, 1.9 * s, segs),
          topMat
        )
      );
      coatTail.scale.set(0.75, 1, 1);
      coatTail.position.y = -0.75 * s;
      rig.bones.Hips.add(coatTail);
    } else if (archetype.topStyle === 'overalls') {
      for (const side of [-1, 1]) {
        const strap = registerMesh(
          new THREE.Mesh(this.getBoxGeo(chestW * 1.25, dim.chestLen * 0.92, 0.36 * s), bottomMat),
          false
        );
        strap.position.set(0, dim.chestLen * 0.55, side * 0.72 * s);
        rig.bones.Chest.add(strap);
      }
    } else if (archetype.topStyle === 'shirt_collar' && isNear) {
      const collar = registerMesh(
        new THREE.Mesh(this.getCylGeo(0.76 * s, 0.86 * s, 0.42 * s, 10), topMat),
        false
      );
      collar.position.set(0.05 * s, dim.chestLen * 0.96, 0);
      rig.bones.Chest.add(collar);
    }

    // =========================================================================
    // 3. NECK, SCULPTED HEAD, EYES, NOSE, MOUTH, EARS, HAIR & FACIAL HAIR
    // =========================================================================
    const neckMesh = registerMesh(
      new THREE.Mesh(
        this.getCylGeo(0.48 * s, 0.56 * s, dim.neckLen + 0.35 * s, isNear ? 10 : 6),
        skinMat
      )
    );
    neckMesh.position.y = dim.neckLen * 0.45;
    rig.bones.Neck.add(neckMesh);

    const hr = dim.headRadius;
    const headMesh = registerMesh(
      new THREE.Mesh(this.getSculptedHeadGeo(hr, isNear ? 14 : 8), skinMat)
    );
    headMesh.position.set(0.08 * s, hr * 0.86, 0);
    rig.bones.Head.add(headMesh);

    if (isNear) {
      this.attachFacialFeatures(rig.bones.Head, archetype, hr, s, skinMat, hairMat, registerMesh);
    }
    this.attachHairGeometry(rig.bones.Head, archetype, hr, s, hairMat, registerMesh);

    // =========================================================================
    // 4. ARMS & SCULPTED HANDS
    // =========================================================================
    const armR = (archetype.gender === 'female' ? 0.40 : 0.47) * buildFactor * s;
    const sleeveMat =
      archetype.topStyle === 'tshirt' || archetype.topStyle === 'tank_sport'
        ? skinMat
        : topMat;

    for (const isLeft of [true, false]) {
      const upperArmBone = isLeft ? rig.bones.LeftUpperArm : rig.bones.RightUpperArm;
      const foreArmBone = isLeft ? rig.bones.LeftForeArm : rig.bones.RightForeArm;
      const handBone = isLeft ? rig.bones.LeftHand : rig.bones.RightHand;

      // Shoulder deltoid cap
      const deltoidMat = archetype.topStyle === 'tank_sport' ? skinMat : topMat;
      const deltoid = registerMesh(
        new THREE.Mesh(this.getSphereGeo(armR * 1.18, 8, 8), deltoidMat)
      );
      upperArmBone.add(deltoid);

      // Short sleeve cuff if t-shirt
      if (archetype.topStyle === 'tshirt') {
        const sleeve = registerMesh(
          new THREE.Mesh(
            this.getTaperLimbGeo(armR * 1.16, armR * 1.12, dim.upperArmLen * 0.48, 8),
            topMat
          )
        );
        upperArmBone.add(sleeve);
      }

      const upperArmMesh = registerMesh(
        new THREE.Mesh(
          this.getTaperLimbGeo(armR * 1.08, armR * 0.9, dim.upperArmLen, isNear ? 10 : 6),
          archetype.topStyle === 'tshirt' ? skinMat : sleeveMat
        )
      );
      upperArmBone.add(upperArmMesh);

      // Elbow joint sphere
      const elbow = registerMesh(
        new THREE.Mesh(this.getSphereGeo(armR * 0.88, 8, 6), sleeveMat),
        false
      );
      foreArmBone.add(elbow);

      // Forearm
      const foreArmMesh = registerMesh(
        new THREE.Mesh(
          this.getTaperLimbGeo(armR * 0.88, armR * 0.68, dim.foreArmLen, isNear ? 10 : 6),
          archetype.topStyle === 'tshirt' || archetype.topStyle === 'tank_sport'
            ? skinMat
            : sleeveMat
        )
      );
      foreArmBone.add(foreArmMesh);

      // Sculpted Hand (palm + fingers + thumb)
      const palm = registerMesh(
        new THREE.Mesh(this.getBoxGeo(armR * 1.35, 0.72 * s, armR * 0.78), skinMat),
        false
      );
      palm.position.set(0.06 * s, -0.36 * s, 0);
      handBone.add(palm);

      if (isNear) {
        const fingers = registerMesh(
          new THREE.Mesh(this.getBoxGeo(armR * 1.18, 0.56 * s, armR * 0.65), skinMat),
          false
        );
        fingers.position.set(0.1 * s, -0.85 * s, 0);
        handBone.add(fingers);

        const thumb = registerMesh(
          new THREE.Mesh(this.getCapGeo(0.14 * s, 0.34 * s, 6), skinMat),
          false
        );
        thumb.position.set(0.32 * s, -0.45 * s, isLeft ? 0.22 * s : -0.22 * s);
        thumb.rotation.z = 0.4;
        handBone.add(thumb);
      }
    }

    // =========================================================================
    // 5. LEGS & SCULPTED FOOTWEAR
    // =========================================================================
    const thighR = (archetype.gender === 'female' ? 0.68 : 0.74) * buildFactor * s;
    const shinR = (archetype.gender === 'female' ? 0.50 : 0.56) * buildFactor * s;
    const shinLegMat =
      archetype.bottomStyle === 'shorts' || archetype.bottomStyle === 'skirt'
        ? skinMat
        : bottomMat;
    const thighLegMat = archetype.bottomStyle === 'skirt' ? skinMat : bottomMat;

    for (const isLeft of [true, false]) {
      const thighBone = isLeft ? rig.bones.LeftThigh : rig.bones.RightThigh;
      const shinBone = isLeft ? rig.bones.LeftShin : rig.bones.RightShin;
      const footBone = isLeft ? rig.bones.LeftFoot : rig.bones.RightFoot;

      const hipJoint = registerMesh(
        new THREE.Mesh(this.getSphereGeo(thighR * 1.02, 8, 6), thighLegMat),
        false
      );
      thighBone.add(hipJoint);

      const thighMesh = registerMesh(
        new THREE.Mesh(
          this.getTaperLimbGeo(thighR, thighR * 0.78, dim.thighLen, isNear ? 10 : 6),
          thighLegMat
        )
      );
      thighBone.add(thighMesh);

      const kneeJoint = registerMesh(
        new THREE.Mesh(this.getSphereGeo(shinR * 1.02, 8, 6), shinLegMat),
        false
      );
      shinBone.add(kneeJoint);

      const shinMesh = registerMesh(
        new THREE.Mesh(
          this.getTaperLimbGeo(shinR, shinR * 0.72, dim.shinLen, isNear ? 10 : 6),
          shinLegMat
        )
      );
      shinBone.add(shinMesh);

      // Sculpted Shoe / Boot (upper + toe box + dark sole tread)
      const shoeLen = (archetype.gender === 'female' ? 1.85 : 2.1) * s;
      const shoeW = 0.88 * s;
      const shoeH = archetype.shoeStyle.includes('boots') ? 1.05 * s : 0.68 * s;

      const sole = registerMesh(
        new THREE.Mesh(this.getBoxGeo(shoeLen, 0.24 * s, shoeW), soleMat),
        false
      );
      sole.position.set(shoeLen * 0.24, -dim.footHeight + 0.12 * s, 0);
      footBone.add(sole);

      const shoeUpper = registerMesh(
        new THREE.Mesh(this.getBoxGeo(shoeLen * 0.86, shoeH, shoeW * 0.94), shoeMat)
      );
      shoeUpper.position.set(shoeLen * 0.18, -dim.footHeight + 0.24 * s + shoeH * 0.5, 0);
      footBone.add(shoeUpper);

      if (isNear) {
        const toeBox = registerMesh(
          new THREE.Mesh(this.getSphereGeo(shoeW * 0.45, 8, 6), shoeMat),
          false
        );
        toeBox.scale.set(1.25, 0.7, 0.95);
        toeBox.position.set(shoeLen * 0.58, -dim.footHeight + 0.46 * s, 0);
        footBone.add(toeBox);
      }
    }

    // =========================================================================
    // 6. 3D ACCESSORIES (Hats, Helmets, Glasses, Backpacks, Belts, Scarf, etc.)
    // =========================================================================
    this.attachAccessories(
      rig,
      archetype,
      hr,
      chestW,
      pelvisW,
      s,
      isNear,
      registerMesh
    );

    return {
      rig,
      lod,
      archetypeId: archetype.id,
      bodyMaterials: [skinMat, topMat, bottomMat, hairMat, shoeMat],
      flashMeshes,
    };
  }

  private attachFacialFeatures(
    headBone: THREE.Bone,
    archetype: CharacterArchetype,
    hr: number,
    s: number,
    skinMat: THREE.MeshStandardMaterial,
    hairMat: THREE.MeshStandardMaterial,
    registerMesh: (m: THREE.Mesh, shadowCaster?: boolean) => THREE.Mesh
  ): void {
    const faceX = 0.08 * s + hr * 0.92;
    const eyeY = hr * 0.94;
    const eyeZ = hr * 0.34;

    const scleraMat = this.getTrimMat('#f8fafc', 0.2, 0.05);
    const irisMat = this.getTrimMat(archetype.eyeColor, 0.15, 0.1);
    const pupilMat = this.getTrimMat('#09090b', 0.1, 0.1);
    const lipMat = this.getTrimMat(archetype.lipColor, 0.55, 0.05);

    // Eyes (sclera + iris + pupil) & Eyebrows
    for (const side of [-1, 1]) {
      const sclera = registerMesh(
        new THREE.Mesh(this.getSphereGeo(0.16 * s, 7, 6), scleraMat),
        false
      );
      sclera.position.set(faceX - 0.02 * s, eyeY, side * eyeZ);
      headBone.add(sclera);

      const iris = registerMesh(
        new THREE.Mesh(this.getSphereGeo(0.095 * s, 6, 5), irisMat),
        false
      );
      iris.position.set(faceX + 0.08 * s, eyeY, side * eyeZ);
      headBone.add(iris);

      const pupil = registerMesh(
        new THREE.Mesh(this.getSphereGeo(0.05 * s, 5, 4), pupilMat),
        false
      );
      pupil.position.set(faceX + 0.13 * s, eyeY, side * eyeZ);
      headBone.add(pupil);

      const brow = registerMesh(
        new THREE.Mesh(this.getBoxGeo(0.08 * s, 0.07 * s, 0.30 * s), hairMat),
        false
      );
      brow.position.set(faceX + 0.05 * s, eyeY + 0.21 * s, side * eyeZ);
      brow.rotation.x = side * -0.08;
      headBone.add(brow);
    }

    // Sculpted Nose Bridge & Tip
    const nose = registerMesh(
      new THREE.Mesh(this.getCylGeo(0.06 * s, 0.14 * s, 0.38 * s, 7), skinMat),
      false
    );
    nose.rotation.z = -0.35;
    nose.position.set(faceX + 0.12 * s, eyeY - 0.20 * s, 0);
    headBone.add(nose);

    // Sculpted Mouth / Lips
    const lips = registerMesh(
      new THREE.Mesh(this.getCapGeo(0.065 * s, 0.26 * s, 6), lipMat),
      false
    );
    lips.rotation.x = Math.PI * 0.5;
    lips.position.set(faceX + 0.01 * s, eyeY - 0.52 * s, 0);
    headBone.add(lips);

    // Left & Right Ears
    for (const side of [-1, 1]) {
      const ear = registerMesh(
        new THREE.Mesh(this.getCylGeo(0.22 * s, 0.19 * s, 0.12 * s, 8), skinMat),
        false
      );
      ear.rotation.x = Math.PI * 0.5;
      ear.position.set(0.04 * s, eyeY - 0.08 * s, side * hr * 0.88);
      headBone.add(ear);
    }

    // Facial Hair (Beard / Mustache / Stubble)
    if (archetype.facialHair === 'mustache' || archetype.facialHair === 'beard') {
      const stache = registerMesh(
        new THREE.Mesh(this.getCapGeo(0.08 * s, 0.34 * s, 6), hairMat),
        false
      );
      stache.rotation.x = Math.PI * 0.5;
      stache.position.set(faceX + 0.05 * s, eyeY - 0.40 * s, 0);
      headBone.add(stache);
    }
    if (archetype.facialHair === 'beard') {
      const beard = registerMesh(
        new THREE.Mesh(this.getSphereGeo(hr * 0.72, 9, 7), hairMat),
        false
      );
      beard.scale.set(0.95, 0.72, 0.88);
      beard.position.set(0.22 * s, hr * 0.28, 0);
      headBone.add(beard);
    } else if (archetype.facialHair === 'stubble') {
      const stubbleMat = this.getTrimMat('#3f3f46', 0.9, 0.02);
      const jaw = registerMesh(
        new THREE.Mesh(this.getSphereGeo(hr * 0.74, 8, 6), stubbleMat),
        false
      );
      jaw.scale.set(0.96, 0.52, 0.86);
      jaw.position.set(0.18 * s, hr * 0.25, 0);
      headBone.add(jaw);
    }
  }

  private attachHairGeometry(
    headBone: THREE.Bone,
    archetype: CharacterArchetype,
    hr: number,
    s: number,
    hairMat: THREE.MeshStandardMaterial,
    registerMesh: (m: THREE.Mesh, shadowCaster?: boolean) => THREE.Mesh
  ): void {
    const style = archetype.hairStyle;
    if (style === 'none' || archetype.accessories.includes('moto_helmet')) return;

    const hx = 0.06 * s;
    const hy = hr * 0.98;

    if (style === 'buzz') {
      const cap = registerMesh(new THREE.Mesh(this.getSphereGeo(hr * 1.03, 10, 8), hairMat));
      cap.scale.set(1.02, 0.82, 0.88);
      cap.position.set(hx - 0.08 * s, hy + 0.16 * s, 0);
      headBone.add(cap);
    } else if (style === 'short_fade' || style === 'parted') {
      const cap = registerMesh(new THREE.Mesh(this.getSphereGeo(hr * 1.06, 10, 8), hairMat));
      cap.scale.set(1.06, 0.82, 0.91);
      cap.position.set(hx - 0.10 * s, hy + 0.22 * s, 0);
      headBone.add(cap);

      const topCrest = registerMesh(new THREE.Mesh(this.getBoxGeo(hr * 1.35, 0.42 * s, hr * 1.1), hairMat));
      topCrest.position.set(hx + 0.05 * s, hy + hr * 0.86, style === 'parted' ? 0.12 * s : 0);
      headBone.add(topCrest);
    } else if (style === 'messy') {
      const cap = registerMesh(new THREE.Mesh(this.getSphereGeo(hr * 1.08, 10, 8), hairMat));
      cap.scale.set(1.08, 0.86, 0.92);
      cap.position.set(hx - 0.08 * s, hy + 0.24 * s, 0);
      headBone.add(cap);

      for (let i = 0; i < 4; i++) {
        const tuft = registerMesh(
          new THREE.Mesh(this.getCapGeo(0.24 * s, 0.52 * s, 6), hairMat),
          false
        );
        tuft.position.set(hx + (i - 1.2) * 0.35 * s, hy + hr * 0.88, ((i % 2) * 2 - 1) * 0.3 * s);
        tuft.rotation.z = -0.35 + i * 0.18;
        headBone.add(tuft);
      }
    } else if (style === 'elder_receding') {
      // Side & back horseshoe crown leaving high forehead
      const rim = registerMesh(new THREE.Mesh(this.getCylGeo(hr * 0.96, hr * 0.96, 0.55 * s, 10), hairMat));
      rim.scale.set(0.95, 1, 0.88);
      rim.position.set(hx - 0.25 * s, hy + 0.12 * s, 0);
      headBone.add(rim);
    } else if (style === 'ponytail') {
      const cap = registerMesh(new THREE.Mesh(this.getSphereGeo(hr * 1.05, 10, 8), hairMat));
      cap.scale.set(1.06, 0.86, 0.9);
      cap.position.set(hx - 0.08 * s, hy + 0.22 * s, 0);
      headBone.add(cap);

      const tail = registerMesh(new THREE.Mesh(this.getCapGeo(0.34 * s, 1.5 * s, 7), hairMat));
      tail.rotation.z = -0.45;
      tail.position.set(hx - hr * 1.08, hy - 0.25 * s, 0);
      headBone.add(tail);
    } else if (style === 'bun') {
      const cap = registerMesh(new THREE.Mesh(this.getSphereGeo(hr * 1.05, 10, 8), hairMat));
      cap.scale.set(1.05, 0.84, 0.9);
      cap.position.set(hx - 0.08 * s, hy + 0.22 * s, 0);
      headBone.add(cap);

      const bun = registerMesh(new THREE.Mesh(this.getSphereGeo(0.55 * s, 8, 7), hairMat));
      bun.position.set(hx - hr * 0.98, hy + 0.35 * s, 0);
      headBone.add(bun);
    } else if (style === 'bob' || style === 'long_wavy') {
      const cap = registerMesh(new THREE.Mesh(this.getSphereGeo(hr * 1.08, 10, 8), hairMat));
      cap.scale.set(1.06, 0.88, 0.94);
      cap.position.set(hx - 0.10 * s, hy + 0.22 * s, 0);
      headBone.add(cap);

      const curtainLen = style === 'long_wavy' ? 2.4 * s : 1.35 * s;
      const curtain = registerMesh(
        new THREE.Mesh(this.getCylGeo(hr * 0.95, hr * 1.06, curtainLen, 10), hairMat)
      );
      curtain.scale.set(0.88, 1, 0.95);
      curtain.position.set(hx - 0.35 * s, hy - curtainLen * 0.38, 0);
      headBone.add(curtain);
    } else if (style === 'curly') {
      const dome = registerMesh(new THREE.Mesh(this.getSphereGeo(hr * 1.18, 10, 8), hairMat));
      dome.scale.set(1.04, 0.94, 0.98);
      dome.position.set(hx - 0.10 * s, hy + 0.28 * s, 0);
      headBone.add(dome);
    }
  }

  private attachAccessories(
    rig: StandardizedHumanRig,
    archetype: CharacterArchetype,
    hr: number,
    chestW: number,
    pelvisW: number,
    s: number,
    isNear: boolean,
    registerMesh: (m: THREE.Mesh, shadowCaster?: boolean) => THREE.Mesh
  ): void {
    const acc = new Set(archetype.accessories);
    const dim = rig.dimensions;

    // Eyewear
    if ((acc.has('glasses') || acc.has('sunglasses')) && isNear) {
      const isSun = acc.has('sunglasses');
      const lensMat = this.getTrimMat(isSun ? '#09090b' : '#bae6fd', 0.12, 0.72);
      const frameMat = this.getTrimMat('#18181b', 0.4, 0.4);
      const gx = 0.08 * s + hr * 1.02;
      const gy = hr * 0.95;

      const bridge = registerMesh(new THREE.Mesh(this.getBoxGeo(0.06 * s, 0.07 * s, 0.28 * s), frameMat), false);
      bridge.position.set(gx, gy, 0);
      rig.bones.Head.add(bridge);

      for (const side of [-1, 1]) {
        const lens = registerMesh(
          new THREE.Mesh(this.getBoxGeo(0.08 * s, 0.26 * s, 0.38 * s), lensMat),
          false
        );
        lens.position.set(gx, gy, side * hr * 0.34);
        rig.bones.Head.add(lens);
      }
    }

    // Headgear
    const hatCol = archetype.hatColor ?? '#1e293b';
    const hatMat = this.getTrimMat(hatCol, 0.58, 0.1);
    const hy = hr * 1.48;

    if (acc.has('cap') || acc.has('police_cap') || acc.has('visor')) {
      if (!acc.has('visor')) {
        const crown = registerMesh(new THREE.Mesh(this.getSphereGeo(hr * 1.09, 10, 7), hatMat));
        crown.scale.set(1.06, 0.65, 0.94);
        crown.position.set(0.04 * s, hy - 0.1 * s, 0);
        rig.bones.Head.add(crown);
      }
      const brim = registerMesh(
        new THREE.Mesh(this.getBoxGeo(1.05 * s, 0.12 * s, hr * 1.68), hatMat),
        false
      );
      brim.position.set(hr * 0.95, hy - 0.28 * s, 0);
      brim.rotation.z = -0.14;
      rig.bones.Head.add(brim);

      if (acc.has('police_cap') && isNear) {
        const badge = registerMesh(
          new THREE.Mesh(this.getBoxGeo(0.14 * s, 0.28 * s, 0.28 * s), this.getTrimMat('#facc15', 0.25, 0.85)),
          false
        );
        badge.position.set(hr * 1.08, hy + 0.06 * s, 0);
        rig.bones.Head.add(badge);
      }
    } else if (acc.has('tactical_helmet')) {
      const helmet = registerMesh(new THREE.Mesh(this.getSphereGeo(hr * 1.22, 10, 8), hatMat));
      helmet.scale.set(1.08, 0.84, 0.98);
      helmet.position.set(0.02 * s, hy - 0.15 * s, 0);
      rig.bones.Head.add(helmet);
    } else if (acc.has('fire_helmet')) {
      const shell = registerMesh(new THREE.Mesh(this.getSphereGeo(hr * 1.24, 10, 8), hatMat));
      shell.scale.set(1.1, 0.78, 0.98);
      shell.position.set(0, hy - 0.12 * s, 0);
      rig.bones.Head.add(shell);

      // Rear neck guard brim
      const guard = registerMesh(
        new THREE.Mesh(this.getBoxGeo(1.35 * s, 0.16 * s, hr * 2.1), hatMat),
        false
      );
      guard.position.set(-0.45 * s, hy - 0.35 * s, 0);
      guard.rotation.z = 0.28;
      rig.bones.Head.add(guard);

      // Gold front shield
      const shield = registerMesh(
        new THREE.Mesh(this.getBoxGeo(0.18 * s, 0.45 * s, 0.48 * s), this.getTrimMat('#facc15', 0.3, 0.65)),
        false
      );
      shield.position.set(hr * 1.22, hy + 0.08 * s, 0);
      rig.bones.Head.add(shield);
    } else if (acc.has('hard_hat')) {
      const dome = registerMesh(new THREE.Mesh(this.getSphereGeo(hr * 1.18, 10, 8), hatMat));
      dome.scale.set(1.08, 0.72, 0.98);
      dome.position.set(0.02 * s, hy - 0.14 * s, 0);
      rig.bones.Head.add(dome);

      const rim = registerMesh(new THREE.Mesh(this.getCylGeo(hr * 1.32, hr * 1.35, 0.12 * s, 12), hatMat));
      rim.position.set(0.06 * s, hy - 0.32 * s, 0);
      rig.bones.Head.add(rim);
    } else if (acc.has('beanie')) {
      const beanie = registerMesh(new THREE.Mesh(this.getSphereGeo(hr * 1.12, 10, 8), hatMat));
      beanie.scale.set(1.05, 0.85, 0.94);
      beanie.position.set(-0.04 * s, hy - 0.12 * s, 0);
      rig.bones.Head.add(beanie);
    } else if (acc.has('moto_helmet')) {
      const shellMat = this.getTrimMat(hatCol, 0.16, 0.28);
      const visorMat = this.getTrimMat('#09090b', 0.08, 0.88);
      const stripeMat = this.getTrimMat(archetype.topAccentColor || '#f8fafc', 0.24, 0.2);

      // Glossy full-face shell enclosing the cranium
      const shell = registerMesh(new THREE.Mesh(this.getSphereGeo(hr * 1.32, 12, 9), shellMat));
      shell.scale.set(1.14, 1.04, 1.06);
      shell.position.set(0.05 * s, hr * 1.02, 0);
      rig.bones.Head.add(shell);

      // Protective front chin guard
      const chin = registerMesh(
        new THREE.Mesh(this.getBoxGeo(hr * 0.95, hr * 0.56, hr * 1.56), shellMat),
        false
      );
      chin.position.set(hr * 0.86, hr * 0.44, 0);
      chin.rotation.z = -0.15;
      rig.bones.Head.add(chin);

      // Curved dark smoked visor wrapping across eye line (+X forward)
      const visorGeo = this.getGeo(`moto_visor_${hr.toFixed(2)}`, () => {
        const g = new THREE.CylinderGeometry(
          hr * 1.24,
          hr * 1.28,
          hr * 0.66,
          12,
          1,
          true,
          -Math.PI * 0.36,
          Math.PI * 0.72
        );
        g.rotateY(Math.PI * 0.5);
        return g;
      });
      const visor = registerMesh(new THREE.Mesh(visorGeo, visorMat), false);
      visor.position.set(0.16 * s, hr * 0.98, 0);
      rig.bones.Head.add(visor);

      // Center racing stripe across helmet crown
      const stripe = registerMesh(
        new THREE.Mesh(this.getBoxGeo(hr * 1.98, hr * 0.16, hr * 0.26), stripeMat),
        false
      );
      stripe.position.set(-0.02 * s, hr * 2.28, 0);
      rig.bones.Head.add(stripe);
    }

    if (acc.has('headphones') && isNear) {
      const hpMat = this.getTrimMat('#0f172a', 0.35, 0.55);
      const band = registerMesh(
        new THREE.Mesh(new THREE.TorusGeometry(hr * 1.08, 0.10 * s, 6, 14, Math.PI), hpMat),
        false
      );
      band.rotation.y = Math.PI * 0.5;
      band.position.set(0, hr * 1.05, 0);
      rig.bones.Head.add(band);

      for (const side of [-1, 1]) {
        const cup = registerMesh(new THREE.Mesh(this.getCylGeo(0.36 * s, 0.36 * s, 0.24 * s, 8), hpMat), false);
        cup.rotation.x = Math.PI * 0.5;
        cup.position.set(0, hr * 0.92, side * hr * 1.02);
        rig.bones.Head.add(cup);
      }
    }

    if (acc.has('bandana') && isNear) {
      const bandMat = this.getTrimMat('#b91c1c', 0.82, 0.04);
      const mask = registerMesh(new THREE.Mesh(this.getCylGeo(hr * 0.92, hr * 0.84, 0.7 * s, 10), bandMat), false);
      mask.position.set(0.14 * s, hr * 0.42, 0);
      rig.bones.Head.add(mask);
    }

    // Chest / Neck Accessories
    if (acc.has('tie') && isNear) {
      const tieMat = this.getTrimMat('#991b1b', 0.55, 0.1);
      const tie = registerMesh(new THREE.Mesh(this.getBoxGeo(0.12 * s, 1.8 * s, 0.32 * s), tieMat), false);
      tie.position.set(chestW * 0.72, dim.chestLen * 0.58, 0);
      rig.bones.Chest.add(tie);
    }

    if (acc.has('scarf')) {
      const scarfMat = this.getTrimMat('#e11d48', 0.88, 0.02);
      const ring = registerMesh(new THREE.Mesh(this.getCylGeo(0.86 * s, 0.94 * s, 0.65 * s, 10), scarfMat));
      ring.position.set(0.05 * s, dim.chestLen * 0.96, 0);
      rig.bones.Chest.add(ring);
    }

    if (acc.has('reflective_vest')) {
      const vestMat = this.getFabricMat('#f97316', '#f8fafc', 'reflective_band', 0.62, 0.08);
      const vest = registerMesh(
        new THREE.Mesh(this.getBoxGeo(chestW * 1.46, dim.chestLen * 0.92, chestW * 1.72), vestMat)
      );
      vest.position.set(0, dim.chestLen * 0.5, 0);
      rig.bones.Chest.add(vest);
    }

    if (acc.has('stethoscope') && isNear) {
      const stMat = this.getTrimMat('#0f172a', 0.4, 0.4);
      const loop = registerMesh(
        new THREE.Mesh(new THREE.TorusGeometry(0.74 * s, 0.09 * s, 6, 12), stMat),
        false
      );
      loop.rotation.x = Math.PI * 0.42;
      loop.position.set(0.28 * s, dim.chestLen * 0.92, 0);
      rig.bones.Chest.add(loop);
    }

    // Backpacks & Delivery Thermal Bags
    if (acc.has('backpack') || acc.has('delivery_bag')) {
      const isDelivery = acc.has('delivery_bag');
      const bagMat = this.getTrimMat(archetype.backpackColor ?? '#334155', 0.72, 0.08);
      const bw = isDelivery ? 2.4 * s : 1.35 * s;
      const bh = isDelivery ? 2.8 * s : 2.35 * s;
      const bd = isDelivery ? 2.4 * s : 1.75 * s;
      const bag = registerMesh(new THREE.Mesh(this.getBoxGeo(bw, bh, bd), bagMat));
      bag.position.set(-chestW * 0.72 - bw * 0.42, dim.chestLen * 0.46, 0);
      rig.bones.Chest.add(bag);
    }

    if (acc.has('shoulder_bag')) {
      const bagMat = this.getTrimMat('#451a03', 0.52, 0.14);
      const pouch = registerMesh(new THREE.Mesh(this.getBoxGeo(1.1 * s, 1.3 * s, 0.55 * s), bagMat));
      pouch.position.set(0.1 * s, -0.3 * s, pelvisW * 0.95);
      rig.bones.Hips.add(pouch);
    }

    // Duty / Tool Belts
    if (acc.has('duty_belt') || acc.has('tool_belt')) {
      const beltMat = this.getTrimMat('#09090b', 0.55, 0.2);
      const belt = registerMesh(
        new THREE.Mesh(this.getBoxGeo(pelvisW * 1.54, 0.46 * s, pelvisW * 1.96), beltMat),
        false
      );
      belt.position.set(0, 0.18 * s, 0);
      rig.bones.Hips.add(belt);

      if (isNear) {
        const holster = registerMesh(
          new THREE.Mesh(this.getBoxGeo(0.42 * s, 0.78 * s, 0.35 * s), beltMat),
          false
        );
        holster.position.set(0.15 * s, -0.2 * s, pelvisW * 1.05);
        rig.bones.Hips.add(holster);
      }
    }
  }

  getWeaponPropClone(kind: CharacterWeaponProp): THREE.Group | null {
    if (kind === 'none') return null;
    let tpl = this.weaponTemplateCache.get(kind);
    if (!tpl) {
      tpl = new THREE.Group();
      const gunMetal = this.getTrimMat('#1e293b', 0.32, 0.82);
      const woodMat = this.getTrimMat('#78350f', 0.78, 0.05);
      if (kind === 'pistol') {
        const slide = new THREE.Mesh(this.getBoxGeo(1.65, 0.34, 0.24), gunMetal);
        slide.position.set(0.65, 0.1, 0);
        const grip = new THREE.Mesh(this.getBoxGeo(0.4, 0.68, 0.22), woodMat);
        grip.position.set(0.1, -0.25, 0);
        grip.rotation.z = -0.25;
        tpl.add(slide, grip);
      } else if (kind === 'smg') {
        const body = new THREE.Mesh(this.getBoxGeo(2.4, 0.45, 0.3), gunMetal);
        body.position.set(0.85, 0.05, 0);
        const mag = new THREE.Mesh(this.getBoxGeo(0.28, 0.9, 0.2), gunMetal);
        mag.position.set(1.1, -0.5, 0);
        tpl.add(body, mag);
      } else if (kind === 'shotgun') {
        const barrel = new THREE.Mesh(this.getBoxGeo(4.1, 0.3, 0.28), gunMetal);
        barrel.position.set(1.4, 0.08, 0);
        const stock = new THREE.Mesh(this.getBoxGeo(1.5, 0.45, 0.28), woodMat);
        stock.position.set(-0.35, -0.05, 0);
        tpl.add(barrel, stock);
      } else if (kind === 'bat') {
        const bat = new THREE.Mesh(this.getCylGeo(0.24, 0.12, 4.2, 8), woodMat);
        bat.rotation.z = -Math.PI * 0.5;
        bat.position.set(1.8, 0, 0);
        tpl.add(bat);
      }
      this.weaponTemplateCache.set(kind, tpl);
    }
    return tpl.clone();
  }

  buildUmbrellaMesh(colorHex: number): THREE.Group {
    const g = new THREE.Group();
    const gripMat = this.getTrimMat('#292524', 0.78, 0.06);
    const shaftMat = this.getTrimMat('#94a3b8', 0.28, 0.78);
    const ribMat = this.getTrimMat('#1e293b', 0.45, 0.55);
    const canopyMat = this.getMat(
      `umb_canopy_${colorHex}`,
      () =>
        new THREE.MeshStandardMaterial({
          color: colorHex,
          roughness: 0.48,
          metalness: 0.05,
          side: THREE.DoubleSide,
        })
    );

    // Ergonomic grip seated inside hand origin (0,0,0) + bottom pommel
    const grip = new THREE.Mesh(this.getCylGeo(0.16, 0.17, 1.15, 8), gripMat);
    grip.position.y = -0.15;
    grip.userData.sharedMat = true;

    const pommel = new THREE.Mesh(this.getSphereGeo(0.22, 8, 6), gripMat);
    pommel.position.y = -0.74;
    pommel.userData.sharedMat = true;

    // Brushed steel shaft rising cleanly above head clearance (~9u above chest/shoulder hand height)
    const shaft = new THREE.Mesh(this.getCylGeo(0.095, 0.095, 8.75, 8), shaftMat);
    shaft.position.y = 4.72;
    shaft.userData.sharedMat = true;

    // Curved 10-panel domed canopy (apex y=8.95 -> rim y=7.35, radius 5.85)
    const canopyGeo = this.getGeo('umb_canopy_dome_v2', () => {
      const pts: THREE.Vector2[] = [
        new THREE.Vector2(0.02, 8.98),
        new THREE.Vector2(1.25, 8.86),
        new THREE.Vector2(2.65, 8.58),
        new THREE.Vector2(4.05, 8.15),
        new THREE.Vector2(5.15, 7.68),
        new THREE.Vector2(5.85, 7.32),
      ];
      const lathe = new THREE.LatheGeometry(pts, 10);
      lathe.computeVertexNormals();
      return lathe;
    });
    const canopy = new THREE.Mesh(canopyGeo, canopyMat);
    canopy.castShadow = true;
    canopy.receiveShadow = true;
    canopy.userData.sharedMat = true;

    // Top metal ferrule & tip finial
    const tip = new THREE.Mesh(this.getCylGeo(0.05, 0.16, 0.65, 8), shaftMat);
    tip.position.y = 9.25;
    tip.userData.sharedMat = true;

    g.add(grip, pommel, shaft, canopy, tip);

    // Radial under-canopy ribs
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const rib = new THREE.Mesh(this.getBoxGeo(5.65, 0.06, 0.07), ribMat);
      rib.position.set(Math.cos(a) * 2.8, 7.98, Math.sin(a) * 2.8);
      rib.rotation.y = -a;
      rib.rotation.z = -0.24;
      rib.userData.sharedMat = true;
      g.add(rib);
    }

    return g;
  }

  disposeAll(): void {
    this.geoCache.forEach((g) => g.dispose());
    this.geoCache.clear();
    this.matCache.forEach((m) => m.dispose());
    this.matCache.clear();
    this.weaponTemplateCache.clear();
    humanTextureFactory.disposeAll();
  }
}

export const humanModelBuilder = new HumanModelBuilderService();
