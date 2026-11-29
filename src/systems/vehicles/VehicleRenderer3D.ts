import * as THREE from 'three';
import {
  vehicleModelFactory,
  type BuiltVehicleModel,
  type VehicleLod,
} from './VehicleModelFactory';

export interface VehicleRenderState {
  id: string;
  specId: string;
  paintColor: string;
  x: number;
  y: number;
  angle: number;
  trailerAngle: number;
  speed: number;
  braking: boolean;
  destroyed: boolean;
  occupied: boolean;
  headlightsOn: boolean;
  sirenActive: boolean;
}

interface ActiveSlot {
  poolKey: string;
  model: BuiltVehicleModel;
  originalBodyMats: THREE.Material[];
  wasDestroyed: boolean;
}

export class VehicleRenderer3D {
  private container: THREE.Group;
  private castShadow: boolean;
  private activeById = new Map<string, ActiveSlot>();
  private poolByKey = new Map<string, Array<{ model: BuiltVehicleModel; originalBodyMats: THREE.Material[] }>>();
  private timeAccum = 0;

  constructor(parentGroup: THREE.Group, castShadow: boolean) {
    this.container = new THREE.Group();
    this.container.name = 'Vehicles3D';
    parentGroup.add(this.container);
    this.castShadow = castShadow;
  }

  private acquireModel(specId: string, paintColor: string, lod: VehicleLod): {
    poolKey: string;
    model: BuiltVehicleModel;
    originalBodyMats: THREE.Material[];
  } {
    const poolKey = `${specId}|${paintColor}|${lod}`;
    const list = this.poolByKey.get(poolKey);
    if (list && list.length > 0) {
      const reused = list.pop()!;
      reused.model.root.visible = true;
      return { poolKey, ...reused };
    }

    const model = vehicleModelFactory.buildVehicleModel(specId, paintColor, lod, this.castShadow);
    const originalBodyMats = model.bodyMeshes.map((m) => m.material as THREE.Material);
    this.container.add(model.root);
    return { poolKey, model, originalBodyMats };
  }

  private releaseSlot(slot: ActiveSlot): void {
    slot.model.root.visible = false;
    if (slot.wasDestroyed) {
      for (let i = 0; i < slot.model.bodyMeshes.length; i++) {
        slot.model.bodyMeshes[i].material = slot.originalBodyMats[i];
      }
      slot.wasDestroyed = false;
    }
    let list = this.poolByKey.get(slot.poolKey);
    if (!list) {
      list = [];
      this.poolByKey.set(slot.poolKey, list);
    }
    if (list.length < 18) {
      list.push({ model: slot.model, originalBodyMats: slot.originalBodyMats });
    } else {
      this.container.remove(slot.model.root);
      this.disposeModelInstanceMaterials(slot.model);
    }
  }

  private disposeModelInstanceMaterials(model: BuiltVehicleModel): void {
    for (const m of model.headlightMeshes) (m.material as THREE.Material).dispose();
    for (const m of model.taillightMeshes) (m.material as THREE.Material).dispose();
    for (const m of model.beaconLeftMeshes) (m.material as THREE.Material).dispose();
    for (const m of model.beaconRightMeshes) (m.material as THREE.Material).dispose();
  }

  sync(
    dt: number,
    vehicles: VehicleRenderState[],
    camCenterX: number,
    camCenterY: number,
    viewWorldW: number,
    viewWorldH: number,
    zoom: number
  ): void {
    this.timeAccum += dt;
    const halfCullW = viewWorldW * 0.58 + 150;
    const halfCullH = viewWorldH * 0.58 + 150;
    const lodFarDistSq = zoom < 0.58 ? 220 * 220 : 540 * 540;
    const seenIds = new Set<string>();
    const flashPhase = Math.floor(this.timeAccum * 11) % 2 === 0;
    const destroyedMat = vehicleModelFactory.getDestroyedMaterial();

    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      const dx = v.x - camCenterX;
      const dy = v.y - camCenterY;
      if (Math.abs(dx) > halfCullW || Math.abs(dy) > halfCullH) {
        continue;
      }

      const distSq = dx * dx + dy * dy;
      const desiredLod: VehicleLod = distSq > lodFarDistSq ? 'far' : 'near';
      const desiredKey = `${v.specId}|${v.paintColor}|${desiredLod}`;

      let slot = this.activeById.get(v.id);
      if (slot && slot.poolKey !== desiredKey) {
        this.releaseSlot(slot);
        slot = undefined;
      }

      if (!slot) {
        const acquired = this.acquireModel(v.specId, v.paintColor, desiredLod);
        slot = {
          poolKey: acquired.poolKey,
          model: acquired.model,
          originalBodyMats: acquired.originalBodyMats,
          wasDestroyed: false,
        };
        this.activeById.set(v.id, slot);
      }

      seenIds.add(v.id);
      const { model } = slot;
      model.root.visible = true;
      model.root.position.set(v.x, 0, v.y);
      model.root.rotation.y = -v.angle;

      if (model.trailerGroup) {
        model.trailerGroup.rotation.y = -(v.trailerAngle - v.angle);
      }

      if (v.destroyed !== slot.wasDestroyed) {
        slot.wasDestroyed = v.destroyed;
        for (let b = 0; b < model.bodyMeshes.length; b++) {
          model.bodyMeshes[b].material = v.destroyed ? destroyedMat : slot.originalBodyMats[b];
        }
      }

      if (desiredLod === 'near') {
        const hlIntensity = !v.destroyed && v.headlightsOn ? 2.4 : 0.08;
        for (let h = 0; h < model.headlightMeshes.length; h++) {
          const mat = model.headlightMeshes[h].material as THREE.MeshStandardMaterial;
          mat.emissiveIntensity = hlIntensity;
        }

        const tlIntensity = v.destroyed
          ? 0
          : v.braking
            ? 2.6
            : v.headlightsOn
              ? 1.15
              : 0.1;
        for (let t = 0; t < model.taillightMeshes.length; t++) {
          const mat = model.taillightMeshes[t].material as THREE.MeshStandardMaterial;
          mat.emissiveIntensity = tlIntensity;
        }

        if (model.beaconLeftMeshes.length > 0 || model.beaconRightMeshes.length > 0) {
          const activeSiren = v.sirenActive && !v.destroyed;
          for (let b = 0; b < model.beaconLeftMeshes.length; b++) {
            const mat = model.beaconLeftMeshes[b].material as THREE.MeshStandardMaterial;
            mat.emissiveIntensity = activeSiren ? (flashPhase ? 3.4 : 0.25) : 0.12;
          }
          for (let b = 0; b < model.beaconRightMeshes.length; b++) {
            const mat = model.beaconRightMeshes[b].material as THREE.MeshStandardMaterial;
            mat.emissiveIntensity = activeSiren ? (!flashPhase ? 3.4 : 0.25) : 0.12;
          }
        }
      }
    }

    // Return unseen vehicles to pool
    this.activeById.forEach((slot, id) => {
      if (!seenIds.has(id)) {
        this.releaseSlot(slot);
        this.activeById.delete(id);
      }
    });
  }

  dispose(): void {
    this.activeById.forEach((slot) => {
      this.container.remove(slot.model.root);
      this.disposeModelInstanceMaterials(slot.model);
    });
    this.activeById.clear();

    this.poolByKey.forEach((list) => {
      for (const item of list) {
        this.container.remove(item.model.root);
        this.disposeModelInstanceMaterials(item.model);
      }
    });
    this.poolByKey.clear();

    this.container.parent?.remove(this.container);
  }
}
