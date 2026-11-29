import * as THREE from 'three';
import type { LightingSnapshot } from './EnvironmentTypes';

/**
 * Screen-aligned Three.js atmosphere & starfield overlay layer.
 * Applies smooth dusk/night cool-blue tint, sunset orange/reddish glow,
 * lightning illumination flashes, and twinkling procedural stars without
 * breaking Phaser UI or map sharpness.
 */
export class AtmosphereOverlayPass {
  private mesh: THREE.Mesh;
  private material: THREE.ShaderMaterial;
  private elapsed = 0;

  constructor() {
    const geo = new THREE.PlaneGeometry(1, 1);
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uCenterWorld: { value: new THREE.Vector2(0, 0) },
        uViewSize: { value: new THREE.Vector2(1280, 720) },
        uNightTint: { value: new THREE.Color(0x0c1c42) },
        uNightAlpha: { value: 0 },
        uHorizonTint: { value: new THREE.Color(0xea580c) },
        uHorizonAlpha: { value: 0 },
        uStarVisibility: { value: 0 },
        uFlash: { value: 0 },
        uEnabled: { value: 1 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform float uTime;
        uniform vec2 uCenterWorld;
        uniform vec2 uViewSize;
        uniform vec3 uNightTint;
        uniform float uNightAlpha;
        uniform vec3 uHorizonTint;
        uniform float uHorizonAlpha;
        uniform float uStarVisibility;
        uniform float uFlash;
        uniform float uEnabled;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        void main() {
          if (uEnabled < 0.5) discard;

          vec3 col = uNightTint;
          float alpha = uNightAlpha;

          // Sunset / Dawn warm gradient stronger near top horizon & corners
          float horizonMask = smoothstep(0.15, 0.95, vUv.y);
          if (uHorizonAlpha > 0.005) {
            float warmMix = clamp(uHorizonAlpha * (0.45 + horizonMask * 0.75), 0.0, 0.65);
            col = mix(col, uHorizonTint, warmMix / max(0.01, alpha + warmMix));
            alpha = max(alpha, warmMix * 0.72);
          }

          // Subtle twinkling stars visible in upper sky/peripheral dark zones at night
          if (uStarVisibility > 0.03) {
            vec2 worldPos = uCenterWorld + vec2((vUv.x - 0.5) * uViewSize.x, -(vUv.y - 0.5) * uViewSize.y);
            vec2 cell = floor(worldPos * 0.038);
            float rnd = hash(cell);
            if (rnd > 0.9925) {
              vec2 local = fract(worldPos * 0.038) - 0.5;
              float d = length(local);
              float twinkle = 0.55 + 0.45 * sin(uTime * (1.8 + rnd * 4.0) + rnd * 62.0);
              float star = smoothstep(0.24, 0.02, d) * twinkle * uStarVisibility * (0.35 + horizonMask * 0.65);
              col = mix(col, vec3(0.92, 0.96, 1.0), clamp(star * 1.6, 0.0, 1.0));
              alpha = max(alpha, star * 0.85);
            }
          }

          // Lightning illumination flash
          if (uFlash > 0.01) {
            col = mix(col, vec3(0.88, 0.95, 1.0), clamp(uFlash * 0.9, 0.0, 0.95));
            alpha = max(alpha, uFlash * 0.28);
          }

          if (alpha < 0.004) discard;
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.68));
        }
      `,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.renderOrder = 915;
    this.mesh.frustumCulled = false;
  }

  getObject(): THREE.Mesh {
    return this.mesh;
  }

  update(
    dt: number,
    camera: THREE.OrthographicCamera,
    centerX: number,
    centerY: number,
    viewWorldW: number,
    viewWorldH: number,
    lighting: LightingSnapshot,
    lightningFlash: number,
    enabled: boolean
  ): void {
    this.elapsed += dt;
    this.material.uniforms.uEnabled.value = enabled ? 1.0 : 0.0;
    this.mesh.visible = enabled;
    if (!enabled) return;

    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    this.mesh.position.copy(camera.position).addScaledVector(fwd, 120);
    this.mesh.quaternion.copy(camera.quaternion);
    this.mesh.scale.set(
      (camera.right - camera.left) * 1.04,
      (camera.top - camera.bottom) * 1.04,
      1
    );

    this.material.uniforms.uTime.value = this.elapsed;
    this.material.uniforms.uCenterWorld.value.set(centerX, centerY);
    this.material.uniforms.uViewSize.value.set(viewWorldW, viewWorldH);
    (this.material.uniforms.uNightTint.value as THREE.Color).setHex(lighting.nightTintHex);
    this.material.uniforms.uNightAlpha.value = lighting.nightTintAlpha;
    (this.material.uniforms.uHorizonTint.value as THREE.Color).setHex(lighting.horizonTintHex);
    this.material.uniforms.uHorizonAlpha.value = lighting.horizonTintAlpha;
    this.material.uniforms.uStarVisibility.value = lighting.starVisibility;
    this.material.uniforms.uFlash.value = lightningFlash;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

export class LightingSystem {
  applyToProceduralWorld(
    lighting: LightingSnapshot,
    lightningFlash: number,
    applyFn?: (lighting: LightingSnapshot, lightningFlash: number) => void
  ): void {
    applyFn?.(lighting, lightningFlash);
  }
}
