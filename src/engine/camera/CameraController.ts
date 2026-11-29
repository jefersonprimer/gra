import Phaser from 'phaser';

export class CameraController {
  private camera: Phaser.Cameras.Scene2D.Camera;
  private targetZoom = 1.05;
  private shakeIntensity = 0;
  private panTime = 0;
  private lookAheadX = 0;
  private lookAheadY = 0;

  constructor(camera: Phaser.Cameras.Scene2D.Camera, worldWidth: number, worldHeight: number) {
    this.camera = camera;
    this.camera.setBounds(0, 0, worldWidth, worldHeight);
    this.camera.setZoom(1.05);
  }

  addShake(amount: number): void {
    this.shakeIntensity = Math.min(18, Math.max(this.shakeIntensity, amount));
  }

  updateTitlePan(dt: number, centerX: number, centerY: number): void {
    this.panTime += dt * 0.16;
    const px = centerX + Math.cos(this.panTime) * 620;
    const py = centerY + Math.sin(this.panTime * 0.8) * 540;
    this.camera.setZoom(1.02);
    let nextScrollX = px - this.camera.width * 0.5;
    let nextScrollY = py - this.camera.height * 0.5;
    if (this.camera.useBounds) {
      nextScrollX = this.camera.clampX(nextScrollX);
      nextScrollY = this.camera.clampY(nextScrollY);
    }
    this.camera.scrollX = nextScrollX;
    this.camera.scrollY = nextScrollY;
  }

  updateFollow(
    dt: number,
    targetX: number,
    targetY: number,
    velX: number,
    velY: number,
    inVehicle: boolean,
    speed: number
  ): void {
    // Classic GTA1 subtle zoom out at high speeds so players can see turns ahead
    const desiredZoom = inVehicle
      ? Phaser.Math.Clamp(1.02 - (speed / 650) * 0.24, 0.78, 1.02)
      : 1.12;
    this.targetZoom = Phaser.Math.Linear(this.targetZoom, desiredZoom, Math.min(1, dt * 4));
    this.camera.setZoom(this.targetZoom);

    // Subtle look-ahead in direction of motion
    const lookFactor = inVehicle ? 0.28 : 0.08;
    const desiredLookX = Phaser.Math.Clamp(velX * lookFactor, -180, 180);
    const desiredLookY = Phaser.Math.Clamp(velY * lookFactor, -140, 140);
    this.lookAheadX = Phaser.Math.Linear(this.lookAheadX, desiredLookX, Math.min(1, dt * 5));
    this.lookAheadY = Phaser.Math.Linear(this.lookAheadY, desiredLookY, Math.min(1, dt * 5));

    const goalX = targetX + this.lookAheadX - this.camera.width * 0.5;
    const goalY = targetY + this.lookAheadY - this.camera.height * 0.5;

    const lerp = Math.min(1, dt * 11);
    let nextScrollX = Phaser.Math.Linear(this.camera.scrollX, goalX, lerp);
    let nextScrollY = Phaser.Math.Linear(this.camera.scrollY, goalY, lerp);

    if (this.shakeIntensity > 0.15) {
      nextScrollX += (Math.random() - 0.5) * this.shakeIntensity * 2;
      nextScrollY += (Math.random() - 0.5) * this.shakeIntensity * 2;
      this.shakeIntensity *= Math.pow(0.02, dt);
    } else {
      this.shakeIntensity = 0;
    }

    if (this.camera.useBounds) {
      nextScrollX = this.camera.clampX(nextScrollX);
      nextScrollY = this.camera.clampY(nextScrollY);
    }

    this.camera.scrollX = nextScrollX;
    this.camera.scrollY = nextScrollY;
  }
}
