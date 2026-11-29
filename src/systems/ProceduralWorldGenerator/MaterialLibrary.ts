import * as THREE from 'three';
import type { ProceduralMaterialKind } from './ProceduralWorldTypes';
import { proceduralTextureGenerator } from './TextureGenerator';

export class ProceduralMaterialLibrary {
  private surfaceMaterials = new Map<string, THREE.MeshStandardMaterial>();
  private basicMaterials = new Map<string, THREE.Material>();
  private windUniforms = { uTime: { value: 0 } };
  private waterUniforms = { uTime: { value: 0 } };

  // Dynamic signal materials (shared per state color)
  private signalRedOn: THREE.MeshStandardMaterial | null = null;
  private signalYellowOn: THREE.MeshStandardMaterial | null = null;
  private signalGreenOn: THREE.MeshStandardMaterial | null = null;
  private signalRedOff: THREE.MeshStandardMaterial | null = null;
  private signalYellowOff: THREE.MeshStandardMaterial | null = null;
  private signalGreenOff: THREE.MeshStandardMaterial | null = null;
  private signalBulbOff: THREE.MeshStandardMaterial | null = null;

  // Dynamic night-lit architectural & urban materials
  private streetLampBulbMat: THREE.MeshStandardMaterial | null = null;
  private signEmissiveMaterials = new Map<
    string,
    { mat: THREE.MeshStandardMaterial; dayIntensity: number; nightIntensity: number }
  >();
  private wettableSurfaceMaterials = new Map<
    THREE.MeshStandardMaterial,
    { baseRoughness: number; baseMetalness: number }
  >();

  updateTime(elapsedSec: number): void {
    this.windUniforms.uTime.value = elapsedSec;
    this.waterUniforms.uTime.value = elapsedSec;
  }

  getSurfaceMaterial(
    kind: ProceduralMaterialKind,
    colorHex = 0xffffff,
    opts?: {
      repeatX?: number;
      repeatY?: number;
      metalness?: number;
      roughness?: number;
      emissive?: number;
      emissiveIntensity?: number;
      side?: THREE.Side;
      seed?: number;
    }
  ): THREE.MeshStandardMaterial {
    const rx = Math.max(1, opts?.repeatX ?? 1);
    const ry = Math.max(1, opts?.repeatY ?? 1);
    const seed = opts?.seed ?? 101;
    const key = `surf:${kind}:${colorHex}:${rx}:${ry}:${opts?.metalness ?? 0}:${opts?.roughness ?? 1}:${opts?.emissive ?? 0}:${seed}`;
    const existing = this.surfaceMaterials.get(key);
    if (existing) return existing;

    const tex = proceduralTextureGenerator.getTextureSet(kind, seed, 256);
    let map = tex.map;
    let normalMap = tex.normalMap;
    let roughnessMap = tex.roughnessMap;
    let aoMap = tex.aoMap;
    let metalnessMap = tex.metalnessMap;
    if (rx !== 1 || ry !== 1) {
      map = tex.map.clone();
      map.repeat.set(rx, ry);
      map.needsUpdate = true;
      normalMap = tex.normalMap.clone();
      normalMap.repeat.set(rx, ry);
      normalMap.needsUpdate = true;
      roughnessMap = tex.roughnessMap.clone();
      roughnessMap.repeat.set(rx, ry);
      roughnessMap.needsUpdate = true;
      aoMap = tex.aoMap.clone();
      aoMap.repeat.set(rx, ry);
      aoMap.needsUpdate = true;
      if (tex.metalnessMap) {
        metalnessMap = tex.metalnessMap.clone();
        metalnessMap.repeat.set(rx, ry);
        metalnessMap.needsUpdate = true;
      }
    }

    const baseRoughness = opts?.roughness ?? (kind === 'facade' ? 0.24 : kind === 'roof' ? 0.72 : 0.86);
    const baseMetalness = opts?.metalness ?? (kind === 'facade' ? 0.65 : 0.04);
    const mat = new THREE.MeshStandardMaterial({
      color: colorHex,
      map,
      normalMap,
      normalScale: new THREE.Vector2(kind === 'facade' ? 0.75 : 1.15, kind === 'facade' ? 0.75 : 1.15),
      roughnessMap,
      aoMap,
      aoMapIntensity: kind === 'facade' ? 0.55 : 0.75,
      ...(metalnessMap ? { metalnessMap } : {}),
      roughness: baseRoughness,
      metalness: baseMetalness,
      envMapIntensity: kind === 'facade' ? 1.45 : 0.85,
      emissive: opts?.emissive ?? 0x000000,
      emissiveIntensity: opts?.emissiveIntensity ?? 0,
      side: opts?.side ?? THREE.FrontSide,
    });
    this.surfaceMaterials.set(key, mat);
    if (kind === 'concrete' || kind === 'sidewalk' || kind === 'parking' || kind === 'stone') {
      this.wettableSurfaceMaterials.set(mat, { baseRoughness, baseMetalness });
    }
    return mat;
  }

