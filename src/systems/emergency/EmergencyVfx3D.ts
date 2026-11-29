import * as THREE from 'three';
import type { FireInstance, WaterJetVisual } from './EmergencyTypes';

interface FlameParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  kind: 'flame' | 'smoke' | 'water';
}

const MAX_FLAME_INSTANCES = 180;
const MAX_SMOKE_INSTANCES = 180;
const MAX_WATER_INSTANCES = 160;

export class EmergencyVfx3D {
  private scene: THREE.Scene;
  private flameMesh: THREE.InstancedMesh;
  private smokeMesh: THREE.InstancedMesh;
  private waterMesh: THREE.InstancedMesh;
  private particles: FlameParticle[] = [];
  private spawnAccum = 0;
  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    const flameGeo = new THREE.SphereGeometry(1, 7, 6);
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.flameMesh = new THREE.InstancedMesh(flameGeo, flameMat, MAX_FLAME_INSTANCES);
    this.flameMesh.frustumCulled = false;
    this.flameMesh.count = 0;
    this.scene.add(this.flameMesh);

    const smokeGeo = new THREE.SphereGeometry(1, 7, 6);
    const smokeMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    this.smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, MAX_SMOKE_INSTANCES);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.count = 0;
    this.scene.add(this.smokeMesh);

    const waterGeo = new THREE.SphereGeometry(1, 6, 5);
    const waterMat = new THREE.MeshBasicMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    this.waterMesh = new THREE.InstancedMesh(waterGeo, waterMat, MAX_WATER_INSTANCES);
    this.waterMesh.frustumCulled = false;
    this.waterMesh.count = 0;
    this.scene.add(this.waterMesh);
  }

  update(dt: number, fires: FireInstance[], waterJets: WaterJetVisual[]): void {
    this.spawnAccum += dt;

    if (this.spawnAccum >= 0.045) {
      this.spawnAccum = 0;
      for (let i = 0; i < fires.length; i++) {
        const f = fires[i];
        if (f.extinguished || f.intensity <= 0.02) continue;
        const spread = Math.max(8, f.spreadRadius * 0.24 * f.intensity);
        const flameCount = f.tier === 'critical' ? 3 : f.tier === 'large' ? 2 : 1;
        for (let k = 0; k < flameCount; k++) {
          if (this.particles.length >= 480) break;
          this.particles.push({
            x: f.x + (Math.random() - 0.5) * spread,
            y: 1.5 + Math.random() * 2.5,
            z: f.y + (Math.random() - 0.5) * spread,
            vx: (Math.random() - 0.5) * 14,
            vy: 16 + Math.random() * 22 * f.intensity,
            vz: (Math.random() - 0.5) * 14,
            life: 0,
            maxLife: 0.38 + Math.random() * 0.26,
            size: (4.2 + Math.random() * 4.5) * (0.65 + f.intensity * 0.75),
            kind: 'flame',
          });
        }

        if (this.particles.length < 480 && Math.random() < 0.75) {
          this.particles.push({
            x: f.x + (Math.random() - 0.5) * spread * 1.1,
            y: 7 + Math.random() * 5,
            z: f.y + (Math.random() - 0.5) * spread * 1.1,
            vx: (Math.random() - 0.5) * 16,
            vy: 18 + Math.random() * 16,
            vz: (Math.random() - 0.5) * 16,
            life: 0,
            maxLife: 1.15 + Math.random() * 0.65,
            size: (5.5 + Math.random() * 5.0) * (0.7 + f.smokeLevel * 0.7),
            kind: 'smoke',
          });
        }
      }

      for (let i = 0; i < waterJets.length; i++) {
        const j = waterJets[i];
        const dx = j.toX - j.fromX;
        const dy = j.toY - j.fromY;
        const len = Math.hypot(dx, dy) || 1;
        const spd = Math.max(90, len * 2.6);
        for (let k = 0; k < 2; k++) {
          if (this.particles.length >= 500) break;
          this.particles.push({
            x: j.fromX + (Math.random() - 0.5) * 2,
            y: 4.5 + Math.random() * 1.5,
            z: j.fromY + (Math.random() - 0.5) * 2,
            vx: (dx / len) * spd + (Math.random() - 0.5) * 12,
            vy: 8 + Math.random() * 6,
            vz: (dy / len) * spd + (Math.random() - 0.5) * 12,
            life: 0,
            maxLife: 0.34 + Math.random() * 0.14,
            size: 2.1 + Math.random() * 1.4,
            kind: 'water',
          });
        }
      }
    }

    let flameIdx = 0;
    let smokeIdx = 0;
    let waterIdx = 0;

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      const t = p.life / p.maxLife;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.kind === 'water') {
        p.vy -= 42 * dt;
      }

      if (p.kind === 'flame' && flameIdx < MAX_FLAME_INSTANCES) {
        const s = p.size * (1 - t * 0.68);
        this.dummy.position.set(p.x, p.y, p.z);
        this.dummy.scale.set(s, s * 1.35, s);
        this.dummy.updateMatrix();
        this.flameMesh.setMatrixAt(flameIdx, this.dummy.matrix);
        this.tmpColor.setHex(t < 0.35 ? 0xfef08a : t < 0.72 ? 0xf97316 : 0xef4444);
        this.flameMesh.setColorAt(flameIdx, this.tmpColor);
        flameIdx++;
      } else if (p.kind === 'smoke' && smokeIdx < MAX_SMOKE_INSTANCES) {
        const s = p.size * (0.7 + t * 1.45);
        this.dummy.position.set(p.x, p.y, p.z);
        this.dummy.scale.set(s, s * 0.85, s);
        this.dummy.updateMatrix();
        this.smokeMesh.setMatrixAt(smokeIdx, this.dummy.matrix);
        const shade = Math.round(48 + t * 48);
        this.tmpColor.setRGB(shade / 255, shade / 255, shade / 255);
        this.smokeMesh.setColorAt(smokeIdx, this.tmpColor);
        smokeIdx++;
      } else if (p.kind === 'water' && waterIdx < MAX_WATER_INSTANCES) {
        const s = p.size * (0.8 + t * 0.7);
        this.dummy.position.set(p.x, Math.max(0.6, p.y), p.z);
        this.dummy.scale.set(s, s, s);
        this.dummy.updateMatrix();
        this.waterMesh.setMatrixAt(waterIdx, this.dummy.matrix);
        waterIdx++;
      }
    }

    this.flameMesh.count = flameIdx;
    this.flameMesh.instanceMatrix.needsUpdate = true;
    if (this.flameMesh.instanceColor) this.flameMesh.instanceColor.needsUpdate = true;

    this.smokeMesh.count = smokeIdx;
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;

    this.waterMesh.count = waterIdx;
    this.waterMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.particles = [];
    this.scene.remove(this.flameMesh);
    this.scene.remove(this.smokeMesh);
    this.scene.remove(this.waterMesh);
    this.flameMesh.geometry.dispose();
    (this.flameMesh.material as THREE.Material).dispose();
    this.smokeMesh.geometry.dispose();
    (this.smokeMesh.material as THREE.Material).dispose();
    this.waterMesh.geometry.dispose();
    (this.waterMesh.material as THREE.Material).dispose();
  }
}
