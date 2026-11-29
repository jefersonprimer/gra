import type { Rect } from '../../engine/core/Types';
import { resolveCircleVsRects } from '../../engine/physics/CollisionResolver';
import type {
  BloodBurstEvent,
  CharacterAnimId,
  CharacterPhysicsState,
  ImpactDirection,
} from './CharacterTypes';

const GRAVITY = 440; // world units / s^2

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function createCharacterPhysicsState(): CharacterPhysicsState {
  return {
    impactState: 'none',
    impactDir: 'front',
    impactSeverity: 0,
    zHeight: 0,
    vz: 0,
    knockVx: 0,
    knockVy: 0,
    ragdollPitch: 0,
    ragdollRoll: 0,
    ragdollYawOffset: 0,
    ragdollAngVelPitch: 0,
    ragdollAngVelRoll: 0,
    stateTimer: 0,
    cooldownTimer: 0,
    hasPlayedDeathAnim: false,
  };
}

export function resetCharacterPhysicsState(state: CharacterPhysicsState): void {
  state.impactState = 'none';
  state.impactDir = 'front';
  state.impactSeverity = 0;
  state.zHeight = 0;
  state.vz = 0;
  state.knockVx = 0;
  state.knockVy = 0;
  state.ragdollPitch = 0;
  state.ragdollRoll = 0;
  state.ragdollYawOffset = 0;
  state.ragdollAngVelPitch = 0;
  state.ragdollAngVelRoll = 0;
  state.stateTimer = 0;
  state.cooldownTimer = 0;
  state.hasPlayedDeathAnim = false;
}

/**
 * Determines which side of the character (front / back / left / right)
 * received the incoming force vector (impactDirX, impactDirY pointing in direction of impact travel).
 */
export function computeImpactDirection(
  charAngle: number,
  impactDirX: number,
  impactDirY: number
): ImpactDirection {
  const len = Math.hypot(impactDirX, impactDirY);
  if (len < 0.001) return 'front';
  const ix = impactDirX / len;
  const iy = impactDirY / len;

  // Incoming hit vector relative to character facing vector (cos a, sin a)
  // If vehicle travels +fx, it hits character from behind ('back') when facing same way,
  // or hits character's front when traveling opposite (-fx).
  const fx = Math.cos(charAngle);
  const fy = Math.sin(charAngle);
  const rx = -fy; // right-hand side (+Z in 3D)
  const ry = fx;

  const forwardDot = ix * fx + iy * fy;
  const rightDot = ix * rx + iy * ry;

  if (Math.abs(forwardDot) >= Math.abs(rightDot)) {
    // Traveling along character forward => struck from behind ('back'), opposite => 'front'
    return forwardDot >= 0 ? 'back' : 'front';
  }
  // Traveling toward character's right => struck on 'left' flank, toward left => 'right'
  return rightDot >= 0 ? 'left' : 'right';
}

export function applyVehicleCollisionImpact(
  state: CharacterPhysicsState,
  charAngle: number,
  impactDirX: number,
  impactDirY: number,
  impactSpeed: number,
  vehicleMass: number,
  isAliveAfterDamage: boolean,
  _currentHealth: number
): boolean {
  // Anti-spam guard: avoid restarting fall/hit clip repeatedly while vehicle overlaps
  if (state.cooldownTimer > 0 && state.impactState !== 'none') {
    // Still keep minor slide velocity if dead so vehicle pushes body aside
    if (!isAliveAfterDamage) {
      const len = Math.hypot(impactDirX, impactDirY) || 1;
      state.knockVx += (impactDirX / len) * Math.min(85, impactSpeed * 0.25);
      state.knockVy += (impactDirY / len) * Math.min(85, impactSpeed * 0.25);
    }
    return false;
  }

  const len = Math.hypot(impactDirX, impactDirY) || 1;
  const nx = impactDirX / len;
  const ny = impactDirY / len;

  const dir = computeImpactDirection(charAngle, nx, ny);
  const massFactor = clamp(Math.sqrt(Math.max(200, vehicleMass) / 1200), 0.72, 1.55);
  const severity = clamp(((impactSpeed - 25) / 260) * massFactor, 0.16, 1.0);

  state.impactDir = dir;
  state.impactSeverity = severity;
  state.cooldownTimer = 0.28;

  const launchSpeed = clamp(impactSpeed * 0.72 * massFactor, 55, 340);
  state.knockVx = nx * launchSpeed;
  state.knockVy = ny * launchSpeed;

  if (!isAliveAfterDamage) {
    state.impactState = 'dead';
    state.stateTimer = state.hasPlayedDeathAnim ? 99 : 0;
    if (impactSpeed > 95) {
      state.vz = clamp(65 + severity * 145, 55, 225);
      state.zHeight = Math.max(state.zHeight, 1.2);
      state.ragdollAngVelPitch = (dir === 'front' ? -1 : 1) * (2.4 + severity * 3.8);
      state.ragdollAngVelRoll = (dir === 'left' ? 1 : -1) * (1.8 + severity * 3.2);
    }
    return true;
  }

  // Living character: heavy hit causes airborne ragdoll -> knockdown -> stand_up
  if (impactSpeed > 88 || state.impactState === 'airborne') {
    state.impactState = 'airborne';
    state.vz = clamp(60 + severity * 135, 55, 195);
    state.zHeight = Math.max(state.zHeight, 1.0);
    state.stateTimer = 0.95 + severity * 0.75; // ground recovery wait once landed
    state.ragdollAngVelPitch = (dir === 'front' ? -1 : 1) * (2.2 + severity * 3.0);
    state.ragdollAngVelRoll = (dir === 'left' ? 1 : -1) * (1.6 + severity * 2.5);
  } else {
    state.impactState = 'stagger';
    state.stateTimer = 0.42;
  }

  return true;
}