  getSolidMaterial(
    colorHex: number,
    opts?: {
      roughness?: number;
      metalness?: number;
      emissive?: number;
      emissiveIntensity?: number;
      transparent?: boolean;
      opacity?: number;
      side?: THREE.Side;
    }
  ): THREE.MeshStandardMaterial {
    const key = `solid:${colorHex}:${opts?.roughness ?? 0.7}:${opts?.metalness ?? 0.08}:${opts?.emissive ?? 0}:${opts?.opacity ?? 1}:${opts?.side ?? 0}`;
    const existing = this.surfaceMaterials.get(key);
    if (existing) return existing;

    const mat = new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness: opts?.roughness ?? 0.72,
      metalness: opts?.metalness ?? 0.08,
      emissive: opts?.emissive ?? 0x000000,
      emissiveIntensity: opts?.emissiveIntensity ?? 0,
      transparent: opts?.transparent ?? false,
      opacity: opts?.opacity ?? 1,
      side: opts?.side ?? THREE.FrontSide,
    });
    this.surfaceMaterials.set(key, mat);
    return mat;
  }

  getArchitecturalMetalMaterial(colorHex = 0x334155): THREE.MeshStandardMaterial {
    const key = `arch_metal:${colorHex}`;
    const existing = this.surfaceMaterials.get(key);
    if (existing) return existing;

    const mat = new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness: 0.28,
      metalness: 0.78,
      envMapIntensity: 1.3,
    });
    this.surfaceMaterials.set(key, mat);
    return mat;
  }

  getBarkMaterial(colorHex = 0x5c3d28): THREE.MeshStandardMaterial {
    return this.getSurfaceMaterial('wood', colorHex, {
      repeatX: 2,
      repeatY: 4,
      roughness: 0.94,
      metalness: 0.01,
      seed: 419,
    });
  }

  getWindowGlassMaterial(lit = false): THREE.MeshStandardMaterial {
    const key = lit ? 'glass_lit' : 'glass_day';
    const existing = this.surfaceMaterials.get(key);
    if (existing) return existing;

    const mat = new THREE.MeshPhysicalMaterial({
      color: lit ? 0xfef08a : 0x2a5772,
      roughness: 0.09,
      metalness: 0.52,
      clearcoat: 0.9,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.55,
      emissive: lit ? 0xf59e0b : 0x0b1f2d,
      emissiveIntensity: lit ? 0.18 : 0.08,
    });
    this.surfaceMaterials.set(key, mat);
    return mat;
  }

  getStreetLampBulbMaterial(): THREE.MeshStandardMaterial {
    if (!this.streetLampBulbMat) {
      this.streetLampBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef3c7,
        roughness: 0.25,
        metalness: 0.1,
        emissive: 0xfacc15,
        emissiveIntensity: 0.15,
      });
    }
    return this.streetLampBulbMat;
  }

  getSignEmissiveMaterial(
    colorHex: number,
    emissiveColorHex = colorHex,
    dayIntensity = 0.06,
    nightIntensity = 1.15
  ): THREE.MeshStandardMaterial {
    const key = `sign:${colorHex}:${emissiveColorHex}:${dayIntensity}:${nightIntensity}`;
    const existing = this.signEmissiveMaterials.get(key);
    if (existing) return existing.mat;

    const mat = new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness: 0.36,
      metalness: 0.12,
      emissive: emissiveColorHex,
      emissiveIntensity: dayIntensity,
    });
    this.signEmissiveMaterials.set(key, { mat, dayIntensity, nightIntensity });
    return mat;
  }

  setNightLightFactors(
    streetLightFactor: number,
    buildingWindowFactor: number,
    commercialSignFactor: number
  ): void {
    const sl = Math.max(0, Math.min(1, streetLightFactor));
    const bw = Math.max(0, Math.min(1, buildingWindowFactor));
    const cs = Math.max(0, Math.min(1, commercialSignFactor));

    if (this.streetLampBulbMat) {
      this.streetLampBulbMat.emissiveIntensity = 0.08 + sl * 2.1;
    }

    const litGlass = this.surfaceMaterials.get('glass_lit');
    if (litGlass) {
      litGlass.emissiveIntensity = 0.06 + bw * 1.45;
    }
    const dayGlass = this.surfaceMaterials.get('glass_day');
    if (dayGlass) {
      dayGlass.emissiveIntensity = 0.08 * (1 - bw * 0.7);
    }

    this.signEmissiveMaterials.forEach((entry) => {
      entry.mat.emissiveIntensity =
        entry.dayIntensity + (entry.nightIntensity - entry.dayIntensity) * cs;
    });
  }

  setSurfaceWetness(wetness: number): void {
    const w = Math.max(0, Math.min(1, wetness));
    this.wettableSurfaceMaterials.forEach((base, mat) => {
      mat.roughness = Math.max(0.2, base.baseRoughness * (1 - w * 0.62));
      mat.metalness = Math.min(0.32, base.baseMetalness + w * 0.18);
    });
  }

  getFoliageMaterial(baseColor = 0xffffff, swayStrength = 1.6, useVertexColors = true): THREE.MeshStandardMaterial {
    const key = `foliage:${baseColor}:${swayStrength}:${useVertexColors ? 1 : 0}`;
    const existing = this.surfaceMaterials.get(key);
    if (existing) return existing;

    const tex = proceduralTextureGenerator.getTextureSet('grass', 307, 256);
    const mat = new THREE.MeshStandardMaterial({
      color: baseColor,
      map: tex.map,
      normalMap: tex.normalMap,
      roughnessMap: tex.roughnessMap,
      aoMap: tex.aoMap,
      aoMapIntensity: 0.65,
      roughness: 0.78,
      metalness: 0.02,
      vertexColors: useVertexColors,
      side: THREE.DoubleSide,
    });

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.windUniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uTime;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           float hFactor = max(0.0, position.y);
           #ifdef USE_INSTANCING
             vec4 instPos = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
             float phase = instPos.x * 0.03 + instPos.z * 0.04;
           #else
             float phase = position.x * 0.04 + position.z * 0.04;
           #endif
           float gust = sin(uTime * 1.9 + phase) * 0.65 + cos(uTime * 1.1 + phase * 0.7) * 0.35;
           float swayAmp = clamp(hFactor * 0.024, 0.0, 1.35);
           transformed.x += gust * ${swayStrength.toFixed(2)} * swayAmp;
           transformed.z += cos(uTime * 1.5 + phase) * ${(swayStrength * 0.6).toFixed(2)} * swayAmp;`
        );
    };
    mat.customProgramCacheKey = () => `foliage_sway_${swayStrength}_${useVertexColors ? 1 : 0}`;
    this.surfaceMaterials.set(key, mat);
    return mat;
  }

  getGrassBladeMaterial(baseColor = 0xffffff): THREE.MeshStandardMaterial {
    return this.getFoliageMaterial(baseColor, 2.2, true);
  }

  getWaterShaderMaterial(): THREE.ShaderMaterial {
    const key = 'water_shader';
    const existing = this.basicMaterials.get(key) as THREE.ShaderMaterial | undefined;
    if (existing) return existing;

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: this.waterUniforms.uTime,
        uDeepColor: { value: new THREE.Color(0x164e63) },
        uShallowColor: { value: new THREE.Color(0x0ea5e9) },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vWorld;
        uniform float uTime;
        void main() {
          vUv = uv;
          vec3 p = position;
          p.y += sin(p.x * 0.08 + uTime * 1.6) * 0.4 + cos(p.z * 0.09 + uTime * 1.3) * 0.4;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        varying vec3 vWorld;
        uniform float uTime;
        uniform vec3 uDeepColor;
        uniform vec3 uShallowColor;
        void main() {
          float w1 = sin(vWorld.x * 0.06 + uTime * 1.8) * cos(vWorld.z * 0.06 - uTime * 1.2);
          float w2 = sin((vWorld.x + vWorld.z) * 0.11 - uTime * 2.1);
          float ripple = smoothstep(0.35, 0.92, (w1 + w2) * 0.5 + 0.5);
          vec3 col = mix(uDeepColor, uShallowColor, 0.25 + ripple * 0.42);
          gl_FragColor = vec4(col, 0.88);
        }
      `,
      transparent: true,
    });
    this.basicMaterials.set(key, mat);
    return mat;
  }

  getSignalBulbMaterial(
    color: 'red' | 'yellow' | 'green' | 'off' | 'off-red' | 'off-yellow' | 'off-green'
  ): THREE.MeshStandardMaterial {
    if (color === 'red') {
      if (!this.signalRedOn) {
        this.signalRedOn = new THREE.MeshStandardMaterial({
          color: 0xff453a,
          emissive: 0xff2d20,
          emissiveIntensity: 2.4,
          roughness: 0.16,
          metalness: 0.05,
        });
      }
      return this.signalRedOn;
    }
    if (color === 'yellow') {
      if (!this.signalYellowOn) {
        this.signalYellowOn = new THREE.MeshStandardMaterial({
          color: 0xfde047,
          emissive: 0xf59e0b,
          emissiveIntensity: 2.25,
          roughness: 0.16,
          metalness: 0.05,
        });
      }
      return this.signalYellowOn;
    }
    if (color === 'green') {
      if (!this.signalGreenOn) {
        this.signalGreenOn = new THREE.MeshStandardMaterial({
          color: 0x4ade80,
          emissive: 0x22c55e,
          emissiveIntensity: 2.4,
          roughness: 0.16,
          metalness: 0.05,
        });
      }
      return this.signalGreenOn;
    }
    if (color === 'off-red') {
      if (!this.signalRedOff) {
        this.signalRedOff = new THREE.MeshStandardMaterial({
          color: 0x451212,
          emissive: 0x180404,
          emissiveIntensity: 0.15,
          roughness: 0.28,
          metalness: 0.15,
        });
      }
      return this.signalRedOff;
    }
    if (color === 'off-yellow') {
      if (!this.signalYellowOff) {
        this.signalYellowOff = new THREE.MeshStandardMaterial({
          color: 0x473308,
          emissive: 0x181002,
          emissiveIntensity: 0.15,
          roughness: 0.28,
          metalness: 0.15,
        });
      }
      return this.signalYellowOff;
    }
    if (color === 'off-green') {
      if (!this.signalGreenOff) {
        this.signalGreenOff = new THREE.MeshStandardMaterial({
          color: 0x0b3620,
          emissive: 0x02140a,
          emissiveIntensity: 0.15,
          roughness: 0.28,
          metalness: 0.15,
        });
      }
      return this.signalGreenOff;
    }
    if (!this.signalBulbOff) {
      this.signalBulbOff = new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        emissive: 0x000000,
        roughness: 0.55,
      });
    }
    return this.signalBulbOff;
  }

  disposeAll(): void {
    this.surfaceMaterials.forEach((m) => m.dispose());
    this.surfaceMaterials.clear();
    this.basicMaterials.forEach((m) => m.dispose());
    this.basicMaterials.clear();
    this.signEmissiveMaterials.forEach((entry) => entry.mat.dispose());
    this.signEmissiveMaterials.clear();
    this.wettableSurfaceMaterials.clear();
    this.streetLampBulbMat?.dispose();
    this.streetLampBulbMat = null;
    this.signalRedOn?.dispose();
    this.signalYellowOn?.dispose();
    this.signalGreenOn?.dispose();
    this.signalRedOff?.dispose();
    this.signalYellowOff?.dispose();
    this.signalGreenOff?.dispose();
    this.signalBulbOff?.dispose();
    this.signalRedOn = null;
    this.signalYellowOn = null;
    this.signalGreenOn = null;
    this.signalRedOff = null;
    this.signalYellowOff = null;
    this.signalGreenOff = null;
    this.signalBulbOff = null;
  }
}

export const proceduralMaterialLibrary = new ProceduralMaterialLibrary();
