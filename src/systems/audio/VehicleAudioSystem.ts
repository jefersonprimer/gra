import type { VehicleEntity } from '../../entities/vehicle/VehicleEntity';
import type { VehicleSpec } from '../vehicles/VehicleCatalog';
import type { WallQueryFn } from '../police/LineOfSight';
import { AUDIO_ASSETS, audioAssetLoader } from './AudioAssetCatalog';
import { audioSettings } from './AudioSettings';
import {
  computeBuildingOcclusion,
  computeDopplerPitch,
  type SpatialAudioEngine,
} from './SpatialAudioEngine';
import type { AudioListenerState, VehicleAudioProfileId } from './AudioTypes';

export interface VehicleAudioProfileConfig {
  id: VehicleAudioProfileId;
  engineUrl: string;
  baseHz: number;
  subHz: number;
  waveform: OscillatorType;
  gears: number;
  maxFilterHz: number;
  idleGain: number;
  driveGain: number;
  hornUrl: string;
  hornFreqs: [number, number];
  hornWave: OscillatorType;
}

export const VEHICLE_AUDIO_PROFILES: Record<VehicleAudioProfileId, VehicleAudioProfileConfig> = {
  popular: {
    id: 'popular',
    engineUrl: AUDIO_ASSETS.vehicles.engine_popular,
    baseHz: 58,
    subHz: 29,
    waveform: 'sawtooth',
    gears: 5,
    maxFilterHz: 950,
    idleGain: 0.045,
    driveGain: 0.11,
    hornUrl: AUDIO_ASSETS.vehicles.horn_car,
    hornFreqs: [380, 475],
    hornWave: 'sawtooth',
  },
  sport: {
    id: 'sport',
    engineUrl: AUDIO_ASSETS.vehicles.engine_sport,
    baseHz: 78,
    subHz: 39,
    waveform: 'sawtooth',
    gears: 6,
    maxFilterHz: 1550,
    idleGain: 0.055,
    driveGain: 0.135,
    hornUrl: AUDIO_ASSETS.vehicles.horn_car,
    hornFreqs: [410, 515],
    hornWave: 'sawtooth',
  },
  pickup: {
    id: 'pickup',
    engineUrl: AUDIO_ASSETS.vehicles.engine_pickup,
    baseHz: 48,
    subHz: 24,
    waveform: 'sawtooth',
    gears: 5,
    maxFilterHz: 820,
    idleGain: 0.055,
    driveGain: 0.125,
    hornUrl: AUDIO_ASSETS.vehicles.horn_car,
    hornFreqs: [315, 395],
    hornWave: 'sawtooth',
  },
  truck: {
    id: 'truck',
    engineUrl: AUDIO_ASSETS.vehicles.engine_truck,
    baseHz: 33,
    subHz: 16.5,
    waveform: 'sawtooth',
    gears: 6,
    maxFilterHz: 620,
    idleGain: 0.07,
    driveGain: 0.155,
    hornUrl: AUDIO_ASSETS.vehicles.horn_truck,
    hornFreqs: [165, 220],
    hornWave: 'sawtooth',
  },
  bus: {
    id: 'bus',
    engineUrl: AUDIO_ASSETS.vehicles.engine_bus,
    baseHz: 37,
    subHz: 18.5,
    waveform: 'triangle',
    gears: 6,
    maxFilterHz: 680,
    idleGain: 0.068,
    driveGain: 0.145,
    hornUrl: AUDIO_ASSETS.vehicles.horn_truck,
    hornFreqs: [185, 245],
    hornWave: 'sawtooth',
  },
  moto: {
    id: 'moto',
    engineUrl: AUDIO_ASSETS.vehicles.engine_moto,
    baseHz: 94,
    subHz: 47,
    waveform: 'square',
    gears: 5,
    maxFilterHz: 1750,
    idleGain: 0.042,
    driveGain: 0.105,
    hornUrl: AUDIO_ASSETS.vehicles.horn_moto,
    hornFreqs: [520, 650],
    hornWave: 'square',
  },
  police: {
    id: 'police',
    engineUrl: AUDIO_ASSETS.vehicles.engine_sport,
    baseHz: 66,
    subHz: 33,
    waveform: 'sawtooth',
    gears: 5,
    maxFilterHz: 1250,
    idleGain: 0.052,
    driveGain: 0.13,
    hornUrl: AUDIO_ASSETS.vehicles.horn_car,
    hornFreqs: [350, 440],
    hornWave: 'sawtooth',
  },
  ambulance: {
    id: 'ambulance',
    engineUrl: AUDIO_ASSETS.vehicles.engine_pickup,
    baseHz: 52,
    subHz: 26,
    waveform: 'sawtooth',
    gears: 5,
    maxFilterHz: 860,
    idleGain: 0.055,
    driveGain: 0.125,
    hornUrl: AUDIO_ASSETS.vehicles.horn_car,
    hornFreqs: [330, 415],
    hornWave: 'sawtooth',
  },
  fire: {
    id: 'fire',
    engineUrl: AUDIO_ASSETS.vehicles.engine_truck,
    baseHz: 35,
    subHz: 17.5,
    waveform: 'sawtooth',
    gears: 6,
    maxFilterHz: 680,
    idleGain: 0.072,
    driveGain: 0.16,
    hornUrl: AUDIO_ASSETS.vehicles.horn_truck,
    hornFreqs: [175, 233],
    hornWave: 'sawtooth',
  },
};

