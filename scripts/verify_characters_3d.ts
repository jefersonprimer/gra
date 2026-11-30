// Headless verification script for the 3D Human Character, Skeleton, Animation, and Collision System
const noop = () => {};
const chainable = (): Record<string, unknown> => {
  const obj: Record<string, unknown> = {
    x: 0,
    y: 0,
    active: true,
    setDepth: () => obj,
    setRotation: () => obj,
    setPosition: (nx: number, ny: number) => {
      obj.x = nx;
      obj.y = ny;
      return obj;
    },
    setTexture: () => obj,
    setTint: () => obj,
    clearTint: () => obj,
    setAlpha: () => obj,
    setVisible: () => obj,
    destroy: noop,
    scene: {
      time: { delayedCall: noop },
      textures: { exists: () => false },
    },
  };
  return obj;
};

if (typeof (globalThis as Record<string, unknown>).window === 'undefined') {
  const g = globalThis as Record<string, unknown>;
  g.window = g;
  g.document = {
    createElement: () => ({
      getContext: () => ({
        fillRect: noop,
        drawImage: noop,
        putImageData: noop,
        createImageData: () => ({ data: new Uint8ClampedArray(4) }),
        getImageData: () => ({ data: new Uint8ClampedArray(4) }),
      }),
      style: {},
    }),
    documentElement: { style: {} },
    addEventListener: noop,
  };
  try {
    Object.defineProperty(g, 'navigator', {
      value: { userAgent: 'node' },
      configurable: true,
    });
  } catch {
    // ignore readonly
  }
  g.Image = class {};
  g.HTMLCanvasElement = class {};
  g.Element = class {};
  g.HTMLElement = class {};
  g.requestAnimationFrame = noop;
}

import * as THREE from 'three';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`FAILED: ${msg}`);
}

