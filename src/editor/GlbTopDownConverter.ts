import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { CustomAssetCategory, CustomAssetDef } from '../world/districts/DistrictTypes';

export interface GlbRenderOptions {
  yawDeg: number;
  pitchDeg: number;
  sizePx?: number;
  showShadow?: boolean;
}

export interface GlbRenderResult {
  dataUrl: string;
  aspectW: number;
  aspectH: number;
  meshCount: number;
}

export function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function makeRadialShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.45)');
    grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.22)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function trimTransparentCanvas(
  sourceCanvas: HTMLCanvasElement,
  targetMaxPx: number
): { dataUrl: string; width: number; height: number } {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const probe = document.createElement('canvas');
  probe.width = w;
  probe.height = h;
  const pCtx = probe.getContext('2d');
  if (!pCtx) {
    return { dataUrl: sourceCanvas.toDataURL('image/png'), width: targetMaxPx, height: targetMaxPx };
  }
  pCtx.drawImage(sourceCanvas, 0, 0);
  const data = pCtx.getImageData(0, 0, w, h).data;

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    const rowOff = y * w * 4;
    for (let x = 0; x < w; x++) {
      const alpha = data[rowOff + x * 4 + 3];
      if (alpha > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { dataUrl: sourceCanvas.toDataURL('image/png'), width: targetMaxPx, height: targetMaxPx };
  }

  const pad = Math.max(4, Math.round(Math.max(w, h) * 0.02));
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(w - 1, maxX + pad);
  maxY = Math.min(h - 1, maxY + pad);

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const scale = Math.min(1, targetMaxPx / Math.max(cropW, cropH));
  const outW = Math.max(16, Math.round(cropW * scale));
  const outH = Math.max(16, Math.round(cropH * scale));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const oCtx = outCanvas.getContext('2d');
  if (!oCtx) {
    return { dataUrl: sourceCanvas.toDataURL('image/png'), width: outW, height: outH };
  }
  oCtx.drawImage(sourceCanvas, minX, minY, cropW, cropH, 0, 0, outW, outH);
  return {
    dataUrl: outCanvas.toDataURL('image/png'),
    width: outW,
    height: outH,
  };
}

export class GlbBakeSession {
  readonly fileName: string;
  readonly meshCount: number;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.OrthographicCamera;
  private pivot: THREE.Group;
  private shadowMesh: THREE.Mesh;
  private shadowTex: THREE.CanvasTexture;
  private envRenderTarget: THREE.WebGLRenderTarget;
  private boundRadius = 1.5;
  private disposed = false;

  private constructor(
    fileName: string,
    model: THREE.Object3D,
    meshCount: number
  ) {
    this.fileName = fileName;
    this.meshCount = meshCount;

    const isSoftwareGl = detectSoftwareWebGL();
    this.renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(1);
    this.renderer.shadowMap.enabled = !isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setSize(384, 384, false);

    this.scene = new THREE.Scene();

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x3f2e21, 0.85);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff4e0, 1.85);
    keyLight.position.set(4, 7, 3.5);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -2.4;
      keyLight.shadow.camera.right = 2.4;
      keyLight.shadow.camera.top = 2.4;
      keyLight.shadow.camera.bottom = -2.4;
      keyLight.shadow.camera.near = 0.5;
      keyLight.shadow.camera.far = 20;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
    fillLight.position.set(-4, 3, -3);
    this.scene.add(fillLight);

    this.pivot = new THREE.Group();
    this.scene.add(this.pivot);

    // Normalize model to fit cleanly inside [-1, 1] box with base centered at y = 0
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const normScale = 2.0 / maxDim;

    model.scale.multiplyScalar(normScale);
    model.position.set(
      -center.x * normScale,
      -box.min.y * normScale,
      -center.z * normScale
    );

    model.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        mesh.castShadow = !isSoftwareGl;
        mesh.receiveShadow = !isSoftwareGl;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (m && 'envMapIntensity' in m) {
            (m as THREE.MeshStandardMaterial).envMapIntensity = 0.75;
          }
        }
      }
    });

    this.pivot.add(model);

    const normBox = new THREE.Box3().setFromObject(model);
    const normCenter = normBox.getCenter(new THREE.Vector3());
    const sphere = new THREE.Sphere();
    normBox.getBoundingSphere(sphere);
    this.boundRadius = Math.max(0.8, sphere.radius);
    this.pivot.position.set(0, -normCenter.y, 0);

    this.shadowTex = makeRadialShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(this.boundRadius * 2.2, this.boundRadius * 2.2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.75,
    });
    this.shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadowMesh.rotation.x = -Math.PI / 2;
    this.shadowMesh.position.y = -0.01;
    this.pivot.add(this.shadowMesh);

    const span = this.boundRadius * 1.18;
    this.camera = new THREE.OrthographicCamera(-span, span, span, -span, 0.1, 40);
  }

  static async fromFile(file: File): Promise<GlbBakeSession> {
    const buffer = await file.arrayBuffer();
    const loader = new GLTFLoader();

    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.parse(
        buffer,
        '',
        (result) => resolve(result),
        (err) => {
          const msg = err instanceof Error ? err.message : String(err);
          if (/DRACO/i.test(msg)) {
            reject(
              new Error(
                `O arquivo "${file.name}" usa compressão Draco. Exporte o .glb sem compressão Draco no Blender.`
              )
            );
          } else {
            reject(new Error(`Falha ao ler modelo 3D "${file.name}": ${msg}`));
          }
        }
      );
    });

    let meshCount = 0;
    gltf.scene.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) meshCount++;
    });
    if (meshCount === 0) {
      throw new Error(`O arquivo "${file.name}" não contém malhas 3D visíveis.`);
    }

    return new GlbBakeSession(file.name, gltf.scene, meshCount);
  }

  renderSprite(opts: GlbRenderOptions): GlbRenderResult {
    if (this.disposed) {
      throw new Error('GlbBakeSession já foi encerrada.');
    }
    const sizePx = Math.max(64, Math.min(384, Math.round(opts.sizePx ?? 256)));
    const renderDim = 384;
    this.renderer.setSize(renderDim, renderDim, false);

    this.shadowMesh.visible = opts.showShadow ?? true;
    this.pivot.rotation.y = THREE.MathUtils.degToRad(opts.yawDeg);

    const clampedPitch = Math.max(25, Math.min(89.8, opts.pitchDeg));
    const pitchRad = THREE.MathUtils.degToRad(clampedPitch);
    const camDist = 12;
    this.camera.position.set(
      0,
      Math.sin(pitchRad) * camDist,
      Math.cos(pitchRad) * camDist
    );
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(0, 0, 0);

    const span = this.boundRadius * 1.18;
    this.camera.left = -span;
    this.camera.right = span;
    this.camera.top = span;
    this.camera.bottom = -span;
    this.camera.updateProjectionMatrix();

    // Render synchronously immediately prior to reading pixels
    this.renderer.render(this.scene, this.camera);

    const trimmed = trimTransparentCanvas(this.renderer.domElement, sizePx);
    return {
      dataUrl: trimmed.dataUrl,
      aspectW: trimmed.width,
      aspectH: trimmed.height,
      meshCount: this.meshCount,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!m) continue;
          const std = m as unknown as Record<string, unknown>;
          for (const key of Object.keys(std)) {
            const val = std[key];
            if (val && typeof val === 'object' && 'isTexture' in val) {
              (val as THREE.Texture).dispose();
            }
          }
          m.dispose();
        }
      }
    });
    this.shadowTex.dispose();
    this.envRenderTarget.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

