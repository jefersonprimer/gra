import type { Vec2 } from '../../engine/core/Types';

export interface MapCameraState {
  /** World X currently centered in the viewport. */
  centerX: number;
  /** World Y currently centered in the viewport. */
  centerY: number;
  /** Viewport pixels per world pixel. */
  zoom: number;
}

/**
 * Pure camera/coordinate controller for the Full-Screen Interactive GPS Map.
 * Handles screen <-> world conversions, drag panning, wheel zooming around cursor,
 * and click-vs-drag threshold detection for placing/removing waypoints.
 */
export class MapWaypointController {
  readonly mapWidth: number;
  readonly mapHeight: number;
  viewportW = 800;
  viewportH = 600;
  camera: MapCameraState;

  private dragging = false;
  private pointerDownPos: Vec2 = { x: 0, y: 0 };
  private dragStartCam: Vec2 = { x: 0, y: 0 };
  private totalDragPx = 0;

  constructor(mapWidth: number, mapHeight: number) {
    this.mapWidth = Math.max(200, mapWidth);
    this.mapHeight = Math.max(200, mapHeight);
    this.camera = {
      centerX: this.mapWidth * 0.5,
      centerY: this.mapHeight * 0.5,
      zoom: 0.25,
    };
  }

  setViewportSize(w: number, h: number, fitOnFirst = false): void {
    const prevUninitialized = this.viewportW === 800 && this.viewportH === 600 && fitOnFirst;
    this.viewportW = Math.max(100, w);
    this.viewportH = Math.max(100, h);
    if (prevUninitialized) {
      this.fitMap();
    } else {
      this.clampCamera();
    }
  }

  fitMap(): void {
    const pad = 44;
    const zx = (this.viewportW - pad) / this.mapWidth;
    const zy = (this.viewportH - pad) / this.mapHeight;
    this.camera.zoom = Math.max(0.06, Math.min(2.5, Math.min(zx, zy)));
    this.camera.centerX = this.mapWidth * 0.5;
    this.camera.centerY = this.mapHeight * 0.5;
    this.clampCamera();
  }

  centerOn(worldX: number, worldY: number, minZoom?: number): void {
    if (minZoom !== undefined && this.camera.zoom < minZoom) {
      this.camera.zoom = Math.min(2.5, minZoom);
    }
    this.camera.centerX = worldX;
    this.camera.centerY = worldY;
    this.clampCamera();
  }

  screenToWorld(localX: number, localY: number): Vec2 {
    return {
      x: (localX - this.viewportW * 0.5) / this.camera.zoom + this.camera.centerX,
      y: (localY - this.viewportH * 0.5) / this.camera.zoom + this.camera.centerY,
    };
  }

  worldToScreen(worldX: number, worldY: number): Vec2 {
    return {
      x: (worldX - this.camera.centerX) * this.camera.zoom + this.viewportW * 0.5,
      y: (worldY - this.camera.centerY) * this.camera.zoom + this.viewportH * 0.5,
    };
  }

  zoomAt(factor: number, localX?: number, localY?: number): void {
    const pivotX = localX ?? this.viewportW * 0.5;
    const pivotY = localY ?? this.viewportH * 0.5;
    const before = this.screenToWorld(pivotX, pivotY);

    const minZoom = Math.min(0.08, Math.min(this.viewportW / this.mapWidth, this.viewportH / this.mapHeight) * 0.7);
    const nextZoom = Math.max(minZoom, Math.min(3.0, this.camera.zoom * factor));
    this.camera.zoom = nextZoom;

    const after = this.screenToWorld(pivotX, pivotY);
    this.camera.centerX += before.x - after.x;
    this.camera.centerY += before.y - after.y;
    this.clampCamera();
  }

  onPointerDown(localX: number, localY: number): void {
    this.dragging = true;
    this.pointerDownPos = { x: localX, y: localY };
    this.dragStartCam = { x: this.camera.centerX, y: this.camera.centerY };
    this.totalDragPx = 0;
  }

  onPointerMove(localX: number, localY: number): boolean {
    if (!this.dragging) return false;
    const dx = localX - this.pointerDownPos.x;
    const dy = localY - this.pointerDownPos.y;
    this.totalDragPx = Math.max(this.totalDragPx, Math.hypot(dx, dy));
    this.camera.centerX = this.dragStartCam.x - dx / this.camera.zoom;
    this.camera.centerY = this.dragStartCam.y - dy / this.camera.zoom;
    this.clampCamera();
    return true;
  }

  /**
   * Ends drag interaction. Returns `true` if this gesture was a clean click (not a pan drag).
   */
  onPointerUp(): boolean {
    const wasClick = this.dragging && this.totalDragPx < 6;
    this.dragging = false;
    return wasClick;
  }

  private clampCamera(): void {
    const marginX = this.mapWidth * 0.15;
    const marginY = this.mapHeight * 0.15;
    this.camera.centerX = Math.max(-marginX, Math.min(this.mapWidth + marginX, this.camera.centerX));
    this.camera.centerY = Math.max(-marginY, Math.min(this.mapHeight + marginY, this.camera.centerY));
  }
}