export function resolveVehicleAudioProfile(spec: VehicleSpec): VehicleAudioProfileId {
  if (spec.category === 'viatura' || spec.emergencyRole === 'police_patrol' || spec.emergencyRole === 'police_suv') {
    return 'police';
  }
  if (spec.category === 'ambulancia' || spec.emergencyRole === 'ambulance') {
    return 'ambulance';
  }
  if (spec.category === 'bombeiros' || spec.emergencyRole === 'fire') {
    return 'fire';
  }
  if (spec.category === 'motocicleta') {
    return 'moto';
  }
  if (
    spec.category === 'caminhao_bau' ||
    spec.category === 'caminhao_cacamba' ||
    spec.category === 'caminhao_tanque' ||
    spec.category === 'carreta'
  ) {
    return 'truck';
  }
  if (spec.category === 'onibus_urbano' || spec.category === 'onibus_rodoviario') {
    return 'bus';
  }
  if (
    spec.category === 'picape_pequena' ||
    spec.category === 'picape_media' ||
    spec.category === 'van'
  ) {
    return 'pickup';
  }
  if (spec.category === 'compacto' || spec.category === 'picape_moderna' || spec.maxSpeed >= 390) {
    return 'sport';
  }
  return 'popular';
}

export interface VehicleRpmState {
  gear: number;
  rpmNorm: number; // 0..1
  speedNorm: number; // 0..1
}

export function computeVehicleRpmState(
  speed: number,
  maxSpeed: number,
  gears: number
): VehicleRpmState {
  const safeMax = Math.max(80, maxSpeed);
  const speedNorm = Math.max(0, Math.min(1.15, speed / safeMax));
  if (speedNorm < 0.03) {
    return { gear: 1, rpmNorm: 0.14, speedNorm };
  }
  const scaled = Math.min(0.999, speedNorm) * gears;
  const gear = Math.max(1, Math.min(gears, Math.floor(scaled) + 1));
  const gearProgress = scaled - (gear - 1);
  // Realistic saw-tooth RPM drop when upshifting
  const rpmBase = gear === 1 ? 0.18 + gearProgress * 0.78 : 0.34 + gearProgress * 0.62;
  return {
    gear,
    rpmNorm: Math.max(0.14, Math.min(1, rpmBase)),
    speedNorm,
  };
}

interface PooledEngineRig {
  assignedVehicleId: string | null;
  profileId: VehicleAudioProfileId;
  lastGear: number;
  lastSpeed: number;
  panner: PannerNode;
  filter: BiquadFilterNode;
  occFilter: BiquadFilterNode;
  engineGain: GainNode;
  oscMain: OscillatorNode;
  oscSub: OscillatorNode;
  tireFilter: BiquadFilterNode;
  tireGain: GainNode;
  skidFilter: BiquadFilterNode;
  skidGain: GainNode;
  noiseSrc: AudioBufferSourceNode;
}

