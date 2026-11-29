import type { Rect } from '../core/Types';

export interface CircleCollisionResult {
  collided: boolean;
  pushX: number;
  pushY: number;
}

/**
 * Resolves a circle against a list of solid AABB rectangles, returning the
 * minimum translation vector so entities slide smoothly along walls.
 */
export function resolveCircleVsRects(
  cx: number,
  cy: number,
  radius: number,
  rects: Rect[]
): CircleCollisionResult {
  let x = cx;
  let y = cy;
  let collided = false;

  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    const closestX = Math.max(r.x, Math.min(x, r.x + r.w));
    const closestY = Math.max(r.y, Math.min(y, r.y + r.h));
    const dx = x - closestX;
    const dy = y - closestY;
    const distSq = dx * dx + dy * dy;

    if (distSq < radius * radius) {
      collided = true;
      const dist = Math.sqrt(distSq);
      if (dist > 0.0001) {
        const overlap = radius - dist;
        x += (dx / dist) * overlap;
        y += (dy / dist) * overlap;
      } else {
        // Center is inside rect: push out along shallowest axis
        const leftPen = x - r.x;
        const rightPen = r.x + r.w - x;
        const topPen = y - r.y;
        const bottomPen = r.y + r.h - y;
        const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);
        if (minPen === leftPen) x = r.x - radius;
        else if (minPen === rightPen) x = r.x + r.w + radius;
        else if (minPen === topPen) y = r.y - radius;
        else y = r.y + r.h + radius;
      }
    }
  }

  return {
    collided,
    pushX: x - cx,
    pushY: y - cy,
  };
}
