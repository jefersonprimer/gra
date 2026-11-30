import * as THREE from 'three';
import { resolveCharacterArchetype } from './CharacterCatalog';
import type {
  BloodBurstEvent,
  CharacterAnimId,
  CharacterLod,
  CharacterRenderState,
  CharacterWeaponProp,
} from './CharacterTypes';
import { humanModelBuilder, type BuiltHumanModel } from './HumanModelBuilder';
import { sharedAnimationLibrary } from './AnimationLibrary';

const MAX_RIGGED_NEAR = 56;
const MAX_POOL_PER_KEY = 10;
const MAX_NEW_BUILDS_PER_FRAME = 8;
const MAX_SHADOW_INSTANCES = 140;
const MAX_FAR_PROXIES = 160;
const MAX_BLOOD_DROPLETS = 160;
const MAX_BLOOD_POOLS = 96;

// Scene visual scale aligning ~17.6u base rig with ~14.5u cars, ~19.5u walls, and ~27.5u doorways (~1.76m human)
const CHAR_SCALE_XZ = 1.04;
const CHAR_SCALE_Y = 1.0;

const ONE_SHOT_ANIMS = new Set<CharacterAnimId>([
  'death_front',
  'death_back',
  'death_left',
  'death_right',
  'stand_up',
  'enter_vehicle',
  'exit_vehicle',
  'melee_punch',
  'hit_front',
  'hit_back',
  'hit_left',
  'hit_right',
]);

interface ActiveCharacterSlot {
  poolKey: string;
  model: BuiltHumanModel;
  originalMeshMats: THREE.Material[];
  mixer: THREE.AnimationMixer;
  actions: Map<CharacterAnimId, THREE.AnimationAction>;
  currentAnim: CharacterAnimId;
  wasHitFlash: boolean;
  attachedWeapon: CharacterWeaponProp;
  weaponObj: THREE.Group | null;
  attachedUmbrellaColor: number | null;
  umbrellaObj: THREE.Group | null;
  farAnimAccum: number;
}

interface BloodDroplet {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  scale: number;
  life: number;
}

interface BloodPool {
  active: boolean;
  x: number;
  z: number;
  rotY: number;
  targetScale: number;
  age: number;
  maxAge: number;
}

// Pre-allocated scratch math objects (zero GC churn per frame)
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _rootWorldQ = new THREE.Quaternion();
const _sockWorldQ = new THREE.Quaternion();
const _umbDesiredWorldQ = new THREE.Quaternion();
const _umbCarryTiltQ = new THREE.Quaternion().setFromEuler(
  new THREE.Euler(0.12, 0, 0.14, 'XYZ')
);

export class CharacterRenderer3D {
  private container: THREE.Group;
  private castShadow: boolean;
  private activeById = new Map<string, ActiveCharacterSlot>();
  private poolByKey = new Map<string, ActiveCharacterSlot[]>();
  private hitFlashMat: THREE.MeshStandardMaterial;

  // Instanced ground contact shadows (1 draw call)
  private shadowGeo: THREE.BufferGeometry;
  private shadowMat: THREE.MeshBasicMaterial;
  private shadowMesh: THREE.InstancedMesh;

  // Instanced distant pedestrian proxies (1 draw call)
  private proxyGeo: THREE.BufferGeometry;
  private proxyMat: THREE.MeshStandardMaterial;
  private proxyMesh: THREE.InstancedMesh;

  // Instanced 3D blood droplets & ground pools (2 draw calls)
  private dropletGeo: THREE.BufferGeometry;
  private dropletMat: THREE.MeshBasicMaterial;
  private dropletMesh: THREE.InstancedMesh;
  private droplets: BloodDroplet[] = [];
  private dropletCursor = 0;

  private poolGeo: THREE.BufferGeometry;
  private poolMat: THREE.MeshBasicMaterial;
  private poolMesh: THREE.InstancedMesh;
  private pools: BloodPool[] = [];
  private poolCursor = 0;