interface PooledSirenRig {
  assignedVehicleId: string | null;
  kind: 'police' | 'ambulance' | 'fire';
  phase: number;
  panner: PannerNode;
  occFilter: BiquadFilterNode;
  gain: GainNode;
  oscA: OscillatorNode;
  oscB: OscillatorNode;
}

const MAX_ENGINE_RIGS = 8;
const MAX_SIREN_RIGS = 4;

export class VehicleAudioSystem {
  private engine: SpatialAudioEngine;
  private engineRigs: PooledEngineRig[] = [];
  private sirenRigs: PooledSirenRig[] = [];
  private rigsBuilt = false;
  private gearShiftCooldowns = new Map<string, number>();

  constructor(engine: SpatialAudioEngine) {
    this.engine = engine;
  }

  private ensureRigs(ctx: AudioContext): boolean {
    if (this.rigsBuilt) return true;
    const vehBus = this.engine.getBusNode('vehicles');
    const sirenBus = this.engine.getBusNode('sirens');
    const noise = this.engine.getPinkNoiseBuffer(3.0);
    if (!vehBus || !sirenBus || !noise) return false;

    for (let i = 0; i < MAX_ENGINE_RIGS; i++) {
      const panner = this.engine.createSpatialPanner(0, 0, 5, 75, 760, 1.3);
      if (!panner) break;
      const occFilter = ctx.createBiquadFilter();
      occFilter.type = 'lowpass';
      occFilter.frequency.value = 18000;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 320;
      filter.Q.value = 1.6;

      const engineGain = ctx.createGain();
      engineGain.gain.value = 0;

      const oscMain = ctx.createOscillator();
      oscMain.type = 'sawtooth';
      oscMain.frequency.value = 55;
      const oscSub = ctx.createOscillator();
      oscSub.type = 'triangle';
      oscSub.frequency.value = 27.5;

      const subGain = ctx.createGain();
      subGain.gain.value = 0.65;

      oscMain.connect(filter);
      oscSub.connect(subGain).connect(filter);
      filter.connect(engineGain).connect(occFilter);

      // Tire roll + wet sizzle noise
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = noise;
      noiseSrc.loop = true;

      const tireFilter = ctx.createBiquadFilter();
      tireFilter.type = 'bandpass';
      tireFilter.frequency.value = 650;
      tireFilter.Q.value = 0.7;
      const tireGain = ctx.createGain();
      tireGain.gain.value = 0;
      noiseSrc.connect(tireFilter).connect(tireGain).connect(occFilter);

      // Drift / harsh braking skid screech
      const skidFilter = ctx.createBiquadFilter();
      skidFilter.type = 'bandpass';
      skidFilter.frequency.value = 1220;
      skidFilter.Q.value = 4.2;
      const skidGain = ctx.createGain();
      skidGain.gain.value = 0;
      noiseSrc.connect(skidFilter).connect(skidGain).connect(occFilter);

      occFilter.connect(panner).connect(vehBus);

      oscMain.start();
      oscSub.start();
      noiseSrc.start(ctx.currentTime, (i * 0.37) % noise.duration);

      this.engineRigs.push({
        assignedVehicleId: null,
        profileId: 'popular',
        lastGear: 1,
        lastSpeed: 0,
        panner,
        filter,
        occFilter,
        engineGain,
        oscMain,
        oscSub,
        tireFilter,
        tireGain,
        skidFilter,
        skidGain,
        noiseSrc,
      });
    }

    for (let i = 0; i < MAX_SIREN_RIGS; i++) {
      const panner = this.engine.createSpatialPanner(0, 0, 12, 115, 1180, 1.15);
      if (!panner) break;
      const occFilter = ctx.createBiquadFilter();
      occFilter.type = 'lowpass';
      occFilter.frequency.value = 18000;

      const gain = ctx.createGain();
      gain.gain.value = 0;

      const oscA = ctx.createOscillator();
      oscA.type = 'triangle';
      oscA.frequency.value = 680;
      const oscB = ctx.createOscillator();
      oscB.type = 'sawtooth';
      oscB.frequency.value = 680;

      const oscBGain = ctx.createGain();
      oscBGain.gain.value = 0.32;

      oscA.connect(gain);
      oscB.connect(oscBGain).connect(gain);
      gain.connect(occFilter).connect(panner).connect(sirenBus);

      oscA.start();
      oscB.start();

      this.sirenRigs.push({
        assignedVehicleId: null,
        kind: 'police',
        phase: Math.random() * Math.PI * 2,
        panner,
        occFilter,
        gain,
        oscA,
        oscB,
      });
    }

    audioAssetLoader.preloadCategory(ctx, 'vehicles');
    this.rigsBuilt = true;
    return true;
  }