async function main(): Promise<void> {
  const {
    CHARACTER_CATALOG,
    CIVILIAN_ARCHETYPE_IDS,
    PROFESSIONAL_ARCHETYPE_IDS,
    ALL_20_NPC_ARCHETYPE_IDS,
    resolveCharacterArchetype,
  } = await import('../src/systems/characters/CharacterCatalog');
  const { HUMAN_BONE_NAMES } = await import('../src/systems/characters/CharacterTypes');
  const { humanModelBuilder } = await import('../src/systems/characters/HumanModelBuilder');
  const { sharedAnimationLibrary } = await import('../src/systems/characters/AnimationLibrary');
  const {
    createCharacterPhysicsState,
    computeImpactDirection,
    applyVehicleCollisionImpact,
    stepCharacterPhysics,
    resolveImpactAnimation,
    createBloodBurstEvent,
  } = await import('../src/systems/characters/CharacterPhysics');
  const { PlayerEntity } = await import('../src/entities/player/PlayerEntity');
  const { PedestrianEntity } = await import('../src/entities/pedestrian/PedestrianEntity');
  const { PoliceEntity } = await import('../src/entities/police/PoliceEntity');

  // 1. Validate 20 distinct NPC archetypes + Player + Gang
  assert(CIVILIAN_ARCHETYPE_IDS.length === 15, `Expected 15 civilians, got ${CIVILIAN_ARCHETYPE_IDS.length}`);
  assert(
    PROFESSIONAL_ARCHETYPE_IDS.length === 5,
    `Expected 5 professionals, got ${PROFESSIONAL_ARCHETYPE_IDS.length}`
  );
  assert(
    ALL_20_NPC_ARCHETYPE_IDS.length === 20,
    `Expected 20 NPC archetypes, got ${ALL_20_NPC_ARCHETYPE_IDS.length}`
  );

  const uniqueArchetypes = new Set(ALL_20_NPC_ARCHETYPE_IDS);
  assert(uniqueArchetypes.size === 20, 'Duplicate NPC archetype IDs found');
  assert(Boolean(CHARACTER_CATALOG.player), 'Missing player archetype');
  assert(Boolean(CHARACTER_CATALOG.gang), 'Missing gang archetype');

  // Verify visual variety (distinct silhouettes/hair/clothing/heights, not mere recolors)
  const combos = new Set<string>();
  for (const id of ALL_20_NPC_ARCHETYPE_IDS) {
    const a = CHARACTER_CATALOG[id];
    combos.add(`${a.gender}|${a.build}|${a.hairStyle}|${a.topStyle}|${a.bottomStyle}`);
  }
  assert(combos.size >= 18, `Expected genuinely diverse NPC silhouettes/builds, got ${combos.size}`);

  // Legacy mapping compatibility
  assert(resolveCharacterArchetype('ped_0').id === 'civ_young_casual_m', 'Legacy ped_0 map broken');
  assert(resolveCharacterArchetype('police').id === 'prof_police_patrol', 'Legacy police map broken');

  // 2. Build all 22 models (20 NPCs + player + gang) at both LODs & verify shared 19-bone skeleton
  const allIds = [...ALL_20_NPC_ARCHETYPE_IDS, 'player', 'gang'];
  const allClips = sharedAnimationLibrary.getAllClipIds();
  assert(allClips.length >= 25, `Expected full animation library, got ${allClips.length} clips`);

  for (const id of allIds) {
    const arch = CHARACTER_CATALOG[id];
    for (const lod of ['near', 'far'] as const) {
      const built = humanModelBuilder.buildHumanModel(arch, lod, lod === 'near');

      // Skeleton parity check
      assert(
        built.rig.skeleton.bones.length === HUMAN_BONE_NAMES.length,
        `${id} bone count mismatch`
      );
      for (const boneName of HUMAN_BONE_NAMES) {
        assert(Boolean(built.rig.bones[boneName]), `${id} missing standardized bone ${boneName}`);
      }

      // Mesh & finite vertex check
      let meshCount = 0;
      built.rig.root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          meshCount++;
          const pos = (obj as THREE.Mesh).geometry.getAttribute('position');
          assert(Boolean(pos && pos.count > 0), `${id} (${lod}) mesh missing vertices`);
          for (let i = 0; i < pos.count; i++) {
            assert(
              Number.isFinite(pos.getX(i)) &&
                Number.isFinite(pos.getY(i)) &&
                Number.isFinite(pos.getZ(i)),
              `${id} (${lod}) has non-finite vertex`
            );
          }
        }
      });
      assert(meshCount >= 18, `${id} (${lod}) expected detailed multi-part human mesh, got ${meshCount}`);

      // Bounding box sanity check (height ~ 16..19 units)
      const box = new THREE.Box3().setFromObject(built.rig.root);
      const size = new THREE.Vector3();
      box.getSize(size);
      assert(size.y > 14.5 && size.y < 23.0, `${id} (${lod}) unexpected height ${size.y}`);
      assert(box.min.y >= -0.25, `${id} (${lod}) feet sink below ground: ${box.min.y}`);

      // Bind & evaluate ALL shared animation clips via AnimationMixer on near player + sample NPCs
      if (lod === 'near' && (id === 'player' || id === 'prof_police_tactical' || id === 'civ_elder_f')) {
        const mixer = new THREE.AnimationMixer(built.rig.rigRoot);
        for (const clipId of allClips) {
          const clip = sharedAnimationLibrary.getClip(clipId);
          const action = mixer.clipAction(clip);
          action.reset().play();
          mixer.update(0.15);
          mixer.update(0.25);
          action.stop();
        }
        mixer.stopAllAction();
      }
    }
  }

  // 3. Directional collision & ragdoll physics tests
  assert(computeImpactDirection(0, -1, 0) === 'front', 'Opposite X travel must be front hit');
  assert(computeImpactDirection(0, 1, 0) === 'back', 'Same +X travel must be back hit');
  assert(computeImpactDirection(0, 0, 1) === 'left', '+Y travel into facing +X character must be left hit');
  assert(computeImpactDirection(0, 0, -1) === 'right', '-Y travel into facing +X character must be right hit');

  // Non-fatal knockback -> airborne -> knocked_down -> getting_up -> recovered ('none')
  const phys = createCharacterPhysicsState();
  const pos = { x: 400, y: 400 };
  const accepted = applyVehicleCollisionImpact(phys, 0, 0, 1, 165, 1300, true, 12);
  assert(accepted, 'First impact must be accepted');
  assert(phys.impactDir === 'left', `Expected left impact, got ${phys.impactDir}`);
  assert(phys.impactState === 'airborne' && phys.vz > 0, 'Heavy impact must launch airborne ragdoll');

  // Repeated overlapping impact within cooldown must NOT restart state loop
  const spamAccepted = applyVehicleCollisionImpact(phys, 0, 0, 1, 165, 1300, true, 12);
  assert(!spamAccepted, 'Cooldown guard failed to prevent impact loop spam');

  let maxZ = 0;
  let sawKnockedDown = false;
  let sawGettingUp = false;
  for (let i = 0; i < 240; i++) {
    stepCharacterPhysics(phys, 1 / 60, pos, 9, 2000, 2000);
    assert(phys.zHeight >= 0, `Character clipped below floor: ${phys.zHeight}`);
    if (phys.zHeight > maxZ) maxZ = phys.zHeight;
    if (phys.impactState === 'knocked_down') sawKnockedDown = true;
    if (phys.impactState === 'getting_up') sawGettingUp = true;
  }
  assert(maxZ > 5, `Character should launch visibly into air, got maxZ=${maxZ}`);
  assert(sawKnockedDown, 'Character must enter knocked_down state on landing');
  assert(sawGettingUp, 'Surviving knocked_down character must play getting_up transition');
  assert(phys.impactState === 'none', `Character stuck after recovery: ${phys.impactState}`);

  // Fatal impact -> directional death_* once -> lying_down cleanly without looping
  const deadPhys = createCharacterPhysicsState();
  applyVehicleCollisionImpact(deadPhys, 0, -1, 0, 220, 1800, false, 0);
  assert(deadPhys.impactState === 'dead', 'Fatal hit must enter dead state');
  for (let i = 0; i < 180; i++) {
    stepCharacterPhysics(deadPhys, 1 / 60, pos, 9, 2000, 2000);
    assert(deadPhys.zHeight >= 0, 'Dead ragdoll clipped below ground');
  }
  assert(deadPhys.hasPlayedDeathAnim === true, 'Dead NPC must latch hasPlayedDeathAnim');
  const settledAnim = resolveImpactAnimation(deadPhys);
  assert(settledAnim?.animId === 'lying_down', `Expected lying_down after death, got ${settledAnim?.animId}`);

  // Blood intensity proportionality
  const lightBlood = createBloodBurstEvent(10, 10, 0, 1, 0, 0.35);
  const heavyBlood = createBloodBurstEvent(10, 10, 0, 1, 0, 1.3);
  assert(heavyBlood.intensity > lightBlood.intensity, 'Blood intensity must scale with impact severity');

  // 4. Entity integration checks (Player, Pedestrian, Police)
  const mockScene = {
    add: { image: () => chainable() },
    tweens: { add: noop },
    time: { delayedCall: noop },
    textures: { exists: () => false },
  } as unknown as import('phaser').Scene;

  const player = new PlayerEntity(mockScene, 200, 200);
  player.updateOnFoot(1 / 60, 1, 0, 300, 200, 2000, 2000, { sprintHeld: true, jumpJustPressed: true });
  const pState = player.toRenderState();
  assert(pState !== null && pState.archetypeId === 'player', 'Player render state invalid');
  assert(player.isSprinting === true && player.isJumping === true, 'Player sprint/jump flags failed');

  // Verify movement facing overrides passive cursor position, idle holds direction, and aimAtCursor overrides
  for (let i = 0; i < 30; i++) {
    player.updateOnFoot(1 / 60, -1, 0, player.x + 400, player.y, 2000, 2000);
  }
  assert(
    Math.abs(Math.abs(player.angle) - Math.PI) < 0.05,
    `Player moving left should face movement direction (~PI), got ${player.angle}`
  );
  const idleFacingBefore = player.angle;
  player.updateOnFoot(1 / 60, 0, 0, player.x, player.y + 400, 2000, 2000);
  assert(
    Math.abs(player.angle - idleFacingBefore) < 1e-6,
    `Standing still without aiming must preserve facing angle, got ${player.angle}`
  );
  player.updateOnFoot(1 / 60, -1, 0, player.x, player.y + 400, 2000, 2000, { aimAtCursor: true });
  assert(
    Math.abs(player.angle - Math.PI / 2) < 0.02,
    `Aiming/firing must turn toward cursor (+PI/2), got ${player.angle}`
  );

  const ped = new PedestrianEntity(mockScene, 'ped_test', 'civ_delivery', 300, 300);
  assert(ped.archetypeId === 'civ_delivery', 'Pedestrian archetypeId mismatch');
  ped.triggerWave(350, 300, 1.0);
  assert(ped.toRenderState().animId === 'wave', 'Pedestrian wave animation mapping failed');

  const cop = new PoliceEntity(mockScene, 'cop_test', 'police', 400, 400, 85, 'prof_police_tactical');
  assert(cop.archetypeId === 'prof_police_tactical', 'Tactical police archetypeId mismatch');
  assert(cop.toRenderState().weaponProp === 'smg', 'Tactical police should equip smg prop');

  humanModelBuilder.disposeAll();
  console.log('ALL 3D CHARACTER, SKELETON, ANIMATION, AND RAGDOLL PHYSICS CHECKS PASSED!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
