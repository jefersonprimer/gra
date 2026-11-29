import * as THREE from 'three';

/**
 * Atmospheric distance & horizon fog shader overlay.
 * Progressively reduces peripheral/horizon visibility while keeping the center
 * player area readable so gameplay & UI remain clear.
 */
export class FogSystem {
  private mesh: THREE.Mesh;
  private material: THREE.ShaderMaterial;
  private time = 0;

  constructor() {
    const geo = new THREE.PlaneGeometry(1, 1);
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uDensity: { value: 0 },
        uFogColor: { value: new THREE.Color(0xcbd5e1) },
        uHorizonColor: { value: new THREE.Color(0xe2e8f0) },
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
        uniform float uDensity;
        uniform vec3 uFogColor;
        uniform vec3 uHorizonColor;
        uniform float uFlash;
        uniform float uEnabled;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453);
        }

        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        void main() {
          if (uEnabled < 0.5 || uDensity <= 0.01) discard;

          vec2 centered = (vUv - 0.5) * vec2(1.0, 1.08);
          float dist = length(centered) * 1.42;

          // Upper screen = distant horizon in 70-deg pitched camera
          float horizonBand = smoothstep(0.45, 1.0, vUv.y);
          float edgeFog = smoothstep(0.16, 0.96, dist);
          float mistNoise = noise(vUv * 5.0 + vec2(uTime * 0.04, -uTime * 0.02)) * 0.14;

          // Keep center circle clear enough to read player & vehicle cleanly
          float centerFloor = uDensity * 0.15;
          float outerStrength = clamp(centerFloor + (edgeFog * 0.68 + horizonBand * 0.34 + mistNoise) * uDensity * 0.92, 0.0, 0.86);

          vec3 col = mix(uFogColor, uHorizonColor, horizonBand * 0.6);
          col = mix(col, vec3(0.86, 0.94, 1.0), clamp(uFlash * 0.55, 0.0, 0.55));
          gl_FragColor = vec4(col, outerStrength);
        }
      `,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.renderOrder = 930;
    this.mesh.frustumCulled = false;
  }

  getObject(): THREE.Mesh {
    return this.mesh;
  }

  update(
    dt: number,
    camera: THREE.OrthographicCamera,
    params: {
      enabled: boolean;
      density: number;
      skyColorHex: number;
      horizonTintHex: number;
      nightFactor: number;
      lightningFlash: number;
    }
  ): void {
    this.time += dt;
    this.material.uniforms.uEnabled.value = params.enabled ? 1.0 : 0.0;
    this.mesh.visible = params.enabled && params.density > 0.01;
    if (!this.mesh.visible) return;

    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    this.mesh.position.copy(camera.position).addScaledVector(fwd, 110);
    this.mesh.quaternion.copy(camera.quaternion);
    this.mesh.scale.set(
      (camera.right - camera.left) * 1.04,
      (camera.top - camera.bottom) * 1.04,
      1
    );

    const dayMist = new THREE.Color(0xcbd5e1);
    const nightMist = new THREE.Color(0x1e293b);
    const skyCol = new THREE.Color(params.skyColorHex);
    const fogCol = dayMist.clone().lerp(nightMist, params.nightFactor * 0.85).lerp(skyCol, 0.28);
    const horCol = new THREE.Color(params.horizonTintHex).lerp(fogCol, 0.55);

    this.material.uniforms.uTime.value = this.time;
    this.material.uniforms.uDensity.value = params.density;
    (this.material.uniforms.uFogColor.value as THREE.Color).copy(fogCol);
    (this.material.uniforms.uHorizonColor.value as THREE.Color).copy(horCol);
    this.material.uniforms.uFlash.value = params.lightningFlash;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