  update(
    dt: number,
    vehicles: VehicleEntity[],
    listener: AudioListenerState,
    insideInterior: boolean,
    wetness: number,
    wallQuery?: WallQueryFn | null
  ): void {
    const ctx = this.engine.getContext();
    if (!ctx || !this.ensureRigs(ctx)) return;
    const now = ctx.currentTime;

    for (const [k, t] of this.gearShiftCooldowns) {
      if (t <= dt) this.gearShiftCooldowns.delete(k);
      else this.gearShiftCooldowns.set(k, t - dt);
    }

    const vehEnabled = audioSettings.getEffectiveBusGain('vehicles') > 0.001;
    const sirenEnabled = audioSettings.getEffectiveBusGain('sirens') > 0.001;

    // Select closest occupied/moving vehicles for pooled engine voices
    const engineCandidates: Array<{ veh: VehicleEntity; dist: number; score: number }> = [];
    const sirenCandidates: Array<{ veh: VehicleEntity; dist: number }> = [];

    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      if (v.destroyed) continue;
      const d = Math.hypot(v.x - listener.x, v.y - listener.y);
      const isPlayerVeh = v.occupant === 'player';

      if (vehEnabled && (isPlayerVeh || ((v.occupant !== 'none' || v.speed > 18) && d < 740))) {
        const score = isPlayerVeh ? -10000 : d - v.speed * 0.4;
        engineCandidates.push({ veh: v, dist: d, score });
      }
      if (sirenEnabled && v.sirenActive && d < 1160) {
        sirenCandidates.push({ veh: v, dist: d });
      }
    }

    engineCandidates.sort((a, b) => a.score - b.score);
    sirenCandidates.sort((a, b) => a.dist - b.dist);

    const activeEngineIds = new Set(
      engineCandidates.slice(0, this.engineRigs.length).map((c) => c.veh.id)
    );
    const activeSirenIds = new Set(
      sirenCandidates.slice(0, this.sirenRigs.length).map((c) => c.veh.id)
    );

    // 1. Update pooled engine/tire/skid rigs
    for (const rig of this.engineRigs) {
      if (rig.assignedVehicleId && !activeEngineIds.has(rig.assignedVehicleId)) {
        rig.assignedVehicleId = null;
      }
    }

