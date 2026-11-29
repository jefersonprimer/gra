import * as THREE from 'three';

const MAX_RAIN_DROPS_HW = 850;
const MAX_RAIN_DROPS_SW = 300;
const MAX_SPLASHES = 160;

interface DropState {
  wx: number;
  wz: number;
  y: number;
  speed: number;
  length: number;
}

interface SplashState {
  wx: number;
  wz: number;
  age: number;
  maxAge: number;
}

/**
 * High-performance pooled Three.js rain particle streaks + ground splashes.
 * Drops wrap in world coordinates around the active camera so moving vehicles
 * drive naturally through the rain with zero per-frame allocations.
 */
export class RainSystem {
  readonly group = new THREE.Group();
  private maxDrops: number;
  private drops: DropState[] = [];
  private splashes: SplashState[] = [];

  private dropPositions: Float32Array;
  private dropGeometry: THREE.BufferGeometry;
  private dropMaterial: THREE.LineBasicMaterial;
  private dropLines: THREE.LineSegments;

  private splashPositions: Float32Array;
  private splashGeometry: THREE.BufferGeometry;
  private splashMaterial: THREE.LineBasicMaterial;
  private splashLines: THREE.LineSegments;

  constructor(isSoftwareGl = false) {
    this.maxDrops = isSoftwareGl ? MAX_RAIN_DROPS_SW : MAX_RAIN_DROPS_HW;

    for (let i = 0; i < this.maxDrops; i++) {
      this.drops.push({
        wx: (Math.random() - 0.5) * 2000,
        wz: (Math.random() - 0.5) * 1600,
        y: Math.random() * 280,
        speed: 620 + Math.random() * 440,
        length: 14 + Math.random() * 18,
      });
    }

    for (let i = 0; i < MAX_SPLASHES; i++) {
      this.splashes.push({
        wx: (Math.random() - 0.5) * 1800,
        wz: (Math.random() - 0.5) * 1400,
        age: Math.random() * 0.25,
        maxAge: 0.16 + Math.random() * 0.14,
      });
    }

    this.dropPositions = new Float32Array(this.maxDrops * 2 * 3);
    this.dropGeometry = new THREE.BufferGeometry();
    this.dropGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(this.dropPositions, 3)
    );
    this.dropGeometry.setDrawRange(0, 0);
    this.dropMaterial = new THREE.LineBasicMaterial({
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.45,
      depthTest: false,
      depthWrite: false,
    });
    this.dropLines = new THREE.LineSegments(this.dropGeometry, this.dropMaterial);
    this.dropLines.renderOrder = 950;
    this.dropLines.frustumCulled = false;

