import type { Vec2 } from '../../engine/core/Types';
import type { GpsHudSnapshot } from './GpsTypes';

/**
 * Renders the active GPS route line and destination waypoint onto the HUD Minimap canvas.
 * Expects `ctx` to already be translated to the radar center `(half, half)`.
 */
export function renderGpsOnMinimap(
  ctx: CanvasRenderingContext2D,
  gps: GpsHudSnapshot | undefined,
  playerPos: Vec2,
  radarSize: number,
  scale: number
): void {
  if (!gps || !gps.active || !gps.waypoint) return;

  const half = radarSize * 0.5;
  const toMiniX = (wx: number) => (wx - playerPos.x) * scale;
  const toMiniY = (wy: number) => (wy - playerPos.y) * scale;

  // 1. Purple/Magenta street-following route polyline
  const pts = gps.routePoints;
  if (gps.reachable && pts.length >= 2) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.strokeStyle = 'rgba(88, 28, 135, 0.72)';
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.moveTo(toMiniX(pts[0].x), toMiniY(pts[0].y));
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(toMiniX(pts[i].x), toMiniY(pts[i].y));
    }
    ctx.stroke();

    ctx.strokeStyle = '#d946ef';
    ctx.lineWidth = 3.0;
    ctx.beginPath();
    ctx.moveTo(toMiniX(pts[0].x), toMiniY(pts[0].y));
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(toMiniX(pts[i].x), toMiniY(pts[i].y));
    }
    ctx.stroke();
    ctx.restore();
  }

  // 2. Waypoint Destination Pin (clamped to radar rim if off-radar)
  const wp = gps.waypoint;
  let wx = toMiniX(wp.x);
  let wy = toMiniY(wp.y);
  const dist = Math.hypot(wx, wy);
  const maxR = half - 8;
  const clamped = dist > maxR;
  if (clamped && dist > 0.001) {
    wx = (wx / dist) * maxR;
    wy = (wy / dist) * maxR;
  }

  ctx.save();
  ctx.translate(wx, wy);

  if (!clamped) {
    // Outer ring on radar
    ctx.strokeStyle = 'rgba(232, 121, 249, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, 7.5, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Crisp purple diamond marker
  ctx.fillStyle = '#c026d3';
  ctx.strokeStyle = '#fdf4ff';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(0, -5.5);
  ctx.lineTo(5.5, 0);
  ctx.lineTo(0, 5.5);
  ctx.lineTo(-5.5, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