    for (const cand of engineCandidates.slice(0, this.engineRigs.length)) {
      const v = cand.veh;
      let rig = this.engineRigs.find((r) => r.assignedVehicleId === v.id);
      if (!rig) {
        rig = this.engineRigs.find((r) => r.assignedVehicleId === null);
      }
      if (!rig) continue;

      const newlyAssigned = rig.assignedVehicleId !== v.id;
      rig.assignedVehicleId = v.id;
      const profId = resolveVehicleAudioProfile(v.spec);
      const prof = VEHICLE_AUDIO_PROFILES[profId];
      if (newlyAssigned || rig.profileId !== profId) {
        rig.profileId = profId;
        rig.oscMain.type = prof.waveform;
        rig.lastGear = 1;
        rig.lastSpeed = v.speed;
      }

      this.engine.updatePannerPosition(rig.panner, v.x, v.y, 5);
      const rpm = computeVehicleRpmState(v.speed, v.spec.maxSpeed, prof.gears);

      // Gear upshift transition sound
      if (!newlyAssigned && rpm.gear > rig.lastGear && v.speed > rig.lastSpeed + 6) {
        if (!this.gearShiftCooldowns.has(v.id) && (v.occupant === 'player' || cand.dist < 280)) {
          this.gearShiftCooldowns.set(v.id, 0.55);
          this.playGearShift(v.x, v.y, profId === 'truck' || profId === 'bus' ? 'heavy' : 'light');
        }
      }
      rig.lastGear = rpm.gear;
      rig.lastSpeed = v.speed;

      const doppler =
        v.occupant === 'player'
          ? 1.0
          : computeDopplerPitch(v.x, v.y, v.vx, v.vy, listener.x, listener.y, listener.vx, listener.vy);

      const mainFreq = prof.baseHz * (0.78 + rpm.rpmNorm * 1.95) * doppler;
      const subFreq = prof.subHz * (0.78 + rpm.rpmNorm * 1.95) * doppler;
      rig.oscMain.frequency.setTargetAtTime(mainFreq, now, 0.04);
      rig.oscSub.frequency.setTargetAtTime(subFreq, now, 0.04);

      const isIdle = v.speed < 18;
      const throttleBoost = v.speed > rig.lastSpeed + 1 ? 1.18 : 1.0;
      const occ =
        v.occupant === 'player'
          ? { lowpassHz: insideInterior ? 680 : 18500, gainMult: insideInterior ? 0.35 : 1 }
          : computeBuildingOcclusion(v.x, v.y, listener.x, listener.y, wallQuery);

      const muffleHz = insideInterior ? Math.min(680, occ.lowpassHz) : occ.lowpassHz;
      rig.occFilter.frequency.setTargetAtTime(muffleHz, now, 0.08);

      const envGain =
        (isIdle ? prof.idleGain : prof.idleGain + (prof.driveGain - prof.idleGain) * rpm.rpmNorm * throttleBoost) *
        occ.gainMult *
        (insideInterior && v.occupant !== 'player' ? 0.38 : 1) *
        (v.occupant === 'player' ? 1.0 : 0.72);

      rig.engineGain.gain.setTargetAtTime(envGain, now, 0.05);
      rig.filter.frequency.setTargetAtTime(
        Math.min(prof.maxFilterHz, 210 + rpm.rpmNorm * prof.maxFilterHz),
        now,
        0.05
      );

      // Rolling tire sound + wet road sizzle
      const rollFactor = Math.max(0, Math.min(1, (v.speed - 25) / 240));
      const tireGainVal =
        rollFactor * (0.042 + wetness * 0.055) * occ.gainMult * (v.occupant === 'player' ? 1 : 0.65);
      rig.tireGain.gain.setTargetAtTime(tireGainVal, now, 0.06);
      rig.tireFilter.frequency.setTargetAtTime(480 + rollFactor * 640 + wetness * 520, now, 0.06);

      // Drift / hard braking screech
      const latSlip = Math.abs(-v.vx * Math.sin(v.angle) + v.vy * Math.cos(v.angle));
      const brakingScreech = v.isBraking && v.speed > 120 ? Math.min(1, (v.speed - 110) / 170) : 0;
      const driftScreech = latSlip > 48 ? Math.min(1, (latSlip - 45) / 110) : 0;
      const skidIntensity = Math.max(brakingScreech * 0.75, driftScreech) * (1 - wetness * 0.45);
      rig.skidGain.gain.setTargetAtTime(skidIntensity * 0.075 * occ.gainMult, now, 0.04);
      rig.skidFilter.frequency.setTargetAtTime(1120 + skidIntensity * 420, now, 0.04);
    }

    for (const rig of this.engineRigs) {
      if (rig.assignedVehicleId === null) {
        rig.engineGain.gain.setTargetAtTime(0, now, 0.06);
        rig.tireGain.gain.setTargetAtTime(0, now, 0.06);
        rig.skidGain.gain.setTargetAtTime(0, now, 0.06);
      }
    }

