import * as THREE from 'three';
import type { CharacterArchetype, HumanBoneName } from './CharacterTypes';

export interface HumanRigDimensions {
  totalHeight: number;
  hipHeight: number;
  spineLen: number;
  chestLen: number;
  neckLen: number;
  headRadius: number;
  shoulderHalfW: number;
  hipHalfW: number;
  upperArmLen: number;
  foreArmLen: number;
  thighLen: number;
  shinLen: number;
  footHeight: number;
}

export interface StandardizedHumanRig {
  root: THREE.Group;
  rigRoot: THREE.Group;
  skeleton: THREE.Skeleton;
  bones: Record<HumanBoneName, THREE.Bone>;
  dimensions: HumanRigDimensions;
  rightHandSocket: THREE.Group;
  leftHandSocket: THREE.Group;
  headSocket: THREE.Group;
  chestSocket: THREE.Group;
  restHipY: number;
}

export function computeHumanDimensions(archetype: CharacterArchetype): HumanRigDimensions {
  const h = 17.6 * archetype.heightScale;
  const footHeight = 0.85 * archetype.heightScale;
  const shinLen = 4.15 * archetype.heightScale;
  const thighLen = 4.25 * archetype.heightScale;
  const hipHeight = footHeight + shinLen + thighLen; // ~9.25 at scale 1.0
  const spineLen = 2.15 * archetype.heightScale;
  const chestLen = 2.65 * archetype.heightScale;
  const neckLen = 0.85 * archetype.heightScale;
  const headRadius = 1.32 * Math.sqrt(archetype.heightScale);

  const shoulderHalfW = 2.05 * archetype.shoulderScale;
  const hipHalfW = 1.05 * archetype.hipScale;
  const upperArmLen = 2.85 * archetype.heightScale;
  const foreArmLen = 2.55 * archetype.heightScale;

  return {
    totalHeight: h,
    hipHeight,
    spineLen,
    chestLen,
    neckLen,
    headRadius,
    shoulderHalfW,
    hipHalfW,
    upperArmLen,
    foreArmLen,
    thighLen,
    shinLen,
    footHeight,
  };
}

/**
 * Creates the standardized 19-bone humanoid skeleton shared across the player
 * and all 20+ NPC archetypes.
 *
 * Local coordinate convention (matches VehicleModelFactory):
 * - Forward = +X
 * - Up      = +Y
 * - Right   = +Z  (Left = -Z)
 */
export function createStandardizedHumanRig(archetype: CharacterArchetype): StandardizedHumanRig {
  const dim = computeHumanDimensions(archetype);
  const root = new THREE.Group();
  root.name = `CharRoot_${archetype.id}`;

  const rigRoot = new THREE.Group();
  rigRoot.name = 'RigRoot';
  root.add(rigRoot);

  const makeBone = (name: HumanBoneName, x = 0, y = 0, z = 0): THREE.Bone => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    return b;
  };

  const hipAnchor = new THREE.Group();
  hipAnchor.name = 'HipAnchor';
  hipAnchor.position.set(0, dim.hipHeight, 0);
  rigRoot.add(hipAnchor);

  const Hips = makeBone('Hips', 0, 0, 0);
  const Spine = makeBone('Spine', 0, 0.35 * archetype.heightScale, 0);
  const Chest = makeBone('Chest', 0, dim.spineLen, 0);
  const Neck = makeBone('Neck', 0, dim.chestLen, 0);
  const Head = makeBone('Head', 0, dim.neckLen, 0);

  // Arms branch from upper chest
  const shoulderY = dim.chestLen * 0.86;
  const LeftShoulder = makeBone('LeftShoulder', 0, shoulderY, -dim.shoulderHalfW * 0.45);
  const LeftUpperArm = makeBone('LeftUpperArm', 0, 0, -dim.shoulderHalfW * 0.55);
  const LeftForeArm = makeBone('LeftForeArm', 0, -dim.upperArmLen, 0);
  const LeftHand = makeBone('LeftHand', 0, -dim.foreArmLen, 0);

  const RightShoulder = makeBone('RightShoulder', 0, shoulderY, dim.shoulderHalfW * 0.45);
  const RightUpperArm = makeBone('RightUpperArm', 0, 0, dim.shoulderHalfW * 0.55);
  const RightForeArm = makeBone('RightForeArm', 0, -dim.upperArmLen, 0);
  const RightHand = makeBone('RightHand', 0, -dim.foreArmLen, 0);

  // Legs branch from Hips
  const LeftThigh = makeBone('LeftThigh', 0, -0.15, -dim.hipHalfW);
  const LeftShin = makeBone('LeftShin', 0, -dim.thighLen, 0);
  const LeftFoot = makeBone('LeftFoot', 0, -dim.shinLen, 0);

  const RightThigh = makeBone('RightThigh', 0, -0.15, dim.hipHalfW);
  const RightShin = makeBone('RightShin', 0, -dim.thighLen, 0);
  const RightFoot = makeBone('RightFoot', 0, -dim.shinLen, 0);

  hipAnchor.add(Hips);
  Hips.add(Spine);
  Spine.add(Chest);
  Chest.add(Neck);
  Neck.add(Head);

  Chest.add(LeftShoulder);
  LeftShoulder.add(LeftUpperArm);
  LeftUpperArm.add(LeftForeArm);
  LeftForeArm.add(LeftHand);

  Chest.add(RightShoulder);
  RightShoulder.add(RightUpperArm);
  RightUpperArm.add(RightForeArm);
  RightForeArm.add(RightHand);

  Hips.add(LeftThigh);
  LeftThigh.add(LeftShin);
  LeftShin.add(LeftFoot);

  Hips.add(RightThigh);
  RightThigh.add(RightShin);
  RightShin.add(RightFoot);

  const bones: Record<HumanBoneName, THREE.Bone> = {
    Hips,
    Spine,
    Chest,
    Neck,
    Head,
    LeftShoulder,
    LeftUpperArm,
    LeftForeArm,
    LeftHand,
    RightShoulder,
    RightUpperArm,
    RightForeArm,
    RightHand,
    LeftThigh,
    LeftShin,
    LeftFoot,
    RightThigh,
    RightShin,
    RightFoot,
  };

  const boneArray = Object.values(bones);
  rigRoot.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(boneArray);
  skeleton.calculateInverses();

  const rightHandSocket = new THREE.Group();
  rightHandSocket.name = 'RightHandSocket';
  rightHandSocket.position.set(0.25, -0.55, 0);
  RightHand.add(rightHandSocket);

  const leftHandSocket = new THREE.Group();
  leftHandSocket.name = 'LeftHandSocket';
  leftHandSocket.position.set(0.25, -0.55, 0);
  LeftHand.add(leftHandSocket);

  const headSocket = new THREE.Group();
  headSocket.name = 'HeadSocket';
  Head.add(headSocket);

  const chestSocket = new THREE.Group();
  chestSocket.name = 'ChestSocket';
  Chest.add(chestSocket);

  return {
    root,
    rigRoot,
    skeleton,
    bones,
    dimensions: dim,
    rightHandSocket,
    leftHandSocket,
    headSocket,
    chestSocket,
    restHipY: dim.hipHeight,
  };
}
