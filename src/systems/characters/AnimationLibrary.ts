import * as THREE from 'three';
import type { CharacterAnimId, HumanBoneName } from './CharacterTypes';

type EulerPose = Partial<Record<HumanBoneName, [number, number, number]>>;

interface KeyframeSample {
  time: number;
  hipsPosOffset?: [number, number, number];
  bones: EulerPose;
}

const _euler = new THREE.Euler();
const _quat = new THREE.Quaternion();

function buildClipFromSamples(
  name: CharacterAnimId,
  duration: number,
  samples: KeyframeSample[]
): THREE.AnimationClip {
  const times = samples.map((s) => s.time);
  const boneSet = new Set<HumanBoneName>();
  let hasHipsPos = false;

  for (const s of samples) {
    if (s.hipsPosOffset) hasHipsPos = true;
    for (const key of Object.keys(s.bones) as HumanBoneName[]) {
      boneSet.add(key);
    }
  }

  const tracks: THREE.KeyframeTrack[] = [];

  if (hasHipsPos) {
    const posValues: number[] = [];
    for (const s of samples) {
      const p = s.hipsPosOffset ?? [0, 0, 0];
      posValues.push(p[0], p[1], p[2]);
    }
    const posTrack = new THREE.VectorKeyframeTrack('Hips.position', times, posValues);
    posTrack.setInterpolation(THREE.InterpolateSmooth);
    tracks.push(posTrack);
  }

  boneSet.forEach((boneName) => {
    const qValues: number[] = [];
    for (const s of samples) {
      const ang = s.bones[boneName] ?? [0, 0, 0];
      _euler.set(ang[0], ang[1], ang[2], 'XYZ');
      _quat.setFromEuler(_euler);
      qValues.push(_quat.x, _quat.y, _quat.z, _quat.w);
    }
    const track = new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times, qValues);
    track.setInterpolation(THREE.InterpolateLinear);
    tracks.push(track);
  });

  const clip = new THREE.AnimationClip(name, duration, tracks);
  clip.optimize();
  return clip;
}

class SharedAnimationLibraryService {
  private clips: Map<CharacterAnimId, THREE.AnimationClip> | null = null;