    // 2. Update pooled 3D Emergency Sirens with Doppler & Occlusion
    for (const rig of this.sirenRigs) {
      if (rig.assignedVehicleId && !activeSirenIds.has(rig.assignedVehicleId)) {
        rig.assignedVehicleId = null;
      }
    }

    for (const cand of sirenCandidates.slice(0, this.sirenRigs.length)) {
      const v = cand.veh;
      let rig = this.sirenRigs.find((r) => r.assignedVehicleId === v.id);
      if (!rig) rig = this.sirenRigs.find((r) => r.assignedVehicleId === null);
      if (!rig) continue;

      rig.assignedVehicleId = v.id;
      rig.kind =
        v.spec.emergencyRole === 'fire' || v.spec.category === 'bombeiros'
          ? 'fire'
          : v.spec.emergencyRole === 'ambulance' || v.spec.category === 'ambulancia'
            ? 'ambulance'
            : 'police';

      this.engine.updatePannerPosition(rig.panner, v.x, v.y, 14);
      const doppler =
        v.occupant === 'player'
          ? 1.0
          : computeDopplerPitch(v.x, v.y, v.vx, v.vy, listener.x, listener.y, listener.vx, listener.vy);

      const occ =
        v.occupant === 'player'
          ? { lowpassHz: insideInterior ? 750 : 18500, gainMult: insideInterior ? 0.42 : 1 }
          : computeBuildingOcclusion(v.x, v.y, listener.x, listener.y, wallQuery);

      rig.occFilter.frequency.setTargetAtTime(
        insideInterior ? Math.min(720, occ.lowpassHz) : occ.lowpassHz,
        now,
        0.07
      );

      rig.phase += dt;
      let freq = 700;
      if (rig.kind === 'police') {
        // Brazilian Brigada Militar alternating Wail (3s) & rapid Yelp (1.5s)
        const cycle = rig.phase % 4.5;
        if (cycle < 2.8) {
          const w = 0.5 - 0.5 * Math.cos((cycle / 2.8) * Math.PI * 2);
          freq = 640 + w * 410;
        } else {
          const w = 0.5 - 0.5 * Math.cos(((cycle - 2.8) / 0.36) * Math.PI * 2);
          freq = 690 + w * 460;
        }
      } else if (rig.kind === 'ambulance') {
        // SAMU 192 crisp Hi-Lo European siren
        const step = Math.floor(rig.phase / 0.44) % 2;
        freq = step === 0 ? 660 : 880;
      } else {
        // Fire truck brass Hi-Lo + deep mechanical sweep
        const step = Math.floor(rig.phase / 0.54) % 2;
        freq = step === 0 ? 415 : 554;
      }

      const finalFreq = freq * doppler;
      rig.oscA.frequency.setTargetAtTime(finalFreq, now, rig.kind === 'police' ? 0.02 : 0.015);
      rig.oscB.frequency.setTargetAtTime(
        rig.kind === 'fire' ? finalFreq * 0.5 : finalFreq * 1.005,
        now,
        0.02
      );

      const sirenGain =
        (rig.kind === 'fire' ? 0.088 : 0.072) *
        occ.gainMult *
        (insideInterior && v.occupant !== 'player' ? 0.36 : 1) *
        (v.occupant === 'player' ? 0.82 : 1.0);
      rig.gain.gain.setTargetAtTime(sirenGain, now, 0.06);
    }