    // Each splash is a tiny 4-segment diamond (8 vertices)
    this.splashPositions = new Float32Array(MAX_SPLASHES * 8 * 3);
    this.splashGeometry = new THREE.BufferGeometry();
    this.splashGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(this.splashPositions, 3)
    );
    this.splashGeometry.setDrawRange(0, 0);
    this.splashMaterial = new THREE.LineBasicMaterial({
      color: 0xe2e8f0,
      transparent: true,
      opacity: 0.35,
      depthTest: false,
      depthWrite: false,
    });
    this.splashLines = new THREE.LineSegments(this.splashGeometry, this.splashMaterial);
    this.splashLines.renderOrder = 945;
    this.splashLines.frustumCulled = false;

    this.group.add(this.splashLines, this.dropLines);
  }

  update(
    dt: number,
    centerX: number,
    centerY: number,
    viewWorldW: number,
    viewWorldH: number,
    params: {
      enabled: boolean;
      rainIntensity: number;
      windSpeed: number;
      windAngleRad: number;
      nightFactor: number;
      lightningFlash: number;
    }
  ): void {
    const active = params.enabled && params.rainIntensity > 0.015;
    this.group.visible = active;
    if (!active) return;

    const spanW = Math.max(1100, viewWorldW * 1.25);
    const spanH = Math.max(900, viewWorldH * 1.4);
    const halfW = spanW * 0.5;
    const halfH = spanH * 0.5;

    const activeDrops = Math.max(
      18,
      Math.floor(this.maxDrops * Math.pow(params.rainIntensity, 0.85))
    );
    const activeSplashes = Math.max(
      8,
      Math.floor(MAX_SPLASHES * params.rainIntensity)
    );

    const windMag = (40 + params.windSpeed * 280) * (0.4 + params.rainIntensity * 0.6);
    const windVx = Math.cos(params.windAngleRad) * windMag;
    const windVz = Math.sin(params.windAngleRad) * windMag;

    const wrap = (val: number, center: number, span: number, half: number): number => {
      const rel = val - center;
      const wrapped = ((((rel + half) % span) + span) % span) - half;
      return center + wrapped;
    };

    const speedBoost = 0.85 + params.rainIntensity * 0.4;
    for (let i = 0; i < activeDrops; i++) {
      const d = this.drops[i];
      const fallSpeed = d.speed * speedBoost;
      d.wx = wrap(d.wx + windVx * dt, centerX, spanW, halfW);
      d.wz = wrap(d.wz + windVz * dt, centerY, spanH, halfH);
      d.y -= fallSpeed * dt;
      if (d.y < 140) {
        d.y = 380 + (d.y % 60);
      }

      const lenScale = d.length * (0.75 + params.rainIntensity * 0.55);
      const slantX = (windVx / fallSpeed) * lenScale;
      const slantZ = (windVz / fallSpeed) * lenScale;

      const idx = i * 6;
      this.dropPositions[idx] = d.wx;
      this.dropPositions[idx + 1] = d.y;
      this.dropPositions[idx + 2] = d.wz;

      this.dropPositions[idx + 3] = d.wx - slantX;
      this.dropPositions[idx + 4] = d.y + lenScale;
      this.dropPositions[idx + 5] = d.wz - slantZ;
    }

    const posAttr = this.dropGeometry.getAttribute('position') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    this.dropGeometry.setDrawRange(0, activeDrops * 2);

    this.dropMaterial.opacity = Math.min(
      0.72,
      0.22 + params.rainIntensity * 0.42 + params.lightningFlash * 0.25
    );
    const baseHex = params.nightFactor > 0.5 ? 0x94a3b8 : 0xdbeafe;
    this.dropMaterial.color.setHex(baseHex);
    if (params.lightningFlash > 0.1) {
      this.dropMaterial.color.lerp(new THREE.Color(0xffffff), Math.min(0.8, params.lightningFlash));
    }

    // Update ground rain splashes
    for (let i = 0; i < activeSplashes; i++) {
      const s = this.splashes[i];
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.age = 0;
        s.wx = centerX + (Math.random() - 0.5) * spanW * 0.9;
        s.wz = centerY + (Math.random() - 0.5) * spanH * 0.9;
      } else {
        s.wx = wrap(s.wx, centerX, spanW, halfW);
        s.wz = wrap(s.wz, centerY, spanH, halfH);
      }

      const r = 1.2 + (s.age / s.maxAge) * (3.8 + params.rainIntensity * 2.5);
      const y = 2.0;
      const base = i * 24;
      // Top-Right
      this.splashPositions[base] = s.wx;
      this.splashPositions[base + 1] = y;
      this.splashPositions[base + 2] = s.wz - r;
      this.splashPositions[base + 3] = s.wx + r;
      this.splashPositions[base + 4] = y;
      this.splashPositions[base + 5] = s.wz;
      // Right-Bottom
      this.splashPositions[base + 6] = s.wx + r;
      this.splashPositions[base + 7] = y;
      this.splashPositions[base + 8] = s.wz;
      this.splashPositions[base + 9] = s.wx;
      this.splashPositions[base + 10] = y;
      this.splashPositions[base + 11] = s.wz + r;
      // Bottom-Left
      this.splashPositions[base + 12] = s.wx;
      this.splashPositions[base + 13] = y;
      this.splashPositions[base + 14] = s.wz + r;
      this.splashPositions[base + 15] = s.wx - r;
      this.splashPositions[base + 16] = y;
      this.splashPositions[base + 17] = s.wz;
      // Left-Top
      this.splashPositions[base + 18] = s.wx - r;
      this.splashPositions[base + 19] = y;
      this.splashPositions[base + 20] = s.wz;
      this.splashPositions[base + 21] = s.wx;
      this.splashPositions[base + 22] = y;
      this.splashPositions[base + 23] = s.wz - r;
    }

    const splashAttr = this.splashGeometry.getAttribute('position') as THREE.BufferAttribute;
    splashAttr.needsUpdate = true;
    this.splashGeometry.setDrawRange(0, activeSplashes * 8);
    this.splashMaterial.opacity = 0.16 + params.rainIntensity * 0.28;
  }

  dispose(): void {
    this.dropGeometry.dispose();
    this.dropMaterial.dispose();
    this.splashGeometry.dispose();
    this.splashMaterial.dispose();
  }
}