  private ensureClips(): Map<CharacterAnimId, THREE.AnimationClip> {
    if (this.clips) return this.clips;
    const map = new Map<CharacterAnimId, THREE.AnimationClip>();

    const reg = (id: CharacterAnimId, duration: number, samples: KeyframeSample[]) => {
      map.set(id, buildClipFromSamples(id, duration, samples));
    };

    // 1. IDLE (breathing & subtle weight shift)
    reg('idle', 2.4, [
      {
        time: 0,
        bones: {
          Spine: [0.02, 0, -0.02],
          Chest: [0, 0, -0.02],
          Head: [0, 0.04, 0.02],
          LeftUpperArm: [0.06, 0, 0.04],
          RightUpperArm: [-0.06, 0, -0.04],
          LeftForeArm: [0, 0, 0.14],
          RightForeArm: [0, 0, 0.14],
        },
      },
      {
        time: 1.2,
        bones: {
          Spine: [-0.02, 0, -0.05],
          Chest: [0, 0, -0.04],
          Head: [0, -0.04, -0.02],
          LeftUpperArm: [0.09, 0, 0.01],
          RightUpperArm: [-0.09, 0, -0.01],
          LeftForeArm: [0, 0, 0.2],
          RightForeArm: [0, 0, 0.2],
        },
      },
      {
        time: 2.4,
        bones: {
          Spine: [0.02, 0, -0.02],
          Chest: [0, 0, -0.02],
          Head: [0, 0.04, 0.02],
          LeftUpperArm: [0.06, 0, 0.04],
          RightUpperArm: [-0.06, 0, -0.04],
          LeftForeArm: [0, 0, 0.14],
          RightForeArm: [0, 0, 0.14],
        },
      },
    ]);

    // 2. WALK (natural stride, knee flexion, arm counter-swing)
    reg('walk', 0.9, [
      {
        time: 0,
        bones: {
          Hips: [0, 0.05, 0],
          Spine: [0, -0.05, -0.06],
          Chest: [0, -0.06, -0.02],
          LeftThigh: [0, 0, 0.48],
          LeftShin: [0, 0, -0.18],
          LeftFoot: [0, 0, -0.2],
          RightThigh: [0, 0, -0.44],
          RightShin: [0, 0, -0.25],
          RightFoot: [0, 0, 0.12],
          LeftUpperArm: [0.05, 0, -0.34],
          LeftForeArm: [0, 0, 0.3],
          RightUpperArm: [-0.05, 0, 0.38],
          RightForeArm: [0, 0, 0.45],
        },
      },
      {
        time: 0.225,
        bones: {
          Hips: [0, 0, 0.02],
          Spine: [0, 0, -0.04],
          Chest: [0, 0, -0.02],
          LeftThigh: [0, 0, 0.02],
          LeftShin: [0, 0, -0.06],
          LeftFoot: [0, 0, 0.02],
          RightThigh: [0, 0, 0.18],
          RightShin: [0, 0, -0.72],
          RightFoot: [0, 0, 0.15],
          LeftUpperArm: [0.05, 0, 0.04],
          LeftForeArm: [0, 0, 0.28],
          RightUpperArm: [-0.05, 0, -0.04],
          RightForeArm: [0, 0, 0.28],
        },
      },
      {
        time: 0.45,
        bones: {
          Hips: [0, -0.05, 0],
          Spine: [0, 0.05, -0.06],
          Chest: [0, 0.06, -0.02],
          LeftThigh: [0, 0, -0.44],
          LeftShin: [0, 0, -0.25],
          LeftFoot: [0, 0, 0.12],
          RightThigh: [0, 0, 0.48],
          RightShin: [0, 0, -0.18],
          RightFoot: [0, 0, -0.2],
          LeftUpperArm: [0.05, 0, 0.38],
          LeftForeArm: [0, 0, 0.45],
          RightUpperArm: [-0.05, 0, -0.34],
          RightForeArm: [0, 0, 0.3],
        },
      },
      {
        time: 0.675,
        bones: {
          Hips: [0, 0, 0.02],
          Spine: [0, 0, -0.04],
          Chest: [0, 0, -0.02],
          LeftThigh: [0, 0, 0.18],
          LeftShin: [0, 0, -0.72],
          LeftFoot: [0, 0, 0.15],
          RightThigh: [0, 0, 0.02],
          RightShin: [0, 0, -0.06],
          RightFoot: [0, 0, 0.02],
          LeftUpperArm: [0.05, 0, -0.04],
          LeftForeArm: [0, 0, 0.28],
          RightUpperArm: [-0.05, 0, 0.04],
          RightForeArm: [0, 0, 0.28],
        },
      },
      {
        time: 0.9,
        bones: {
          Hips: [0, 0.05, 0],
          Spine: [0, -0.05, -0.06],
          Chest: [0, -0.06, -0.02],
          LeftThigh: [0, 0, 0.48],
          LeftShin: [0, 0, -0.18],
          LeftFoot: [0, 0, -0.2],
          RightThigh: [0, 0, -0.44],
          RightShin: [0, 0, -0.25],
          RightFoot: [0, 0, 0.12],
          LeftUpperArm: [0.05, 0, -0.34],
          LeftForeArm: [0, 0, 0.3],
          RightUpperArm: [-0.05, 0, 0.38],
          RightForeArm: [0, 0, 0.45],
        },
      },
    ]);

    // 3. RUN (athletic forward lean, deeper knee lift, active elbows)
    reg('run', 0.56, [
      {
        time: 0,
        bones: {
          Hips: [0, 0.08, -0.08],
          Spine: [0, -0.1, -0.18],
          Chest: [0, -0.1, -0.1],
          Head: [0, 0.1, 0.18],
          LeftThigh: [0, 0, 0.85],
          LeftShin: [0, 0, -0.45],
          RightThigh: [0, 0, -0.72],
          RightShin: [0, 0, -0.58],
          LeftUpperArm: [0.08, 0, -0.75],
          LeftForeArm: [0, 0, 1.1],
          RightUpperArm: [-0.08, 0, 0.85],
          RightForeArm: [0, 0, 1.25],
        },
      },
      {
        time: 0.14,
        bones: {
          Hips: [0, 0, -0.06],
          Spine: [0, 0, -0.16],
          Chest: [0, 0, -0.1],
          Head: [0, 0, 0.16],
          LeftThigh: [0, 0, 0.15],
          LeftShin: [0, 0, -0.2],
          RightThigh: [0, 0, 0.42],
          RightShin: [0, 0, -1.25],
          LeftUpperArm: [0.08, 0, 0.1],
          LeftForeArm: [0, 0, 1.15],
          RightUpperArm: [-0.08, 0, -0.1],
          RightForeArm: [0, 0, 1.15],
        },
      },
      {
        time: 0.28,
        bones: {
          Hips: [0, -0.08, -0.08],
          Spine: [0, 0.1, -0.18],
          Chest: [0, 0.1, -0.1],
          Head: [0, -0.1, 0.18],
          LeftThigh: [0, 0, -0.72],
          LeftShin: [0, 0, -0.58],
          RightThigh: [0, 0, 0.85],
          RightShin: [0, 0, -0.45],
          LeftUpperArm: [0.08, 0, 0.85],
          LeftForeArm: [0, 0, 1.25],
          RightUpperArm: [-0.08, 0, -0.75],
          RightForeArm: [0, 0, 1.1],
        },
      },
      {
        time: 0.42,
        bones: {
          Hips: [0, 0, -0.06],
          Spine: [0, 0, -0.16],
          Chest: [0, 0, -0.1],
          Head: [0, 0, 0.16],
          LeftThigh: [0, 0, 0.42],
          LeftShin: [0, 0, -1.25],
          RightThigh: [0, 0, 0.15],
          RightShin: [0, 0, -0.2],
          LeftUpperArm: [0.08, 0, -0.1],
          LeftForeArm: [0, 0, 1.15],
          RightUpperArm: [-0.08, 0, 0.1],
          RightForeArm: [0, 0, 1.15],
        },
      },
      {
        time: 0.56,
        bones: {
          Hips: [0, 0.08, -0.08],
          Spine: [0, -0.1, -0.18],
          Chest: [0, -0.1, -0.1],
          Head: [0, 0.1, 0.18],
          LeftThigh: [0, 0, 0.85],
          LeftShin: [0, 0, -0.45],
          RightThigh: [0, 0, -0.72],
          RightShin: [0, 0, -0.58],
          LeftUpperArm: [0.08, 0, -0.75],
          LeftForeArm: [0, 0, 1.1],
          RightUpperArm: [-0.08, 0, 0.85],
          RightForeArm: [0, 0, 1.25],
        },
      },
    ]);

    // 4. TURN LEFT & TURN RIGHT
    reg('turn_left', 0.5, [
      {
        time: 0,
        bones: {
          Hips: [0, 0.12, 0],
          Chest: [0, 0.22, 0],
          Head: [0, 0.32, 0],
          LeftThigh: [0, 0, 0.26],
          LeftShin: [0, 0, -0.22],
          RightThigh: [0, 0, -0.18],
          LeftUpperArm: [0.08, 0, -0.16],
          RightUpperArm: [-0.08, 0, 0.18],
        },
      },
      {
        time: 0.25,
        bones: {
          Hips: [0, 0.06, 0],
          Chest: [0, 0.18, 0],
          Head: [0, 0.24, 0],
          LeftThigh: [0, 0, -0.12],
          RightThigh: [0, 0, 0.24],
          RightShin: [0, 0, -0.24],
        },
      },
      {
        time: 0.5,
        bones: {
          Hips: [0, 0.12, 0],
          Chest: [0, 0.22, 0],
          Head: [0, 0.32, 0],
          LeftThigh: [0, 0, 0.26],
          LeftShin: [0, 0, -0.22],
          RightThigh: [0, 0, -0.18],
        },
      },
    ]);

    reg('turn_right', 0.5, [
      {
        time: 0,
        bones: {
          Hips: [0, -0.12, 0],
          Chest: [0, -0.22, 0],
          Head: [0, -0.32, 0],
          RightThigh: [0, 0, 0.26],
          RightShin: [0, 0, -0.22],
          LeftThigh: [0, 0, -0.18],
          RightUpperArm: [-0.08, 0, -0.16],
          LeftUpperArm: [0.08, 0, 0.18],
        },
      },
      {
        time: 0.25,
        bones: {
          Hips: [0, -0.06, 0],
          Chest: [0, -0.18, 0],
          Head: [0, -0.24, 0],
          RightThigh: [0, 0, -0.12],
          LeftThigh: [0, 0, 0.24],
          LeftShin: [0, 0, -0.24],
        },
      },
      {
        time: 0.5,
        bones: {
          Hips: [0, -0.12, 0],
          Chest: [0, -0.22, 0],
          Head: [0, -0.32, 0],
          RightThigh: [0, 0, 0.26],
          RightShin: [0, 0, -0.22],
          LeftThigh: [0, 0, -0.18],
        },
      },
    ]);

    // 5. LOOK AROUND (searching, inspecting store windows, suspicious glance)
    reg('look_around', 2.8, [
      { time: 0, bones: { Chest: [0, 0, -0.03], Head: [0, 0, 0], RightForeArm: [0, 0, 0.25], LeftForeArm: [0, 0, 0.25] } },
      { time: 0.7, bones: { Chest: [0, 0.24, -0.04], Head: [0, 0.48, 0.04], RightForeArm: [0, 0, 0.35] } },
      { time: 1.4, bones: { Chest: [0, 0, -0.02], Head: [0, 0, -0.04] } },
      { time: 2.1, bones: { Chest: [0, -0.24, -0.04], Head: [0, -0.48, 0.04], LeftForeArm: [0, 0, 0.35] } },
      { time: 2.8, bones: { Chest: [0, 0, -0.03], Head: [0, 0, 0], RightForeArm: [0, 0, 0.25], LeftForeArm: [0, 0, 0.25] } },
    ]);

    // 6. WAVE
    reg('wave', 1.2, [
      {
        time: 0,
        bones: {
          Chest: [-0.08, -0.08, 0.04],
          Head: [0, 0.06, 0.05],
          RightUpperArm: [-1.75, 0, 0.8],
          RightForeArm: [-0.35, 0, 1.3],
          LeftUpperArm: [0.08, 0, -0.06],
        },
      },
      {
        time: 0.35,
        bones: {
          Chest: [-0.1, -0.08, 0.04],
          Head: [0, 0.08, 0.05],
          RightUpperArm: [-1.95, 0, 0.9],
          RightForeArm: [-0.95, 0, 0.95],
          LeftUpperArm: [0.08, 0, -0.06],
        },
      },
      {
        time: 0.75,
        bones: {
          Chest: [-0.06, -0.08, 0.04],
          Head: [0, 0.04, 0.05],
          RightUpperArm: [-1.65, 0, 0.8],
          RightForeArm: [-0.25, 0, 1.35],
          LeftUpperArm: [0.08, 0, -0.06],
        },
      },
      {
        time: 1.2,
        bones: {
          Chest: [-0.08, -0.08, 0.04],
          Head: [0, 0.06, 0.05],
          RightUpperArm: [-1.75, 0, 0.8],
          RightForeArm: [-0.35, 0, 1.3],
          LeftUpperArm: [0.08, 0, -0.06],
        },
      },
    ]);

    // 7. TALK (conversational hand gestures & head nods)
    reg('talk', 2.0, [
      {
        time: 0,
        bones: {
          Chest: [0, 0.05, -0.03],
          Head: [0, 0.04, -0.05],
          LeftUpperArm: [0.16, 0, 0.24],
          LeftForeArm: [0, 0, 1.05],
          RightUpperArm: [-0.14, 0, 0.16],
          RightForeArm: [0, 0, 0.85],
        },
      },
      {
        time: 0.65,
        bones: {
          Chest: [0, -0.06, -0.04],
          Head: [0.06, -0.06, 0.08],
          LeftUpperArm: [0.18, 0, 0.14],
          LeftForeArm: [0, 0, 0.78],
          RightUpperArm: [-0.26, 0, 0.36],
          RightForeArm: [0, 0, 1.22],
        },
      },
      {
        time: 1.35,
        bones: {
          Chest: [0, 0.04, -0.02],
          Head: [-0.05, 0.08, -0.04],
          LeftUpperArm: [0.24, 0, 0.34],
          LeftForeArm: [0, 0, 1.2],
          RightUpperArm: [-0.12, 0, 0.18],
          RightForeArm: [0, 0, 0.92],
        },
      },
      {
        time: 2.0,
        bones: {
          Chest: [0, 0.05, -0.03],
          Head: [0, 0.04, -0.05],
          LeftUpperArm: [0.16, 0, 0.24],
          LeftForeArm: [0, 0, 1.05],
          RightUpperArm: [-0.14, 0, 0.16],
          RightForeArm: [0, 0, 0.85],
        },
      },
    ]);

    // 8. SIT (motorcycle / vehicle / bench pose)
    reg('sit', 1.6, [
      {
        time: 0,
        hipsPosOffset: [0, -2.8, 0],
        bones: {
          Spine: [0, 0, -0.14],
          Chest: [0, 0, -0.1],
          Head: [0, 0, 0.18],
          LeftThigh: [0.14, 0, 1.32],
          LeftShin: [0, 0, -1.28],
          RightThigh: [-0.14, 0, 1.32],
          RightShin: [0, 0, -1.28],
          LeftUpperArm: [0.14, 0, 0.56],
          LeftForeArm: [0, 0, 0.65],
          RightUpperArm: [-0.14, 0, 0.56],
          RightForeArm: [0, 0, 0.65],
        },
      },
      {
        time: 1.6,
        hipsPosOffset: [0, -2.8, 0],
        bones: {
          Spine: [0, 0, -0.12],
          Chest: [0, 0, -0.08],
          Head: [0, 0, 0.16],
          LeftThigh: [0.14, 0, 1.32],
          LeftShin: [0, 0, -1.28],
          RightThigh: [-0.14, 0, 1.32],
          RightShin: [0, 0, -1.28],
          LeftUpperArm: [0.14, 0, 0.58],
          LeftForeArm: [0, 0, 0.68],
          RightUpperArm: [-0.14, 0, 0.58],
          RightForeArm: [0, 0, 0.68],
        },
      },
    ]);

    // 9. STAND UP (rising cleanly from fallen supine/prone state to upright stance)
    reg('stand_up', 1.1, [
      {
        time: 0,
        hipsPosOffset: [0, -7.2, 0],
        bones: {
          Hips: [0, 0, 1.45],
          Spine: [0, 0, -0.25],
          Head: [0, 0, -0.3],
          LeftThigh: [0, 0, 0.25],
          LeftShin: [0, 0, -0.25],
          RightThigh: [0, 0, 0.15],
          LeftUpperArm: [0.35, 0, 0.45],
          RightUpperArm: [-0.35, 0, 0.45],
        },
      },
      {
        time: 0.45,
        hipsPosOffset: [0, -4.4, 0],
        bones: {
          Hips: [0, 0, 0.35],
          Spine: [0, 0, -0.55],
          Chest: [0, 0, -0.35],
          Head: [0, 0, 0.45],
          LeftThigh: [0, 0, 1.1],
          LeftShin: [0, 0, -1.55],
          RightThigh: [0, 0, 0.85],
          RightShin: [0, 0, -1.25],
          LeftUpperArm: [0.22, 0, 0.78],
          RightUpperArm: [-0.22, 0, 0.78],
        },
      },
      {
        time: 0.82,
        hipsPosOffset: [0, -1.4, 0],
        bones: {
          Hips: [0, 0, 0],
          Spine: [0, 0, -0.28],
          Chest: [0, 0, -0.15],
          Head: [0, 0, 0.2],
          LeftThigh: [0, 0, 0.45],
          LeftShin: [0, 0, -0.65],
          RightThigh: [0, 0, 0.35],
          RightShin: [0, 0, -0.55],
        },
      },
      {
        time: 1.1,
        hipsPosOffset: [0, 0, 0],
        bones: {
          Hips: [0, 0, 0],
          Spine: [0, 0, 0],
          Chest: [0, 0, 0],
          Head: [0, 0, 0],
          LeftThigh: [0, 0, 0],
          LeftShin: [0, 0, 0],
          RightThigh: [0, 0, 0],
          RightShin: [0, 0, 0],
        },
      },
    ]);

    // 10. JUMP
    reg('jump', 0.65, [
      {
        time: 0,
        hipsPosOffset: [0, -1.3, 0],
        bones: {
          Spine: [0, 0, -0.22],
          LeftThigh: [0, 0, 0.65],
          LeftShin: [0, 0, -1.05],
          RightThigh: [0, 0, 0.65],
          RightShin: [0, 0, -1.05],
          LeftUpperArm: [0.2, 0, -0.45],
          RightUpperArm: [-0.2, 0, -0.45],
        },
      },
      {
        time: 0.25,
        hipsPosOffset: [0, 0.5, 0],
        bones: {
          Spine: [0, 0, -0.12],
          LeftThigh: [0, 0, 0.72],
          LeftShin: [0, 0, -0.95],
          RightThigh: [0, 0, 0.25],
          RightShin: [0, 0, -0.55],
          LeftUpperArm: [0.45, 0, 1.35],
          RightUpperArm: [-0.45, 0, 1.15],
          LeftForeArm: [0, 0, 0.5],
          RightForeArm: [0, 0, 0.5],
        },
      },
      {
        time: 0.65,
        hipsPosOffset: [0, 0, 0],
        bones: {
          Spine: [0, 0, -0.08],
          LeftThigh: [0, 0, 0.22],
          LeftShin: [0, 0, -0.38],
          RightThigh: [0, 0, 0.18],
          RightShin: [0, 0, -0.32],
          LeftUpperArm: [0.2, 0, 0.3],
          RightUpperArm: [-0.2, 0, 0.3],
        },
      },
    ]);

    // 11. FALL (airborne flailing)
    reg('fall', 0.6, [
      {
        time: 0,
        bones: {
          Spine: [0, 0, 0.14],
          LeftThigh: [0.15, 0, 0.45],
          LeftShin: [0, 0, -0.6],
          RightThigh: [-0.15, 0, -0.15],
          RightShin: [0, 0, -0.4],
          LeftUpperArm: [0.85, 0, 1.2],
          RightUpperArm: [-0.85, 0, 0.9],
        },
      },
      {
        time: 0.3,
        bones: {
          Spine: [0, 0, -0.12],
          LeftThigh: [0.15, 0, -0.18],
          LeftShin: [0, 0, -0.4],
          RightThigh: [-0.15, 0, 0.5],
          RightShin: [0, 0, -0.65],
          LeftUpperArm: [1.1, 0, 0.85],
          RightUpperArm: [-1.1, 0, 1.25],
        },
      },
      {
        time: 0.6,
        bones: {
          Spine: [0, 0, 0.14],
          LeftThigh: [0.15, 0, 0.45],
          LeftShin: [0, 0, -0.6],
          RightThigh: [-0.15, 0, -0.15],
          RightShin: [0, 0, -0.4],
          LeftUpperArm: [0.85, 0, 1.2],
          RightUpperArm: [-0.85, 0, 0.9],
        },
      },
    ]);

    // 12. DIRECTIONAL HIT REACTIONS (front, back, left, right)
    reg('hit_front', 0.45, [
      { time: 0, bones: { Spine: [0, 0, 0] } },
      {
        time: 0.14,
        bones: {
          Spine: [0, 0, 0.38],
          Chest: [0, 0, 0.25],
          Head: [0, 0, 0.3],
          LeftUpperArm: [0.4, 0, 0.4],
          RightUpperArm: [-0.4, 0, 0.4],
          LeftThigh: [0, 0, -0.18],
        },
      },
      { time: 0.45, bones: { Spine: [0, 0, 0], Chest: [0, 0, 0], Head: [0, 0, 0] } },
    ]);

    reg('hit_back', 0.45, [
      { time: 0, bones: { Spine: [0, 0, 0] } },
      {
        time: 0.14,
        bones: {
          Spine: [0, 0, -0.42],
          Chest: [0, 0, -0.28],
          Head: [0, 0, -0.25],
          LeftUpperArm: [0.35, 0, -0.4],
          RightUpperArm: [-0.35, 0, -0.4],
          RightThigh: [0, 0, 0.22],
        },
      },
      { time: 0.45, bones: { Spine: [0, 0, 0], Chest: [0, 0, 0], Head: [0, 0, 0] } },
    ]);

    reg('hit_left', 0.45, [
      { time: 0, bones: { Spine: [0, 0, 0] } },
      {
        time: 0.14,
        bones: {
          Spine: [0.36, 0, 0],
          Chest: [0.24, 0, 0],
          Head: [0.22, 0, 0],
          LeftUpperArm: [0.55, 0, 0.2],
          RightUpperArm: [-0.2, 0, 0.3],
        },
      },
      { time: 0.45, bones: { Spine: [0, 0, 0], Chest: [0, 0, 0], Head: [0, 0, 0] } },
    ]);

    reg('hit_right', 0.45, [
      { time: 0, bones: { Spine: [0, 0, 0] } },
      {
        time: 0.14,
        bones: {
          Spine: [-0.36, 0, 0],
          Chest: [-0.24, 0, 0],
          Head: [-0.22, 0, 0],
          RightUpperArm: [-0.55, 0, 0.2],
          LeftUpperArm: [0.2, 0, 0.3],
        },
      },
      { time: 0.45, bones: { Spine: [0, 0, 0], Chest: [0, 0, 0], Head: [0, 0, 0] } },
    ]);

    // 13. DIRECTIONAL DEATH / FALL TO GROUND (ends cleanly at ground height, no floor clipping!)
    // Hips rest height ~9.25 -> drops to ~1.15 above ground when lying flat (offset -8.0)
    reg('death_front', 0.72, [
      { time: 0, hipsPosOffset: [0, 0, 0], bones: { Hips: [0, 0, 0], Spine: [0, 0, 0.15] } },
      {
        time: 0.28,
        hipsPosOffset: [0, -3.5, 0],
        bones: {
          Hips: [0, 0, 0.78],
          Spine: [0, 0, 0.22],
          Head: [0, 0, 0.25],
          LeftUpperArm: [0.55, 0, 0.8],
          RightUpperArm: [-0.55, 0, 0.7],
          LeftThigh: [0.12, 0, 0.28],
          RightThigh: [-0.12, 0, -0.18],
        },
      },
      {
        time: 0.72,
        hipsPosOffset: [0, -7.85, 0],
        bones: {
          Hips: [0, 0, 1.52],
          Spine: [0, 0, 0.05],
          Head: [0, 0.18, 0.08],
          LeftUpperArm: [0.75, 0, 0.25],
          LeftForeArm: [0, 0, 0.35],
          RightUpperArm: [-0.85, 0, -0.15],
          RightForeArm: [0, 0, 0.25],
          LeftThigh: [0.14, 0, 0.1],
          LeftShin: [0, 0, -0.12],
          RightThigh: [-0.14, 0, -0.05],
          RightShin: [0, 0, -0.18],
        },
      },
    ]);

    reg('death_back', 0.72, [
      { time: 0, hipsPosOffset: [0, 0, 0], bones: { Hips: [0, 0, 0], Spine: [0, 0, -0.2] } },
      {
        time: 0.28,
        hipsPosOffset: [0, -3.6, 0],
        bones: {
          Hips: [0, 0, -0.82],
          Spine: [0, 0, -0.25],
          LeftUpperArm: [0.65, 0, 0.6],
          RightUpperArm: [-0.65, 0, 0.6],
          LeftThigh: [0, 0, 0.35],
          LeftShin: [0, 0, -0.55],
        },
      },
      {
        time: 0.72,
        hipsPosOffset: [0, -7.85, 0],
        bones: {
          Hips: [0, 0, -1.52],
          Spine: [0, 0, -0.04],
          Head: [0, -0.2, 0],
          LeftUpperArm: [0.8, 0, -0.2],
          RightUpperArm: [-0.7, 0, 0.15],
          LeftThigh: [0.12, 0, 0.08],
          LeftShin: [0, 0, -0.18],
          RightThigh: [-0.12, 0, 0.04],
        },
      },
    ]);

    reg('death_left', 0.72, [
      { time: 0, hipsPosOffset: [0, 0, 0], bones: { Hips: [0, 0, 0] } },
      {
        time: 0.3,
        hipsPosOffset: [0, -3.8, 0],
        bones: {
          Hips: [0.82, 0, 0.12],
          Spine: [0.2, 0, 0],
          LeftUpperArm: [0.9, 0, 0.4],
          RightUpperArm: [-0.4, 0, 0.5],
        },
      },
      {
        time: 0.72,
        hipsPosOffset: [0, -7.85, 0],
        bones: {
          Hips: [1.54, 0, 0.08],
          Spine: [0.05, 0, 0],
          Head: [0.12, 0, 0],
          LeftUpperArm: [0.25, 0, 0.45],
          RightUpperArm: [-0.65, 0, 0.25],
          LeftThigh: [0, 0, 0.18],
          RightThigh: [0, 0, -0.14],
          RightShin: [0, 0, -0.25],
        },
      },
    ]);

    reg('death_right', 0.72, [
      { time: 0, hipsPosOffset: [0, 0, 0], bones: { Hips: [0, 0, 0] } },
      {
        time: 0.3,
        hipsPosOffset: [0, -3.8, 0],
        bones: {
          Hips: [-0.82, 0, 0.12],
          Spine: [-0.2, 0, 0],
          RightUpperArm: [-0.9, 0, 0.4],
          LeftUpperArm: [0.4, 0, 0.5],
        },
      },
      {
        time: 0.72,
        hipsPosOffset: [0, -7.85, 0],
        bones: {
          Hips: [-1.54, 0, 0.08],
          Spine: [-0.05, 0, 0],
          Head: [-0.12, 0, 0],
          RightUpperArm: [-0.25, 0, 0.45],
          LeftUpperArm: [0.65, 0, 0.25],
          RightThigh: [0, 0, 0.18],
          LeftThigh: [0, 0, -0.14],
          LeftShin: [0, 0, -0.25],
        },
      },
    ]);

    // 14. LYING DOWN
    reg('lying_down', 1.0, [
      {
        time: 0,
        hipsPosOffset: [0, -7.85, 0],
        bones: {
          Hips: [0, 0, 1.52],
          Head: [0, 0.15, 0.05],
          LeftUpperArm: [0.7, 0, 0.25],
          RightUpperArm: [-0.8, 0, -0.15],
          LeftThigh: [0.14, 0, 0.08],
          RightThigh: [-0.14, 0, -0.05],
        },
      },
      {
        time: 1.0,
        hipsPosOffset: [0, -7.85, 0],
        bones: {
          Hips: [0, 0, 1.52],
          Head: [0, 0.15, 0.05],
          LeftUpperArm: [0.7, 0, 0.25],
          RightUpperArm: [-0.8, 0, -0.15],
          LeftThigh: [0.14, 0, 0.08],
          RightThigh: [-0.14, 0, -0.05],
        },
      },
    ]);

    // 15. ENTER & EXIT VEHICLE
    reg('enter_vehicle', 0.45, [
      {
        time: 0,
        hipsPosOffset: [0, 0, 0],
        bones: { Spine: [0, 0, -0.1], LeftUpperArm: [0.2, 0, 0.5], LeftForeArm: [0, 0, 0.6] },
      },
      {
        time: 0.22,
        hipsPosOffset: [0, -1.6, 0],
        bones: {
          Spine: [0, 0.2, -0.35],
          Head: [0, 0, 0.15],
          LeftThigh: [0, 0, 0.95],
          LeftShin: [0, 0, -1.0],
          RightThigh: [0, 0, 0.45],
          RightUpperArm: [-0.25, 0, 0.7],
        },
      },
      {
        time: 0.45,
        hipsPosOffset: [0, -2.8, 0],
        bones: {
          Spine: [0, 0, -0.15],
          LeftThigh: [0, 0, 1.28],
          LeftShin: [0, 0, -1.25],
          RightThigh: [0, 0, 1.28],
          RightShin: [0, 0, -1.25],
        },
      },
    ]);

    reg('exit_vehicle', 0.45, [
      {
        time: 0,
        hipsPosOffset: [0, -2.5, 0],
        bones: {
          Spine: [0, 0, -0.25],
          LeftThigh: [0, 0, 1.1],
          LeftShin: [0, 0, -1.1],
          RightThigh: [0, 0, 0.7],
          RightShin: [0, 0, -0.8],
        },
      },
      {
        time: 0.24,
        hipsPosOffset: [0, -0.9, 0],
        bones: {
          Spine: [0, 0, -0.12],
          LeftThigh: [0, 0, 0.45],
          LeftShin: [0, 0, -0.45],
          RightThigh: [0, 0, -0.1],
        },
      },
      {
        time: 0.45,
        hipsPosOffset: [0, 0, 0],
        bones: { Spine: [0, 0, 0], LeftThigh: [0, 0, 0], RightThigh: [0, 0, 0] },
      },
    ]);

    // 16. AIM PISTOL / RIFLE (used by Player & Police & Gang)
    reg('aim_pistol', 1.4, [
      {
        time: 0,
        bones: {
          Spine: [0, 0.14, -0.05],
          Chest: [0, 0.16, -0.02],
          Head: [0, -0.24, 0.04],
          RightUpperArm: [-0.08, 0, 1.48],
          RightForeArm: [0, 0, 0.12],
          LeftUpperArm: [0.32, 0.3, 1.28],
          LeftForeArm: [0, 0, 0.45],
        },
      },
      {
        time: 0.7,
        bones: {
          Spine: [0, 0.14, -0.07],
          Chest: [0, 0.16, -0.03],
          Head: [0, -0.24, 0.05],
          RightUpperArm: [-0.08, 0, 1.5],
          RightForeArm: [0, 0, 0.12],
          LeftUpperArm: [0.32, 0.3, 1.3],
          LeftForeArm: [0, 0, 0.45],
        },
      },
      {
        time: 1.4,
        bones: {
          Spine: [0, 0.14, -0.05],
          Chest: [0, 0.16, -0.02],
          Head: [0, -0.24, 0.04],
          RightUpperArm: [-0.08, 0, 1.48],
          RightForeArm: [0, 0, 0.12],
          LeftUpperArm: [0.32, 0.3, 1.28],
          LeftForeArm: [0, 0, 0.45],
        },
      },
    ]);

    reg('aim_rifle', 1.4, [
      {
        time: 0,
        bones: {
          Spine: [0, 0.22, -0.08],
          Chest: [0, 0.22, -0.04],
          Head: [0, -0.35, 0.06],
          RightUpperArm: [-0.14, -0.15, 1.22],
          RightForeArm: [0, 0, 0.85],
          LeftUpperArm: [0.38, 0.35, 1.32],
          LeftForeArm: [0, 0, 0.52],
        },
      },
      {
        time: 1.4,
        bones: {
          Spine: [0, 0.22, -0.08],
          Chest: [0, 0.22, -0.04],
          Head: [0, -0.35, 0.06],
          RightUpperArm: [-0.14, -0.15, 1.22],
          RightForeArm: [0, 0, 0.85],
          LeftUpperArm: [0.38, 0.35, 1.32],
          LeftForeArm: [0, 0, 0.52],
        },
      },
    ]);

    // 17. MELEE PUNCH
    reg('melee_punch', 0.38, [
      {
        time: 0,
        bones: {
          Chest: [0, -0.25, -0.06],
          RightUpperArm: [-0.15, 0, -0.35],
          RightForeArm: [0, 0, 1.2],
          LeftUpperArm: [0.25, 0, 0.7],
          LeftForeArm: [0, 0, 1.1],
        },
      },
      {
        time: 0.14,
        bones: {
          Chest: [0, 0.42, -0.14],
          Head: [0, -0.32, 0.12],
          RightUpperArm: [-0.08, 0.12, 1.55],
          RightForeArm: [0, 0, 0.1],
          LeftUpperArm: [0.2, 0, 0.45],
          LeftForeArm: [0, 0, 1.25],
        },
      },
      {
        time: 0.38,
        bones: {
          Chest: [0, 0, 0],
          Head: [0, 0, 0],
          RightUpperArm: [0, 0, 0.2],
          RightForeArm: [0, 0, 0.45],
        },
      },
    ]);

    // 18. INJURED IDLE & INJURED WALK
    reg('injured_idle', 2.0, [
      {
        time: 0,
        hipsPosOffset: [0, -0.35, 0],
        bones: {
          Spine: [0.08, 0, -0.18],
          Chest: [0.06, 0, -0.12],
          Head: [0, 0, 0.12],
          LeftUpperArm: [0.18, 0, 0.36],
          LeftForeArm: [0, 0, 1.35],
          RightUpperArm: [-0.1, 0, -0.08],
          LeftThigh: [0, 0, 0.18],
          LeftShin: [0, 0, -0.28],
        },
      },
      {
        time: 1.0,
        hipsPosOffset: [0, -0.5, 0],
        bones: {
          Spine: [0.1, 0, -0.24],
          Chest: [0.08, 0, -0.14],
          Head: [0, 0, 0.08],
          LeftUpperArm: [0.2, 0, 0.38],
          LeftForeArm: [0, 0, 1.4],
          RightUpperArm: [-0.1, 0, -0.08],
          LeftThigh: [0, 0, 0.22],
          LeftShin: [0, 0, -0.34],
        },
      },
      {
        time: 2.0,
        hipsPosOffset: [0, -0.35, 0],
        bones: {
          Spine: [0.08, 0, -0.18],
          Chest: [0.06, 0, -0.12],
          Head: [0, 0, 0.12],
          LeftUpperArm: [0.18, 0, 0.36],
          LeftForeArm: [0, 0, 1.35],
          RightUpperArm: [-0.1, 0, -0.08],
          LeftThigh: [0, 0, 0.18],
          LeftShin: [0, 0, -0.28],
        },
      },
    ]);

    reg('injured_walk', 1.1, [
      {
        time: 0,
        hipsPosOffset: [0, -0.45, 0],
        bones: {
          Spine: [0.12, 0, -0.2],
          Chest: [0.06, 0, -0.12],
          Head: [0, 0, 0.16],
          LeftUpperArm: [0.18, 0, 0.38],
          LeftForeArm: [0, 0, 1.35],
          RightUpperArm: [-0.1, 0, 0.2],
          LeftThigh: [0, 0, 0.32],
          LeftShin: [0, 0, -0.28],
          RightThigh: [0, 0, -0.2],
        },
      },
      {
        time: 0.55,
        hipsPosOffset: [0, -0.15, 0],
        bones: {
          Spine: [-0.04, 0, -0.14],
          Chest: [0, 0, -0.08],
          Head: [0, 0, 0.12],
          LeftUpperArm: [0.18, 0, 0.38],
          LeftForeArm: [0, 0, 1.35],
          RightUpperArm: [-0.1, 0, -0.15],
          LeftThigh: [0, 0, -0.15],
          RightThigh: [0, 0, 0.36],
          RightShin: [0, 0, -0.45],
        },
      },
      {
        time: 1.1,
        hipsPosOffset: [0, -0.45, 0],
        bones: {
          Spine: [0.12, 0, -0.2],
          Chest: [0.06, 0, -0.12],
          Head: [0, 0, 0.16],
          LeftUpperArm: [0.18, 0, 0.38],
          LeftForeArm: [0, 0, 1.35],
          RightUpperArm: [-0.1, 0, 0.2],
          LeftThigh: [0, 0, 0.32],
          LeftShin: [0, 0, -0.28],
          RightThigh: [0, 0, -0.2],
        },
      },
    ]);

    // 19. SURRENDER (hands up!)
    reg('surrender', 1.6, [
      {
        time: 0,
        bones: {
          Chest: [0, 0, 0.04],
          Head: [0, 0, -0.05],
          LeftUpperArm: [1.35, 0, 0.65],
          LeftForeArm: [0, 0, 1.45],
          RightUpperArm: [-1.35, 0, 0.65],
          RightForeArm: [0, 0, 1.45],
        },
      },
      {
        time: 0.8,
        bones: {
          Chest: [0, 0, 0.06],
          Head: [0, 0.06, -0.06],
          LeftUpperArm: [1.4, 0, 0.68],
          LeftForeArm: [0, 0, 1.5],
          RightUpperArm: [-1.4, 0, 0.68],
          RightForeArm: [0, 0, 1.5],
        },
      },
      {
        time: 1.6,
        bones: {
          Chest: [0, 0, 0.04],
          Head: [0, 0, -0.05],
          LeftUpperArm: [1.35, 0, 0.65],
          LeftForeArm: [0, 0, 1.45],
          RightUpperArm: [-1.35, 0, 0.65],
          RightForeArm: [0, 0, 1.45],
        },
      },
    ]);

    // 20. POLICE PATROL (confident upright stride, hand near belt/radio)
    reg('police_patrol', 1.0, [
      {
        time: 0,
        bones: {
          Chest: [0, -0.05, 0.02],
          Head: [0, 0.08, 0],
          LeftThigh: [0, 0, 0.42],
          LeftShin: [0, 0, -0.18],
          RightThigh: [0, 0, -0.38],
          RightShin: [0, 0, -0.22],
          LeftUpperArm: [0.1, 0, -0.24],
          LeftForeArm: [0, 0, 0.45],
          RightUpperArm: [-0.14, 0, 0.14],
          RightForeArm: [0, 0, 0.62],
        },
      },
      {
        time: 0.5,
        bones: {
          Chest: [0, 0.05, 0.02],
          Head: [0, -0.08, 0],
          LeftThigh: [0, 0, -0.38],
          LeftShin: [0, 0, -0.22],
          RightThigh: [0, 0, 0.42],
          RightShin: [0, 0, -0.18],
          LeftUpperArm: [0.1, 0, 0.28],
          LeftForeArm: [0, 0, 0.55],
          RightUpperArm: [-0.14, 0, 0.08],
          RightForeArm: [0, 0, 0.58],
        },
      },
      {
        time: 1.0,
        bones: {
          Chest: [0, -0.05, 0.02],
          Head: [0, 0.08, 0],
          LeftThigh: [0, 0, 0.42],
          LeftShin: [0, 0, -0.18],
          RightThigh: [0, 0, -0.38],
          RightShin: [0, 0, -0.22],
          LeftUpperArm: [0.1, 0, -0.24],
          LeftForeArm: [0, 0, 0.45],
          RightUpperArm: [-0.14, 0, 0.14],
          RightForeArm: [0, 0, 0.62],
        },
      },
    ]);

    // 21. CROUCH REACT (ducking/startled by horn, crash, gunfire, thunder)
    reg('crouch_react', 0.9, [
      {
        time: 0,
        hipsPosOffset: [0, -1.6, 0],
        bones: {
          Spine: [0, 0, -0.32],
          Chest: [0, 0, -0.24],
          Head: [0, 0, 0.35],
          LeftThigh: [0, 0, 0.72],
          LeftShin: [0, 0, -1.12],
          RightThigh: [0, 0, 0.72],
          RightShin: [0, 0, -1.12],
          LeftUpperArm: [0.4, 0, 0.9],
          LeftForeArm: [0, 0, 1.4],
          RightUpperArm: [-0.4, 0, 0.9],
          RightForeArm: [0, 0, 1.4],
        },
      },
      {
        time: 0.45,
        hipsPosOffset: [0, -1.8, 0],
        bones: {
          Spine: [0, 0.12, -0.35],
          Chest: [0, 0.1, -0.26],
          Head: [0, -0.15, 0.38],
          LeftThigh: [0, 0, 0.78],
          LeftShin: [0, 0, -1.2],
          RightThigh: [0, 0, 0.78],
          RightShin: [0, 0, -1.2],
          LeftUpperArm: [0.42, 0, 0.95],
          LeftForeArm: [0, 0, 1.45],
          RightUpperArm: [-0.42, 0, 0.95],
          RightForeArm: [0, 0, 1.45],
        },
      },
      {
        time: 0.9,
        hipsPosOffset: [0, -1.6, 0],
        bones: {
          Spine: [0, 0, -0.32],
          Chest: [0, 0, -0.24],
          Head: [0, 0, 0.35],
          LeftThigh: [0, 0, 0.72],
          LeftShin: [0, 0, -1.12],
          RightThigh: [0, 0, 0.72],
          RightShin: [0, 0, -1.12],
          LeftUpperArm: [0.4, 0, 0.9],
          LeftForeArm: [0, 0, 1.4],
          RightUpperArm: [-0.4, 0, 0.9],
          RightForeArm: [0, 0, 1.4],
        },
      },
    ]);

    this.clips = map;
    return map;
  }

  getClip(id: CharacterAnimId): THREE.AnimationClip {
    const map = this.ensureClips();
    return map.get(id) ?? map.get('idle')!;
  }

  getAllClipIds(): CharacterAnimId[] {
    return Array.from(this.ensureClips().keys());
  }
}

export const sharedAnimationLibrary = new SharedAnimationLibraryService();