    for (const rig of this.sirenRigs) {
      if (rig.assignedVehicleId === null) {
        rig.gain.gain.setTargetAtTime(0, now, 0.07);
      }
    }
  }

  private playGearShift(x: number, y: number, weight: 'light' | 'heavy'): void {
    this.engine.playSpatialAssetOrFallback(
      null,
      {
        x,
        y,
        zHeight: 4,
        bus: 'vehicles',
        priority: 'low',
        volume: weight === 'heavy' ? 0.45 : 0.25,
        maxDistance: 280,
        dedupeKey: `shift_${Math.round(x / 50)}_${Math.round(y / 50)}`,
        dedupeMs: 320,
      },
      (ctx, dest, _g, t0) => {
        const noise = this.engine.getPinkNoiseBuffer(0.2);
        if (!noise) return { stop: () => {} };
        const src = ctx.createBufferSource();
        src.buffer = noise;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(weight === 'heavy' ? 900 : 1400, t0);
        bp.frequency.exponentialRampToValueAtTime(weight === 'heavy' ? 320 : 520, t0 + 0.14);
        const g = ctx.createGain();
        g.gain.setValueAtTime(weight === 'heavy' ? 0.14 : 0.06, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.14);
        src.connect(bp).connect(g).connect(dest);
        src.start(t0);
        return { stop: () => { try { src.stop(); } catch {} }, durationSec: 0.16 };
      }
    );
  }

  playIgnitionStart(spec: VehicleSpec, x: number, y: number): void {
    const prof = VEHICLE_AUDIO_PROFILES[resolveVehicleAudioProfile(spec)];
    this.engine.playSpatialAssetOrFallback(
      prof.engineUrl,
      {
        x,
        y,
        zHeight: 4,
        bus: 'vehicles',
        priority: 'high',
        volume: 0.55,
        pitch: prof.id === 'truck' ? 0.8 : prof.id === 'moto' ? 1.25 : 1.0,
        maxDistance: 360,
        dedupeKey: `ign_start_${spec.id}`,
        dedupeMs: 250,
      },
      (ctx, dest, _g, t0) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = prof.waveform;
        osc.frequency.setValueAtTime(prof.baseHz * 0.7, t0);
        osc.frequency.exponentialRampToValueAtTime(prof.baseHz * 2.1, t0 + 0.18);
        osc.frequency.exponentialRampToValueAtTime(prof.baseHz * 0.95, t0 + 0.38);
        g.gain.setValueAtTime(0.18, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.4);
        osc.connect(g).connect(dest);
        osc.start(t0);
        osc.stop(t0 + 0.42);
        return { stop: () => { try { osc.stop(); } catch {} }, durationSec: 0.42 };
      }
    );
  }

  playIgnitionStop(spec: VehicleSpec, x: number, y: number): void {
    const prof = VEHICLE_AUDIO_PROFILES[resolveVehicleAudioProfile(spec)];
    this.engine.playSpatialAssetOrFallback(
      null,
      {
        x,
        y,
        zHeight: 4,
        bus: 'vehicles',
        priority: 'medium',
        volume: 0.45,
        maxDistance: 280,
      },
      (ctx, dest, _g, t0) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(prof.baseHz * 1.15, t0);
        osc.frequency.exponentialRampToValueAtTime(24, t0 + 0.25);
        g.gain.setValueAtTime(0.14, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.26);
        osc.connect(g).connect(dest);
        osc.start(t0);
        osc.stop(t0 + 0.27);
        return { stop: () => { try { osc.stop(); } catch {} }, durationSec: 0.28 };
      }
    );
  }

  playVehicleDoor(kind: 'open' | 'close', x: number, y: number): void {
    const url = kind === 'open' ? AUDIO_ASSETS.vehicles.door_open : AUDIO_ASSETS.vehicles.door_close;
    this.engine.playSpatialAssetOrFallback(
      url,
      {
        x,
        y,
        zHeight: 6,
        bus: 'vehicles',
        priority: 'high',
        volume: 0.62,
        pitchJitter: 0.06,
        maxDistance: 320,
        dedupeKey: `door_${kind}`,
        dedupeMs: 90,
      },
      (ctx, dest, _g, t0) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(kind === 'open' ? 230 : 145, t0);
        osc.frequency.exponentialRampToValueAtTime(kind === 'open' ? 120 : 58, t0 + 0.09);
        g.gain.setValueAtTime(0.18, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.1);
        osc.connect(g).connect(dest);
        osc.start(t0);
        osc.stop(t0 + 0.11);
        return { stop: () => { try { osc.stop(); } catch {} }, durationSec: 0.12 };
      }
    );
  }

  playHorn(spec: VehicleSpec, x: number, y: number, vx = 0, vy = 0): void {
    const prof = VEHICLE_AUDIO_PROFILES[resolveVehicleAudioProfile(spec)];
    const l = this.engine.getListener();
    const doppler = computeDopplerPitch(x, y, vx, vy, l.x, l.y, l.vx, l.vy);

    this.engine.playSpatialAssetOrFallback(
      prof.hornUrl,
      {
        x,
        y,
        zHeight: 8,
        bus: 'vehicles',
        priority: 'high',
        volume: prof.id === 'truck' || prof.id === 'fire' || prof.id === 'bus' ? 0.72 : 0.56,
        pitch: doppler,
        pitchJitter: 0.03,
        refDistance: 105,
        maxDistance: 780,
        dedupeKey: `horn_${Math.round(x / 60)}_${Math.round(y / 60)}`,
        dedupeMs: 320,
      },
      (ctx, dest, _g, t0) => {
        const dur = prof.id === 'truck' || prof.id === 'fire' ? 0.34 : 0.2;
        const stops: Array<() => void> = [];
        prof.hornFreqs.forEach((f) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = prof.hornWave;
          osc.frequency.setValueAtTime(f * doppler, t0);
          g.gain.setValueAtTime(0.085, t0);
          g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
          osc.connect(g).connect(dest);
          osc.start(t0);
          osc.stop(t0 + dur + 0.02);
          stops.push(() => { try { osc.stop(); } catch {} });
        });
        return { stop: () => stops.forEach((s) => s()), durationSec: dur + 0.03 };
      }
    );
  }

  playSuspensionBump(x: number, y: number, intensity = 0.6): void {
    this.engine.playSpatialAssetOrFallback(
      AUDIO_ASSETS.vehicles.suspension_bump,
      {
        x,
        y,
        zHeight: 2,
        bus: 'vehicles',
        priority: 'medium',
        volume: 0.45 * Math.max(0.3, Math.min(1, intensity)),
        pitchJitter: 0.1,
        maxDistance: 360,
        dedupeKey: 'susp_bump',
        dedupeMs: 260,
      },
      (ctx, dest, _g, t0) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(115, t0);
        osc.frequency.exponentialRampToValueAtTime(42, t0 + 0.14);
        g.gain.setValueAtTime(0.18 * intensity, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.15);
        osc.connect(g).connect(dest);
        osc.start(t0);
        osc.stop(t0 + 0.16);
        return { stop: () => { try { osc.stop(); } catch {} }, durationSec: 0.17 };
      }
    );
  }

  playPoliceRadioDispatch(urgent = false): void {
    const url = urgent ? AUDIO_ASSETS.police.radio_dispatch : AUDIO_ASSETS.police.radio_chirp;
    this.engine.playUiAssetOrFallback(url, 'sirens', urgent ? 0.42 : 0.34, (ctx, dest, t0) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(1480, t0);
      osc.frequency.setValueAtTime(1820, t0 + 0.045);
      g.gain.setValueAtTime(0.08, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.12);
      osc.connect(g).connect(dest);
      osc.start(t0);
      osc.stop(t0 + 0.13);
    });
  }

  playEmergencyRadio(): void {
    this.engine.playUiAssetOrFallback(AUDIO_ASSETS.emergency.radio_emergency, 'sirens', 0.38);
  }

  dispose(): void {
    for (const r of this.engineRigs) {
      try {
        r.oscMain.stop();
        r.oscSub.stop();
        r.noiseSrc.stop();
      } catch {
        // ignore
      }
      r.panner.disconnect();
    }
    for (const r of this.sirenRigs) {
      try {
        r.oscA.stop();
        r.oscB.stop();
      } catch {
        // ignore
      }
      r.panner.disconnect();
    }
    this.engineRigs = [];
    this.sirenRigs = [];
    this.rigsBuilt = false;
  }
}