export function defaultWorldFootprintForCategory(
  category: CustomAssetCategory,
  aspectW: number,
  aspectH: number
): { width: number; height: number } {
  const maxSrc = Math.max(aspectW, aspectH, 1);
  const targetLongest =
    category === 'buildings'
      ? 156
      : category === 'vehicles'
        ? 68
        : category === 'npcs'
          ? 28
          : 72;
  return {
    width: Math.max(16, Math.round((aspectW / maxSrc) * targetLongest)),
    height: Math.max(16, Math.round((aspectH / maxSrc) * targetLongest)),
  };
}

export async function convertGlbFileToAsset(
  file: File,
  options: {
    name?: string;
    category: CustomAssetCategory;
    solid: boolean;
    width?: number;
    height?: number;
    yawDeg?: number;
    pitchDeg?: number;
    showShadow?: boolean;
    existingResult?: GlbRenderResult;
  }
): Promise<CustomAssetDef> {
  let rendered = options.existingResult;
  if (!rendered) {
    const session = await GlbBakeSession.fromFile(file);
    try {
      rendered = session.renderSprite({
        yawDeg: options.yawDeg ?? 0,
        pitchDeg: options.pitchDeg ?? (options.category === 'buildings' ? 68 : 84),
        sizePx: 256,
        showShadow: options.showShadow ?? true,
      });
    } finally {
      session.dispose();
    }
  }

  const autoSize = defaultWorldFootprintForCategory(
    options.category,
    rendered.aspectW,
    rendered.aspectH
  );
  const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();

  return {
    id: `ast_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: (options.name?.trim() || baseName || 'Modelo 3D').slice(0, 40),
    category: options.category,
    dataUrl: rendered.dataUrl,
    width: Math.max(12, Math.min(512, Math.round(options.width ?? autoSize.width))),
    height: Math.max(12, Math.min(512, Math.round(options.height ?? autoSize.height))),
    solid: options.solid,
    createdAt: new Date().toISOString(),
  };
}