export function applyCombatImpact(
  state: CharacterPhysicsState,
  charAngle: number,
  impactDirX: number,
  impactDirY: number,
  damage: number,
  isAliveAfterDamage: boolean,
  isExplosion = false
): void {
  const len = Math.hypot(impactDirX, impactDirY) || 1;
  const nx = impactDirX / len;
  const ny = impactDirY / len;
  const dir = computeImpactDirection(charAngle, nx, ny);
  const severity = isExplosion
    ? 1.0
    : clamp(damage / 45, 0.22, 0.9);

  state.impactDir = dir;
  state.impactSeverity = severity;
  state.cooldownTimer = 0.16;

  const push = isExplosion ? 240 : clamp(damage * 2.4, 35, 130);
  state.knockVx = nx * push;
  state.knockVy = ny * push;

  if (!isAliveAfterDamage) {
    state.impactState = 'dead';
    state.stateTimer = state.hasPlayedDeathAnim ? 99 : 0;
    if (isExplosion) {
      state.vz = 155;
      state.zHeight = Math.max(state.zHeight, 1.5);
      state.ragdollAngVelPitch = 4.2;
      state.ragdollAngVelRoll = 3.1;
    }
    return;
  }

  if (isExplosion || (damage >= 35 && state.impactState !== 'dead')) {
    state.impactState = 'airborne';
    state.vz = isExplosion ? 145 : 80;
    state.zHeight = Math.max(state.zHeight, 0.8);
    state.stateTimer = 0.85;
  } else if (state.impactState === 'none') {
    state.impactState = 'stagger';
    state.stateTimer = 0.36;
  }
}