  constructor(parentGroup: THREE.Group, castShadow: boolean) {
    this.container = new THREE.Group();
    this.container.name = 'Characters3D';
    parentGroup.add(this.container);
    this.castShadow = castShadow;

    this.hitFlashMat = new THREE.MeshStandardMaterial({
      color: 0xf87171,
      emissive: 0xdc2626,
      emissiveIntensity: 0.95,
      roughness: 0.55,
      metalness: 0.05,
    });

    // 1. Contact Shadow InstancedMesh
    this.shadowGeo = new THREE.CircleGeometry(4.0, 12);
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.shadowMat = new THREE.MeshBasicMaterial({
      color: 0x05080f,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    });
    this.shadowMesh = new THREE.InstancedMesh(this.shadowGeo, this.shadowMat, MAX_SHADOW_INSTANCES);
    this.shadowMesh.frustumCulled = false;
    this.shadowMesh.count = 0;
    this.container.add(this.shadowMesh);

    // 2. Distant LOD Proxy InstancedMesh (matches ~17.6u standing human silhouette)
    this.proxyGeo = new THREE.CapsuleGeometry(2.15, 13.3, 4, 7);
    this.proxyGeo.translate(0, 8.8, 0);
    this.proxyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.85,
      metalness: 0.05,
    });
    this.proxyMesh = new THREE.InstancedMesh(this.proxyGeo, this.proxyMat, MAX_FAR_PROXIES);
    this.proxyMesh.frustumCulled = false;
    this.proxyMesh.count = 0;
    this.container.add(this.proxyMesh);

    // 3. Blood Droplets InstancedMesh
    this.dropletGeo = new THREE.SphereGeometry(0.45, 5, 4);
    this.dropletMat = new THREE.MeshBasicMaterial({ color: 0x991b1b });
    this.dropletMesh = new THREE.InstancedMesh(this.dropletGeo, this.dropletMat, MAX_BLOOD_DROPLETS);
    this.dropletMesh.frustumCulled = false;
    this.dropletMesh.count = 0;
    this.container.add(this.dropletMesh);
    for (let i = 0; i < MAX_BLOOD_DROPLETS; i++) {
      this.droplets.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        scale: 1,
        life: 0,
      });
    }

    // 4. Blood Ground Pools InstancedMesh
    this.poolGeo = new THREE.CircleGeometry(1.0, 12);
    this.poolGeo.rotateX(-Math.PI / 2);
    this.poolMat = new THREE.MeshBasicMaterial({
      color: 0x6b0f12,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    this.poolMesh = new THREE.InstancedMesh(this.poolGeo, this.poolMat, MAX_BLOOD_POOLS);
    this.poolMesh.frustumCulled = false;
    this.poolMesh.count = 0;
    this.container.add(this.poolMesh);
    for (let i = 0; i < MAX_BLOOD_POOLS; i++) {
      this.pools.push({
        active: false,
        x: 0,
        z: 0,
        rotY: 0,
        targetScale: 1,
        age: 0,
        maxAge: 18,
      });
    }
  }

  private acquireSlot(
    archetypeId: string,
    lod: CharacterLod,
    allowNewBuild: boolean
  ): { slot: ActiveCharacterSlot | null; didBuild: boolean } {
    const resolved = resolveCharacterArchetype(archetypeId);
    const poolKey = `${resolved.id}|${lod}`;
    const list = this.poolByKey.get(poolKey);
    if (list && list.length > 0) {
      const reused = list.pop()!;
      reused.model.rig.root.visible = true;
      reused.model.rig.rigRoot.rotation.set(0, 0, 0);
      reused.model.rig.rigRoot.position.set(0, 0, 0);
      return { slot: reused, didBuild: false };
    }

    if (!allowNewBuild) {
      return { slot: null, didBuild: false };
    }

    const model = humanModelBuilder.buildHumanModel(resolved, lod, this.castShadow);
    model.rig.root.scale.set(CHAR_SCALE_XZ, CHAR_SCALE_Y, CHAR_SCALE_XZ);
    const originalMeshMats = model.flashMeshes.map((m) => m.material as THREE.Material);
    this.container.add(model.rig.root);

    const mixer = new THREE.AnimationMixer(model.rig.rigRoot);
    const actions = new Map<CharacterAnimId, THREE.AnimationAction>();
    const idleClip = sharedAnimationLibrary.getClip('idle');
    const idleAction = mixer.clipAction(idleClip);
    idleAction.play();
    actions.set('idle', idleAction);

    const slot: ActiveCharacterSlot = {
      poolKey,
      model,
      originalMeshMats,
      mixer,
      actions,
      currentAnim: 'idle',
      wasHitFlash: false,
      attachedWeapon: 'none',
      weaponObj: null,
      attachedUmbrellaColor: null,
      umbrellaObj: null,
      farAnimAccum: 0,
    };
    return { slot, didBuild: true };
  }

  private releaseSlot(slot: ActiveCharacterSlot): void {
    slot.model.rig.root.visible = false;
    slot.model.rig.bones.Hips.position.set(0, 0, 0);

    if (slot.wasHitFlash) {
      for (let i = 0; i < slot.model.flashMeshes.length; i++) {
        slot.model.flashMeshes[i].material = slot.originalMeshMats[i];
      }
      slot.wasHitFlash = false;
    }

    this.detachWeapon(slot);
    this.detachUmbrella(slot);

    let list = this.poolByKey.get(slot.poolKey);
    if (!list) {
      list = [];
      this.poolByKey.set(slot.poolKey, list);
    }
    if (list.length < MAX_POOL_PER_KEY) {
      list.push(slot);
    } else {
      this.container.remove(slot.model.rig.root);
      slot.mixer.stopAllAction();
      slot.mixer.uncacheRoot(slot.model.rig.rigRoot);
    }
  }

  private getOrCreateAction(slot: ActiveCharacterSlot, animId: CharacterAnimId): THREE.AnimationAction {
    let action = slot.actions.get(animId);
    if (!action) {
      const clip = sharedAnimationLibrary.getClip(animId);
      action = slot.mixer.clipAction(clip);
      if (ONE_SHOT_ANIMS.has(animId)) {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      } else {
        action.setLoop(THREE.LoopRepeat, Infinity);
        action.clampWhenFinished = false;
      }
      slot.actions.set(animId, action);
    }
    return action;
  }

  private transitionAnim(slot: ActiveCharacterSlot, nextAnim: CharacterAnimId, timeScale: number): void {
    const targetAction = this.getOrCreateAction(slot, nextAnim);
    targetAction.timeScale = timeScale;

    if (slot.currentAnim === nextAnim) {
      if (!targetAction.isRunning() && !ONE_SHOT_ANIMS.has(nextAnim)) {
        targetAction.play();
      }
      return;
    }

    const prevAction = slot.actions.get(slot.currentAnim);
    targetAction.reset();
    targetAction.play();

    if (prevAction && prevAction !== targetAction) {
      const fadeSec =
        nextAnim.startsWith('death_') || nextAnim.startsWith('hit_') || nextAnim === 'melee_punch'
          ? 0.09
          : 0.16;
      prevAction.crossFadeTo(targetAction, fadeSec, false);
    }
    slot.currentAnim = nextAnim;
  }

  private syncWeaponAttachment(slot: ActiveCharacterSlot, weaponProp: CharacterWeaponProp): void {
    if (slot.attachedWeapon === weaponProp) return;
    this.detachWeapon(slot);
    slot.attachedWeapon = weaponProp;
    if (weaponProp === 'none') return;
    const obj = humanModelBuilder.getWeaponPropClone(weaponProp);
    if (obj) {
      slot.model.rig.rightHandSocket.add(obj);
      slot.weaponObj = obj;
    }
  }

  private detachWeapon(slot: ActiveCharacterSlot): void {
    if (slot.weaponObj) {
      slot.weaponObj.parent?.remove(slot.weaponObj);
      slot.weaponObj = null;
    }
    slot.attachedWeapon = 'none';
  }

  private syncUmbrellaAttachment(slot: ActiveCharacterSlot, carry: boolean, colorHex: number): void {
    if (!carry) {
      this.detachUmbrella(slot);
      return;
    }
    if (slot.attachedUmbrellaColor === colorHex && slot.umbrellaObj) return;
    this.detachUmbrella(slot);
    const umb = humanModelBuilder.buildUmbrellaMesh(colorHex);
    const heightScale = Math.max(0.94, slot.model.rig.dimensions.totalHeight / 17.6);
    umb.position.set(0.12, 0.05, 0);
    umb.scale.setScalar(heightScale);
    slot.model.rig.leftHandSocket.add(umb);
    slot.umbrellaObj = umb;
    slot.attachedUmbrellaColor = colorHex;
  }

  private detachUmbrella(slot: ActiveCharacterSlot): void {
    if (slot.umbrellaObj) {
      slot.umbrellaObj.parent?.remove(slot.umbrellaObj);
      slot.umbrellaObj.traverse((child) => {
        if ((child as THREE.Mesh).isMesh && !child.userData?.sharedMat) {
          const mat = (child as THREE.Mesh).material;
          if (mat instanceof THREE.Material && child !== slot.umbrellaObj?.children[0]) {
            mat.dispose();
          }
        }
      });
      slot.umbrellaObj = null;
    }
    slot.attachedUmbrellaColor = null;
  }

  spawnBloodBursts(events: BloodBurstEvent[]): void {
    for (let e = 0; e < events.length; e++) {
      const ev = events[e];
      const count = Math.min(22, Math.max(4, Math.round(ev.intensity * 14)));
      for (let i = 0; i < count; i++) {
        const d = this.droplets[this.dropletCursor];
        this.dropletCursor = (this.dropletCursor + 1) % MAX_BLOOD_DROPLETS;
        const spread = (Math.random() - 0.5) * 1.35;
        const baseAngle = Math.atan2(ev.dirY, ev.dirX) + spread;
        const speed = (28 + Math.random() * 88) * ev.intensity;
        d.active = true;
        d.x = ev.x + (Math.random() - 0.5) * 3;
        d.y = ev.zHeight + Math.random() * 3;
        d.z = ev.y + (Math.random() - 0.5) * 3;
        d.vx = Math.cos(baseAngle) * speed;
        d.vz = Math.sin(baseAngle) * speed;
        d.vy = 45 + Math.random() * 85 * ev.intensity;
        d.scale = 0.55 + Math.random() * 0.75 * Math.min(1.4, ev.intensity);
        d.life = 1.6;
      }

      // Immediate ground pool anchor
      this.spawnGroundPool(
        ev.x + ev.dirX * (4 + Math.random() * 6),
        ev.y + ev.dirY * (4 + Math.random() * 6),
        2.6 + ev.intensity * 3.8
      );
    }
  }

  private spawnGroundPool(x: number, z: number, targetScale: number): void {
    const p = this.pools[this.poolCursor];
    this.poolCursor = (this.poolCursor + 1) % MAX_BLOOD_POOLS;
    p.active = true;
    p.x = x;
    p.z = z;
    p.rotY = Math.random() * Math.PI * 2;
    p.targetScale = targetScale;
    p.age = 0;
    p.maxAge = 18;
  }

  private updateBloodVfx(dt: number): void {
    let dropletCount = 0;
    for (let i = 0; i < MAX_BLOOD_DROPLETS; i++) {
      const d = this.droplets[i];
      if (!d.active) continue;
      d.life -= dt;
      d.vy -= 440 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      if (d.y <= 0.16) {
        d.active = false;
        if (Math.random() < 0.42) {
          this.spawnGroundPool(d.x, d.z, 1.4 + d.scale * 1.9);
        }
        continue;
      }
      if (d.life <= 0) {
        d.active = false;
        continue;
      }
      _dummy.position.set(d.x, d.y, d.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.setScalar(d.scale);
      _dummy.updateMatrix();
      this.dropletMesh.setMatrixAt(dropletCount++, _dummy.matrix);
    }
    this.dropletMesh.count = dropletCount;
    if (dropletCount > 0) this.dropletMesh.instanceMatrix.needsUpdate = true;

    let poolCount = 0;
    for (let i = 0; i < MAX_BLOOD_POOLS; i++) {
      const p = this.pools[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        continue;
      }
      const growT = Math.min(1, p.age / 0.35);
      const fadeT = p.age > p.maxAge - 3 ? Math.max(0.05, (p.maxAge - p.age) / 3) : 1;
      const sc = p.targetScale * (0.35 + 0.65 * growT) * fadeT;
      _dummy.position.set(p.x, 0.15, p.z);
      _dummy.rotation.set(0, p.rotY, 0);
      _dummy.scale.set(sc, 1, sc * 0.78);
      _dummy.updateMatrix();
      this.poolMesh.setMatrixAt(poolCount++, _dummy.matrix);
    }
    this.poolMesh.count = poolCount;
    if (poolCount > 0) this.poolMesh.instanceMatrix.needsUpdate = true;
  }

  sync(
    dt: number,
    characters: CharacterRenderState[],
    camCenterX: number,
    camCenterY: number,
    viewWorldW: number,
    viewWorldH: number,
    zoom: number,
    rainIntensity = 0
  ): void {
    const halfCullW = viewWorldW * 0.56 + 110;
    const halfCullH = viewWorldH * 0.56 + 110;
    const farLodDistSq = zoom < 0.6 ? 250 * 250 : 420 * 420;
    const proxyLodDistSq = zoom < 0.55 ? 430 * 430 : 620 * 620;

    const seenIds = new Set<string>();
    let newBuildsThisFrame = 0;
    let riggedNearCount = 0;
    let shadowCount = 0;
    let proxyCount = 0;

    for (let i = 0; i < characters.length; i++) {
      const c = characters[i];
      const dx = c.x - camCenterX;
      const dy = c.y - camCenterY;
      if (Math.abs(dx) > halfCullW || Math.abs(dy) > halfCullH) {
        continue;
      }

      const distSq = dx * dx + dy * dy;
      const isPlayer = c.archetypeId === 'player';

      // Contact shadow instanced for every visible character
      if (shadowCount < MAX_SHADOW_INSTANCES) {
        const heightFade = Math.max(0.45, 1 - c.zHeight / 45);
        const radiusScale = c.impactState === 'dead' || c.impactState === 'knocked_down' ? 1.45 : 1.0;
        _dummy.position.set(c.x, 0.13, c.y);
        _dummy.rotation.set(0, -c.angle, 0);
        _dummy.scale.set(radiusScale * heightFade, 1, 0.85 * heightFade);
        _dummy.updateMatrix();
        this.shadowMesh.setMatrixAt(shadowCount++, _dummy.matrix);
      }

      // Very distant NPCs or overflow beyond MAX_RIGGED_NEAR render as batched InstancedMesh silhouettes
      if (!isPlayer && (distSq > proxyLodDistSq || riggedNearCount >= MAX_RIGGED_NEAR)) {
        if (proxyCount < MAX_FAR_PROXIES) {
          const arch = resolveCharacterArchetype(c.archetypeId);
          _dummy.position.set(c.x, c.zHeight, c.y);
          _dummy.rotation.set(c.ragdollPitch, -c.angle + c.ragdollYawOffset, c.ragdollRoll);
          if (!c.alive || c.impactState === 'knocked_down') {
            _dummy.rotation.z = Math.PI * 0.5;
            _dummy.position.y = 2.6;
          }
          _dummy.scale.set(arch.heightScale, arch.heightScale, arch.heightScale);
          _dummy.updateMatrix();
          this.proxyMesh.setMatrixAt(proxyCount, _dummy.matrix);
          _color.set(arch.topColor);
          this.proxyMesh.setColorAt(proxyCount, _color);
          proxyCount++;
        }
        continue;
      }

      const desiredLod: CharacterLod = isPlayer || distSq <= farLodDistSq ? 'near' : 'far';
      const resolvedArch = resolveCharacterArchetype(c.archetypeId);
      const desiredKey = `${resolvedArch.id}|${desiredLod}`;

      let slot = this.activeById.get(c.id);
      if (slot && slot.poolKey !== desiredKey) {
        this.releaseSlot(slot);
        this.activeById.delete(c.id);
        slot = undefined;
      }

      if (!slot) {
        const allowBuild = isPlayer || newBuildsThisFrame < MAX_NEW_BUILDS_PER_FRAME;
        const acq = this.acquireSlot(resolvedArch.id, desiredLod, allowBuild);
        if (!acq.slot) {
          // Progressive loading budget hit for this frame: render lightweight proxy cleanly until next frame
          if (proxyCount < MAX_FAR_PROXIES) {
            _dummy.position.set(c.x, c.zHeight, c.y);
            _dummy.rotation.set(0, -c.angle, 0);
            _dummy.scale.setScalar(resolvedArch.heightScale);
            _dummy.updateMatrix();
            this.proxyMesh.setMatrixAt(proxyCount, _dummy.matrix);
            _color.set(resolvedArch.topColor);
            this.proxyMesh.setColorAt(proxyCount, _color);
            proxyCount++;
          }
          continue;
        }
        if (acq.didBuild) newBuildsThisFrame++;
        slot = acq.slot;
        this.activeById.set(c.id, slot);
      }

      riggedNearCount++;
      seenIds.add(c.id);

      const { rig } = slot.model;
      rig.root.visible = true;
      rig.root.scale.set(CHAR_SCALE_XZ, CHAR_SCALE_Y, CHAR_SCALE_XZ);
      rig.root.position.set(c.x, c.zHeight, c.y);
      rig.root.rotation.y = -c.angle + c.ragdollYawOffset;

      // Apply airborne/knockdown additive ragdoll tilt safely on rigRoot (preventing floor clipping)
      const tiltMag = Math.abs(Math.sin(c.ragdollPitch)) + Math.abs(Math.sin(c.ragdollRoll));
      rig.rigRoot.rotation.set(c.ragdollRoll, 0, c.ragdollPitch);
      rig.rigRoot.position.y = c.zHeight < 2.5 ? tiltMag * 1.65 : 0;

      // Hit-flash swap using unshared per-slot restore (never mutates shared matCache!)
      if (c.hitFlash !== slot.wasHitFlash) {
        slot.wasHitFlash = c.hitFlash;
        const meshes = slot.model.flashMeshes;
        for (let k = 0; k < meshes.length; k++) {
          meshes[k].material = c.hitFlash ? this.hitFlashMat : slot.originalMeshMats[k];
        }
      }

      // Attachments (only at near LOD to keep distant batches light)
      const carryingUmbrella =
        desiredLod === 'near' && c.alive && c.carryUmbrella && rainIntensity >= 0.14;
      if (desiredLod === 'near') {
        this.syncWeaponAttachment(slot, c.weaponProp);
        this.syncUmbrellaAttachment(slot, carryingUmbrella, c.umbrellaColor);
      } else {
        this.detachWeapon(slot);
        this.detachUmbrella(slot);
      }

      // Animation transition & mixer update (throttled at far LOD)
      this.transitionAnim(slot, c.animId, c.animTimeScale);
      if (desiredLod === 'near') {
        slot.mixer.update(dt);
      } else {
        slot.farAnimAccum += dt;
        if (slot.farAnimAccum >= 0.065) {
          slot.mixer.update(slot.farAnimAccum);
          slot.farAnimAccum = 0;
        }
      }

      // Pose left arm upright to hold the umbrella cleanly overhead and counter-orient shaft
      if (carryingUmbrella && slot.umbrellaObj) {
        rig.bones.LeftUpperArm.rotation.set(-0.26, 0.06, 0.34);
        rig.bones.LeftForeArm.rotation.set(-0.08, 0, 2.02);
        rig.bones.LeftHand.rotation.set(0, 0, 0.05);
        rig.root.updateMatrixWorld(true);
        rig.root.getWorldQuaternion(_rootWorldQ);
        rig.leftHandSocket.getWorldQuaternion(_sockWorldQ);
        _umbDesiredWorldQ.copy(_rootWorldQ).multiply(_umbCarryTiltQ);
        slot.umbrellaObj.quaternion.copy(_sockWorldQ).invert().multiply(_umbDesiredWorldQ);
      }
    }

    // Release off-screen / despawned characters back to pool (automatically pauses off-screen mixers)
    this.activeById.forEach((slot, id) => {
      if (!seenIds.has(id)) {
        this.releaseSlot(slot);
        this.activeById.delete(id);
      }
    });

    this.shadowMesh.count = shadowCount;
    if (shadowCount > 0) this.shadowMesh.instanceMatrix.needsUpdate = true;

    this.proxyMesh.count = proxyCount;
    if (proxyCount > 0) {
      this.proxyMesh.instanceMatrix.needsUpdate = true;
      if (this.proxyMesh.instanceColor) this.proxyMesh.instanceColor.needsUpdate = true;
    }

    this.updateBloodVfx(dt);
  }

  dispose(): void {
    this.activeById.forEach((slot) => {
      this.detachUmbrella(slot);
      this.detachWeapon(slot);
      slot.mixer.stopAllAction();
      slot.mixer.uncacheRoot(slot.model.rig.rigRoot);
      this.container.remove(slot.model.rig.root);
    });
    this.activeById.clear();

    this.poolByKey.forEach((list) => {
      for (const slot of list) {
        this.detachUmbrella(slot);
        this.detachWeapon(slot);
        slot.mixer.stopAllAction();
        slot.mixer.uncacheRoot(slot.model.rig.rigRoot);
        this.container.remove(slot.model.rig.root);
      }
    });
    this.poolByKey.clear();

    this.hitFlashMat.dispose();
    this.shadowGeo.dispose();
    this.shadowMat.dispose();
    this.proxyGeo.dispose();
    this.proxyMat.dispose();
    this.dropletGeo.dispose();
    this.dropletMat.dispose();
    this.poolGeo.dispose();
    this.poolMat.dispose();
    this.container.parent?.remove(this.container);
  }
}
