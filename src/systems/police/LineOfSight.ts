import type { Rect, Vec2 } from '../../engine/core/Types';

export type WallQueryFn = (x: number, y: number, radius: number) => Rect[];

/**
 * Liang-Barsky / slab test for segment (ax,ay)->(bx,by) intersecting an axis-aligned rectangle.
 */
export function segmentIntersectsRect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  rect: Rect,
  pad = 0
): boolean {
  const minX = rect.x - pad;
  const maxX = rect.x + rect.w + pad;
  const minY = rect.y - pad;
  const maxY = rect.y + rect.h + pad;

  const dx = bx - ax;
  const dy = by - ay;

  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) < 1e-8) {
    if (ax < minX || ax > maxX) return false;
  } else {
    const invD = 1 / dx;
    let t1 = (minX - ax) * invD;
    let t2 = (maxX - ax) * invD;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  if (Math.abs(dy) < 1e-8) {
    if (ay < minY || ay > maxY) return false;
  } else {
    const invD = 1 / dy;
    let t1 = (minY - ay) * invD;
    let t2 = (maxY - ay) * invD;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  return tMin <= tMax;
}

export function segmentIntersectsAnyRect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  rects: Rect[],
  pad = 0
): boolean {
  const segMinX = Math.min(ax, bx) - pad;
  const segMaxX = Math.max(ax, bx) + pad;
  const segMinY = Math.min(ay, by) - pad;
  const segMaxY = Math.max(ay, by) + pad;

  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (r.x > segMaxX || r.x + r.w < segMinX || r.y > segMaxY || r.y + r.h < segMinY) {
      continue;
    }
    if (segmentIntersectsRect(ax, ay, bx, by, r, pad)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks unobstructed line-of-sight between two world points using solid building/obstacle boxes.
 */
export function hasLineOfSight(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  queryWalls: WallQueryFn
): boolean {
  const midX = (ax + bx) * 0.5;
  const midY = (ay + by) * 0.5;
  const halfSpan = Math.hypot(bx - ax, by - ay) * 0.5 + 28;
  const walls = queryWalls(midX, midY, halfSpan);
  if (walls.length === 0) return true;
  return !segmentIntersectsAnyRect(ax, ay, bx, by, walls, 0);
}

/**
 * Checks whether target (tx, ty) lies within a viewer's FOV cone (or close peripheral awareness)
 * AND has clear unoccluded line of sight.
 */
export function isPointInVisionCone(
  viewerX: number,
  viewerY: number,
  viewerAngle: number,
  fovRad: number,
  maxRange: number,
  targetX: number,
  targetY: number,
  queryWalls: WallQueryFn,
  peripheralRange = 46
): boolean {
  const dx = targetX - viewerX;
  const dy = targetY - viewerY;
  const distSq = dx * dx + dy * dy;
  if (distSq > maxRange * maxRange) return false;

  if (distSq > peripheralRange * peripheralRange) {
    const angleToTarget = Math.atan2(dy, dx);
    let diff = angleToTarget - viewerAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    if (Math.abs(diff) > fovRad * 0.5) {
      return false;
    }
  }

  return hasLineOfSight(viewerX, viewerY, targetX, targetY, queryWalls);
}

/**
 * Computes an obstacle-avoidance steering bias using forward/left/right whisker raycasts
 * against solid building boxes so police units navigate around corners and alleys cleanly.
 */
export function computeWallAvoidanceSteer(
  x: number,
  y: number,
  headingAngle: number,
  lookAhead: number,
  queryWalls: WallQueryFn
): { steerBias: number; blockedCenter: boolean } {
  const walls = queryWalls(x, y, lookAhead + 36);
  if (walls.length === 0) return { steerBias: 0, blockedCenter: false };

  const rayHit = (angleOffset: number, dist: number, pad = 10): boolean => {
    const a = headingAngle + angleOffset;
    return segmentIntersectsAnyRect(
      x,
      y,
      x + Math.cos(a) * dist,
      y + Math.sin(a) * dist,
      walls,
      pad
    );
  };

  const blockedCenter = rayHit(0, lookAhead * 0.85, 11);
  const blockedLeft = rayHit(-0.48, lookAhead, 9);
  const blockedRight = rayHit(0.48, lookAhead, 9);
  const blockedWideLeft = rayHit(-0.95, lookAhead * 0.72, 7);
  const blockedWideRight = rayHit(0.95, lookAhead * 0.72, 7);

  let steerBias = 0;
  if (blockedLeft) steerBias += 0.75;
  if (blockedWideLeft) steerBias += 0.45;
  if (blockedRight) steerBias -= 0.75;
  if (blockedWideRight) steerBias -= 0.45;

  if (blockedCenter && Math.abs(steerBias) < 0.2) {
    steerBias = blockedWideLeft && !blockedWideRight ? 0.95 : -0.95;
  }

  return {
    steerBias: Math.max(-1, Math.min(1, steerBias)),
    blockedCenter,
  };
}

/**
 * Checks if a position is currently concealed from a list of observers (behind walls or out of FOV).
 */
export function isPositionHiddenFromObservers(
  tx: number,
  ty: number,
  observers: Array<{ x: number; y: number; angle: number; range: number; fovRad: number }>,
  queryWalls: WallQueryFn
): boolean {
  for (let i = 0; i < observers.length; i++) {
    const o = observers[i];
    if (
      isPointInVisionCone(
        o.x,
        o.y,
        o.angle,
        o.fovRad,
        o.range,
        tx,
        ty,
        queryWalls,
        42
      )
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Picks an unobstructed alley/cover offset point near an anchor for police search sweeps.
 */
export function findAccessibleCoverPointsAround(
  cx: number,
  cy: number,
  radius: number,
  queryWalls: WallQueryFn,
  worldW: number,
  worldH: number
): Vec2[] {
  const candidates: Vec2[] = [];
  const walls = queryWalls(cx, cy, radius + 40);
  const rings = [radius * 0.45, radius * 0.78];

  for (const r of rings) {
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const px = Math.max(40, Math.min(worldW - 40, cx + Math.cos(a) * r));
      const py = Math.max(40, Math.min(worldH - 40, cy + Math.sin(a) * r));
      let insideWall = false;
      for (let w = 0; w < walls.length; w++) {
        const rect = walls[w];
        if (
          px >= rect.x - 14 &&
          px <= rect.x + rect.w + 14 &&
          py >= rect.y - 14 &&
          py <= rect.y + rect.h + 14
        ) {
          insideWall = true;
          break;
        }
      }
      if (!insideWall) {
        candidates.push({ x: px, y: py });
      }
    }
  }
  return candidates;
}
