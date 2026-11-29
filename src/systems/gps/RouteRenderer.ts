import Phaser from 'phaser';
import type { GpsHudSnapshot } from './GpsTypes';

/**
 * Renders the active GTA V-style purple/magenta GPS street route directly onto
 * the game world (above road asphalt, below vehicles/buildings/player) and displays
 * the destination waypoint beacon above world geometry.
 */
export class RouteRenderer {
  private routeGfx: Phaser.GameObjects.Graphics;
  private waypointMarker: Phaser.GameObjects.Container;
  private pulseRing: Phaser.GameObjects.Arc;
  private lastDrawnVersion = -1;

  constructor(scene: Phaser.Scene) {
    this.routeGfx = scene.add.graphics().setDepth(5);

    this.waypointMarker = scene.add.container(0, 0).setDepth(23).setVisible(false);
    this.pulseRing = scene.add.circle(0, 0, 22, 0xc026d3, 0.22);
    this.pulseRing.setStrokeStyle(2.5, 0xe879f9, 0.9);

    const outerDiamond = scene.add.polygon(0, 0, [
      0, -14,
      11, 0,
      0, 14,
      -11, 0,
    ], 0x9333ea, 1);
    outerDiamond.setStrokeStyle(2, 0xfdf4ff, 0.95);

    const innerDot = scene.add.circle(0, 0, 3.5, 0xfdf4ff, 1);

    this.waypointMarker.add([this.pulseRing, outerDiamond, innerDot]);
  }

  sync(routeVersion: number, gps: GpsHudSnapshot, elapsedMs = 0): void {
    if (!gps.active || !gps.waypoint) {
      if (this.lastDrawnVersion !== -2) {
        this.routeGfx.clear();
        this.waypointMarker.setVisible(false);
        this.lastDrawnVersion = -2;
      }
      return;
    }

    this.waypointMarker.setPosition(gps.waypoint.x, gps.waypoint.y).setVisible(true);
    const wave = 0.88 + Math.sin(elapsedMs * 0.005) * 0.14;
    this.pulseRing.setScale(wave);

    if (this.lastDrawnVersion === routeVersion) {
      return;
    }
    this.lastDrawnVersion = routeVersion;

    this.routeGfx.clear();
    const pts = gps.routePoints;
    if (gps.reachable && pts.length >= 2) {
      // Soft dark-purple outer casing
      this.routeGfx.lineStyle(12, 0x581c87, 0.48);
      this.routeGfx.beginPath();
      this.routeGfx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        this.routeGfx.lineTo(pts[i].x, pts[i].y);
      }
      this.routeGfx.strokePath();

      // Core vivid GTA-style purple/magenta route line
      this.routeGfx.lineStyle(6, 0xc026d3, 0.94);
      this.routeGfx.beginPath();
      this.routeGfx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        this.routeGfx.lineTo(pts[i].x, pts[i].y);
      }
      this.routeGfx.strokePath();

      // Highlight center thread
      this.routeGfx.lineStyle(2, 0xf5d0fe, 0.7);
      this.routeGfx.beginPath();
      this.routeGfx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        this.routeGfx.lineTo(pts[i].x, pts[i].y);
      }
      this.routeGfx.strokePath();

      // Directional chevrons spaced along street segments
      this.drawDirectionChevrons(pts);
    }

    // Curb-to-pin connector indicator when destination pin sits inside a building/block
    const wp = gps.waypoint;
    const curbDist = Math.hypot(wp.x - wp.snappedX, wp.y - wp.snappedY);
    if (curbDist > 20) {
      this.routeGfx.lineStyle(2, 0xe879f9, 0.55);
      this.routeGfx.strokeCircle(wp.snappedX, wp.snappedY, 7);
    }
  }

  private drawDirectionChevrons(pts: Array<{ x: number; y: number }>): void {
    let distAccum = 48;
    const spacing = 115;
    this.routeGfx.lineStyle(2, 0xfdf4ff, 0.85);

    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const segLen = Math.hypot(dx, dy);
      if (segLen < 8) continue;

      const ux = dx / segLen;
      const uy = dy / segLen;
      const nx = -uy;
      const ny = ux;

      let pos = distAccum;
      while (pos < segLen - 14) {
        const cx = a.x + ux * pos;
        const cy = a.y + uy * pos;
        const tipX = cx + ux * 5;
        const tipY = cy + uy * 5;
        const lx = cx - ux * 3 + nx * 4.5;
        const ly = cy - uy * 3 + ny * 4.5;
        const rx = cx - ux * 3 - nx * 4.5;
        const ry = cy - uy * 3 - ny * 4.5;

        this.routeGfx.beginPath();
        this.routeGfx.moveTo(lx, ly);
        this.routeGfx.lineTo(tipX, tipY);
        this.routeGfx.lineTo(rx, ry);
        this.routeGfx.strokePath();

        pos += spacing;
      }
      distAccum = Math.max(24, pos - segLen);
    }
  }

  destroy(): void {
    this.routeGfx.destroy();
    this.waypointMarker.destroy(true);
  }
}
