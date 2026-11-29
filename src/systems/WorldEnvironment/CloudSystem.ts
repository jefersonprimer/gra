import * as THREE from 'three';

/**
 * Procedural drifting cloud shadows & atmospheric cloud veil rendered in Three.js
 * using world-locked 2D fBM noise so clouds glide continuously across the city.
 */
export class CloudSystem {
  private mesh: THREE.Mesh;
  private material: THREE.ShaderMaterial;
  private driftOffset = new THREE.Vector2(0, 0);

  constructor() {
    const geo = new THREE.PlaneGeometry(1, 1);
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uCenterWorld: { value: new THREE.Vector2(0, 0) },
        uViewSize: { value: new THREE.Vector2(1280, 720) },
        uDrift: { value: new THREE.Vector2(0, 0) },
        uCoverage: { value: 0.1 },
        uStorm: { value: 0.0 },
        uNightFactor: { value: 0.0 },
        uFlash: { value: 0.0 },
        uEnabled: { value: 1.0 },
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
        uniform vec2 uCenterWorld;
        uniform vec2 uViewSize;
        uniform vec2 uDrift;
        uniform float uCoverage;
        uniform float uStorm;
        uniform float uNightFactor;
        uniform float uFlash;
        uniform float uEnabled;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.52;
          for (int i = 0; i < 4; i++) {
            v += a * noise(p);
            p *= 2.04;
            a *= 0.5;
          }
          return v;
        }

        void main() {
          if (uEnabled < 0.5 || uCoverage <= 0.02) {
            discard;
          }
          vec2 worldPos = uCenterWorld + vec2((vUv.x - 0.5) * uViewSize.x, -(vUv.y - 0.5) * uViewSize.y);
          vec2 samplePt = worldPos * 0.00145 + uDrift;
          float n = fbm(samplePt);
          float detail = fbm(samplePt * 2.3 - uDrift * 0.45);
          float cloudField = mix(n, detail, 0.35);

          float threshold = mix(0.86, 0.24, clamp(uCoverage, 0.0, 1.0));
          float mask = smoothstep(threshold - 0.16, threshold + 0.18, cloudField);

          // Shadow darkening over sunlit streets + subtle stormy slate cloud wisps
          vec3 dayShadowCol = vec3(0.08, 0.12, 0.22);
          vec3 stormCol = vec3(0.06, 0.09, 0.15);
          vec3 nightCol = vec3(0.02, 0.04, 0.09);
          vec3 baseCol = mix(dayShadowCol, stormCol, uStorm);
          baseCol = mix(baseCol, nightCol, uNightFactor * 0.8);
          baseCol = mix(baseCol, vec3(0.75, 0.88, 1.0), clamp(uFlash * 0.75, 0.0, 0.75));

          float alpha = mask * mix(0.22, 0.42, uCoverage) * mix(1.0, 0.55, uNightFactor);
          alpha += uStorm * 0.12 * mask;
          alpha = clamp(alpha, 0.0, 0.54);
          if (alpha < 0.005) discard;
          gl_FragColor = vec4(baseCol, alpha);
        }
      `,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.renderOrder = 900;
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
    params: {
      enabled: boolean;
      coverage: number;
      windSpeed: number;
      windAngleRad: number;
      stormIntensity: number;
      nightFactor: number;
      lightningFlash: number;
    }
  ): void {
    this.material.uniforms.uEnabled.value = params.enabled ? 1.0 : 0.0;
    this.mesh.visible = params.enabled && params.coverage > 0.02;
    if (!this.mesh.visible) return;

    const speed = 0.012 + params.windSpeed * 0.065;
    this.driftOffset.x += Math.cos(params.windAngleRad) * speed * dt;
    this.driftOffset.y += Math.sin(params.windAngleRad) * speed * dt;

    // Position screen-aligned quad 130 units in front of orthographic camera
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    this.mesh.position.copy(camera.position).addScaledVector(fwd, 130);
    this.mesh.quaternion.copy(camera.quaternion);
    this.mesh.scale.set(
      (camera.right - camera.left) * 1.04,
      (camera.top - camera.bottom) * 1.04,
      1
    );

    this.material.uniforms.uCenterWorld.value.set(centerX, centerY);
    this.material.uniforms.uViewSize.value.set(viewWorldW, viewWorldH);
    this.material.uniforms.uDrift.value.copy(this.driftOffset);
    this.material.uniforms.uCoverage.value = params.coverage;
    this.material.uniforms.uStorm.value = params.stormIntensity;
    this.material.uniforms.uNightFactor.value = params.nightFactor;
    this.material.uniforms.uFlash.value = params.lightningFlash;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