export function stepCharacterPhysics(
  state: CharacterPhysicsState,
  dt: number,
  pos: { x: number; y: number },
  radius: number,
  worldWidth: number,
  worldHeight: number,
  queryWalls?: (x: number, y: number, r: number) => Rect[]
): void {
  if (state.cooldownTimer > 0) {
    state.cooldownTimer = Math.max(0, state.cooldownTimer - dt);
  }

  // 1. Horizontal knockback displacement with wall/bounds containment
  if (Math.abs(state.knockVx) > 1 || Math.abs(state.knockVy) > 1) {
    pos.x = clamp(pos.x + state.knockVx * dt, 16, worldWidth - 16);
    pos.y = clamp(pos.y + state.knockVy * dt, 16, worldHeight - 16);

    if (queryWalls) {
      const walls = queryWalls(pos.x, pos.y, radius + 16);
      const col = resolveCircleVsRects(pos.x, pos.y, radius, walls);
      if (col.collided) {
        pos.x += col.pushX;
        pos.y += col.pushY;
        state.knockVx *= 0.25;
        state.knockVy *= 0.25;
      }
    }

    const drag = state.zHeight > 0.2 ? 1.4 : 6.8;
    const damp = Math.exp(-drag * dt);
    state.knockVx *= damp;
    state.knockVy *= damp;
    if (Math.hypot(state.knockVx, state.knockVy) < 3) {
      state.knockVx = 0;
      state.knockVy = 0;
    }
  }

  // 2. Vertical gravity + ground clamp (never sink below terrain y=0)
  if (state.zHeight > 0 || state.vz !== 0) {
    state.vz -= GRAVITY * dt;
    state.zHeight += state.vz * dt;
    if (state.zHeight <= 0) {
      state.zHeight = 0;
      if (state.vz < -95) {
        state.vz = -state.vz * 0.24; // slight bounce on hard landing
      } else {
        state.vz = 0;
      }
    }
  }

  // 3. Airborne ragdoll tumble rotation & settling
  if (state.zHeight > 0.4) {
    state.ragdollPitch += state.ragdollAngVelPitch * dt;
    state.ragdollRoll += state.ragdollAngVelRoll * dt;
    state.ragdollPitch = clamp(state.ragdollPitch, -1.1, 1.1);
    state.ragdollRoll = clamp(state.ragdollRoll, -1.1, 1.1);
  } else {
    // Dampen additive ragdoll angles smoothly onto the ground plane
    const settle = Math.exp(-9 * dt);
    state.ragdollPitch *= settle;
    state.ragdollRoll *= settle;
    state.ragdollAngVelPitch = 0;
    state.ragdollAngVelRoll = 0;
    if (Math.abs(state.ragdollPitch) < 0.01) state.ragdollPitch = 0;
    if (Math.abs(state.ragdollRoll) < 0.01) state.ragdollRoll = 0;
  }

  // 4. State machine progression (prevent looping or stuck states)
  if (state.impactState === 'stagger') {
    state.stateTimer -= dt;
    if (state.stateTimer <= 0) {
      state.impactState = 'none';
      state.stateTimer = 0;
    }
  } else if (state.impactState === 'airborne') {
    if (state.zHeight <= 0.05 && Math.abs(state.vz) < 12) {
      state.impactState = 'knocked_down';
      // FallWait duration stays between 0.5s and 1.1s
      state.stateTimer = clamp(state.stateTimer, 0.45, 1.15);
    }
  } else if (state.impactState === 'knocked_down') {
    state.stateTimer -= dt;
    if (state.stateTimer <= 0) {
      state.impactState = 'getting_up';
      state.stateTimer = 1.05; // matches stand_up clip duration
    }
  } else if (state.impactState === 'getting_up') {
    state.stateTimer -= dt;
    if (state.stateTimer <= 0) {
      state.impactState = 'none';
      state.stateTimer = 0;
      state.ragdollPitch = 0;
      state.ragdollRoll = 0;
    }
  } else if (state.impactState === 'dead') {
    state.stateTimer += dt;
    if (!state.hasPlayedDeathAnim && state.stateTimer >= 0.72) {
      state.hasPlayedDeathAnim = true;
    }
  }
}

export function resolveImpactAnimation(
  state: CharacterPhysicsState
): { animId: CharacterAnimId; timeScale: number } | null {
  if (state.impactState === 'dead') {
    if (state.zHeight > 4) {
      return { animId: 'fall', timeScale: 1.0 };
    }
    if (!state.hasPlayedDeathAnim && state.stateTimer < 0.72) {
      const clip: CharacterAnimId =
        state.impactDir === 'back'
          ? 'death_back'
          : state.impactDir === 'left'
            ? 'death_left'
            : state.impactDir === 'right'
              ? 'death_right'
              : 'death_front';
      return { animId: clip, timeScale: 1.0 };
    }
    return { animId: 'lying_down', timeScale: 1.0 };
  }

  if (state.impactState === 'airborne') {
    return { animId: 'fall', timeScale: 1.15 };
  }

  if (state.impactState === 'knocked_down') {
    return { animId: 'lying_down', timeScale: 1.0 };
  }

  if (state.impactState === 'getting_up') {
    return { animId: 'stand_up', timeScale: 1.05 };
  }

  if (state.impactState === 'stagger') {
    const clip: CharacterAnimId =
      state.impactDir === 'back'
        ? 'hit_back'
        : state.impactDir === 'left'
          ? 'hit_left'
          : state.impactDir === 'right'
            ? 'hit_right'
            : 'hit_front';
    return { animId: clip, timeScale: 1.1 };
  }

  return null;
}

export function createBloodBurstEvent(
  x: number,
  y: number,
  zHeight: number,
  dirX: number,
  dirY: number,
  intensity: number
): BloodBurstEvent {
  const len = Math.hypot(dirX, dirY) || 1;
  return {
    x,
    y,
    zHeight: Math.max(2, zHeight + 6),
    dirX: dirX / len,
    dirY: dirY / len,
    intensity: clamp(intensity, 0.2, 1.5),
  };
}
